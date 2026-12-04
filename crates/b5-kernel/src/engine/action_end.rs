//! The end of the Action Round (gameplay spine, milestone 2): `endAction`, a Resolution round
//! up to the conflict queue and the start of the Draw round up to the first discard prompt. Card-specific
//! steps are guarded as elsewhere in the spine: each is refused whenever a card or a queued entry
//! that could make TypeScript act is present.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal},
};
use crate::model::{
    Behavior, CardInstance, ContinuityCardPolicy, DrawRoundStart, FreeDrawForfeits,
    JsNumber, JsRecord, OngoingCardPolicy, PhaseName, TurnRuleKind, ZoneName,
};
use serde_json::json;

fn unsupported<T>(path: &'static str) -> EngineResult<T> {
    Err(EngineError::Unsupported(path))
}

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition { unsupported(path) } else { Ok(()) }
}

/// Whether a model enum serializes to `text`.
fn named(value: impl serde::Serialize, text: &str) -> bool {
    serde_json::to_value(value).is_ok_and(|value| value == text)
}

impl Engine {
    /// Refuse when an in-play card's behavior satisfies `test`.
    fn refuse_in_play(
        &self,
        path: &'static str,
        test: impl Fn(&CardInstance, &Behavior) -> bool,
    ) -> EngineResult<()> {
        for card in self.state.instances.values() {
            if self.in_play(card)
                && self
                    .behavior(card)?
                    .is_some_and(|behavior| test(card, &behavior))
            {
                return unsupported(path);
            }
        }
        Ok(())
    }

    // ts: Engine.endAction
    pub(crate) fn end_action(&mut self) -> EngineResult<()> {
        self.round_end_healing_guards()?;
        self.collective_organelle_heal()?;
        let (winner, tie) = self.highest_bid()?;
        if tie {
            self.state.mercenary_tie = true;
            self.log(
                "public",
                "Mercenary bids tied. D06 leaves the mercenary unused.",
                None,
            )?;
        } else if winner.is_some() {
            return unsupported("endAction: a mercenary action");
        }
        self.begin_resolution()
    }

    // ts: Engine.afterMercenary
    pub(crate) fn after_mercenary(&mut self) -> EngineResult<()> {
        if self.state.pending.is_some() || !self.state.response_queue.is_empty() {
            return Ok(());
        }
        self.prompt_ngrath_guard()?;
        self.begin_resolution()
    }

    /// `promptNGrath`: only an N'Grath service in play prompts.
    fn prompt_ngrath_guard(&self) -> EngineResult<()> {
        self.refuse_in_play("promptNGrath", |_, behavior| {
            behavior
                .character
                .as_ref()
                .is_some_and(|character| named(character.recovery_service, "n-grath"))
        })
    }

    /// `settleOngoingDuties`, `collectiveHeal` and `promptNGrath`.
    fn round_end_healing_guards(&self) -> EngineResult<()> {
        let turn = self.state.turn;
        guard(
            self.state
                .ongoing_duties
                .iter()
                .flatten()
                .any(|rule| rule.turn == turn && rule.done != Some(true)),
            "settleOngoingDuties",
        )?;
        for seat in &self.state.factions {
            let mut others = super::helpers::controlled(&self.state.instances, &seat.seat_id)
                .filter(|card| {
                    card.zone == ZoneName::InnerCircle
                        && seat.ambassador_instance_id.as_deref() != Some(card.id.as_str())
                })
                .peekable();
            guard(
                others.peek().is_some()
                    && others.all(|card| seat.heal_rotations.contains(&card.id)),
                "collectiveHeal: an ambassador to heal",
            )?;
        }
        self.prompt_ngrath_guard()
    }

    // ts: Engine.collectiveHeal, the Organelle Transfer grant.
    fn collective_organelle_heal(&mut self) -> EngineResult<()> {
        let grants = self.state.organelle_healing.clone().unwrap_or_default();
        for grant in grants {
            if grant.turn != self.state.turn || !named(grant.mode, "ambassador") {
                continue;
            }
            let Some(card) = self.state.instances.get(&grant.id).filter(|card| {
                card.zone == ZoneName::InnerCircle && card.entry_generation == grant.generation
            }) else {
                continue;
            };
            let seat = faction(&self.state, &card.controller_seat)?;
            let all_others_healed = {
                let mut others = super::helpers::controlled(&self.state.instances, &seat.seat_id)
                    .filter(|other| other.zone == ZoneName::InnerCircle && other.id != grant.id)
                    .peekable();
                others.peek().is_some() && others.all(|other| seat.heal_rotations.contains(&other.id))
            };
            if !all_others_healed {
                continue;
            }
            let floor = self.normal_damage_floor(card)?;
            let amount = (card.normal_damage as f64 - floor).max(0.0) + card.severe_damage as f64;
            let cost = self.healing_influence_cost(card, amount)?;
            if self.payment_spendable(seat)? < cost {
                continue;
            }
            let actor = self.character_action_seat(card)?.to_owned();
            if cost != 0.0
                && let Some(error) = self.pay_influence(&actor, cost)?
            {
                return Err(EngineError::Rejected(error));
            }
            let floor = super::helpers::safe_integer(
                self.normal_damage_floor(self.instance(&grant.id)?)?, "a normal damage floor",
            )?;
            let card = self.instance_mut(&grant.id)?;
            card.normal_damage = floor;
            card.severe_damage = 0;
            card.neutralized = false;
            card.face_down = false;
        }
        Ok(())
    }

    // ts: Engine.highestBid
    /// The seat with the single highest mercenary bid, and whether the top bid is tied.
    pub(crate) fn highest_bid(&self) -> EngineResult<(Option<String>, bool)> {
        let mut best = 0;
        let mut winner: Option<&str> = None;
        let mut tie = false;
        for seat in &self.state.factions {
            for (id, amount) in seat.mercenary_bids.iter() {
                let card = self
                    .state
                    .instances
                    .get(id)
                    .ok_or(EngineError::Unsupported("highestBid: a missing card"))?;
                let excluded = self.behavior(card)?.is_some_and(|behavior| {
                    behavior
                        .character
                        .as_ref()
                        .is_some_and(|character| named(character.recovery_service, "n-grath"))
                }) || self.ongoing_kind(card)? == Some(OngoingCardPolicy::Lobbyists);
                if excluded {
                    continue;
                }
                if *amount > best {
                    best = *amount;
                    winner = Some(&seat.seat_id);
                    tie = false;
                } else if *amount == best && *amount > 0 && winner != Some(seat.seat_id.as_str()) {
                    tie = true;
                }
            }
        }
        Ok((winner.filter(|_| !tie).map(str::to_owned), tie))
    }

    // ts: Engine.beginResolution
    pub(crate) fn begin_resolution(&mut self) -> EngineResult<()> {
        guard(
            self.state.phase == PhaseName::Action
                && !self.active_turn_rules(TurnRuleKind::FinalAction).is_empty(),
            "promptRoundFinalAction",
        )?;
        self.monitored_closing_action()?;
        self.state.phase = PhaseName::Resolution;
        let turn = self.state.turn;
        if self.state.mobilization_resolution_turn != Some(turn) {
            self.state.mobilization_resolution_turn = Some(turn);
            for card in self.state.instances.values() {
                guard(
                    card.face_down
                        && self.in_play(card)
                        && self.continuity_kind(card)? == Some(ContinuityCardPolicy::Mistaken),
                    "beginResolution: a Mistaken Identity contingency",
                )?;
            }
        }
        guard(
            !self
                .continuity_sources(ContinuityCardPolicy::Shadowwatch, false)?
                .is_empty(),
            "beginResolution: Shadow watch",
        )?;
        for card in self.state.instances.values() {
            guard(
                self.in_play(card)
                    && self.ongoing_kind(card)? == Some(OngoingCardPolicy::Lobbyists),
                "promptLobbyists",
            )?;
        }
        guard(
            self.state.favor_obligations.iter().flatten().any(|grant| {
                !crate::model::js::truthy_str(grant.conflict_id.as_deref())
            }),
            "bindFavorObligations",
        )?;
        guard(
            !self
                .active_turn_rules(TurnRuleKind::LiquidationResolution)
                .is_empty(),
            "settleLiquidationGains",
        )?;
        self.apply_intervention_policies()?;
        self.refuse_in_play("reconcileResolutionPsiDeparture", |_, behavior| {
            behavior
                .character
                .as_ref()
                .is_some_and(|c| c.resolution_discard_at_resting_psi.is_some())
        })?;
        "order".clone_into(&mut self.state.substep);
        self.queue_conflicts()
    }

    fn apply_intervention_policies(&mut self) -> EngineResult<()> {
        let policies: Vec<_> = self.entry_policies(crate::model::ConflictEntryPoliciesKind::Intervention)
            .into_iter().filter(|policy| policy.done != Some(true)).cloned().collect();
        let turn = self.state.turn;
        for policy in policies {
            let effect = self.state.conflict_entry_policies.iter_mut().flatten()
                .find(|effect| effect.id == policy.id)
                .ok_or(EngineError::Invariant("an intervention policy disappeared"))?;
            effect.done = Some(true);
            let mut seats = Vec::new();
            for conflict in &self.state.conflicts {
                if !conflict.war || conflict.initiated_turn != Some(turn) {
                    continue;
                }
                let candidates = conflict.historical_participant_seats.as_ref()
                    .map(|seats| seats.iter().map(String::as_str).collect::<Vec<_>>())
                    .unwrap_or_else(|| conflict.commitments.iter().map(|entry| entry.seat_id.as_str()).collect());
                for seat in candidates {
                    if seat != conflict.initiator_seat && !self.conflict_targets_controller(conflict, seat)?
                        && !seats.iter().any(|entry| entry == seat)
                    {
                        seats.push(seat.to_owned());
                    }
                }
            }
            if seats.is_empty() {
                continue;
            }
            guard(!self.state.instances.contains_key(&policy.source.id), "applyInterventionPolicies: detached source")?;
            self.record_conflict_entry_policy_effects(&policy.id, |engine| {
                let op = literal(json!({"op":"adjustUnrest","amount":1,"record":true}))?;
                for seat in seats {
                    engine.apply_ops(&policy.actor, &policy.source.id, std::slice::from_ref(&op), &[format!("seat:{seat}")])?;
                }
                Ok(())
            })?;
        }
        Ok(())
    }

    // ts: Engine.beginDraw
    fn settle_ordinary_armistices(&mut self, turn: i64) -> EngineResult<()> {
        let due: Vec<_> = self.state.deferred_political_rules.iter().flatten()
            .filter(|rule| rule.kind == crate::model::DeferredPoliticalRulesKind::Armistice
                && rule.settled != Some(true) && rule.turn <= turn)
            .cloned().collect();
        if due.is_empty() {
            return Ok(());
        }
        // Keep the schedule settlement intact if a due effect needs civil-war handling.
        let mut next = self.clone();
        for effect in due {
            let record = next.state.event_plays.iter().position(|play| {
                Some(play.id.as_str()) == effect.event_play_id.as_deref()
            });
            if let Some(rule) = next.state.deferred_political_rules.iter_mut().flatten()
                .find(|rule| rule.id == effect.id)
            {
                rule.settled = Some(true);
            }
            if record.and_then(|index| next.state.event_plays.get(index)).is_some_and(|play| play.reversed) {
                continue;
            }
            let start = next.state.operations.len();
            let previous = std::mem::replace(&mut next.context.recording_event_effects, true);
            next.end_armistice_wars(&effect.actor)?;
            next.context.recording_event_effects = previous;
            if let Some(index) = record {
                let play = next.state.event_plays.get_mut(index)
                    .ok_or(EngineError::Invariant("an Armistice event record disappeared"))?;
                play.operation_ids.extend(
                    next.state.operations.iter().skip(start).map(|operation| operation.id.clone())
                );
            }
        }
        *self = next;
        Ok(())
    }

    fn end_armistice_wars(&mut self, actor: &str) -> EngineResult<()> {
        for relation in self.state.relations.clone() {
            let [first, second] = relation.parties.as_slice() else { continue };
            if relation.kind != "war" || !self.state.relations.iter().any(|live| live.id == relation.id)
                || !self.war_end_target_allowed(actor, [first, second])?
                || self.tension_toward_seat(first, second)? >= 4.0
                || self.tension_toward_seat(second, first)? >= 4.0
            {
                continue;
            }
            self.end_diplomatic_war(actor, [first, second])?;
        }
        Ok(())
    }

    pub(super) fn end_diplomatic_war(&mut self, actor: &str, [first, second]: [&str; 2]) -> EngineResult<()> {
        let race = faction(&self.state, first)?.race.clone();
        if race == faction(&self.state, second)?.race && self.state.civil_war_races.contains(&race) {
            return self.end_armistice_civil_war(actor, &race);
        }
        for removed in self.state.relations.clone() {
            if removed.kind == "war" && self.relation_matches_pair(&removed, [first, second])?
                && self.state.relations.iter().any(|live| live.id == removed.id)
            {
                let seat = removed.parties.first()
                    .ok_or(EngineError::Invariant("a settled war has no party"))?;
                self.state.relations.retain(|live| live.id != removed.id);
                self.record_benefit(json!({
                    "kind": "relationRemoval", "seatId": seat,
                    "amount": 1, "removedRelation": removed,
                }))?;
            }
        }
        Ok(())
    }

    fn end_armistice_civil_war(&mut self, actor: &str, race: &str) -> EngineResult<()> {
        let relations = self.state.relations.clone();
        let tensions = self.state.tensions.clone();
        let unrest: Vec<_> = self.state.factions.iter().map(|seat| (seat.seat_id.clone(), seat.unrest)).collect();
        let members: Vec<_> = active_factions(&self.state).filter(|seat| seat.race == race)
            .map(|seat| (seat.seat_id.clone(), seat.faction_id.clone())).collect();
        if self.state.relations.iter().any(|relation| relation.kind == "war") {
            self.state.war_observed_turn = Some(self.state.turn);
        }
        self.state.relations.retain(|relation| {
            relation.kind != "war" || !relation.parties.iter().all(|id| members.iter().any(|(seat, _)| seat == id))
        });
        for (seat, _) in &members {
            let proposed = faction(&self.state, seat)?.unrest - 1;
            self.set_unrest(seat, proposed as f64, "", seat)?;
        }
        if !members.is_empty() {
            let mut other_races = Vec::new();
            for seat in active_factions(&self.state).filter(|seat| seat.race != race) {
                let other = self.political_race(seat);
                if !other_races.contains(&other) {
                    other_races.push(other);
                }
            }
            let count = super::helpers::length_i64(members.len(), "civil-war members")? as f64;
            for other in other_races {
                for outbound in [true, false] {
                    let key_for = |party: &str| {
                        if outbound { super::sponsor_costs::tension_key(party, &other) }
                        else { super::sponsor_costs::tension_key(&other, party) }
                    };
                    let key = key_for(race);
                    let fallback = self.state.tensions.get(&key).copied().unwrap_or(2);
                    let sum: f64 = members.iter().map(|(_, party)| {
                        self.state.tensions.get(&key_for(party)).copied().unwrap_or(fallback) as f64
                    }).sum();
                    self.set_tension(&key, (sum / count).ceil(), None)?;
                }
            }
        }
        self.state.civil_war_races.retain(|entry| entry != race);
        self.log("public", &format!("{race} civil war ends."), None)?;
        for removed in relations {
            if !self.state.relations.iter().any(|live| live.id == removed.id) {
                let seat = removed.parties.first()
                    .ok_or(EngineError::Invariant("a civil war relation has no party"))?;
                self.record_benefit(json!({
                    "kind": "relationRemoval", "seatId": seat, "amount": 1, "removedRelation": removed,
                }))?;
            }
        }
        for (seat, before) in unrest {
            let delta = faction(&self.state, &seat)?.unrest - before;
            let start = self.state.change_log.len();
            self.record_unrest_change(&seat, delta)?;
            self.record_armistice_directed_receipts(&seat, start)?;
        }
        let changes: Vec<_> = self.state.tensions.iter().filter_map(|(key, value)| {
            let delta = value - tensions.get(key).copied().unwrap_or(2);
            (delta != 0).then(|| (key.clone(), delta))
        }).collect();
        for (key, delta) in changes {
            let start = self.state.change_log.len();
            self.record_tension_change(&key, delta as f64)?;
            self.record_armistice_directed_receipts(actor, start)?;
        }
        self.record_benefit(json!({
            "kind": "civilWarEnd", "seatId": actor, "amount": 1, "ruleEffectId": race,
        }))
    }

    fn record_armistice_directed_receipts(&mut self, seat: &str, start: usize) -> EngineResult<()> {
        let changes: Vec<_> = self.state.change_log.iter().skip(start)
            .map(|change| (change.id.clone(), change.amount)).collect();
        for (id, amount) in changes {
            self.record_benefit(json!({
                "kind": "directedChange", "seatId": seat, "amount": amount, "ruleEffectId": id,
            }))?;
        }
        Ok(())
    }

    pub(crate) fn begin_draw(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        if self.state.phase == PhaseName::Resolution
            && self.state.resolution_search_turn != Some(turn)
        {
            self.state.resolution_search_turn = Some(turn);
            self.refuse_in_play("beginDraw: retained aftermath searches", |_, behavior| {
                behavior
                    .character
                    .as_ref()
                    .is_some_and(|c| c.search_retained_aftermath_copies == Some(true))
            })?;
            guard(
                self.state
                    .character_searches
                    .as_ref()
                    .is_some_and(|searches| !searches.is_empty()),
                "beginDraw: character searches",
            )?;
        }
        self.settle_ordinary_armistices(turn)?;
        let seats: Vec<String> = active_factions(&self.state)
            .map(|seat| seat.seat_id.clone())
            .collect();
        let mut hand_sizes = JsRecord::new();
        for seat in seats {
            let count = super::helpers::length_i64(self.hand(&seat)?.len(), "a hand size")?;
            hand_sizes.insert(seat, count)?;
        }
        self.state.draw_round_start = Some(DrawRoundStart { turn, hand_sizes });
        for source in self.continuity_sources(ContinuityCardPolicy::Maintain, false)? {
            guard(
                self.def(source)?.primary_type == crate::model::CardType::Agenda,
                "mobilizationPeaceRound",
            )?;
        }
        self.state.phase = PhaseName::Draw;
        self.search_draw_contingency_guard()?;
        self.search_reaction_finish_draw_start()
    }

    /// `anyContingencyMatches("search-draw")`: only these contingencies answer that trigger.
    fn search_draw_contingency_guard(&self) -> EngineResult<()> {
        for card in self.state.instances.values() {
            if !card.face_down
                || !crate::model::js::truthy_str(card.attached_to.as_deref())
            {
                continue;
            }
            guard(
                self.behavior(card)?.is_some_and(|behavior| {
                    behavior.contingency.as_ref().is_some_and(|contingency| {
                        contingency.response_policy.is_some()
                            || contingency.continuity_policy
                                == Some(ContinuityCardPolicy::MeddleUnknown)
                            || named(contingency.trigger, "search-draw")
                    })
                }),
                "anyContingencyMatches: search-draw",
            )?;
        }
        Ok(())
    }

    // ts: Engine.applyTableDrawLosses
    pub(crate) fn apply_table_draw_losses(&mut self) -> EngineResult<()> {
        let turn = JsNumber(self.state.turn as f64);
        let source_ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in source_ids {
            let source = self.instance(&id)?;
            let Some(amount) = self
                .behavior(source)?
                .and_then(|behavior| behavior.enhancement.as_ref().and_then(|effect| effect.babylon_draw_loss))
                .filter(|amount| crate::model::js::truthy_number(amount.0))
            else {
                continue;
            };
            if !self.in_play(source)
                || self.host_text_blanked(source)?
                || source.table_draw_loss_turn == Some(turn)
            {
                continue;
            }

            let actor = source.controller_seat.clone();
            self.instance_mut(&id)?.table_draw_loss_turn = Some(turn);
            let loss = literal(json!({"op": "loseBabylonInfluence", "amount": amount}))?;
            self.apply_ops(&actor, &id, &[loss], &[])?;
        }
        Ok(())
    }

    // ts: Engine.searchReactionFinishDrawStart
    fn search_reaction_finish_draw_start(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        guard(
            self.state
                .condition_rules
                .iter()
                .flatten()
                .any(|rule| named(rule.kind, "nightwatch-purge") && rule.turn == turn),
            "applyNightwatchPurges",
        )?;
        self.apply_table_draw_losses()?;
        self.collect_draw_obligations()?;
        // A seat that left an offered faction duty unpaid forfeits its free draw.
        let mut seats = Vec::new();
        for seat in active_factions(&self.state) {
            let actor = &seat.seat_id;
            for source in self.state.instances.values() {
                let current = |record: &Option<JsRecord<i64>>| {
                    record.as_ref().and_then(|record| record.get(actor)) == Some(&turn)
                };
                if current(&source.action_duty_offered)
                    && !current(&source.action_duty_paid)
                    && self.action_duty_cost(actor, source)?.is_some()
                {
                    seats.push(actor.clone());
                    break;
                }
            }
        }
        self.state.free_draw_forfeits = Some(FreeDrawForfeits { turn, seats });
        "cleanup".clone_into(&mut self.state.substep);
        self.with_discard_batch(Self::draw_cleanup)?;
        self.state.cursor = 0;
        self.prompt_discard()
    }

    // ts: Engine.collectDrawObligations
    fn collect_draw_obligations(&mut self) -> EngineResult<()> {
        use super::helpers::faction;
        use crate::model::{ConflictStateStatus, InitiateConflictOrUniqueConflictWinner};

        let Some(obligations) = self.state.draw_obligations.as_mut() else {
            return Ok(());
        };
        let turn = self.state.turn;
        let due: Vec<_> = obligations
            .iter()
            .filter(|item| item.turn == turn)
            .cloned()
            .collect();
        obligations.retain(|item| item.turn > turn);
        if due.is_empty() {
            return Ok(());
        }

        let mut winners = self.state.conflicts.iter().filter(|conflict| {
            conflict.status == ConflictStateStatus::Resolved
                && conflict.won == Some(true)
                && conflict.outcome_obligations_turn == Some(turn)
        });
        let sole_winner = winners
            .next()
            .filter(|first| winners.all(|other| other.initiator_seat == first.initiator_seat))
            .map(|first| first.initiator_seat.clone());
        for obligation in due {
            if self
                .state
                .operations
                .iter()
                .find(|operation| operation.id == obligation.operation_id)
                .is_none_or(|operation| operation.reversed)
            {
                continue;
            }
            let (recipient, effect) = match obligation.kind {
                InitiateConflictOrUniqueConflictWinner::UniqueConflictWinner => {
                    let Some(seat) = sole_winner.as_deref() else {
                        continue;
                    };
                    (seat, "gainInfluence")
                }
                InitiateConflictOrUniqueConflictWinner::InitiateConflict => {
                    if self.state.conflicts.iter().any(|conflict| {
                        conflict.initiator_seat == obligation.seat_id
                            && conflict.initiated_turn == Some(turn)
                    }) {
                        continue;
                    }
                    (obligation.seat_id.as_str(), "loseInfluence")
                }
            };
            if faction(&self.state, recipient)?.eliminated {
                continue;
            }
            if !self.state.instances.contains_key(&obligation.source_id) {
                return Err(EngineError::Rejected(
                    "Missing delayed event source provenance.".to_owned(),
                ));
            }
            let op = literal(json!({ "op": effect, "amount": obligation.amount }))?;
            let start = self.state.operations.len();
            let previous = std::mem::replace(&mut self.context.recording_event_effects, true);
            let result = self.apply_ops(recipient, &obligation.source_id, &[op], &[]);
            self.context.recording_event_effects = previous;
            result?;
            if let Some(parent) = self
                .state
                .event_plays
                .iter_mut()
                .find(|play| play.operation_ids.contains(&obligation.operation_id))
            {
                parent
                    .operation_ids
                    .extend(self.state.operations[start..].iter().map(|op| op.id.clone()));
            }
        }
        Ok(())
    }

    /// The Draw cleanup: delayed discards and neutralized supporting cards. A random discard is
    /// not translated.
    fn draw_cleanup(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        self.refuse_in_play("searchReactionFinishDrawStart: random discards", |card, behavior| {
            card.zone != ZoneName::InnerCircle
                && card.draw_penalty_turn.map(|due| due.0) != Some(turn as f64)
                && behavior.character.as_ref().is_some_and(|c| {
                    c.random_discard_at_draw_unless_inner_circle == Some(true)
                })
        })?;
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let card = self
                .state
                .instances
                .get(&id)
                .ok_or(EngineError::Invariant("a drawn card is missing"))?;
            if self.in_play(card) && card.discard_on_draw_turn.is_some_and(|due| due <= turn) {
                self.discard_at_draw(&id)?;
                continue;
            }
            if !card.neutralized || card.zone != ZoneName::Support {
                continue;
            }
            if self.luxury_healing(card)? {
                continue;
            }
            // ts: Engine.organelleMode(card, "inner")
            let organelle = self.state.organelle_healing.iter().flatten().any(|grant| {
                grant.id == card.id
                    && grant.generation == card.entry_generation
                    && grant.turn == turn
                    && named(grant.mode, "inner")
            });
            let kept = self.behavior(card)?.is_some_and(|behavior| {
                behavior
                    .character
                    .as_ref()
                    .is_some_and(|c| c.cannot_discard_while_neutralized == Some(true))
            });
            if organelle || kept {
                continue;
            }
            self.discard_at_draw(&id)?;
            let card = self
                .state
                .instances
                .get(&id)
                .ok_or(EngineError::Invariant("a drawn card is missing"))?;
            let name = self.def(card)?.name.clone();
            self.log(
                "public",
                &format!("{name} is discarded from the supporting row."),
                None,
            )?;
        }
        Ok(())
    }

    fn discard_at_draw(&mut self, id: &str) -> EngineResult<()> {
        self.remove_instance(id, ZoneName::Discard)?;
        self.state
            .instances
            .get_mut(id)
            .ok_or(EngineError::Invariant("a drawn card is missing"))?
            .face_down = false;
        Ok(())
    }
}
