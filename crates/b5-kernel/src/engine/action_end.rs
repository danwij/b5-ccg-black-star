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
    CardInstance, ContinuityCardPolicy, DrawRoundStart, FreeDrawForfeits,
    JsNumber, JsRecord, OngoingCardPolicy, PhaseName, TurnRuleKind, ZoneName,
};
use serde_json::json;

/// `/^Mercenary[.]?$/i`
fn mercenary_trait(name: &str) -> bool {
    name.eq_ignore_ascii_case("Mercenary") || name.eq_ignore_ascii_case("Mercenary.")
}

/// Whether a model enum serializes to `text`.
fn named(value: impl serde::Serialize, text: &str) -> bool {
    serde_json::to_value(value).is_ok_and(|value| value == text)
}

impl Engine {
    // ts: Engine.endAction
    pub(crate) fn end_action(&mut self) -> EngineResult<()> {
        self.settle_ongoing_duties()?;
        self.collective_heal()?;
        if self.prompt_ngrath()? || self.prompt_mercenary()? {
            return Ok(());
        }
        self.begin_resolution()
    }

    // ts: Engine.afterMercenary
    pub(crate) fn after_mercenary(&mut self) -> EngineResult<()> {
        if self.state.pending.is_some() || !self.state.response_queue.is_empty() {
            return Ok(());
        }
        if self.prompt_ngrath()? || self.prompt_mercenary()? {
            return Ok(());
        }
        self.begin_resolution()
    }

    // ts: Engine.promptMercenary
    /// Opens the next mercenary's action for its single highest bidder (R1 p. 22). Each mercenary acts once a turn,
    /// in the winners' initiative order (R2:p72:e7, e10); a tie for the highest bid leaves it unused (D06).
    pub(crate) fn prompt_mercenary(&mut self) -> EngineResult<bool> {
        let order: Vec<String> = if self.state.initiative.is_empty() {
            self.state.factions.iter().map(|seat| seat.seat_id.clone()).collect()
        } else {
            self.state.initiative.clone()
        };
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        let mut bid_ids: Vec<String> = Vec::new();
        for seat in active_factions(&self.state) {
            for id in seat.mercenary_bids.keys() {
                if !bid_ids.contains(id) {
                    bid_ids.push(id.clone());
                }
            }
        }
        let mut winners: Vec<(String, String)> = Vec::new();
        for id in bid_ids {
            let Some(source) = self.state.instances.get(&id) else { continue };
            let excluded = self.behavior(source)?.is_some_and(|behavior| {
                behavior.character.as_ref().is_some_and(|character| named(character.recovery_service, "n-grath"))
            }) || self.ongoing_kind(source)? == Some(OngoingCardPolicy::Lobbyists);
            if excluded || self.ngrath_used(source) {
                continue;
            }
            let generation = source.entry_generation;
            let bids = self.ngrath_bids(&id);
            let Some((seat, top)) = bids.first().cloned().filter(|(_, amount)| *amount != 0) else { continue };
            if bids.get(1).is_some_and(|(_, amount)| *amount == top) {
                let name = self.def(self.instance(&id)?)?.name.clone();
                self.mark_ngrath_used(&id, generation);
                self.state.mercenary_tie = true;
                self.log("public", &format!("Bids for {name} tied. D06 leaves the mercenary unused."), None)?;
                continue;
            }
            winners.push((id, seat));
        }
        let rank = |list: &[String], item: &str| list.iter().position(|entry| entry == item).map_or(-1, |index| i64::try_from(index).unwrap_or(i64::MAX));
        winners.sort_by_key(|(id, seat)| (rank(&order, seat), rank(&ids, id)));
        let mut next = None;
        for (id, seat) in winners {
            if self.in_play(self.instance(&id)?) {
                next = Some((id, seat));
                break;
            }
        }
        let Some((id, seat)) = next else { return Ok(false) };
        let generation = self.instance(&id)?.entry_generation;
        self.mark_ngrath_used(&id, generation);
        self.state.phase = PhaseName::Action;
        self.state.substep = "mercenary".to_owned();
        // `turnOrder().indexOf(seat)`: -1 when the winner is not in the order.
        let index = self.turn_order().iter().position(|entry| *entry == seat);
        self.state.cursor = index.map_or(Ok(-1), i64::try_from).map_err(|_| EngineError::Invariant("a turn order index"))?;
        self.prompt_action(true)?;
        Ok(true)
    }

    // ts: Engine.actingMercenary
    /// The mercenary whose action window is open: the last one opened this turn.
    pub(crate) fn acting_mercenary(&self) -> EngineResult<Option<&CardInstance>> {
        if self.state.phase != PhaseName::Action || self.state.substep != "mercenary" {
            return Ok(None);
        }
        let turn = self.state.turn;
        let Some(entry) = self.state.mercenary_service_uses.iter().flatten().filter(|entry| entry.turn == turn).last() else {
            return Ok(None);
        };
        let Some(source) = self.state.instances.get(&entry.id) else { return Ok(None) };
        let ngrath = self.behavior(source)?.is_some_and(|behavior| {
            behavior.character.as_ref().is_some_and(|character| named(character.recovery_service, "n-grath"))
        });
        Ok((source.entry_generation == entry.generation && !ngrath).then_some(source))
    }

    /// An in-play N'Grath service source with a bold Mercenary trait and readable text.
    fn ngrath_source(&self, source: &CardInstance) -> EngineResult<bool> {
        Ok(self.in_play(source)
            && self.behavior(source)?.as_deref().and_then(|behavior| behavior.character.as_ref())
                .is_some_and(|character| named(character.recovery_service, "n-grath"))
            && self.effective_bold_traits(source)?.iter().any(|t| mercenary_trait(t))
            && !self.host_text_blanked(source)?)
    }

    /// `activeFactions(...).map(bid).sort((a,b)=>b.amount-a.amount)`: a stable descending sort.
    fn ngrath_bids(&self, source_id: &str) -> Vec<(String, i64)> {
        let mut bids: Vec<(String, i64)> = active_factions(&self.state)
            .map(|seat| (seat.seat_id.clone(), seat.mercenary_bids.get(source_id).copied().unwrap_or(0)))
            .collect();
        bids.sort_by_key(|bid| std::cmp::Reverse(bid.1));
        bids
    }

    fn ngrath_used(&self, source: &CardInstance) -> bool {
        self.state.mercenary_service_uses.iter().flatten().any(|entry| {
            entry.id == source.id && entry.generation == source.entry_generation && entry.turn == self.state.turn
        })
    }

    fn mark_ngrath_used(&mut self, source_id: &str, generation: i64) {
        let turn = self.state.turn;
        self.state.mercenary_service_uses.get_or_insert_with(Vec::new)
            .push(crate::model::IdGenerationTurn { id: source_id.to_owned(), generation, turn });
    }

    // ts: Engine.ngrathRoles
    fn ngrath_roles(&mut self, actor: &str, source_id: &str) -> EngineResult<Vec<serde_json::Value>> {
        let source = self.instance(source_id)?;
        if !self.in_play(source) || source.rotated || source.neutralized
            || source.neutralized_at_turn == Some(self.state.turn)
            || !self.effective_bold_traits(source)?.iter().any(|t| mercenary_trait(t))
        {
            return Ok(Vec::new());
        }
        let owner = source.controller_seat.clone();
        let grant = super::participation_grant::ParticipationGrant::new(
            actor, &owner, super::participation_grant::GrantCount::Director, false,
        );
        self.with_participation_grant(Some(grant), |engine| {
            let source = engine.instance(source_id)?;
            let mut roles = Vec::new();
            for conflict in &engine.state.conflicts {
                if conflict.status != crate::model::ConflictStateStatus::Initiated {
                    continue;
                }
                let sides: &[(crate::model::SupportOrOppose, &str)] = if conflict.multi_side {
                    &[(crate::model::SupportOrOppose::Support, "support")]
                } else {
                    &[(crate::model::SupportOrOppose::Support, "support"), (crate::model::SupportOrOppose::Oppose, "oppose")]
                };
                for &(role, name) in sides {
                    if engine.can_participate(source, conflict, role, &source.controller_seat)? {
                        roles.push(json!({
                            "id": format!("{name}|{}", conflict.id),
                            "label": format!("{name} {}", engine.conflict_title(conflict, actor)?),
                        }));
                    }
                }
            }
            Ok(roles)
        })
    }

    // ts: Engine.promptNGrath
    pub(super) fn prompt_ngrath(&mut self) -> EngineResult<bool> {
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let source = self.instance(&id)?;
            if !self.ngrath_source(source)? || self.ngrath_used(source) {
                continue;
            }
            let generation = source.entry_generation;
            let bids = self.ngrath_bids(&id);
            let Some((actor, top)) = bids.first().cloned().filter(|(_, amount)| *amount != 0) else {
                continue;
            };
            if bids.get(1).is_some_and(|(_, amount)| *amount == top) {
                self.mark_ngrath_used(&id, generation);
                self.state.mercenary_tie = true;
                self.log("public", "N'Grath bids tied; the mercenary remains unused (D06).", None)?;
                continue;
            }
            self.state.phase = PhaseName::Action;
            self.state.substep = "mercenary".to_owned();
            let index = self.turn_order().iter().position(|seat| *seat == actor);
            self.state.cursor = match index {
                Some(index) => i64::try_from(index).map_err(|_| EngineError::Invariant("a turn order index"))?,
                None => -1,
            };
            let mut options = vec![json!({"id": "pass", "label": "Do not use N'Grath"})];
            options.extend(self.ngrath_roles(&actor, &id)?);
            let mut resume = serde_json::Map::new();
            resume.insert("flow".to_owned(), json!("ngrath-service"));
            resume.insert("sourceId".to_owned(), json!(id));
            resume.insert("generation".to_owned(), json!(generation));
            resume.insert("turn".to_owned(), json!(self.state.turn));
            let choice = self.choice(json!({
                "questionSourceId": id, "chooserSeat": actor, "kind": "list", "optional": true, "visibility": "public",
                "prompt": "Direct N'Grath to support or oppose one conflict.",
                "publicPrompt": format!("{} won the bid for N'Grath.", self.name(&actor)),
                "options": options, "min": 1, "max": 1,
            }), resume)?;
            self.prompt(choice);
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.finishNGrath
    pub(crate) fn finish_ngrath(
        &mut self, actor: &str, option: &str, pending: &crate::model::PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let changed = || EngineError::Rejected("That mercenary entry changed.".to_owned());
        let id = resume.get("sourceId").and_then(serde_json::Value::as_str).ok_or_else(changed)?.to_owned();
        let source = self.state.instances.get(&id).ok_or_else(changed)?;
        if resume.get("generation").and_then(serde_json::Value::as_i64) != Some(source.entry_generation)
            || resume.get("turn").and_then(serde_json::Value::as_i64) != Some(self.state.turn)
            || !self.behavior(source)?.as_deref().and_then(|behavior| behavior.character.as_ref())
                .is_some_and(|character| named(character.recovery_service, "n-grath"))
            || !self.effective_bold_traits(source)?.iter().any(|t| mercenary_trait(t))
            || self.host_text_blanked(source)?
        {
            return Err(changed());
        }
        let generation = source.entry_generation;
        let bids = self.ngrath_bids(&id);
        let unique = bids.first().is_some_and(|(seat, amount)| seat == actor && *amount != 0
            && bids.get(1).is_none_or(|(_, second)| second != amount));
        if !unique || self.ngrath_used(source) {
            return Err(EngineError::Rejected("That mercenary bid is no longer the unique winner.".to_owned()));
        }
        if option != "pass"
            && !self.ngrath_roles(actor, &id)?.iter().any(|role| role.get("id").and_then(serde_json::Value::as_str) == Some(option))
        {
            return Err(EngineError::Rejected("Choose a legal support or opposition action.".to_owned()));
        }
        self.mark_ngrath_used(&id, generation);
        if option == "pass" {
            return self.after_mercenary();
        }
        let (role, conflict_id) = option.split_once('|').unwrap_or((option, ""));
        let owner = self.instance(&id)?.controller_seat.clone();
        let grant = super::participation_grant::ParticipationGrant::new(
            actor, &owner, super::participation_grant::GrantCount::Director, false,
        );
        let participation = format!("{role}:{id}:{conflict_id}");
        self.with_participation_grant(Some(grant), |engine| engine.participate(actor, &participation))
    }

    // ts: Engine.collectiveHeal
    pub(crate) fn collective_heal(&mut self) -> EngineResult<()> {
        self.collective_organelle_heal()?;
        let seats: Vec<String> = self.state.factions.iter().map(|seat| seat.seat_id.clone()).collect();
        for seat_id in seats {
            let seat = faction(&self.state, &seat_id)?;
            let all_healed = {
                let mut others = super::helpers::controlled(&self.state.instances, &seat_id)
                    .filter(|card| {
                        card.zone == ZoneName::InnerCircle
                            && seat.ambassador_instance_id.as_deref() != Some(card.id.as_str())
                    })
                    .peekable();
                others.peek().is_some() && others.all(|card| seat.heal_rotations.contains(&card.id))
            };
            if !all_healed {
                continue;
            }
            let Some(ambassador) = self.ambassador_card(seat) else { continue };
            let id = ambassador.id.clone();
            let amount = (ambassador.normal_damage as f64 - self.normal_damage_floor(ambassador)?).max(0.0)
                + ambassador.severe_damage as f64;
            let cost = self.healing_influence_cost(ambassador, amount)?;
            if self.payment_spendable(seat)? < cost {
                continue;
            }
            if cost != 0.0 {
                let actor = self.character_action_seat(self.instance(&id)?)?.to_owned();
                if let Some(error) = self.pay_influence(&actor, cost)? {
                    return Err(EngineError::Rejected(error));
                }
            }
            let floor = super::helpers::safe_integer(
                self.normal_damage_floor(self.instance(&id)?)?, "a normal damage floor",
            )?;
            let card = self.instance_mut(&id)?;
            card.normal_damage = floor;
            card.severe_damage = 0;
            card.neutralized = false;
            if card.medical_treatment.is_some() {
                self.check_neutralization(&id)?;
            }
        }
        Ok(())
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

    // ts: Engine.ongoingLobbyTensions
    fn ongoing_lobby_tensions(&self) -> Vec<String> {
        let mut endpoints: Vec<String> = Vec::new();
        for seat in active_factions(&self.state) {
            let race = self.political_race(seat);
            if !endpoints.contains(&race) {
                endpoints.push(race);
            }
        }
        endpoints.iter()
            .flat_map(|a| endpoints.iter().filter(move |b| a != *b).map(move |b| super::sponsor_costs::tension_key(a, b)))
            .collect()
    }

    // ts: Engine.promptLobbyists
    fn prompt_lobbyists(&mut self) -> EngineResult<bool> {
        let sources: Vec<String> = self.ongoing_sources(OngoingCardPolicy::Lobbyists)?
            .into_iter().map(|card| card.id.clone()).collect();
        let turn = self.state.turn;
        for id in sources {
            let counters = self.instance_mut(&id)?.effect_counters.get_or_insert_default();
            if counters.get("lobbyUsed").copied() == Some(turn) {
                continue;
            }
            counters.insert("lobbyUsed".to_owned(), turn)?;
            let mut bids: Vec<(String, i64)> = active_factions(&self.state)
                .map(|seat| (seat.seat_id.clone(), seat.mercenary_bids.get(&id).copied().unwrap_or(0)))
                .collect();
            bids.sort_by_key(|bid| std::cmp::Reverse(bid.1));
            let Some((actor, top)) = bids.first().cloned().filter(|(_, amount)| *amount != 0) else {
                continue;
            };
            if bids.get(1).is_some_and(|(_, amount)| *amount == top) {
                continue;
            }
            let options = self.ongoing_lobby_tensions().into_iter()
                .flat_map(|key| [-1, 1].map(|n| json!({
                    "id": format!("{key}|{n}"),
                    "label": format!("{key} {}", if n > 0 { "+1" } else { "−1" }),
                })))
                .collect();
            self.ongoing_prompt(&actor, &id, "lobbyists", options, json!({}))?;
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.finishOngoingChoice, lobbyists
    pub(crate) fn finish_lobbyists(
        &mut self, actor: &str, pending: &crate::model::PendingChoice, option: &str,
    ) -> EngineResult<()> {
        self.ongoing_choice_source(pending)?;
        let mut parts = option.split('|');
        let (key, delta) = (parts.next().unwrap_or_default(), parts.next().unwrap_or_default());
        let amount = match delta {
            "-1" => -1.0,
            "1" => 1.0,
            _ => f64::NAN,
        };
        if amount.is_nan() || !self.ongoing_lobby_tensions().iter().any(|k| k == key) {
            return Err(EngineError::Rejected("Choose a single in-play tension.".to_owned()));
        }
        let before = self.state.tensions.get(key).copied().unwrap_or(2);
        self.set_tension(key, before as f64 + amount, Some(actor))?;
        let after = self.state.tensions.get(key).copied().unwrap_or(2);
        self.record_tension_change(key, (after - before) as f64)?;
        self.begin_resolution()
    }

    // ts: Engine.beginResolution
    pub(crate) fn begin_resolution(&mut self) -> EngineResult<()> {
        if self.prompt_round_final_action()? {
            return Ok(());
        }
        self.monitored_closing_action()?;
        self.state.phase = PhaseName::Resolution;
        let turn = self.state.turn;
        if self.state.mobilization_resolution_turn != Some(turn) {
            self.state.mobilization_resolution_turn = Some(turn);
            for card in self.state.instances.values() {
                if self.mistaken_identity_eligible(card)? {
                    return self.open_council_responses(crate::model::ContingencyTrigger::ResolutionBegins);
                }
            }
        }
        let shadowwatch_turn = self.state.turn as f64;
        let sources: Vec<String> = self.continuity_sources(ContinuityCardPolicy::Shadowwatch, false)?
            .into_iter().map(|source| source.id.clone()).collect();
        // Each pass reads the state the earlier discards left, as TypeScript does.
        for id in sources {
            let supported = self.instance(&id)?.shadowwatch_support.iter().flatten().any(|grant| {
                grant.turn.0 == shadowwatch_turn
                    && self.state.instances.get(&grant.id)
                        .is_some_and(|card| card.entry_generation as f64 == grant.generation.0)
                    && super::helpers::action_active(&self.state, Some(&grant.action_id))
            });
            if !supported {
                self.remove_instance(&id, ZoneName::Discard)?;
            }
        }
        if self.prompt_lobbyists()? {
            return Ok(());
        }
        self.bind_favor_obligations()?;
        self.mobilization_start_resolution()?;
        self.settle_liquidation_gains()?;
        self.apply_intervention_policies()?;
        self.reconcile_resolution_psi_departure()?;
        "order".clone_into(&mut self.state.substep);
        self.queue_conflicts()
    }

    // ts: Engine.promptRoundFinalAction
    fn prompt_round_final_action(&mut self) -> EngineResult<bool> {
        if self.state.phase != PhaseName::Action {
            return Ok(false);
        }
        let turn = self.state.turn;
        let used = self.state.round_final_used.as_ref()
            .filter(|used| used.turn == turn)
            .map(|used| used.actors.clone())
            .unwrap_or_default();
        let order = self.turn_order();
        for (index, actor) in order.iter().enumerate() {
            let active = self.active_turn_rules(TurnRuleKind::FinalAction);
            let grants: Vec<usize> = self.state.turn_rules.iter().flatten().enumerate()
                .filter(|(_, rule)| active.iter().any(|live| std::ptr::eq(*live, *rule))
                    && rule.actor_seat.as_deref() == Some(actor.as_str())
                    && !rule.passed_seats.contains(actor))
                .map(|(position, _)| position)
                .collect();
            if grants.is_empty() || used.contains(actor) {
                continue;
            }
            let record = self.state.round_final_used.get_or_insert_with(|| crate::model::RoundFinalUsed { turn, actors: Vec::new() });
            if record.turn != turn {
                *record = crate::model::RoundFinalUsed { turn, actors: Vec::new() };
            }
            record.actors.push(actor.clone());
            for position in grants {
                let rule = self.state.turn_rules.iter_mut().flatten().nth(position)
                    .ok_or(EngineError::Invariant("a final-action rule"))?;
                rule.passed_seats.push(actor.clone());
                let rule_id = rule.id.clone();
                let operations = &self.state.operations;
                if let Some(play) = self.state.event_plays.iter_mut().find(|play| play.operation_ids.iter().any(|id| {
                    operations.iter().find(|operation| operation.id == *id)
                        .and_then(|operation| operation.rule_effect_id.as_deref()) == Some(rule_id.as_str())
                })) {
                    play.irreversible_reason = Some("The granted final-action opportunity has been consumed.".to_owned());
                }
            }
            self.state.round_final_action = Some(crate::model::ActorTurn { actor: actor.clone(), turn });
            "final-action".clone_into(&mut self.state.substep);
            self.state.cursor = i64::try_from(index).map_err(|_| EngineError::Invariant("a turn order index"))?;
            self.state.pass_marks = Vec::new();
            self.prompt_action(false)?;
            return Ok(true);
        }
        Ok(false)
    }

    pub(super) fn apply_intervention_policies(&mut self) -> EngineResult<()> {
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
            self.record_conflict_entry_policy_effects(&policy.id, |engine| {
                let op = literal(json!({"op":"adjustUnrest","amount":1,"record":true}))?;
                for seat in seats {
                    engine.apply_ops_from_copy(&policy.actor, policy.source.clone(), std::slice::from_ref(&op), format!("seat:{seat}"))?;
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

    // ts: Engine.endCivilWar
    pub(super) fn end_civil_war(&mut self, race: &str) -> EngineResult<()> {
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
        self.log("public", &format!("{race} civil war ends."), None)
    }

    fn end_armistice_civil_war(&mut self, actor: &str, race: &str) -> EngineResult<()> {
        let relations = self.state.relations.clone();
        let tensions = self.state.tensions.clone();
        let unrest: Vec<_> = self.state.factions.iter().map(|seat| (seat.seat_id.clone(), seat.unrest)).collect();
        self.end_civil_war(race)?;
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
            // ts: a search for each in-play retained-aftermath searcher whose controller played aftermaths this turn
            let mut requests = Vec::new();
            for source in self.state.instances.values() {
                if !self.in_play(source) || self.host_text_blanked(source)?
                    || !self.behavior(source)?.is_some_and(|behavior| {
                        behavior.character.as_ref().is_some_and(|c| c.search_retained_aftermath_copies == Some(true))
                    })
                {
                    continue;
                }
                let mut names: Vec<String> = Vec::new();
                for entry in self.state.retained_aftermath_history.iter().flatten() {
                    if entry.actor == source.controller_seat && entry.turn == turn && !names.contains(&entry.name) {
                        names.push(entry.name.clone());
                    }
                }
                if !names.is_empty() {
                    requests.push(crate::model::CharacterSearchRequest {
                        doomed_trace: None, from_crusade: None, actor: source.controller_seat.clone(),
                        source_id: source.id.clone(), filter: crate::model::CharacterSearchRequestFilter::AftermathCopies,
                        exclude_name: None, names: Some(names),
                    });
                }
            }
            if !requests.is_empty() {
                self.state.character_searches.get_or_insert_with(Vec::new).extend(requests);
            }
            if self.state.character_searches.as_ref().is_some_and(|searches| !searches.is_empty()) {
                self.state.character_search_resume = Some(crate::model::CharacterSearchResume {
                    pending: None,
                    after_draw: Some(true),
                });
                self.prompt_character_search(true)?;
                return Ok(());
            }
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
        self.mobilization_peace_round()?;
        self.state.phase = PhaseName::Draw;
        if self.open_draw_responses()? {
            return Ok(());
        }
        self.search_reaction_finish_draw_start()
    }

    // ts: Engine.mobilizationPeaceRound
    pub(super) fn mobilization_peace_round(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        let mut sources = Vec::new();
        for source in self.continuity_sources(ContinuityCardPolicy::Maintain, false)? {
            if self.def(source)?.primary_type == crate::model::CardType::Agenda
                && source.effect_counters.as_ref().and_then(|counters| counters.get("peaceRound").copied()) != Some(turn)
            {
                sources.push(source.id.clone());
            }
        }
        let peace = !self.state.conflicts.iter().any(|conflict| {
            conflict.status == crate::model::ConflictStateStatus::Resolved
                && conflict.r#type == "military"
                && conflict.resolved_turn.or(conflict.declared_turn).unwrap_or(turn) == turn
        });
        for id in sources {
            let counters = self.instance_mut(&id)?.effect_counters.get_or_insert_default();
            counters.insert("peaceRound".to_owned(), turn)?;
            if peace {
                let rounds = counters.get("peace").copied().unwrap_or(0) + 1;
                counters.insert("peace".to_owned(), rounds)?;
            }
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
    pub(super) fn search_reaction_finish_draw_start(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        self.apply_nightwatch_purges()?;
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
                    .extend(self.state.operations.iter().skip(start).map(|op| op.id.clone()));
            }
        }
        Ok(())
    }

    /// The Draw cleanup: random discards, delayed discards and neutralized supporting cards.
    fn draw_cleanup(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in &ids {
            let source = self.instance(id)?;
            if !self.in_play(source) || source.zone == ZoneName::InnerCircle || self.host_text_blanked(source)?
                || !self.behavior(source)?.as_deref().and_then(|behavior| behavior.character.as_ref())
                    .is_some_and(|c| c.random_discard_at_draw_unless_inner_circle == Some(true))
                || source.draw_penalty_turn.map(|due| due.0) == Some(turn as f64)
            {
                continue;
            }
            let (seat, generation) = (source.controller_seat.clone(), source.entry_generation);
            self.instance_mut(id)?.draw_penalty_turn = Some(JsNumber(turn as f64));
            let hand: Vec<String> = self.hand(&seat)?.into_iter().map(|card| card.id.clone()).collect();
            if hand.is_empty() {
                continue;
            }
            let label = format!("draw-penalty:{id}:{generation}:{turn}");
            let shuffled = super::random::random_shuffle(&mut self.state, hand, &label)?;
            let selected = shuffled.first().ok_or(EngineError::Invariant("a random discard"))?.clone();
            self.move_zone(&selected, ZoneName::Discard)?;
            self.instance_mut(&selected)?.face_down = false;
            let text = format!(
                "{} randomly discards {} for {}.",
                self.name(&seat), self.def(self.instance(&selected)?)?.name, self.def(self.instance(id)?)?.name,
            );
            self.log("public", &text, None)?;
        }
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
