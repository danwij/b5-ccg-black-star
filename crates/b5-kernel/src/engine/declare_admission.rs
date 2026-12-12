//! Whether a conflict card may be declared, and which targets it may take (gameplay spine,
//! milestone 10): `cardConflictOfferLegalWithBudgetQuote`, `conversionDeclarationAllowed` and the
//! target gates.
//!
//! Every condition here only returns `false` or lets the card through, and the TypeScript
//! predicate is pure, so the translated conditions may run in any order. A special card policy
//! that is not translated returns `Unsupported` once the translated conditions have not already
//! refused the card.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction},
};
use super::helpers::literal;
use crate::model::{
    AbilityName, AgendaBehaviorAgendaRoundPolicy, CardInstance, CardType, ConflictBehavior,
    ConflictBehaviorConditionConflict, ConflictBehaviorConference, ConflictBehaviorConflictControl,
    ConflictBehaviorFactionService, ConflictBehaviorRacialTreaty, ConflictBehaviorSettlement,
    ConflictBehaviorTargetFaction, ConflictBehaviorTargetFactionTensionBasis,
    ConflictBehaviorTargetLocation, ConflictStateRecurringKind, ConflictStateStatus,
    ContinuityCardPolicy, EffectOpObject70Kind, FactionState, MarkName, PhaseName, ResponseCardPolicy,
    TurnRuleKind, ZoneName,
};

/// The parts of a conflict about to be declared that the faction gate reads.
pub(crate) struct DeclaredKind<'a> {
    pub(crate) conflict_type: &'a str,
    pub(crate) behavior_id: &'a str,
}

impl Engine {
    // ts: Engine.continuityAgendaPower
    pub(crate) fn continuity_agenda_power(&self, source: &CardInstance) -> EngineResult<f64> {
        if source.zone != ZoneName::Agenda || source.face_down {
            return Ok(0.0);
        }
        let mut breakdown = Vec::new();
        let seat = faction(&self.state, &source.controller_seat)?;
        self.reader().power_of_with(seat, false, Some(&mut breakdown))?;
        Ok(breakdown.iter()
            .filter(|value| value.get("sourceId").and_then(serde_json::Value::as_str) == Some(source.id.as_str()))
            .filter_map(|value| value.get("amount").and_then(serde_json::Value::as_f64))
            .sum())
    }

    // ts: Engine.openConflictDeclarations
    pub(crate) fn open_conflict_declarations(&self) -> bool {
        !self
            .active_turn_rules(TurnRuleKind::OpenConflictDeclarations)
            .is_empty()
    }

    // ts: Engine.muddyDeclaration
    pub(crate) fn muddy_declaration(&self, actor: &str, card: Option<&CardInstance>) -> bool {
        self.state.muddy_exchange.as_ref().is_some_and(|frame| {
            frame.actor == actor
                && f64::from(frame.turn) == self.state.turn as f64
                && card.is_none_or(|card| {
                    frame.new_card_id == card.id
                        && frame.new_card_generation == card.entry_generation
                })
        })
    }

    // ts: Engine.recurringFreeReveal
    pub(crate) fn recurring_free_reveal(&self, card: &CardInstance) -> bool {
        card.plague_return.as_ref().is_some_and(|plague| {
            plague.turn == self.state.turn
                && plague.generation == card.entry_generation
                && plague.used_conflict_id.as_deref().is_some_and(|used| {
                    !used.is_empty()
                        && self.state.conflicts.iter().any(|conflict| {
                            conflict.id == used
                                && conflict.card_instance_id.as_deref() == Some(card.id.as_str())
                                && conflict.status == ConflictStateStatus::Declared
                        })
                })
        })
    }

    // ts: Engine.warEnemySeats
    pub(crate) fn war_enemy_seats(&self, seat_id: &str) -> Vec<&str> {
        self.state
            .relations
            .iter()
            .filter(|relation| {
                relation.kind == "war" && relation.parties.iter().any(|p| p == seat_id)
            })
            .flat_map(|relation| {
                relation
                    .parties
                    .iter()
                    .filter(move |party| *party != seat_id)
                    .map(String::as_str)
            })
            .collect()
    }

    // ts: Engine.racePsiWard
    pub(crate) fn race_psi_ward(&self, actor: &str, target: &str) -> bool {
        self.state
            .race_psi_conflict_wards
            .iter()
            .flatten()
            .any(|ward| {
                ward.actor == actor && ward.target == target && ward.turn == self.state.turn
            })
    }

    // ts: Engine.lateConflictSanctioned (already translated as `late_conflict_sanctioned`)
    // ts: Engine.responseMilitaryAllowed
    pub(crate) fn response_military_allowed(
        &self,
        actor: &str,
        conflict_type: &str,
        behavior_id: &str,
        target_seat: Option<&str>,
        target_card_id: Option<&str>,
        strict: bool,
    ) -> EngineResult<bool> {
        if conflict_type == "military" && self.late_conflict_sanctioned(actor) {
            return Ok(false);
        }
        if conflict_type != "military"
            || !self
                .response_sources(ResponseCardPolicy::GreyCouncil)?
                .iter()
                .any(|source| source.controller_seat == actor)
        {
            return Ok(true);
        }
        let seat = target_seat.map(str::to_owned).or_else(|| {
            target_card_id
                .filter(|id| !id.is_empty())
                .and_then(|id| self.state.instances.get(id))
                .map(|card| card.controller_seat.clone())
        });
        if let Some(seat) = seat.filter(|seat| !seat.is_empty()) {
            return Ok(self.war_enemy_seats(actor).contains(&seat.as_str()));
        }
        let spec = crate::engine::content::get_behavior(Some(behavior_id))?;
        let spec = spec.as_ref().and_then(|b| b.conflict.as_deref());
        Ok(!strict
            && !self.war_enemy_seats(actor).is_empty()
            && spec.is_some_and(|spec| {
                spec.war
                    || spec.target_faction.is_some()
                    || spec.target_location.is_some()
                    || spec.target_character.is_some()
                    || spec.target_fleet.is_some()
            }))
    }

    // ts: Engine.isaDeclarationRestriction
    pub(crate) fn isa_declaration_restriction(
        &self,
        actor: &str,
        conflict_type: &str,
        behavior_id: &str,
        target_seat: Option<&str>,
        target_card_id: Option<&str>,
    ) -> EngineResult<bool> {
        let members = self.active_isa_members();
        if conflict_type != "military" || !members.iter().any(|m| m == actor) {
            return Ok(false);
        }
        let target = target_seat.map(str::to_owned).or_else(|| {
            target_card_id
                .filter(|id| !id.is_empty())
                .and_then(|id| self.state.instances.get(id))
                .map(|card| card.controller_seat.clone())
        });
        if target.is_some_and(|target| !target.is_empty() && members.contains(&target)) {
            return Ok(true);
        }
        super::stat_reads::behavior_can_change_babylon(behavior_id, false, false)
    }

    // ts: Engine.isaOverrideSource, as the source's id and entry generation
    pub(crate) fn isa_override_source(&self, actor: &str) -> EngineResult<Option<(String, i64)>> {
        if !self.active_isa_members().iter().any(|member| member == actor)
            || self.effective_babylon_influence()?.0 < 6.0
        {
            return Ok(None);
        }
        for source in self.state.instances.values() {
            if source.controller_seat == actor
                && self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.fleet.as_deref().is_some_and(|f| f.override_isa_military_declarations == Some(true))
                })
            {
                return Ok(Some((source.id.clone(), source.entry_generation)));
            }
        }
        Ok(None)
    }

    // ts: Engine.isaDeclarationAllowed
    pub(crate) fn isa_declaration_allowed(
        &self,
        actor: &str,
        conflict_type: &str,
        behavior_id: &str,
        target_seat: Option<&str>,
        target_card_id: Option<&str>,
    ) -> EngineResult<bool> {
        if target_seat.is_some_and(|seat| !seat.is_empty())
            && target_card_id.is_none_or(str::is_empty)
            && target_seat.is_some_and(|seat| self.race_psi_ward(actor, seat))
        {
            return Ok(false);
        }
        if !self.response_military_allowed(
            actor,
            conflict_type,
            behavior_id,
            target_seat,
            target_card_id,
            false,
        )? {
            return Ok(false);
        }
        if matches!(
            behavior_id,
            "conflict.shadow-cloud" | "conflict.vorlon-planet-killer"
        ) {
            return Ok(true);
        }
        if !self.isa_declaration_restriction(actor, conflict_type, behavior_id, target_seat, target_card_id)? {
            return Ok(true);
        }
        Ok(self.isa_override_source(actor)?.is_some()
            && self.state.babylon5_influence >= 1
            && self.active_turn_rules(TurnRuleKind::ProtectBabylonLoss).is_empty())
    }

    // ts: Engine.corporateRaceProtection
    pub(crate) fn corporate_race_protection(&self, race: &str) -> EngineResult<bool> {
        for seat in active_factions(&self.state) {
            if seat.race == race && self.corporate_protection(&seat.seat_id, false)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.targetedMarkRequirementMet
    pub(crate) fn targeted_mark_requirement_met(
        &self,
        actor: &str,
        need: Option<&crate::model::MarkAmount>,
        target_seat: &str,
        faction_target: bool,
    ) -> EngineResult<bool> {
        let Some(need) = need.filter(|need| need.amount > 0) else {
            return Ok(true);
        };
        if faction_target && need.mark == MarkName::Conspiracy && actor != target_seat {
            for card in controlled(&self.state.instances, target_seat) {
                if self.in_play(card)
                    && !self.host_text_blanked(card)?
                    && self.behavior(card)?.is_some_and(|b| {
                        b.character
                            .as_ref()
                            .is_some_and(|c| c.forbid_conspiracy_faction_target == Some(true))
                    })
                {
                    return Ok(false);
                }
            }
        }
        let mut extra = 0.0;
        for source in self.state.instances.values() {
            if !self.in_play(source)
                || source.controller_seat != target_seat
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let behavior = self.behavior(source)?;
            let Some(increase) = behavior
                .as_ref()
                .and_then(|behavior| behavior.character.as_deref())
                .and_then(|character| character.targeted_mark_requirement_increase.as_ref())
                .filter(|increase| increase.mark == need.mark)
            else {
                continue;
            };
            extra += increase.amount as f64;
        }
        if extra == 0.0 {
            return Ok(true);
        }
        let seat = faction(&self.state, actor)?;
        let aid_card = self
            .state
            .pending
            .as_ref()
            .and_then(|pending| pending.resume.get("partial"))
            .and_then(|partial| partial.get("cardInstanceId"))
            .and_then(serde_json::Value::as_str)
            .and_then(|id| self.state.instances.get(id));
        if let Some(card) = aid_card
            && extra > 0.0
            && self.faction_mark_total(seat, need.mark)? < self.required_play_marks(need, extra)?
            && self.aid_active(actor)?
        {
            let fee = self.aid_entry_fee(actor, &*self.def(card)?, Some(target_seat))?;
            let paid = card.aid_entry_paid.as_ref()
                .filter(|prior| prior.turn == self.state.turn && prior.generation == card.entry_generation)
                .map_or(0.0, |prior| prior.amount as f64);
            if fee - paid > self.payment_spendable(seat)? {
                return Ok(false);
            }
        }
        self.entry_mark_requirement_met_with(actor, need, None, extra)
    }

    // ts: Engine.ongoingTradePactTarget
    /// Under a monopoly of another faction, a free-trade treaty can only target the monopoly's race.
    pub(super) fn ongoing_trade_pact_target(
        &self,
        actor: &str,
        spec: Option<&ConflictBehavior>,
        target: &FactionState,
    ) -> EngineResult<bool> {
        if spec.is_none_or(|spec| {
            spec.racial_treaty != Some(ConflictBehaviorRacialTreaty::FreeTrade)
        }) {
            return Ok(true);
        }
        let race = self.political_race(target);
        for source in self.ongoing_sources(crate::model::OngoingCardPolicy::Monopoly)? {
            // ts: Engine.ongoingMonopoly
            if source.converted_card_type != Some(crate::model::EnhancementOrContingencyOrAftermath::Enhancement) {
                continue;
            }
            let holders = self.faction_enhancement_targets(source)?;
            if holders.iter().any(|seat| seat == actor) {
                continue;
            }
            let mut shared = false;
            for seat in &holders {
                shared = shared || self.political_race(faction(&self.state, seat)?) == race;
            }
            if !shared {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.expulsionProtected
    pub(super) fn expulsion_protected(&self, actor: &str) -> EngineResult<bool> {
        for source in self.state.instances.values() {
            if self.in_play(source)
                && source.converted_card_type == Some(crate::model::EnhancementOrContingencyOrAftermath::Aftermath)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.aftermath
                        .as_ref()
                        .is_some_and(|a| a.expulsion_immunity == Some(true))
                })
                && self.faction_enhancement_targets(source)?.iter().any(|seat| seat == actor)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.factionConflictTargetLegal
    pub(crate) fn faction_conflict_target_legal(
        &self,
        actor: &str,
        entry: &FactionState,
        gate: &ConflictBehaviorTargetFaction,
        partial: &DeclaredKind<'_>,
    ) -> EngineResult<bool> {
        if self.race_psi_ward(actor, &entry.seat_id) {
            return Ok(false);
        }
        let behavior = crate::engine::content::get_behavior(Some(partial.behavior_id))?;
        let spec = behavior.as_ref().and_then(|b| b.conflict.as_deref());
        if !self.ongoing_trade_pact_target(actor, spec, entry)? {
            return Ok(false);
        }
        if spec.is_some_and(|s| {
            s.condition_conflict == Some(ConflictBehaviorConditionConflict::OutSky)
        }) && self.reader().effective_influence_rating(entry)? >= 10.0
        {
            return Ok(false);
        }
        if let Some(council) = spec.and_then(|s| s.council_policy) {
            let member = self.active_isa_members().contains(&entry.seat_id);
            if council == EffectOpObject70Kind::Allies && member
                || council == EffectOpObject70Kind::Expelled && !member
            {
                return Ok(false);
            }
        }
        if spec.is_some_and(|s| {
            s.cosmic_outcome == Some(crate::model::ConflictBehaviorCosmicOutcome::Coup)
        }) && (!self
            .war_enemy_seats(actor)
            .contains(&entry.seat_id.as_str())
            || self.reader().effective_influence_rating(entry)? > 5.0)
        {
            return Ok(false);
        }
        if gate.exclude_drakh == Some(true) && entry.drakh {
            return Ok(false);
        }
        if self.corporate_protection(&entry.seat_id, gate.race_wide == Some(true))? {
            return Ok(false);
        }
        if partial.behavior_id == "conflict.expelled" && self.expulsion_protected(&entry.seat_id)? {
            return Ok(false);
        }
        if !self.targeted_mark_requirement_met(
            actor,
            spec.and_then(|s| s.require_faction_marks.as_ref()),
            &entry.seat_id,
            true,
        )? {
            return Ok(false);
        }
        if gate.prior_won_war_race == Some(true)
            && !active_factions(&self.state).any(|s| {
                s.race == entry.race && s.last_target_of_won_war_turn == Some(self.state.turn - 1)
            })
        {
            return Ok(false);
        }
        let own = faction(&self.state, actor)?;
        let actor_race = own.race.as_str();
        if let Some(treaty) = spec.and_then(|s| s.racial_treaty)
            && !self.racial_treaty_target_legal(own, entry, treaty)?
        {
            return Ok(false);
        }
        if gate.require_contingency == Some(true) {
            let mut found = false;
            for card in self.state.instances.values() {
                if self.in_play(card)
                    && card.controller_seat == entry.seat_id
                    && self.def(card)?.primary_type == CardType::Contingency
                {
                    found = true;
                    break;
                }
            }
            if !found {
                return Ok(false);
            }
        }
        let tension =
            if gate.tension_basis == Some(ConflictBehaviorTargetFactionTensionBasis::Faction) {
                self.reader().faction_tension(own, entry)
            } else {
                self.tension_toward_seat(actor, &entry.seat_id)?
            };
        let other_race = if gate.race_wide == Some(true) {
            self.political_race(entry) != self.political_race(own)
        } else {
            entry.race != actor_race
        };
        let gunboat = spec.is_some_and(|s| s.gunboat_diplomacy == Some(true))
            && self.state.civil_war_races.iter().any(|r| r == actor_race)
            && entry.seat_id != actor;
        if entry.eliminated
            || gate.other_faction && entry.seat_id == actor
            || gate.same_race == Some(true) && entry.race != actor_race
            || gate.other_race == Some(true) && !(other_race || gunboat)
            || gate.min_tension.is_some_and(|min| tension < min.0)
            || gate
                .min_unrest
                .is_some_and(|min| (entry.unrest as f64) < min.0)
        {
            return Ok(false);
        }
        if gate.require_major_agenda == Some(true) && !self.has_major_agenda(&entry.seat_id)? {
            return Ok(false);
        }
        if let Some(need) = gate.require_faction_marks.as_ref()
            && self.faction_mark_total(entry, need.mark)? < self.required_play_marks(need, 0.0)?
        {
            return Ok(false);
        }
        if !self.isa_declaration_allowed(
            actor,
            partial.conflict_type,
            partial.behavior_id,
            Some(&entry.seat_id),
            None,
        )? {
            return Ok(false);
        }
        Ok(partial.conflict_type != "military"
            || !self.blocked_military(actor, Some(&entry.seat_id))?)
    }

    // ts: Engine.racialTreatyTargetLegal
    fn racial_treaty_target_legal(
        &self,
        actor: &FactionState,
        entry: &FactionState,
        treaty: ConflictBehaviorRacialTreaty,
    ) -> EngineResult<bool> {
        let kind = match treaty {
            ConflictBehaviorRacialTreaty::Alliance => "alliance",
            ConflictBehaviorRacialTreaty::FreeTrade => "free-trade",
            ConflictBehaviorRacialTreaty::Neutrality => "neutrality",
            ConflictBehaviorRacialTreaty::OfficerExchange => {
                return Ok(
                    self.tension_toward_seat(&actor.seat_id, &entry.seat_id)? <= 2.0
                        && self.tension_toward_seat(&entry.seat_id, &actor.seat_id)? <= 2.0,
                );
            }
        };
        let from = self.political_race(actor);
        let to = self.political_race(entry);
        let tension = |from: &str, to: &str| {
            self.state
                .tensions
                .get(&super::sponsor_costs::tension_key(from, to))
                .copied()
                .unwrap_or(2)
        };
        let forward = tension(&from, &to);
        let reverse = tension(&to, &from);
        if treaty == ConflictBehaviorRacialTreaty::Alliance && (forward != 1 || reverse != 1) {
            return Ok(false);
        }
        if treaty == ConflictBehaviorRacialTreaty::FreeTrade && (forward > 3 || reverse > 3) {
            return Ok(false);
        }
        for relation in self
            .state
            .relations
            .iter()
            .filter(|relation| relation.kind == kind)
        {
            let party_has_race = |race: &str| -> EngineResult<bool> {
                for id in &relation.parties {
                    if faction(&self.state, id)?.race == race {
                        return Ok(true);
                    }
                }
                Ok(false)
            };
            if party_has_race(&actor.race)? && party_has_race(&entry.race)? {
                return Ok(false);
            }
        }
        Ok(true)
    }

    fn has_major_agenda(&self, seat_id: &str) -> EngineResult<bool> {
        for card in controlled(&self.state.instances, seat_id) {
            if card.zone == ZoneName::Agenda
                && !card.face_down
                && self
                    .behavior(card)?
                    .is_some_and(|b| b.agenda.as_deref().is_some_and(|a| a.major))
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.blockedMilitary
    /// Non-aggression and cease-fire pacts between the two sides are not translated.
    pub(crate) fn blocked_military(
        &self,
        seat_id: &str,
        against: Option<&str>,
    ) -> EngineResult<bool> {
        self.blocked_military_with_cease_fire(seat_id, against, true)
    }

    /// Outside-conflict attacks ignore Cease-Fire but retain non-aggression and racial-tension checks.
    pub(super) fn blocked_military_outside_attack(
        &self,
        seat_id: &str,
        against: Option<&str>,
    ) -> EngineResult<bool> {
        self.blocked_military_with_cease_fire(seat_id, against, false)
    }

    fn blocked_military_with_cease_fire(
        &self,
        seat_id: &str,
        against: Option<&str>,
        include_cease_fire: bool,
    ) -> EngineResult<bool> {
        let seat = faction(&self.state, seat_id)?;
        if let Some(against) = against.filter(|a| !a.is_empty()) {
            let other_race = faction(&self.state, against)?.race.clone();
            if self.non_aggression_between_races(&seat.race, &other_race) {
                return Ok(true);
            }
            if include_cease_fire && self.cease_fire_blocks(seat_id, against, false)? {
                return Ok(true);
            }
        }
        if self.state.civil_war_races.contains(&seat.race) {
            return Ok(false);
        }
        let others =
            self.state
                .factions
                .iter()
                .filter(|other| match against.filter(|a| !a.is_empty()) {
                    Some(against) => other.seat_id == against,
                    None => other.seat_id != seat_id && other.race == seat.race,
                });
        for other in others {
            if other.seat_id == seat_id || other.race != seat.race {
                continue;
            }
            let key = super::sponsor_costs::tension_key(&seat.faction_id, &other.faction_id);
            if self.state.tensions.get(&key).copied().unwrap_or(2) <= 3 {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.locationConflictTargets
    /// Returns the legal locations' IDs.
    pub(crate) fn location_conflict_targets(
        &self,
        actor: &str,
        conflict_type: &str,
        gate: &ConflictBehaviorTargetLocation,
    ) -> EngineResult<Vec<String>> {
        let own = faction(&self.state, actor)?;
        let actor_race = own.race.clone();
        let mut targets = Vec::new();
        for card in self.state.instances.values() {
            if self.def(card)?.primary_type != CardType::Location
                || self.effect_untargetable(card)?
                || (conflict_type == "military"
                    && self.blocked_military(actor, Some(&card.controller_seat))?)
                || !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                || (gate.other_controller && card.controller_seat == actor)
                || (gate.other_race == Some(true) && self.loyal_to(card, Some(&actor_race))?)
                || (gate.loyalty_race_match_actor == Some(true)
                    && !self.loyal_to(card, Some(&actor_race))?)
                || (gate.printed_race_match_actor == Some(true)
                    && !self.loyal_to(card, Some(&actor_race))?)
                || (gate.same_race_controller == Some(true)
                    && faction(&self.state, &card.controller_seat)?.race != actor_race)
                || (gate.non_homeworld == Some(true) && self.is_homeworld(card)?)
            {
                continue;
            }
            if let Some(min) = gate.min_tension
                && self
                    .reader()
                    .faction_tension(own, faction(&self.state, &card.controller_seat)?)
                    < min.0
            {
                continue;
            }
            targets.push(card.id.clone());
        }
        Ok(targets)
    }

    // ts: Engine.targetConversionEntryLegal
    /// The "hole" conversion's protection on other seats' characters is not translated.
    fn target_conversion_entry_legal(
        &self,
        actor: &str,
        target: &CardInstance,
        spec: &ConflictBehavior,
    ) -> EngineResult<bool> {
        let Some(gate) = spec.target_character.as_ref() else {
            return Ok(true);
        };
        let definition = self.def(target)?;
        if gate.limited == Some(true)
            && definition.identity_class != crate::model::IdentityClass::Limited
        {
            return Ok(false);
        }
        if gate.positive_psi == Some(true)
            && self
                .reader()
                .current_ability(target, &definition, AbilityName::Psi)?
                <= 0.0
        {
            return Ok(false);
        }
        if spec.target_conversion == Some(crate::model::ConflictBehaviorTargetConversion::Hole)
            && target.controller_seat != actor
            && self.host_has_aftermath_flag(
                target,
                super::sponsor_sources::AftermathFlag::BlocksOtherPlayersAftermaths,
            )?
        {
            return Ok(false);
        }
        Ok(true)
    }

    // ts: Engine.characterConflictTargets
    /// Returns the legal characters' IDs.
    pub(crate) fn character_conflict_targets(
        &self,
        actor: &str,
        spec: &ConflictBehavior,
    ) -> EngineResult<Vec<String>> {
        let gate = spec.target_character.as_ref().ok_or_else(|| {
            EngineError::Rejected("Character conflict target missing.".to_owned())
        })?;
        let mut targets = Vec::new();
        for card in self.state.instances.values() {
            if self.def(card)?.primary_type != CardType::Character {
                continue;
            }
            if spec.death_of_kosh == Some(true)
                && !self.loyal_to(card, Some("Vorlon"))?
                && !matches!(self.def(card)?.name.as_str(), "Kosh Naranek" | "Ambassador Kosh")
            {
                continue;
            }
            if !self.target_conversion_entry_legal(actor, card, spec)? {
                continue;
            }
            let ambassador = faction(&self.state, &card.controller_seat)?
                .ambassador_instance_id
                .as_deref()
                == Some(card.id.as_str());
            if (gate.not_ambassador == Some(true) && ambassador)
                || (gate.inner_circle == Some(true) && card.zone != ZoneName::InnerCircle)
                || (gate.supporting && card.zone != ZoneName::Support)
                || (!gate.supporting
                    && !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle))
                || (gate.own_controller == Some(true) && card.controller_seat != actor)
                || (gate.ambassador == Some(true) && !ambassador)
                || (gate.other_controller == Some(true) && card.controller_seat == actor)
            {
                continue;
            }
            if let Some(mark) = gate.require_no_mark
                && self.mark_total(card, mark)? > 0.0
            {
                continue;
            }
            targets.push(card.id.clone());
        }
        Ok(targets)
    }

    // ts: Engine.conflictAssetLegal
    pub(crate) fn conflict_asset_legal(
        &self,
        actor: &str,
        card: &CardInstance,
        behavior_id: &str,
        effect: Option<&ConflictBehavior>,
    ) -> EngineResult<bool> {
        if effect.is_some() && behavior_id == "conflict.reverse-engineering" {
            let definition = self.def(card)?;
            if self.copy_enhancement_destinations(actor, &definition, None)?.is_empty() {
                return Ok(false);
            }
        }
        if effect
            .is_some_and(|e| e.continuity_policy == Some(ContinuityCardPolicy::ContestPresident))
            && !(self.active_isa_members().iter().any(|m| m == actor)
                && self.continuity_kind(card)? == Some(ContinuityCardPolicy::IsaPresident))
        {
            return Ok(false);
        }
        let death = effect.is_some_and(|e| e.death_of_kosh == Some(true));
        if death && !self.death_kosh_target(card)? {
            return Ok(false);
        }
        // Death of Kosh may target Ambassador Kosh through its untargetability.
        if self.crusade_protected(card)?
            || (self.effect_untargetable(card)?
                && !(death && self.def(card)?.name == "Ambassador Kosh"))
            || !self.in_play(card)
        {
            return Ok(false);
        }
        if effect.is_some_and(|e| e.conflict_type == "military")
            && self.blocked_military(actor, Some(&card.controller_seat))?
        {
            return Ok(false);
        }
        let Some(effect) = effect else {
            return Ok(true);
        };
        let definition = self.def(card)?;
        if effect
            .target_asset_types
            .as_ref()
            .is_some_and(|types| !types.contains(&definition.primary_type))
            || (effect.target_asset_other_faction == Some(true)
                && (card.controller_seat == actor || card.uncontrolled_global == Some(true)))
        {
            return Ok(false);
        }
        if let Some(wanted) = effect
            .target_asset_trait
            .as_deref()
            .filter(|t| !t.is_empty())
        {
            let wanted = wanted.to_lowercase();
            let matched = self
                .effective_bold_traits(card)?
                .iter()
                .any(|t| t.strip_suffix('.').unwrap_or(t).to_lowercase() == wanted);
            if !matched {
                return Ok(false);
            }
        }
        if effect.target_asset_non_major == Some(true)
            && definition.primary_type == CardType::Agenda
            && self
                .behavior(card)?
                .is_some_and(|b| b.agenda.as_deref().is_some_and(|a| a.major))
        {
            return Ok(false);
        }
        if effect.target_asset_war_faction == Some(true)
            && !(card.controller_seat != actor
                && self.state.relations.iter().any(|r| {
                    r.kind == "war"
                        && r.parties.iter().any(|p| p == actor)
                        && r.parties.contains(&card.controller_seat)
                }))
        {
            return Ok(false);
        }
        Ok(true)
    }

    // ts: Engine.recurringLocationTargets
    /// Returns the locations' IDs.
    pub(crate) fn recurring_location_targets(
        &self,
        actor: &str,
        kind: ConflictStateRecurringKind,
    ) -> EngineResult<Vec<String>> {
        self.recurring_location_targets_with(actor, kind, false)
    }

    /// `repeat`: a recurring reinitiation ignores the actor's military block.
    pub(crate) fn recurring_location_targets_with(
        &self,
        actor: &str,
        kind: ConflictStateRecurringKind,
        repeat: bool,
    ) -> EngineResult<Vec<String>> {
        let (opposing, own) = if kind == ConflictStateRecurringKind::Cloud {
            (MarkName::Vorlon, MarkName::Shadow)
        } else {
            (MarkName::Shadow, MarkName::Vorlon)
        };
        let seats: Vec<&FactionState> = active_factions(&self.state).collect();
        let mut maximum = 0.0;
        for seat in &seats {
            maximum = crate::model::js::max(maximum, self.faction_mark_total(seat, opposing)?);
        }
        let mut targets = Vec::new();
        for seat in seats {
            let eligible = if maximum > 0.0 {
                self.faction_mark_total(seat, opposing)? == maximum
            } else {
                self.faction_mark_total(seat, own)? == 0.0
            };
            if !eligible {
                continue;
            }
            let mut locations = Vec::new();
            for card in controlled(&self.state.instances, &seat.seat_id) {
                if self.in_play(card)
                    && !card.face_down
                    && card.uncontrolled_global != Some(true)
                    && self.def(card)?.primary_type == CardType::Location
                    && !self.effect_untargetable(card)?
                    && (repeat || !self.blocked_military(actor, Some(&seat.seat_id))?)
                {
                    let military = self.reader().current_ability(
                        card,
                        &*self.def(card)?,
                        AbilityName::Military,
                    )?;
                    locations.push((card.id.clone(), military));
                }
            }
            let minimum = locations
                .iter()
                .map(|(_, military)| *military)
                .fold(f64::INFINITY, crate::model::js::min);
            targets.extend(
                locations
                    .into_iter()
                    .filter(|(_, military)| *military == minimum)
                    .map(|(id, _)| id),
            );
        }
        Ok(targets)
    }

    // ts: Engine.deathKoshTarget
    fn death_kosh_target(&self, card: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(card)?;
        Ok(matches!(definition.name.as_str(), "Kosh Naranek" | "Ambassador Kosh")
            || (definition.primary_type == CardType::Character
                && self.loyal_to(card, Some("Vorlon"))?))
    }

    // ts: Engine.deathKoshMarks
    pub(crate) fn death_kosh_marks(&self, actor: &str) -> EngineResult<bool> {
        let Some(ambassador) = self.ambassador_card(faction(&self.state, actor)?) else {
            return Ok(false);
        };
        for mark in [
            MarkName::Shadow,
            MarkName::Vorlon,
            MarkName::Destiny,
            MarkName::Doom,
            MarkName::Conspiracy,
            MarkName::Strife,
        ] {
            if self.mark_total(ambassador, mark)? >= 5.0 {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.reviewedConflictTargetLegal
    /// Death of Kosh, agenda compensation, legitimacy targets and required-mark
    /// gates are not translated.
    pub(crate) fn reviewed_conflict_target_legal(
        &self,
        actor: &str,
        spec: &ConflictBehavior,
        target_id: &str,
    ) -> EngineResult<bool> {
        if spec.conflict_control == Some(ConflictBehaviorConflictControl::Anarchy)
            && !active_factions(&self.state).any(|seat| {
                seat.seat_id == target_id && seat.race == "Non-Aligned" && seat.seat_id != actor
            })
        {
            return Ok(false);
        }
        if !self.late_conflict_target(spec, target_id)? {
            return Ok(false);
        }
        let is_seat = active_factions(&self.state).any(|seat| seat.seat_id == target_id);
        let mark_seat = if is_seat {
            target_id.to_owned()
        } else {
            self.target_seat(&[target_id], actor)
        };
        if !self.targeted_mark_requirement_met(
            actor,
            spec.require_faction_marks.as_ref(),
            &mark_seat,
            is_seat,
        )? {
            return Ok(false);
        }
        if let Some(kind) = spec.recurring_kind.filter(|kind| {
            matches!(
                kind,
                ConflictStateRecurringKind::Cloud | ConflictStateRecurringKind::Killer
            )
        }) && !self
            .recurring_location_targets(actor, kind)?
            .iter()
            .any(|id| id == target_id)
        {
            return Ok(false);
        }
        if let Some(gate) = spec.target_faction.as_ref() {
            let Some(seat) = active_factions(&self.state).find(|seat| seat.seat_id == target_id)
            else {
                return Ok(false);
            };
            if spec.condition_conflict == Some(ConflictBehaviorConditionConflict::OutSky)
                && self.reader().effective_influence_rating(seat)? >= 10.0
            {
                return Ok(false);
            }
            if !self.ongoing_trade_pact_target(actor, Some(spec), seat)? {
                return Ok(false);
            }
            let own = faction(&self.state, actor)?;
            let tension =
                if gate.tension_basis == Some(ConflictBehaviorTargetFactionTensionBasis::Faction) {
                    self.reader().faction_tension(own, seat)
                } else {
                    self.tension_toward_seat(actor, target_id)?
                };
            let same_race = if gate.race_wide == Some(true) {
                self.political_race(seat) == self.political_race(own)
            } else {
                seat.race == own.race
            };
            if gate.min_tension.is_some_and(|min| tension < min.0)
                || (gate.other_faction && target_id == actor)
                || (gate.other_race == Some(true)
                    && same_race
                    && !(spec.gunboat_diplomacy == Some(true)
                        && self.state.civil_war_races.contains(&seat.race)
                        && target_id != actor))
            {
                return Ok(false);
            }
            if let Some(need) = gate.require_faction_marks.as_ref()
                && self.faction_mark_total(seat, need.mark)?
                    < self.required_play_marks(need, 0.0)?
            {
                return Ok(false);
            }
            return Ok(gate.require_major_agenda != Some(true) || self.has_major_agenda(target_id)?);
        }
        let Some(target) = self
            .state
            .instances
            .get(target_id)
            .filter(|target| self.in_play(target))
        else {
            return Ok(false);
        };
        if spec.faction_service == Some(ConflictBehaviorFactionService::Starfire)
            && !self.loyal_to(target, Some("Minbari"))?
        {
            return Ok(false);
        }
        if spec.death_of_kosh == Some(true) && !self.death_kosh_target(target)? {
            return Ok(false);
        }
        let kind = self.def(target)?.primary_type;
        if spec.conflict_type == "military"
            && self.blocked_military(actor, Some(&target.controller_seat))?
        {
            return Ok(false);
        }
        if spec.continuity_policy == Some(ContinuityCardPolicy::Mindwipe) && self.mark_total(target, MarkName::Doom)? < 1.0 {
            return Ok(false);
        }
        if let Some(gate) = spec.target_agenda.as_ref() {
            if spec.continuity_policy == Some(ContinuityCardPolicy::Compensation)
                && self.continuity_agenda_power(target)? <= 0.0
            {
                return Ok(false);
            }
            let behavior = self.behavior(target)?;
            return Ok(kind == CardType::Agenda
                && target.zone == ZoneName::Agenda
                && (gate.other_controller != Some(true) || target.controller_seat != actor)
                && (gate.require_non_major != Some(true)
                    || !behavior.is_some_and(|b| b.agenda.as_deref().is_some_and(|a| a.major)))
                && (gate.exclude_drakh != Some(true)
                    || self.def(target)?.printed_race.as_deref() != Some("Drakh"))
                && (gate.require_hidden != Some(true) || target.face_down));
        }
        if let Some(gate) = spec.target_character.as_ref() {
            let ambassador = faction(&self.state, &target.controller_seat)?
                .ambassador_instance_id
                .as_deref()
                == Some(target.id.as_str());
            if let Some(mark) = gate.require_no_mark
                && self.mark_total(target, mark)? != 0.0
            {
                return Ok(false);
            }
            return Ok(kind == CardType::Character
                && self.target_conversion_entry_legal(actor, target, spec)?
                && (gate.not_ambassador != Some(true) || !ambassador)
                && (gate.inner_circle != Some(true) || target.zone == ZoneName::InnerCircle)
                && (gate.ambassador != Some(true) || ambassador)
                && (!gate.supporting || target.zone == ZoneName::Support)
                && (gate.own_controller != Some(true) || target.controller_seat == actor)
                && (gate.other_controller != Some(true) || target.controller_seat != actor));
        }
        if let Some(gate) = spec.target_fleet.as_ref() {
            let own_race = faction(&self.state, actor)?.race.clone();
            return Ok(kind == CardType::Fleet
                && (gate.own_controller != Some(true) || target.controller_seat == actor)
                && (gate.other_controller != Some(true) || target.controller_seat != actor)
                && (!gate.own_race_other_controller
                    || (target.controller_seat != actor
                        && self.loyal_to(target, Some(&own_race))?)));
        }
        if let Some(gate) = spec.target_location.as_ref() {
            return Ok(self
                .location_conflict_targets(actor, &spec.conflict_type, gate)?
                .iter()
                .any(|id| id == target_id));
        }
        Ok(true)
    }

    // ts: Engine.bluffTargets
    pub(crate) fn bluff_targets(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut targets = Vec::new();
        for card in self.state.instances.values() {
            if card.controller_seat == actor
                || !card.face_down
                || self.crusade_protected(card)?
                || self.effect_untargetable(card)?
            {
                continue;
            }
            if self.in_play(card) && self.def(card)?.primary_type == CardType::Contingency {
                targets.push(card);
                continue;
            }
            if card.zone == ZoneName::Outside
                && let Some(store) = card.stored_on_instance_id.as_deref().and_then(|id| self.state.instances.get(id))
                && self.in_play(store)
                && self.behavior(store)?.is_some_and(|b| {
                    b.group.as_deref().is_some_and(|g| g.consultants == Some(true))
                })
            {
                targets.push(card);
            }
        }
        Ok(targets)
    }

    // ts: Engine.firstActionConflictAllowed
    pub(crate) fn first_action_conflict_allowed(
        &self,
        actor: &str,
        behavior_id: &str,
        effect: &ConflictBehavior,
    ) -> EngineResult<bool> {
        if effect.continuity_policy == Some(ContinuityCardPolicy::Defuse)
            && !self.state.conflicts.iter().any(|c| {
                c.status == ConflictStateStatus::Initiated
                    && c.r#type == "military"
                    && !c.multi_side
                    && c.initiator_seat != actor
            })
        {
            return Ok(false);
        }
        if effect.once_per_player_game == Some(true)
            && self
                .state
                .conflict_game_uses
                .iter()
                .flatten()
                .any(|use_| use_.seat_id == actor && use_.behavior_id == behavior_id)
        {
            return Ok(false);
        }
        if effect.conflict_policy == Some(crate::model::ConflictBehaviorConflictPolicy::Opportunism)
            && self.state.phase == PhaseName::Conflict
        {
            return Ok(true);
        }
        if effect.first_action_only != Some(true) {
            return Ok(true);
        }
        match self.state.immediate_declaration.as_ref() {
            Some(frame) if frame.actor == actor => Ok(frame.ordinal == 0),
            _ => Ok(self.state.phase == PhaseName::Action && self.action_chance_ordinal(actor) == 0),
        }
    }

    // ts: Engine.controlConflictAdmission
    fn control_conflict_admission(
        &self,
        actor: &str,
        card: &CardInstance,
        spec: Option<&ConflictBehavior>,
    ) -> EngineResult<bool> {
        let kind = spec.and_then(|s| s.conflict_control);
        if !self.conflict_shadow_war_allowed(actor, card, spec)? {
            return Ok(false);
        }
        if kind == Some(ConflictBehaviorConflictControl::Alien)
            && self
                .reader()
                .effective_influence_rating(faction(&self.state, actor)?)?
                < 10.0
        {
            return Ok(false);
        }
        if kind == Some(ConflictBehaviorConflictControl::Heart) {
            let ambassador = self.ambassador_card(faction(&self.state, actor)?);
            return match ambassador {
                Some(card) => Ok(self.mark_total(card, MarkName::Destiny)? >= 3.0),
                None => Ok(false),
            };
        }
        if kind == Some(ConflictBehaviorConflictControl::Anarchy) {
            return Ok(active_factions(&self.state)
                .any(|seat| seat.seat_id != actor && seat.race == "Non-Aligned"));
        }
        Ok(true)
    }

    // ts: Engine.conflictShadowWarAllowed
    pub(super) fn conflict_shadow_war_allowed(
        &self,
        actor: &str,
        card: &CardInstance,
        spec: Option<&ConflictBehavior>,
    ) -> EngineResult<bool> {
        if spec.is_none_or(|s| s.requires_shadow_war != Some(true)) || self.state.shadow_war {
            return Ok(true);
        }
        let admitted = card
            .shadow_of_shadow_admission
            .as_ref()
            .is_some_and(|grant| {
                grant.actor == actor
                    && grant.generation == card.entry_generation
                    && grant.turn == self.state.turn
            });
        Ok(admitted || !self.copy_entry_shadow_sources(actor, card)?.is_empty())
    }

    // ts: Engine.lateConflictRaces
    pub(crate) fn late_conflict_races(&self, raid: bool, actor: &str) -> EngineResult<Vec<String>> {
        let mut races: Vec<String> = Vec::new();
        for seat in active_factions(&self.state) {
            let race = self.political_race(seat);
            if !races.contains(&race) {
                races.push(race);
            }
        }
        let last_turn = self.state.turn.checked_sub(1);
        let mut out = Vec::new();
        for race in races {
            if self.corporate_race_protection(&race)? {
                continue;
            }
            let legal = if raid {
                let mut any = false;
                for seat in active_factions(&self.state) {
                    if self.political_race(seat) == race && self.tension_toward_seat(actor, &seat.seat_id)? >= 3.0 {
                        any = true;
                        break;
                    }
                }
                any
            } else {
                let mut any = false;
                for conflict in &self.state.conflicts {
                    let initiated_turn = conflict.initiated_turn.or(if matches!(
                        conflict.status,
                        ConflictStateStatus::Declared | ConflictStateStatus::Canceled
                    ) {
                        None
                    } else {
                        conflict.declared_turn
                    });
                    if last_turn.is_some() && initiated_turn == last_turn
                        && conflict.initiated_type.as_deref().unwrap_or(&conflict.r#type) == "military"
                        && self.political_race(faction(&self.state, &conflict.initiator_seat)?) == race
                    {
                        any = true;
                        break;
                    }
                }
                any
            };
            if legal {
                out.push(race);
            }
        }
        Ok(out)
    }

    // ts: Engine.lateConflictTarget
    pub(crate) fn late_conflict_target(
        &self,
        spec: &ConflictBehavior,
        target_id: &str,
    ) -> EngineResult<bool> {
        if spec.late_conflict_kind != Some(crate::model::ConflictBehaviorLateConflictKind::Legitimacy) {
            return Ok(true);
        }
        let Some(target) = self.state.instances.get(target_id) else {
            return Ok(false);
        };
        let Some(race) = self.race(target)? else {
            return Ok(false);
        };
        if !matches!(race.as_str(), "Centauri" | "Human" | "Minbari" | "Narn")
            || self
                .state
                .late_conflict_council_used_races
                .as_ref()
                .is_some_and(|used| used.contains(&race))
        {
            return Ok(false);
        }
        for seat in active_factions(&self.state) {
            if seat.race == race && self.council_voter(seat)? {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.lateConflictAdmission
    pub(crate) fn late_conflict_admission(
        &self,
        actor: &str,
        card: &CardInstance,
        spec: Option<&ConflictBehavior>,
    ) -> EngineResult<bool> {
        let definition = self.def(card)?;
        let reference = definition
            .behavior_refs_by_ruleset
            .get(&self.state.manifest.ruleset_id)
            .map(String::as_str);
        let kind = crate::engine::content::get_behavior(reference)?
            .as_ref()
            .and_then(|b| b.conflict.as_deref())
            .and_then(|c| c.late_conflict_kind);
        if self.late_conflict_sanctioned(actor)
            && spec.is_some_and(|s| {
                s.conflict_type == "military" || s.dual_conflict_type.as_deref() == Some("military")
            })
        {
            return Ok(false);
        }
        match kind {
            None => Ok(true),
            Some(crate::model::ConflictBehaviorLateConflictKind::Mercy) => {
                Ok(self.active_isa_members().iter().any(|member| member == actor)
                    && !self.late_conflict_races(false, actor)?.is_empty())
            }
            Some(crate::model::ConflictBehaviorLateConflictKind::Tyranny)
                if self.state.phase != PhaseName::Conflict
                    || self.state.immediate_declaration.is_some()
                    || self
                        .continuity_sources(ContinuityCardPolicy::IsaPresident, false)?
                        .iter()
                        .all(|source| {
                            self.state
                                .instances
                                .get(source.attached_to.as_deref().unwrap_or(""))
                                .is_none_or(|host| host.controller_seat != actor)
                        }) =>
            {
                Ok(false)
            }
            Some(crate::model::ConflictBehaviorLateConflictKind::Legitimacy)
            | Some(crate::model::ConflictBehaviorLateConflictKind::Sleeper)
            | Some(crate::model::ConflictBehaviorLateConflictKind::Tyranny) => Ok(true),
            Some(crate::model::ConflictBehaviorLateConflictKind::Raid) => {
                Ok(!self.late_conflict_races(true, actor)?.is_empty())
            }
            Some(crate::model::ConflictBehaviorLateConflictKind::Machine) => {
                let behavior = self.behavior(card)?.map(|b| b.id.clone())
                    .ok_or(EngineError::Invariant("a machine conflict behavior"))?;
                self.response_military_allowed(actor, "military", &behavior, None, None, true)
            }
        }
    }

    pub(crate) fn out_sky_declaration_allowed(&self) -> bool {
        self.state.phase == PhaseName::Conflict && self.state.immediate_declaration.is_none()
    }

    // ts: Engine.shadowMarksInPlay
    pub(crate) fn shadow_marks_in_play(&self) -> EngineResult<f64> {
        let mut total = 0.0;
        for card in self.state.instances.values() {
            if self.in_play(card) {
                total += self.mark_total(card, MarkName::Shadow)?;
            }
        }
        Ok(total)
    }

    // ts: Engine.conditionConflictAdmission
    pub(crate) fn condition_conflict_admission(
        &self,
        kind: Option<ConflictBehaviorConditionConflict>,
        actor: &str,
        card: &CardInstance,
        spec: Option<&ConflictBehavior>,
    ) -> EngineResult<bool> {
        Ok(match kind {
            Some(ConflictBehaviorConditionConflict::OutSky) => self.out_sky_declaration_allowed(),
            Some(ConflictBehaviorConditionConflict::Virus) => self.shadow_marks_in_play()? >= 7.0,
            Some(ConflictBehaviorConditionConflict::ForceBack) => {
                self.state.shadow_war || self.conflict_shadow_war_allowed(actor, card, spec)?
            }
            _ => true,
        })
    }

    // ts: Engine.openAggressionAllowed
    pub(crate) fn open_aggression_allowed(&self, actor: &str) -> EngineResult<bool> {
        let own = self.political_race(faction(&self.state, actor)?);
        for seat in active_factions(&self.state) {
            if self.political_race(seat) != own && self.tension_toward_seat(actor, &seat.seat_id)? < 3.0 {
                return Ok(false);
            }
        }
        let mut military = 0.0;
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card) {
                continue;
            }
            let definition = self.def(card)?;
            if definition.primary_type == CardType::Fleet {
                military += self.reader().effective_printed_ability(card, &definition, AbilityName::Military)?;
            }
        }
        Ok(military >= 15.0)
    }

    // ts: Engine.conversionInitiators
    pub(crate) fn conversion_initiators(&self, actor: &str, name: &str) -> EngineResult<Vec<String>> {
        let mut found = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if self.def(card)?.primary_type == CardType::Character
                && self.in_play(card)
                && !card.rotated
                && !card.neutralized
                && card.neutralized_at_turn != Some(self.state.turn)
                && self.can_rotate_card_for_cost(card)?
                && self.has_character_trait(Some(card), &*self.def(card)?, name)?
            {
                found.push(card.id.clone());
            }
        }
        Ok(found)
    }

    // ts: Engine.civicTargetOptions, counting the single-race choices
    fn civic_single_endpoints(
        &self,
        actor: &str,
        behavior_id: &str,
        narn_or_centauri: bool,
    ) -> EngineResult<usize> {
        let kind = DeclaredKind { conflict_type: "diplomacy", behavior_id };
        let gate: ConflictBehaviorTargetFaction =
            literal(serde_json::json!({"otherFaction":false,"raceWide":true}))?;
        let mut endpoints = std::collections::BTreeMap::new();
        for seat in active_factions(&self.state) {
            let accepted = self.faction_conflict_target_legal(actor, seat, &gate, &kind)?;
            let entry = endpoints
                .entry(self.political_race(seat))
                .or_insert_with(|| (true, seat.race.clone()));
            entry.0 &= accepted;
        }
        Ok(endpoints
            .values()
            .filter(|(accepted, race)| {
                *accepted && (!narn_or_centauri || race == "Narn" || race == "Centauri")
            })
            .count())
    }

    // ts: Engine.conversionDeclarationAllowed
    /// Motive payments, civic targets, plague species, open aggression, recurring and time jump
    /// admissions are not translated.
    pub(crate) fn conversion_declaration_allowed(
        &self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        let behavior = self.behavior(card)?;
        let spec = behavior.as_ref().and_then(|b| b.conflict.as_deref());
        if !self.control_conflict_admission(actor, card, spec)? {
            return Ok(false);
        }
        if self.late_conflict_sanctioned(actor)
            && spec.is_some_and(|s| s.conflict_type == "military")
        {
            return Ok(false);
        }
        if !self.late_conflict_admission(actor, card, spec)? {
            return Ok(false);
        }
        let seat = faction(&self.state, actor)?;
        if self.continuity_kind(card)? == Some(ContinuityCardPolicy::WarCrimes)
            && seat.race != "Non-Aligned"
        {
            return Ok(false);
        }
        if let (Some(behavior), Some(spec)) = (behavior.as_ref(), spec)
            && !self.response_military_allowed(
                actor,
                &spec.conflict_type,
                &behavior.id,
                None,
                None,
                false,
            )?
        {
            return Ok(false);
        }
        if self.response_kind(Some(card))? == Some(ResponseCardPolicy::Prohibited) {
            let members = self.active_isa_members();
            if !self.state.isa.exists
                || !self.state.isa.members.iter().any(|m| m == actor)
                || self.state.isa.members.len() < 3
                || members.is_empty()
            {
                return Ok(false);
            }
        }
        if let Some(settlement) = spec.and_then(|s| s.settlement) {
            let count = active_factions(&self.state).count();
            if settlement == ConflictBehaviorSettlement::Partnership && count < 3
                || settlement == ConflictBehaviorSettlement::Trust && count < 2
            {
                return Ok(false);
            }
        }
        if spec.is_some_and(|s| s.continuity_policy == Some(ContinuityCardPolicy::ContestPresident))
            && !self.active_isa_members().iter().any(|m| m == actor)
        {
            return Ok(false);
        }
        let Some(spec) = spec else {
            return Ok(false);
        };
        if !self.condition_conflict_admission(spec.condition_conflict, actor, card, Some(spec))? {
            return Ok(false);
        }
        let definition = self.def(card)?;
        let initiation = spec.initiation_cost.map_or(0.0, |cost| cost.0);
        if self.payment_spendable(seat)?
            < initiation + self.shadow_card_surcharge(seat, &definition)?
        {
            return Ok(false);
        }
        if let Some(council) = spec.council_policy {
            let admitted = match council {
                EffectOpObject70Kind::Allies | EffectOpObject70Kind::Expelled => {
                    self.active_isa_members().iter().any(|m| m == actor)
                }
                EffectOpObject70Kind::League => {
                    !active_factions(&self.state).any(|f| f.race == "Non-Aligned")
                }
                EffectOpObject70Kind::Plague => !self.plague_species()?.is_empty(),
            };
            if !admitted {
                return Ok(false);
            }
        }
        if let Some(required) = spec.require_controlled_characters.as_ref() {
            let mut found = 0usize;
            for character in controlled(&self.state.instances, actor) {
                let definition = self.def(character)?;
                if self.in_play(character)
                    && definition.primary_type == CardType::Character
                    && self.has_character_trait(Some(character), &definition, &required.r#trait)?
                {
                    found += 1;
                }
            }
            if (found as f64) < required.minimum.0 {
                return Ok(false);
            }
        }
        if let Some(name) = spec
            .forbid_converted_name_in_play
            .as_deref()
            .filter(|n| !n.is_empty())
        {
            for other in self.state.instances.values() {
                if self.in_play(other)
                    && other.converted_card_type.is_some()
                    && self.def(other)?.name == name
                {
                    return Ok(false);
                }
            }
        }
        // The conditions below could still refuse the card, and are not translated.
        let motive_paid = card
            .effect_counters
            .as_ref()
            .and_then(|counters| counters.get("motive-paid"))
            .is_some_and(|turn| *turn == self.state.turn);
        if spec.search_outcome == Some(crate::model::ConflictBehaviorSearchOutcome::Motives)
            && !motive_paid
            && self.motive_payments(actor)?.is_empty()
        {
            return Ok(false);
        }
        use crate::model::ConflictBehaviorCivicOutcome::{Agitation, Euphrates, Genocide};
        match spec.civic_outcome {
            Some(Agitation) if self.agitation_targets(actor)?.is_empty() => return Ok(false),
            Some(Euphrates) if self.civic_single_endpoints(actor, "conflict.euphrates-treaty", true)? == 0 => {
                return Ok(false);
            }
            Some(Genocide) if self.civic_single_endpoints(actor, "conflict.proof-of-genocide", false)? == 0 => {
                return Ok(false);
            }
            _ => {}
        }
        if spec.conflict_policy
            == Some(crate::model::ConflictBehaviorConflictPolicy::OpenAggression)
            && !self.open_aggression_allowed(actor)?
        {
            return Ok(false);
        }
        if let Some(name) = spec.rotate_character_to_initiate.as_deref().filter(|t| !t.is_empty())
            && card.effect_counters.as_ref().and_then(|c| c.get("initiation-rotation-paid"))
                != Some(&self.state.turn)
            && self.conversion_initiators(actor, name)?.is_empty()
        {
            return Ok(false);
        }
        if let Some(kind) = spec.recurring_kind.filter(|kind| {
            matches!(
                kind,
                ConflictStateRecurringKind::Cloud | ConflictStateRecurringKind::Killer
            )
        }) && (!self.conflict_shadow_war_allowed(actor, card, Some(spec))?
            || self.recurring_location_targets(actor, kind)?.is_empty())
        {
            return Ok(false);
        }
        if spec.time_jump == Some(true) && self.time_jump_candidates(actor)?.is_empty() {
            return Ok(false);
        }
        Ok(true)
    }

    // ts: Engine.agendaRoundConflictBudgetAllowed
    /// The agenda-round fee, pending declarations and the card's initiation costs must fit both
    /// ordinary and total spendable influence.
    pub(crate) fn agenda_round_conflict_budget_allowed(
        &self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        let seat = faction(&self.state, actor)?;
        let fee = self.agenda_round_fee(actor)?;
        let immediate = self.state.immediate_declaration.is_some()
            || self.context.agenda_round_immediate_quote;
        let mut pending = 0.0;
        for conflict in self
            .state
            .conflicts
            .iter()
            .filter(|c| c.initiator_seat == actor && c.status == ConflictStateStatus::Declared)
        {
            let revealed_later = conflict
                .card_instance_id
                .as_deref()
                .filter(|id| !id.is_empty() && conflict.agenda_round_separate_reveal != Some(false))
                .and_then(|id| self.state.instances.get(id));
            if revealed_later.is_some_and(|c| c.face_down && !self.recurring_free_reveal(c)) {
                pending += fee;
            }
            if conflict.initiation_text_cost_paid != Some(true) {
                let behavior = crate::engine::content::get_behavior(Some(&conflict.behavior_id))?;
                pending += behavior
                    .as_ref()
                    .and_then(|b| b.conflict.as_deref())
                    .and_then(|c| c.initiation_cost)
                    .map_or(0.0, |cost| cost.0);
            }
        }
        let behavior = self.behavior(card)?;
        let spec = behavior.as_ref().and_then(|b| b.conflict.as_deref());
        let densha = spec
            .and_then(|s| s.require_reveal_hand_bold_trait.as_deref())
            .is_some_and(|t| !t.is_empty());
        let initiation = spec
            .and_then(|s| s.initiation_cost)
            .map_or(0.0, |cost| cost.0);
        let ordinary_required = pending
            + fee * (f64::from(u8::from(!immediate)) + f64::from(u8::from(densha)))
            + initiation;
        let definition = self.def(card)?;
        let surcharge = self.shadow_card_surcharge(seat, &definition)?
            - self.mark_required_play_discount(seat, &definition)?;
        let discard = card.zone == ZoneName::Discard && !self.time_jump_granted(actor, card);
        let entry = self.aid_entry_fee(actor, &definition, None)?
            + fee
            + crate::model::js::max(0.0, surcharge)
            + if discard { 5.0 } else { 0.0 };
        let total = self.payment_spendable(seat)?;
        let mut unquoted = seat.clone();
        unquoted.reaction_budget_quote = None;
        let ordinary = self.payment_spendable(&unquoted)?;
        Ok(ordinary >= ordinary_required && total >= ordinary_required + entry)
    }

    // ts: Engine.isaTradeAdmission
    pub(super) fn isa_trade_admission(&self) -> EngineResult<bool> {
        let members = self.active_isa_members();
        for relation in &self.state.relations {
            if self.reader().active_free_trade(relation)?
                && relation.parties.len() == 2
                && relation.parties.iter().all(|seat| members.contains(seat))
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.cardConflictOfferLegal
    pub(crate) fn card_conflict_offer_legal(
        &self,
        seat_id: &str,
        card: &CardInstance,
        extra: bool,
        open: bool,
    ) -> EngineResult<bool> {
        self.with_reaction_budget_read(seat_id, card, |engine| {
            engine.card_conflict_offer_legal_with_budget_quote(seat_id, card, extra, open)
        })
    }

    // ts: Engine.multilateralCandidates
    pub(crate) fn multilateral_candidates(&self, actor: &str) -> EngineResult<Vec<String>> {
        let gate: ConflictBehaviorTargetFaction = literal(serde_json::json!({"otherFaction":true}))?;
        let kind = DeclaredKind { conflict_type: "diplomacy", behavior_id: "conflict.let-them-fight" };
        let mut seats = Vec::new();
        for seat in active_factions(&self.state) {
            if seat.seat_id != actor && self.faction_conflict_target_legal(actor, seat, &gate, &kind)? {
                seats.push(seat.seat_id.clone());
            }
        }
        Ok(seats)
    }

    // ts: Engine.conflictTargetPromptHasOptions (R1 p. 25 Legal Targets)
    fn conflict_target_prompt_has_options(
        &self,
        actor: &str,
        card: &CardInstance,
        spec: &ConflictBehavior,
        copies: bool,
    ) -> EngineResult<bool> {
        use crate::model::{
            ConflictBehaviorConditionConflict, ConflictBehaviorConference,
            ConflictBehaviorConflictControl, ConflictBehaviorLateConflictKind,
            ConflictBehaviorMultilateralOutcome, ContinuityCardPolicy,
        };
        // The branches declareConflict takes before a target prompt.
        if spec.require_reveal_hand_bold_trait.as_deref().is_some_and(|wanted| !wanted.is_empty())
            || spec.multilateral_outcome == Some(ConflictBehaviorMultilateralOutcome::Fight)
            || spec.conflict_control == Some(ConflictBehaviorConflictControl::Heart)
            || spec.condition_conflict == Some(ConflictBehaviorConditionConflict::ForceBack)
            || spec.pair_target.is_some()
            || matches!(
                spec.late_conflict_kind,
                Some(ConflictBehaviorLateConflictKind::Mercy | ConflictBehaviorLateConflictKind::Raid)
            )
            || spec.time_jump == Some(true)
        {
            return Ok(true);
        }
        if let Some(gate) = &spec.target_fleet {
            return Ok(!self.fleet_conflict_targets(actor, gate)?.is_empty());
        }
        if spec.conference == Some(ConflictBehaviorConference::Bluff) {
            return Ok(true);
        }
        if let Some(gate) = &spec.target_location {
            return Ok(!self.location_conflict_targets(actor, &spec.conflict_type, gate)?.is_empty());
        }
        if spec.target_character.is_some() {
            return Ok(!self.character_conflict_targets(actor, spec)?.is_empty());
        }
        if spec.continuity_policy == Some(ContinuityCardPolicy::Defuse)
            || spec.target_conflict_income == Some(true)
            || spec.choose_participation_abilities == Some(true)
        {
            return Ok(true);
        }
        if let Some(gate) = &spec.target_agenda {
            return Ok(!self
                .agenda_conflict_targets(actor, Some(&card.id), spec, gate, copies)?
                .is_empty());
        }
        Ok(true)
    }

    // ts: Engine.cardConflictOfferLegalWithBudgetQuote
    fn card_conflict_offer_legal_with_budget_quote(
        &self,
        seat_id: &str,
        card: &CardInstance,
        extra: bool,
        open: bool,
    ) -> EngineResult<bool> {
        let behavior = self.behavior(card)?;
        // Every check before the last only returns `false`, and the last requires a conflict.
        let Some((behavior_id, spec)) = behavior
            .as_ref()
            .and_then(|b| b.conflict.as_deref().map(|c| (b.id.as_str(), c)))
        else {
            return Ok(false);
        };
        let seat = faction(&self.state, seat_id)?;
        if spec.faction_service == Some(ConflictBehaviorFactionService::Starfire)
            && seat.race != "Minbari"
        {
            return Ok(false);
        }
        if spec.faction_service == Some(ConflictBehaviorFactionService::Favor)
            && active_factions(&self.state)
                .filter(|f| f.seat_id != seat_id)
                .count()
                < 2
        {
            return Ok(false);
        }
        if seat.conflict_declared && !extra && !open && !self.muddy_declaration(seat_id, Some(card))
        {
            return Ok(false);
        }
        if spec.conference == Some(ConflictBehaviorConference::Bluff)
            && self.bluff_targets(seat_id)?.is_empty()
        {
            return Ok(false);
        }
        if !self.first_action_conflict_allowed(seat_id, behavior_id, spec)? {
            return Ok(false);
        }
        if !self.identity_allows(&*self.def(card)?, Some(seat_id))?
            || !self.active_turn_rules(TurnRuleKind::NoConflicts).is_empty()
        {
            return Ok(false);
        }
        if !self.agenda_round_conflict_budget_allowed(seat_id, card)? {
            return Ok(false);
        }
        if !self.conversion_declaration_allowed(seat_id, card)? {
            return Ok(false);
        }
        if spec.death_of_kosh == Some(true) && !self.death_kosh_marks(seat_id)? {
            return Ok(false);
        }
        if let Some(need) = spec.require_faction_marks.as_ref()
            && !self.entry_mark_requirement_met(seat_id, need, None)?
        {
            return Ok(false);
        }
        if let Some(forbidden) = spec.forbid_own_faction_marks.as_ref()
            && self.faction_mark_total(seat, forbidden.mark)? > 0.0
        {
            return Ok(false);
        }
        if spec.validate_target_entries == Some(true)
            && (spec.target_character.is_some()
                || spec.target_fleet.is_some()
                || spec.target_faction.is_some()
                || spec.targeted_resolution
                    == Some(crate::model::ConflictBehaviorTargetedResolution::TrialFire))
        {
            let targets: Vec<String> = if spec.target_faction.is_some() {
                active_factions(&self.state)
                    .map(|seat| seat.seat_id.clone())
                    .collect()
            } else {
                self.state.instances.keys().cloned().collect()
            };
            let mut found = false;
            for target in targets {
                if self.reviewed_conflict_target_legal(seat_id, spec, &target)? {
                    found = true;
                    break;
                }
            }
            if !found {
                return Ok(false);
            }
        }
        let copies = behavior.as_ref().is_some_and(|b| {
            b.copy_entry_kind == Some(crate::model::BehaviorCopyEntryKind::Agenda)
        });
        if let Some(wanted) = spec.require_controlled_trait.as_deref().filter(|t| !t.is_empty())
            && !self.controls_bold_trait(seat_id, wanted)?
        {
            return Ok(false);
        }
        if !self.conflict_target_prompt_has_options(seat_id, card, spec, copies)? {
            return Ok(false);
        }
        if spec.multilateral_outcome
            == Some(crate::model::ConflictBehaviorMultilateralOutcome::Fight)
        {
            // ts: Engine.multilateralTargetSetLegal, over pairs of candidates
            let seats = self.multilateral_candidates(seat_id)?;
            let reader = self.reader();
            let mut paired = false;
            for (index, first) in seats.iter().enumerate() {
                let first = faction(&self.state, first)?;
                for second in seats.iter().skip(index + 1) {
                    let second = faction(&self.state, second)?;
                    paired = paired
                        || (reader.faction_tension(first, second) >= 4.0
                            && reader.faction_tension(second, first) >= 4.0);
                }
            }
            if !paired {
                return Ok(false);
            }
        }
        if spec.pair_target.is_some() && self.faction_pair_choices(seat_id, spec)?.is_empty() {
            return Ok(false);
        }
        if spec.require_free_trade_between_isa_members == Some(true)
            && !self.isa_trade_admission()?
        {
            return Ok(false);
        }
        if !self.isa_declaration_allowed(seat_id, &spec.conflict_type, behavior_id, None, None)? {
            return Ok(false);
        }
        if let Some(gate) = spec.target_faction.as_ref() {
            let partial = DeclaredKind {
                conflict_type: &spec.conflict_type,
                behavior_id,
            };
            let mut found = false;
            for other in active_factions(&self.state) {
                if self.faction_conflict_target_legal(seat_id, other, gate, &partial)? {
                    found = true;
                    break;
                }
            }
            if !found {
                return Ok(false);
            }
        }
        if spec.target_asset_types.is_some() {
            let mut found = false;
            for other in self.state.instances.values() {
                if self.conflict_asset_legal(seat_id, other, behavior_id, Some(spec))? {
                    found = true;
                    break;
                }
            }
            if !found {
                return Ok(false);
            }
        }
        if behavior
            .as_ref()
            .is_some_and(|b| b.copy_entry_kind == Some(crate::model::BehaviorCopyEntryKind::Agenda))
        {
            let mut found = false;
            for agenda in self.state.instances.values() {
                if agenda.zone == ZoneName::Agenda
                    && !agenda.face_down
                    && self.copy_agenda_allowed(seat_id, &*self.def(agenda)?, Some(card))?
                {
                    found = true;
                    break;
                }
            }
            return Ok(found);
        }
        Ok(true)
    }

    /// Whether the agenda-round Seizing Advantage lets the seat declare this card.
    // ts: Engine.agendaRoundConflictAvailable
    pub(crate) fn agenda_round_conflict_available(
        &self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        Ok(self.unexpected_hand_permission(actor, card)?
            || self.time_jump_granted(actor, card)
            || (card.zone == ZoneName::Hand && self.zone_seat(card) == actor)
            || (card.zone == ZoneName::Discard
                && self.zone_seat(card) != actor
                && self.def(card)?.primary_type == CardType::Conflict
                && !self
                    .agenda_round_sources(AgendaBehaviorAgendaRoundPolicy::Seizing, Some(actor))?
                    .is_empty()))
    }

    // ts: Engine.unexpectedHandPermission
    pub(crate) fn unexpected_hand_permission(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        let Some(permission) = self.state.unexpected_declaration.as_ref() else {
            return Ok(false);
        };
        Ok(self.state.phase == PhaseName::Conflict
            && permission.turn == self.state.turn
            && permission.actor == actor
            && permission.owner == card.owner_seat
            && permission.card_id == card.id
            && permission.generation == card.entry_generation
            && permission.key == card.secret_key
            && card.zone == ZoneName::Hand
            && self.def(card)?.primary_type == CardType::Conflict)
    }
}
