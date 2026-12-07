//! The Ready Round (gameplay spine, milestone 9): `beginReady` through the readying of cards to
//! the next turn's first Conflict declaration. Sustain decisions, flagship transfers, Ready
//! healing choices and card duties of the round are guarded: each is refused whenever a card or
//! record that could make TypeScript act or prompt is present.

use super::{
    Engine,
    action_options::activated_of,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal, safe_integer},
    sponsor_costs::js_name,
    stat_reads::led_fleet_ids,
};
use crate::model::{
    AbilityName, AftermathBehaviorRecoveryConstraint, CardInstance, CardInstanceBeginningTurnPsi,
    CardType, ConflictStateStatus, ContinuityCardPolicy, DeferredPoliticalRulesKind,
    EnhancementOrContingencyOrAftermath, FactionStateBeginningTurnRating, JsRecord, PhaseName,
    PendingChoice, ReadyOrEndReady, ResponseCardPolicy, ZoneName,
};

use serde_json::json;

#[derive(serde::Serialize, serde::Deserialize)]
struct FameReadyFee {
    id: String,
    generation: i64,
    controller: String,
    cost: crate::model::JsNumber,
}

fn unsupported<T>(path: &'static str) -> EngineResult<T> {
    Err(EngineError::Unsupported(path))
}

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition { unsupported(path) } else { Ok(()) }
}

fn in_play_zone(zone: ZoneName) -> bool {
    matches!(zone, ZoneName::Support | ZoneName::InnerCircle)
}

fn counter(card: &CardInstance, key: &str) -> Option<i64> {
    card.effect_counters.as_ref()?.get(key).copied()
}

fn timing_name(timing: TransferTiming) -> &'static str {
    match timing {
        TransferTiming::ReadyStart => "readyStart",
        TransferTiming::Ready => "ready",
        TransferTiming::EndReady => "endReady",
    }
}

/// The Flagship transfer windows of one Ready Round, in order.
#[derive(Clone, Copy, PartialEq, Eq)]
enum TransferTiming {
    ReadyStart,
    Ready,
    EndReady,
}

impl Engine {
    fn ready_card_mut(&mut self, id: &str) -> EngineResult<&mut CardInstance> {
        self.state
            .instances
            .get_mut(id)
            .ok_or_else(|| EngineError::Rejected(format!("Missing instance {id}.")))
    }

    fn ready_card(&self, id: &str) -> EngineResult<&CardInstance> {
        self.state
            .instances
            .get(id)
            .ok_or_else(|| EngineError::Rejected(format!("Missing instance {id}.")))
    }

    pub(super) fn instance_ids(&self) -> Vec<String> {
        self.state.instances.keys().cloned().collect()
    }

    // ts: Engine.reactionReadySkip
    pub(crate) fn reaction_ready_skip(&self, actor: &str) -> bool {
        let turn = self.state.turn;
        self.state.factions.iter().any(|seat| {
            seat.seat_id == actor
                && seat
                    .reaction_ready_skips
                    .iter()
                    .flatten()
                    .any(|skipped| *skipped == turn)
        })
    }

    // ts: Engine.reactionCardReadySkip
    pub(crate) fn reaction_card_ready_skip(&self, card: &CardInstance) -> bool {
        card.uncontrolled_global != Some(true) && self.reaction_ready_skip(&card.controller_seat)
    }

    // ts: Engine.beginReady
    /// The start of a turn's Ready Round.
    pub(crate) fn begin_ready(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        guard(
            self.state
                .loyalty_contests
                .iter()
                .flatten()
                .any(|contest| contest.settled != Some(true) && contest.due_turn < turn),
            "settleLoyaltyContests",
        )?;
        if let Some(list) = self.state.group_service_targets.as_mut() {
            list.retain(|entry| entry.turn >= turn);
        }
        if let Some(list) = self.state.mercenary_service_uses.as_mut() {
            list.retain(|entry| entry.turn >= turn);
        }
        if let Some(list) = self.state.homunculus_gains.as_mut() {
            list.retain(|entry| entry.turn >= turn);
        }
        if let Some(list) = self.state.shadow_war_bans.as_mut() {
            list.retain(|banned| banned.0 >= turn as f64);
        }
        self.record_beginning_turn_values()?;
        self.reconcile_diplomatic_ratings()?;
        self.state.phase = PhaseName::Ready;
        self.ready_opening_guards()?;
        self.check_penalized_characters()?;
        self.refresh_scheduled_influence()?;
        if self.state.deferred_political_rules.iter().flatten().any(|rule| {
            rule.kind == DeferredPoliticalRulesKind::SkipReady
                && rule.settled != Some(true) && rule.turn == turn
        }) {
            return self.skip_political_ready_round(turn);
        }
        self.continuity_ready()?;
        let skipping: Vec<bool> = self
            .state
            .factions
            .iter()
            .map(|seat| self.reaction_ready_skip(&seat.seat_id))
            .collect();
        for (seat, skip) in self.state.factions.iter_mut().zip(skipping) {
            if !skip {
                seat.applied_influence = 0;
                seat.restricted_restorations = Some(Vec::new());
            }
        }
        // ts: Engine.reactionReadyPayments
        guard(
            self.state.reaction_dues.iter().flatten().any(|due| {
                due.turn.0 == turn as f64
                    && due.settled != Some(true)
                    && !self.reaction_ready_skip(&due.actor)
            }),
            "reactionReadyPayments",
        )?;
        self.state.ready_resources_open = Some(true);
        self.state.substep = "sustain".to_owned();
        let seats = self.seat_ids();
        self.prompt_flagship_transfers(TransferTiming::ReadyStart, &seats)
    }

    fn skip_political_ready_round(&mut self, turn: i64) -> EngineResult<()> {
        guard(
            self.state.instances.values().any(|card| card.sustained_ability.is_some())
                || self.state.source_actions.iter().flatten().any(|action| {
                    action.boost.is_some() && action.stopped != Some(true)
                        || action.leading_fleet_id.is_some() && action.half_leadership == Some(true)
                            && !action.canceled && action.stopped != Some(true)
                }),
            "skipPoliticalReadyRound: active sustain records",
        )?;
        self.sustain_political_ready_leadership()?;
        for rule in self.state.deferred_political_rules.iter_mut().flatten() {
            if rule.kind == DeferredPoliticalRulesKind::SkipReady
                && rule.settled != Some(true) && rule.turn == turn
            {
                rule.settled = Some(true);
            }
        }
        self.reset_ready_turn_state();
        self.log("public", "Fray at the Edges skips this Ready round; eligible actions remain sustained.", None)?;
        self.state.phase = PhaseName::Conflict;
        self.state.ready_resources_open = None;
        self.state.substep = "declare".to_owned();
        self.state.cursor = 0;
        self.state.pass_marks.clear();
        self.prompt_conflict()
    }

    fn sustain_political_ready_leadership(&mut self) -> EngineResult<()> {
        let leaders: Vec<_> = self.state.instances.values()
            .filter(|card| card.rotated || card.sustain_leadership)
            .map(|card| card.id.clone()).collect();
        let mut kept = Vec::new();
        for leader_id in &leaders {
            let leader = self.instance(leader_id)?;
            if !leader.rotated {
                continue;
            }
            let fleets = self.political_ready_led_fleets(leader)?;
            kept.extend(self.state.source_actions.iter().flatten().filter(|action| {
                action.source_id == leader.id && action.generation == leader.entry_generation
                    && !action.canceled && action.stopped != Some(true)
                    && action.leading_fleet_id.as_ref().is_some_and(|id| fleets.contains(id))
            }).map(|action| action.id.clone()));
        }
        let mut next = self.clone();
        for action in next.state.source_actions.iter_mut().flatten() {
            if action.leading_fleet_id.is_some() && !kept.contains(&action.id) {
                action.stopped = Some(true);
            }
        }
        for id in leaders {
            let leader = next.instance(&id)?;
            if leader.sustain_leadership && next.political_ready_led_fleets(leader)?.is_empty() {
                next.instance_mut(&id)?.sustain_leadership = false;
            }
        }
        *self = next;
        Ok(())
    }

    fn political_ready_led_fleets(&self, leader: &CardInstance) -> EngineResult<Vec<String>> {
        if leader.neutralized || !self.in_play(leader) {
            return Ok(Vec::new());
        }
        for source in self.state.instances.values() {
            if source.attached_to.as_deref() == Some(leader.id.as_str())
                && self.in_play(source)
                && self.behavior(source)?.is_some_and(|behavior| {
                    behavior.aftermath.as_ref().is_some_and(|effect| effect.walkabout == Some(true))
                })
            {
                return unsupported("skipPoliticalReadyRound: Walkabout leadership");
            }
        }
        let healthy_required = !self.host_text_blanked(leader)?
            && self.behavior(leader)?.is_some_and(|behavior| {
                behavior.character.as_ref().is_some_and(|effect| {
                    effect.cannot_sustain_leading_damaged_fleet == Some(true)
                })
            });
        let mut fleets = Vec::new();
        for id in led_fleet_ids(&self.state, leader) {
            let fleet = self.instance(id)?;
            if self.fleet_leader_allowed(leader, fleet)?
                && (!healthy_required || (fleet.normal_damage == 0 && fleet.severe_damage == 0))
            {
                fleets.push(id.to_owned());
            }
        }
        Ok(fleets)
    }

    fn seat_ids(&self) -> Vec<String> {
        self.state
            .factions
            .iter()
            .map(|seat| seat.seat_id.clone())
            .collect()
    }

    /// Each character's starting Psi and each faction's starting influence rating.
    fn record_beginning_turn_values(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        for id in self.instance_ids() {
            let card = self.ready_card(&id)?;
            if !self.in_play(card) {
                continue;
            }
            let definition = self.def(card)?;
            if definition.primary_type != CardType::Character
                || (card.face_down && !card.neutralized)
                || card
                    .beginning_turn_psi
                    .as_ref()
                    .is_some_and(|saved| saved.turn == turn)
            {
                continue;
            }
            let value = self
                .reader()
                .current_ability(card, &definition, AbilityName::Psi)?;
            let value = safe_integer(value, "beginningTurnPsi.value")?;
            let generation = card.entry_generation;
            self.ready_card_mut(&id)?.beginning_turn_psi = Some(Box::new(CardInstanceBeginningTurnPsi {
                turn,
                generation,
                value,
            }));
        }
        for index in 0..self.state.factions.len() {
            let Some(seat) = self.state.factions.get(index) else {
                continue;
            };
            if seat
                .beginning_turn_rating
                .as_ref()
                .is_some_and(|saved| saved.turn == turn)
            {
                continue;
            }
            let rating = self.reader().effective_influence_rating(seat)?;
            let rating = safe_integer(rating, "beginningTurnRating.rating")?;
            if let Some(seat) = self.state.factions.get_mut(index) {
                seat.beginning_turn_rating = Some(FactionStateBeginningTurnRating { turn, rating });
            }
        }
        Ok(())
    }

    /// `reconcileResponseRecalled`, `responseLorienReady` and `applyBeginningTurnMarkFloors`.
    fn ready_opening_guards(&self) -> EngineResult<()> {
        let turn = self.state.turn;
        guard(
            self.state
                .instances
                .values()
                .any(|card| card.response_recalled.is_some()),
            "reconcileResponseRecalled",
        )?;
        for source in self.response_sources(ResponseCardPolicy::Lorien)? {
            guard(
                !self.reaction_card_ready_skip(source)
                    && counter(source, "lorienReady") != Some(turn),
                "responseLorienReady",
            )?;
        }
        for source in self.state.instances.values() {
            if self.in_play(source)
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement.as_ref().is_some_and(|e| {
                        e.begin_turn_unrest_per_combined_elder_marks
                            .is_some_and(|divisor| divisor.0 != 0.0)
                    })
                })
                && !self.host_text_blanked(source)?
            {
                guard(
                    counter(source, "markFloorTurn") != Some(turn),
                    "applyBeginningTurnMarkFloors",
                )?;
            }
        }
        Ok(())
    }

    fn check_penalized_characters(&mut self) -> EngineResult<()> {
        let turn = self.state.turn as f64;
        if !self
            .state
            .character_penalties
            .iter()
            .flatten()
            .any(|penalty| penalty.turn.0 == turn)
        {
            return Ok(());
        }
        for id in self.instance_ids() {
            let card = self.ready_card(&id)?;
            if self.in_play(card) && self.def(card)?.primary_type == CardType::Character {
                self.check_neutralization(&id)?;
            }
        }
        Ok(())
    }

    /// Returning scheduled influence is restored, and influence due this turn activates.
    fn refresh_scheduled_influence(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        let turn_number = turn as f64;
        for seat in &mut self.state.factions {
            let mut restored = 0;
            for grant in seat.scheduled_influence.iter_mut().flatten() {
                if grant.activated == Some(true)
                    && grant.source_id.as_deref().is_none_or(str::is_empty)
                    && grant.turn < turn
                    && grant.end_turn.map_or(grant.turn as f64, |end| end.0) >= turn_number
                {
                    if grant.purpose.is_none() {
                        restored += grant.amount - grant.remaining.unwrap_or(grant.amount);
                    }
                    grant.remaining = Some(grant.amount);
                }
            }
            seat.temporary_influence += restored;
        }
        for index in 0..self.state.factions.len() {
            let count = self
                .state
                .factions
                .get(index)
                .and_then(|seat| seat.scheduled_influence.as_ref())
                .map_or(0, Vec::len);
            for position in 0..count {
                let Some(seat) = self.state.factions.get(index) else {
                    continue;
                };
                let Some(grant) = seat
                    .scheduled_influence
                    .as_ref()
                    .and_then(|grants| grants.get(position))
                else {
                    continue;
                };
                if grant.turn != turn || grant.activated == Some(true) {
                    continue;
                }
                let marked = match grant.mark_at_activation {
                    Some(mark) => Some(safe_integer(
                        self.faction_mark_total(seat, mark)?,
                        "scheduledInfluence.amount",
                    )?),
                    None => None,
                };
                let Some(seat) = self.state.factions.get_mut(index) else {
                    continue;
                };
                let Some(grant) = seat
                    .scheduled_influence
                    .as_mut()
                    .and_then(|grants| grants.get_mut(position))
                else {
                    continue;
                };
                if let Some(amount) = marked {
                    grant.amount = amount;
                }
                let amount = grant.amount;
                let general = grant.purpose.is_none();
                grant.remaining = Some(amount);
                grant.activated = Some(true);
                if general {
                    seat.temporary_influence += amount;
                }
            }
        }
        Ok(())
    }

    // ts: Engine.continuityReady
    pub(super) fn continuity_ready(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        // ts: Engine.mobilizationReady
        for source in self.continuity_sources(ContinuityCardPolicy::Cyborg, false)? {
            guard(
                !self.reaction_card_ready_skip(source)
                    && counter(source, "cyborgReady") != Some(turn),
                "mobilizationReady",
            )?;
        }
        for id in self.instance_ids() {
            let card = self.ready_card(&id)?;
            if self.reaction_card_ready_skip(card) {
                continue;
            }
            let aging = card.continuity_inertia.as_ref().is_some_and(|age| {
                age.generation.0 == card.entry_generation as f64
                    && card.zone == ZoneName::Agenda
                    && age.ready_turn.0 != turn as f64
            });
            if aging && let Some(age) = self.ready_card_mut(&id)?.continuity_inertia.as_mut() {
                age.limit.0 += 1.0;
                age.ready_turn.0 = turn as f64;
            }
        }
        Ok(())
    }

    // ts: Engine.promptFlagshipTransfers
    /// Each seat in turn may move its transferable enhancements, then the window's next step runs.
    fn prompt_flagship_transfers(
        &mut self,
        timing: TransferTiming,
        seats: &[String],
    ) -> EngineResult<()> {
        let seats: Vec<String> = seats.iter().filter(|actor| !self.reaction_ready_skip(actor)).cloned().collect();
        // ts: priorityTransferBoundary: a priority walk ends at the transfers.
        if self.context.priority_transfer_boundary {
            return Ok(());
        }
        let Some(actor) = seats.first().cloned() else {
            return match timing {
                TransferTiming::ReadyStart => self.apply_ready_effects(),
                TransferTiming::Ready => self.continue_ready_sustain(),
                TransferTiming::EndReady => self.prompt_ordered_discard_end_ready(None),
            };
        };
        let moves = self.flagship_moves(timing, &actor)?;
        if moves.is_empty() {
            return self.prompt_flagship_transfers(timing, seats.get(1..).unwrap_or_default());
        }
        let mut options = vec![json!({"id": "done", "label": "Finish moving enhancements"})];
        let mut sources: Vec<&str> = Vec::new();
        for (index, entry) in moves.iter().enumerate() {
            let source = entry.get("sourceId").and_then(serde_json::Value::as_str).unwrap_or_default();
            let host = entry.get("hostId").and_then(serde_json::Value::as_str).unwrap_or_default();
            if !sources.contains(&source) {
                sources.push(source);
            }
            options.push(json!({
                "id": format!("move:{index}"),
                "label": format!("Move {} to {}", self.def(self.ready_card(source)?)?.name, self.def(self.ready_card(host)?)?.name),
            }));
        }
        let mut partial = json!({
            "chooserSeat": actor, "kind": "target", "optional": true, "visibility": "public",
            "prompt": "Move a transferable enhancement, or finish.",
            "publicPrompt": format!("{} may move an enhancement.", self.name(&actor)),
            "options": options, "min": 1, "max": 1,
        });
        if let ([only], Some(fields)) = (sources.as_slice(), partial.as_object_mut()) {
            fields.insert("questionSourceId".to_owned(), json!(only));
        }
        let resume = literal(json!({
            "flow": "flagship-transfer", "timing": timing_name(timing), "seats": seats, "moves": moves,
        }))?;
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    /// The case harness's direct `promptFlagshipTransfers(timing, seats)` call.
    pub(crate) fn probe_flagship_transfers(&mut self, timing: &str, seats: &[String]) -> EngineResult<()> {
        let timing = match timing {
            "readyStart" => TransferTiming::ReadyStart,
            "ready" => TransferTiming::Ready,
            "endReady" => TransferTiming::EndReady,
            _ => return Err(EngineError::Unsupported("promptFlagshipTransfers: an unknown timing")),
        };
        self.prompt_flagship_transfers(timing, seats)
    }

    /// The Flagship moves `actor` may make in this window: each transferable enhancement to each
    /// other legal host the actor controls.
    fn flagship_moves(&self, timing: TransferTiming, actor: &str) -> EngineResult<Vec<serde_json::Value>> {
        let turn = self.state.turn;
        let mut moves = Vec::new();
        for source in controlled(&self.state.instances, actor) {
            let Some(behavior) = self.behavior(source)? else {
                continue;
            };
            let Some(enhancement) = behavior.enhancement.as_ref() else {
                continue;
            };
            if enhancement.league_spokesbeing == Some(true)
                && (timing != TransferTiming::EndReady
                    || counter(source, "leagueMoveTurn") == Some(turn))
            {
                continue;
            }
            let Some(permission) = enhancement.flagship_transfer else {
                continue;
            };
            if (timing != TransferTiming::EndReady && permission != ReadyOrEndReady::Ready)
                || !self.in_play(source)
                || source.neutralized
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let Some(old) = source
                .attached_to
                .as_deref()
                .and_then(|host| self.state.instances.get(host))
                .filter(|host| self.in_play(host))
            else {
                continue;
            };
            for host in controlled(&self.state.instances, actor) {
                if host.id != old.id && self.enhancement_attachment_legal(source, host)? {
                    moves.push(json!({
                        "sourceId": source.id, "sourceGeneration": source.entry_generation,
                        "hostId": host.id, "hostGeneration": host.entry_generation,
                        "oldHostId": old.id, "oldHostGeneration": old.entry_generation,
                    }));
                }
            }
        }
        Ok(moves)
    }

    // ts: Engine.finishFlagshipTransfer
    pub(crate) fn finish_flagship_transfer(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let timing = match resume.get("timing").and_then(serde_json::Value::as_str) {
            Some("readyStart") => TransferTiming::ReadyStart,
            Some("ready") => TransferTiming::Ready,
            _ => TransferTiming::EndReady,
        };
        let seats: Vec<String> = literal(resume.get("seats").cloned().unwrap_or(json!([])))?;
        if self.state.phase != PhaseName::Ready || seats.first().map(String::as_str) != Some(actor) {
            return Err(EngineError::Rejected("That Flagship transfer window has ended.".to_owned()));
        }
        if option == "done" {
            return self.prompt_flagship_transfers(timing, seats.get(1..).unwrap_or_default());
        }
        let entry = option.strip_prefix("move:").and_then(|index| index.parse::<usize>().ok())
            .and_then(|index| resume.get("moves").and_then(serde_json::Value::as_array).and_then(|moves| moves.get(index)))
            .ok_or_else(|| EngineError::Rejected("Choose a valid Flagship destination.".to_owned()))?;
        let text = |key: &str| entry.get(key).and_then(serde_json::Value::as_str).unwrap_or_default().to_owned();
        let number = |key: &str| entry.get(key).and_then(serde_json::Value::as_i64);
        let (source_id, host_id, old_id) = (text("sourceId"), text("hostId"), text("oldHostId"));
        let changed = || EngineError::Rejected("That Flagship destination is no longer legal.".to_owned());
        let source = self.state.instances.get(&source_id);
        let behavior = match source {
            Some(source) => self.behavior(source)?,
            None => None,
        };
        let enhancement = behavior.as_ref().and_then(|behavior| behavior.enhancement.as_ref());
        let league = enhancement.is_some_and(|e| e.league_spokesbeing == Some(true));
        if let Some(source) = source
            && league
            && (timing != TransferTiming::EndReady || counter(source, "leagueMoveTurn") == Some(self.state.turn))
        {
            return Err(EngineError::Rejected("League Spokesbeing has already moved this turn.".to_owned()));
        }
        let permission = enhancement.and_then(|e| e.flagship_transfer);
        let (Some(source), Some(host), Some(old), Some(permission)) = (
            source, self.state.instances.get(&host_id), self.state.instances.get(&old_id), permission,
        ) else {
            return Err(changed());
        };
        if (timing != TransferTiming::EndReady && permission != ReadyOrEndReady::Ready)
            || Some(source.entry_generation) != number("sourceGeneration")
            || Some(host.entry_generation) != number("hostGeneration")
            || Some(old.entry_generation) != number("oldHostGeneration")
            || !self.in_play(source)
            || source.neutralized
            || self.host_text_blanked(source)?
            || !self.in_play(old)
            || source.attached_to.as_deref() != Some(old.id.as_str())
            || source.controller_seat != actor
            || host.controller_seat != actor
            || !self.enhancement_attachment_legal(source, host)?
        {
            return Err(changed());
        }
        let turn = self.state.turn;
        let card = self.ready_card_mut(&source_id)?;
        card.attached_to = Some(host_id.clone());
        if league {
            card.effect_counters.get_or_insert_default().insert("leagueMoveTurn".to_owned(), turn)
                .map_err(|_| EngineError::Invariant("an effect counter key"))?;
            self.assign_ambassador(actor, &host_id)?;
        }
        self.check_neutralization(&old_id)?;
        self.check_neutralization(&host_id)?;
        let summary = format!(
            "{} moves to {}.",
            self.def(self.ready_card(&source_id)?)?.name,
            self.def(self.ready_card(&host_id)?)?.name,
        );
        self.log("public", &summary, None)?;
        self.prompt_flagship_transfers(timing, &seats)
    }

    // ts: Engine.applyReadyEffects
    pub(crate) fn apply_ready_effects(&mut self) -> EngineResult<()> {
        self.apply_ready_control_effects(false)?;
        self.ready_counters()?;
        let mut group_damage = Vec::new();
        for source in self.state.instances.values() {
            if self.reaction_card_ready_skip(source) {
                continue;
            }
            let Some(behavior) = self.behavior(source)? else {
                continue;
            };
            if in_play_zone(source.zone)
                && !source.neutralized
                && source.normal_damage > 0
                && behavior
                    .fleet
                    .as_ref()
                    .and_then(|fleet| fleet.ready_damage_if_damaged)
                    .is_some_and(|damage| damage.0 > 0.0)
                && !self.host_text_blanked(source)?
            {
                return unsupported("applyReadyEffects: ready damage");
            }
            if let Some(effect) = behavior.group.as_ref()
                .and_then(|group| group.ready_damage_other_race_with_base_psi.as_ref())
                && self.in_play(source)
                && !self.host_text_blanked(source)?
            {
                guard(
                    behavior.id != "group.espers" || effect.except_race != "Drakh" || effect.amount.0 != 4.0,
                    "groupReadyDamage: a different effect",
                )?;
                for target in controlled(&self.state.instances, &source.controller_seat) {
                    if self.in_play(target)
                        && self.def(target)?.primary_type == CardType::Character
                        && !self.loyal_to(target, Some(effect.except_race.as_str()))?
                        && self.resting_ability(target, AbilityName::Psi)? > 0.0
                    {
                        group_damage.push((source.id.clone(), target.id.clone()));
                    }
                }
            }
            if behavior
                .location
                .as_ref()
                .is_some_and(|l| l.ready_elder_influence.is_some())
                && self.in_play(source)
                && !source.face_down
                && !source.neutralized
                && !self.host_text_blanked(source)?
                && counter(source, "readyElder") != Some(self.state.ready_rounds)
            {
                return unsupported("applyReadyEffects: grantElderInfluence");
            }
        }
        // The oracle collects all recipients before applying any group damage.
        for (source, target) in group_damage {
            if self.effect_application_allows(&target)?
                && self.effect_source_applies(self.instance(&source)?, self.instance(&target)?, None, &[])?
            {
                self.add_direct_damage(&target, 4.0)?;
                self.check_neutralization(&target)?;
            }
        }
        self.state.ready_rounds += 1;
        self.reset_ready_turn_state();
        let seats = self.seat_ids();
        self.prompt_flagship_transfers(TransferTiming::Ready, &seats)
    }

    // ts: Engine.applyReadyControlEffects, for physical Sycophant.
    fn apply_ready_control_effects(&mut self, include_acquired_text: bool) -> EngineResult<()> {
        let rounds = self.state.ready_rounds;
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if self.reaction_card_ready_skip(source)
                || !self.in_play(source)
                || counter(source, "readyControl") == Some(rounds)
            {
                continue;
            }
            let Some(behavior) = self.behavior(source)? else { continue };
            if !behavior.character.as_ref().is_some_and(|character| {
                character.ready_control_to_highest_influence == Some(true)
            }) {
                continue;
            }
            let acquired_text = source.copied_card.as_ref().is_some_and(|copy| {
                copy.generation == source.entry_generation
                    && copy.scope == crate::model::CardInstanceCopiedCardScope::Text
            });
            if acquired_text && !include_acquired_text {
                continue;
            }
            guard(
                acquired_text || behavior.id != "character.sycophant",
                "applyReadyControlEffects: acquired text",
            )?;
            sources.push(source.id.clone());
        }
        if sources.is_empty() {
            return Ok(());
        }
        let mut highest = f64::NEG_INFINITY;
        let mut leader = None;
        for seat in active_factions(&self.state) {
            let rating = self.reader().effective_influence_rating(seat)?;
            if rating > highest {
                highest = rating;
                leader = Some(seat.seat_id.clone());
            } else if rating == highest {
                leader = None;
            }
        }
        for id in sources {
            self.instance_mut(&id)?.effect_counters.get_or_insert_default()
                .insert("readyControl".to_owned(), rounds)?;
            let Some(recipient) = leader.as_deref() else { continue };
            let source = self.instance(&id)?;
            if self.host_text_blanked(source)?
                || self.state.factions.iter().any(|seat| seat.ambassador_instance_id.as_deref() == Some(id.as_str()))
            {
                continue;
            }
            if !self.round_control_allowed(recipient, source)? {
                return Err(EngineError::Rejected("This faction cannot control that card.".to_owned()));
            }
            self.transfer_ordinary_character(&id, recipient)?;
            self.move_zone(&id, ZoneName::Support)?;
        }
        Ok(())
    }

    /// Cards that grow Psi, and enhancements that count on their host, once per Ready Round.
    fn ready_counters(&mut self) -> EngineResult<()> {
        let rounds = self.state.ready_rounds;
        for id in self.instance_ids() {
            let source = self.ready_card(&id)?;
            let growth = self
                .behavior(source)?
                .and_then(|b| b.character.as_ref().and_then(|c| c.ready_psi_growth))
                .map_or(0.0, |growth| growth.0);
            if self.reaction_card_ready_skip(source)
                || growth == 0.0
                || !self.in_play(source)
                || source.ready_counter_round == Some(rounds)
            {
                continue;
            }
            let grows =
                !self.host_text_blanked(source)? && !self.host_blocks_ability_increases(source)?;
            let growth = safe_integer(growth, "effectCounters.readyPsi")?;
            let source = self.ready_card_mut(&id)?;
            source.ready_counter_round = Some(rounds);
            if grows {
                let total = counter(source, "readyPsi").unwrap_or(0) + growth;
                source
                    .effect_counters
                    .get_or_insert_with(JsRecord::new)
                    .insert("readyPsi".to_owned(), total)?;
            }
        }
        for id in self.instance_ids() {
            let source = self.ready_card(&id)?;
            let name = self.behavior(source)?.and_then(|b| {
                b.enhancement
                    .as_ref()
                    .and_then(|e| e.ready_host_counter.as_ref())
                    .map(|spec| spec.name.clone())
            });
            let Some(name) = name else {
                continue;
            };
            let host = source.attached_to.clone().filter(|host| !host.is_empty());
            if self.reaction_card_ready_skip(source)
                || source.converted_card_type
                    != Some(EnhancementOrContingencyOrAftermath::Enhancement)
                || !self.in_play(source)
                || self.host_text_blanked(source)?
                || source.ready_counter_round == Some(rounds)
            {
                continue;
            }
            let Some(host) = host.filter(|host| {
                self.state
                    .instances
                    .get(host)
                    .is_some_and(|host| self.in_play(host))
            }) else {
                continue;
            };
            let target = self.ready_card_mut(&host)?;
            let total = counter(target, &name).unwrap_or(0) + 1;
            target
                .effect_counters
                .get_or_insert_with(JsRecord::new)
                .insert(name, total)?;
            self.ready_card_mut(&id)?.ready_counter_round = Some(rounds);
        }
        Ok(())
    }

    // ts: Engine.resetReadyTurnState
    fn reset_ready_turn_state(&mut self) {
        let turn = self.state.turn;
        for seat in &mut self.state.factions {
            seat.conflict_declared = false;
            seat.extra_card_conflict_used = Some(false);
            seat.extra_card_conflicts_used = Some(0);
            seat.heal_rotations = Vec::new();
            seat.mercenary_bids = JsRecord::new();
        }
        self.state.conflicts.retain(|conflict| {
            matches!(
                conflict.status,
                ConflictStateStatus::Initiated
                    | ConflictStateStatus::Resolved
                    | ConflictStateStatus::Postponed
            )
        });
        if self
            .state
            .forbid_sustain_until_turn
            .is_some_and(|until| turn > until)
        {
            self.state.forbid_sustain_until_turn = None;
        }
        if self
            .state
            .forbid_events_until_turn
            .is_some_and(|until| turn > until)
        {
            self.state.forbid_events_until_turn = None;
        }
        let number = turn as f64;
        if self
            .state
            .forbid_character_sponsor_until_turn
            .is_some_and(|until| number > until.0)
        {
            self.state.forbid_character_sponsor_until_turn = None;
        }
        if self
            .state
            .cannot_attack_until_turn
            .is_some_and(|until| number > until.0)
        {
            self.state.cannot_attack_until_turn = None;
        }
        if self
            .state
            .only_initiator_may_declare_until_turn
            .is_some_and(|until| number > until.0)
        {
            self.state.only_initiator_may_declare_until_turn = None;
            self.state.only_initiator_may_declare_seat = None;
        }
    }

    fn sustain_forbidden(&self) -> bool {
        self.state
            .forbid_sustain_until_turn
            .is_some_and(|until| self.state.turn <= until)
    }

    // ts: Engine.continueReadySustain, for one ordinary assistant.
    fn continue_ready_sustain(&mut self) -> EngineResult<()> {
        if self.sustain_forbidden() {
            return self.finish_ready(false, None);
        }
        if self.prompt_two_fleet_sustain()? {
            return Ok(());
        }
        let Some((source, _, label)) = self.single_assistant_sustain()? else {
            return self.finish_ready(true, None);
        };
        let chooser = self.instance(&source)?.controller_seat.clone();
        let resume = literal(json!({
            "flow": "sustain", "remaining": [], "keep": [], "keptActions": [],
        }))?;
        let choice = self.choice(json!({
            "chooserSeat": chooser, "kind": "sustain", "optional": true, "visibility": "public",
            "prompt": "Check the actions you want to continue. Their cards stay rotated.",
            "publicPrompt": "Sustain decisions are being made.",
            "options": [
                {"id": "sustain:none", "label": "Sustain nothing"},
                {"id": format!("sustain:{source}"), "label": label},
            ],
            "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.sustainRecordOptions, one ordinary leader with two healthy led fleets.
    #[expect(clippy::type_complexity, reason = "a local plan tuple")]
    fn ordinary_two_fleet_sustain(
        &self,
    ) -> EngineResult<Option<(&CardInstance, Vec<(&crate::model::CardActionRecord, &CardInstance)>)>> {
        let mut candidate = None;
        for leader in self.state.instances.values() {
            if self.reaction_card_ready_skip(leader) || !leader.rotated || !leader.sustain_leadership
                || leader.neutralized || !self.in_play(leader)
            {
                continue;
            }
            let fleets = led_fleet_ids(&self.state, leader);
            if fleets.is_empty() {
                continue;
            }
            if candidate.is_some() || fleets.len() != 2 || leader.face_down
                || leader.ready_skips.iter().flatten().any(|skip|
                    skip.turn == self.state.turn && skip.generation == leader.entry_generation)
            {
                return unsupported("continueReadySustain: a different leadership source");
            }
            self.ready_cost_guard(leader)?;
            guard(self.state.instances.values().any(|source| {
                source.attached_to.as_deref() == Some(leader.id.as_str())
                    && source.aftermath_control.is_some()
            }), "continueReadySustain: a controlled leadership source")?;
            let mut rows = Vec::new();
            for fleet in fleets {
                let target = self.instance(fleet)?;
                let action = self.state.source_actions.iter().flatten().rev().find(|action|
                    action.source_id == leader.id && action.generation == leader.entry_generation
                        && action.leading_fleet_id.as_deref() == Some(fleet)
                ).ok_or(EngineError::Unsupported("continueReadySustain: unrecorded leadership"))?;
                if action.key != "lead" || !self.fleet_leader_allowed(leader, target)? || target.normal_damage != 0
                    || target.severe_damage != 0 || target.face_down || target.neutralized
                    || action.half_leadership == Some(true) || action.boost.is_some()
                    || action.leading_fleet_generation != Some(target.entry_generation)
                {
                    return unsupported("continueReadySustain: a different leadership record");
                }
                rows.push((action, target));
            }
            rows.sort_by_key(|(record, _)| self.state.source_actions.iter().flatten()
                .position(|action| action.id == record.id).unwrap_or(usize::MAX));
            candidate = Some((leader, rows));
        }
        if candidate.is_some() {
            guard(self.state.instances.values().any(|card| {
                card.rotated && !self.reaction_card_ready_skip(card)
                    && (card.sustained_ability.is_some() || card.changeling_net.is_some())
            }) || self.state.source_actions.iter().flatten().any(|action| {
                action.martial_law.is_some() || (action.boost.is_some() && !action.canceled
                    && action.stopped != Some(true))
            }), "continueReadySustain: concurrent non-leadership actions")?;
        }
        Ok(candidate)
    }

    fn prompt_two_fleet_sustain(&mut self) -> EngineResult<bool> {
        let Some((leader, rows)) = self.ordinary_two_fleet_sustain()? else {
            return Ok(false);
        };
        let previews = !self.state.instances.values().any(|card| self.in_play(card) && card.face_down);
        let definition = self.def(leader)?;
        let leadership = self.reader().current_ability(leader, &definition, AbilityName::Leadership)?;
        let mut options = vec![json!({"id":"sustain:none","label":"Sustain nothing"})];
        for (action, fleet) in rows {
            let mut option = literal::<serde_json::Map<String, serde_json::Value>>(json!({
                "id":format!("sustain-action:{}",action.id),
                "label":format!("{}\nLead {}",definition.name,self.def(fleet)?.name)
            }))?;
            if previews {
                option.insert("leadershipSustain".to_owned(),json!({
                    "sourceRef":leader.id,"fleets":[{
                        "targetRef":fleet.id,"atRiskWithoutLeadership":false,
                        "leadership":crate::model::JsNumber(leadership)
                    }]
                }));
            }
            options.push(serde_json::Value::Object(option));
        }
        let resume = literal(json!({"flow":"sustain","remaining":[],"keep":[],"keptActions":[]}))?;
        let choice = self.choice(json!({
            "chooserSeat":leader.controller_seat,"kind":"sustain","optional":true,"visibility":"public",
            "prompt":"Check the actions you want to continue. Their cards stay rotated.",
            "publicPrompt":"Sustain decisions are being made.",
            "options":options,"min":1,"max":2
        }),resume)?;
        self.prompt(choice);
        Ok(true)
    }

    fn single_assistant_sustain(&self) -> EngineResult<Option<(String, String, String)>> {
        let mut candidate = None;
        for card in self.state.instances.values() {
            if self.reaction_card_ready_skip(card) || !card.rotated {
                continue;
            }
            guard(
                (card.sustain_leadership && !card.neutralized && self.in_play(card)
                    && !led_fleet_ids(&self.state, card).is_empty())
                    || card.changeling_net.is_some(),
                "continueReadySustain: an action that might be sustained",
            )?;
            let records: Vec<_> = self.state.source_actions.iter().flatten().filter(|action| {
                action.source_id == card.id && action.generation == card.entry_generation
                    && ((action.boost.is_some() && !action.canceled && action.stopped != Some(true))
                        || action.martial_law.is_some())
            }).collect();
            let Some(boost) = card.sustained_ability.as_deref() else {
                guard(!records.is_empty(), "continueReadySustain: an action that might be sustained")?;
                continue;
            };
            let [record] = records.as_slice() else {
                return unsupported("continueReadySustain: a different sustained record");
            };
            guard(
                candidate.is_some()
                    || boost.spec.assistant != Some(true)
                    || boost.spec.ready_lock == Some(true)
                    || boost.spec.pacification.is_some()
                    || boost.spec.mindwalkers == Some(true)
                    || self.def(card)?.primary_type != CardType::Character
                    || card.neutralized || !self.in_play(card)
                    || boost.generation != card.entry_generation
                    || record.boost.as_ref() != Some(boost)
                    || record.rotation_sequence != card.rotation_sequence
                    || record.key != "assist"
                    || record.leading_fleet_id.is_some()
                    || boost.spec.kind != crate::model::SustainedBoostSpecKind::All
                    || record.martial_law.is_some()
                    || !led_fleet_ids(&self.state, card).is_empty()
                    || self.behavior(card)?.is_some_and(|b| b.id == "character.narn-agitator")
                    || card.ready_skips.iter().flatten().any(|skip| {
                        skip.turn == self.state.turn && skip.generation == card.entry_generation
                    })
                    || self.state.instances.values().any(|source| {
                        source.aftermath_control.is_some()
                            && source.attached_to.as_deref() == Some(card.id.as_str())
                    }),
                "continueReadySustain: a different sustained assistant",
            )?;
            self.ready_cost_guard(card)?;
            let mut lines = vec![self.def(card)?.name.clone()];
            let mut positive = false;
            for entry in &boost.targets {
                let Some(target) = self.state.instances.get(&entry.id).filter(|target| {
                    self.in_play(target) && target.entry_generation == entry.generation
                }) else {
                    continue;
                };
                let name = if target.face_down { "a face-down card".to_owned() } else { self.def(target)?.name.clone() };
                let mut bonuses = Vec::new();
                for bonus in target.continuous.iter().filter(|bonus| {
                    bonus.sustain_action_id.as_deref() == Some(boost.id.as_str()) && bonus.amount > 0
                }) {
                    let ability = js_name(&bonus.ability)
                        .ok_or(EngineError::Invariant("an assistant bonus ability"))?;
                    let mut letters = ability.chars();
                    let first = letters.next().ok_or(EngineError::Invariant("an empty assistant ability"))?;
                    bonuses.push(format!("+{} {}{}", bonus.amount, first.to_ascii_uppercase(), letters.as_str()));
                }
                positive |= !bonuses.is_empty();
                lines.push(if bonuses.is_empty() {
                    format!("Continue effect on {name}")
                } else {
                    format!("{} for {name}", bonuses.join(", "))
                });
            }
            guard(!positive, "continueReadySustain: an assistant with no live bonus")?;
            candidate = Some((card.id.clone(), record.id.clone(), lines.join("\n")));
        }
        Ok(candidate)
    }

    pub(super) fn answer_assistant_sustain(
        &mut self, actor: &str, pending: &PendingChoice, options: &[String],
    ) -> EngineResult<()> {
        guard(
            !["remaining", "keep", "keptActions"].iter().all(|key| {
                pending.resume.get(*key).and_then(|value| value.as_array()).is_some_and(Vec::is_empty)
            }) || self.sustain_forbidden(),
            "finishSustain: a different sustain choice",
        )?;
        if let Some((leader, rows)) = self.ordinary_two_fleet_sustain()? {
            let changed = || EngineError::Rejected("That sustained action changed.".to_owned());
            if leader.controller_seat != actor {
                return Err(changed());
            }
            let source = leader.id.clone();
            if matches!(options, [only] if only == "sustain:none") {
                return self.finish_ready(true, None);
            }
            let mut selected = Vec::new();
            for option in options {
                let id = option.strip_prefix("sustain-action:").ok_or_else(changed)?;
                if selected.iter().any(|old| old == id)
                    || !rows.iter().any(|(record, _)| record.id == id)
                {
                    return Err(changed());
                }
                selected.push(id.to_owned());
            }
            if selected.is_empty() {
                return Err(changed());
            }
            for record in self.state.source_actions.iter_mut().flatten()
                .filter(|record| selected.contains(&record.id))
            {
                record.boost_until_turn = Some(self.state.turn);
            }
            return self.finish_ready_with_leadership(true, None, Some((&source, &selected)), false);
        }
        let [option] = options else {
            return Err(EngineError::Rejected("Choose actions or sustain nothing.".to_owned()));
        };
        if option == "sustain:none" {
            self.single_assistant_sustain()?;
            return self.finish_ready(true, None);
        }
        let Some((source, record, _)) = self.single_assistant_sustain()? else {
            return Err(EngineError::Rejected("That action cannot be sustained.".to_owned()));
        };
        if self.instance(&source)?.controller_seat != actor
            || option.strip_prefix("sustain:") != Some(source.as_str())
        {
            return Err(EngineError::Rejected("That action cannot be sustained.".to_owned()));
        }
        let saved = self.state.source_actions.iter_mut().flatten()
            .find(|action| action.id == record)
            .ok_or(EngineError::Invariant("the selected assistant action"))?;
        saved.boost_until_turn = Some(self.state.turn);
        self.finish_ready(true, Some((&source, &record)))
    }

    // ts: Engine.finishReady, with an optional single preserved assistant.
    fn finish_ready(&mut self, kept_actions: bool, assistant: Option<(&str, &str)>) -> EngineResult<()> {
        if assistant.is_none() {
            let mut special = None;
            let mut keep = None;
            for source in self.state.instances.values() {
                if source.rotated && !self.host_text_blanked(source)?
                    && self.behavior(source)?.is_some_and(|behavior| {
                        behavior.character.as_ref().is_some_and(|character| {
                            character.cannot_ready_if_led_fleet_would_neutralize == Some(true)
                        })
                    })
                {
                    guard(special.is_some(), "finishReady: multiple restricted leaders")?;
                    special = Some(source.id.as_str());
                    if self.led_fleet_ready_risk(source, true)? {
                        let records: Vec<_> = self.state.source_actions.iter().flatten()
                            .filter(|action| action.source_id == source.id && action.generation == source.entry_generation
                                && action.leading_fleet_id.as_deref().is_some_and(|id| !id.is_empty())
                                && !action.canceled && action.stopped != Some(true))
                            .map(|action| action.id.clone()).collect();
                        keep = Some((source.id.clone(), records));
                    }
                }
            }
            if special.is_some() {
                return self.finish_ready_with_leadership(
                    kept_actions, None, keep.as_ref().map(|(id, records)| (id.as_str(), records.as_slice())), true,
                );
            }
        }
        self.finish_ready_with_leadership(kept_actions, assistant, None, false)
    }

    pub(super) fn probe_finish_ordinary_ready(&mut self, kept_actions: bool) -> EngineResult<()> {
        self.finish_ready(kept_actions, None)
    }

    fn finish_ready_with_leadership(
        &mut self, kept_actions: bool, assistant: Option<(&str, &str)>,
        leadership: Option<(&str, &[String])>, restricted_leadership_checked: bool,
    ) -> EngineResult<()> {
        let mut fees = Vec::new();
        for host in self.state.instances.values() {
            if host.rotated && self.in_play(host) && !host.neutralized
                && let Some(cost) = self.fame_ready_fee(host)?.filter(|cost| *cost > 0.0)
                && !self.host_readying_blocked(host)?
            {
                if leadership.is_some_and(|(source, _)| source == host.id) {
                    continue;
                }
                guard(assistant.is_some() || leadership.is_some(), "promptReadyRoundFees: concurrent sustain")?;
                fees.push(FameReadyFee {
                    id: host.id.clone(),
                    generation: host.entry_generation,
                    controller: host.controller_seat.clone(),
                    cost: crate::model::JsNumber(cost),
                });
            }
        }
        if !fees.is_empty() {
            guard(restricted_leadership_checked, "finishReady: a restricted leader with Ready fees")?;
            return self.prompt_fame_ready_fee(&fees, &[], kept_actions);
        }
        self.finish_ready_after_fees(kept_actions, assistant, &[], leadership, restricted_leadership_checked)
    }

    fn finish_ready_after_fees(
        &mut self, kept_actions: bool, assistant: Option<(&str, &str)>, kept_fame: &[String],
        leadership: Option<(&str, &[String])>, restricted_leadership_checked: bool,
    ) -> EngineResult<()> {
        let turn = self.state.turn;
        self.finish_ready_guards(restricted_leadership_checked)?;
        if kept_actions {
            let stopped: Vec<usize> = self
                .state
                .source_actions
                .iter()
                .flatten()
                .enumerate()
                .filter(|(_, action)| {
                    assistant.is_none_or(|(_, record)| action.id != record)
                        && leadership.is_none_or(|(_, records)| !records.contains(&action.id))
                        && !self
                        .state
                        .instances
                        .get(&action.source_id)
                        .is_some_and(|source| self.reaction_card_ready_skip(source))
                        && (action.boost.is_some()
                            || action
                                .leading_fleet_id
                                .as_deref()
                                .is_some_and(|fleet| !fleet.is_empty())
                            || action.martial_law.is_some()
                            || action.key == "copy-entry:changeling")
                })
                .map(|(index, _)| index)
                .collect();
            for index in stopped {
                if let Some(action) = self
                    .state
                    .source_actions
                    .as_mut()
                    .and_then(|actions| actions.get_mut(index))
                {
                    action.stopped = Some(true);
                }
            }
        }
        if self.state.ready_resources_open != Some(true) {
            let skipping: Vec<bool> = self
                .state
                .factions
                .iter()
                .map(|seat| self.reaction_ready_skip(&seat.seat_id))
                .collect();
            for (seat, skip) in self.state.factions.iter_mut().zip(skipping) {
                if !skip {
                    seat.applied_influence = 0;
                    seat.restricted_restorations = Some(Vec::new());
                }
            }
        }
        self.collect_ready_payments(ReadyOrEndReady::Ready)?;
        for id in self.instance_ids() {
            let keep = assistant.is_some_and(|(source, _)| id == source)
                || leadership.is_some_and(|(source, _)| id == source) || kept_fame.contains(&id);
            self.ready_one_card(&id, turn, keep)?;
        }
        if let Some((source, _)) = assistant {
            // Other teardown may invalidate the selected source. Keep that mode guarded.
            guard(
                self.single_assistant_sustain()?.is_none(),
                "finishReady: assistant sustain changed during readying",
            )?;
            guard(self.instance(source)?.sustained_ability.is_none(), "finishReady: a stale assistant")?;
        }
        guard(
            self.state.instances.values().any(|card| {
                card.sustained_ability.is_some() && assistant.is_none_or(|(source, _)| card.id != source)
            }),
            "finishReady: a sustained ability",
        )?;
        self.apply_automatic_ready_healing()?;
        for id in self.instance_ids() {
            self.check_neutralization(&id)?;
        }
        self.apply_ready_control_effects(true)?;
        self.begin_ready_healing()
    }

    /// A led fleet that would be neutralized keeps its leader rotated, and some cards charge to
    /// ready; neither is translated.
    fn finish_ready_guards(&self, restricted_leadership_checked: bool) -> EngineResult<()> {
        for source in self.state.instances.values() {
            if !restricted_leadership_checked && source.rotated
                && self.behavior(source)?.is_some_and(|b| {
                    b.character
                        .as_ref()
                        .is_some_and(|c| c.cannot_ready_if_led_fleet_would_neutralize == Some(true))
                })
                && !self.host_text_blanked(source)?
            {
                return unsupported("ledFleetWouldNeutralizeOnReady");
            }
            if source.rotated && self.in_play(source) && !source.neutralized {
                guard(
                    self.reader().has_active_group_suppression(source),
                    "promptReadyRoundFees: group suppression",
                )?;
                for attached in self.reader().attached_cards(&source.id) {
                    guard(
                        self.behavior(attached)?.is_some_and(|b| {
                            b.enhancement
                                .as_ref()
                                .is_some_and(|e| e.host_ready_round_cost.is_some())
                                || b.aftermath.as_ref().is_some_and(|a| {
                                    a.recovery_constraint == Some(AftermathBehaviorRecoveryConstraint::Fame)
                                        && b.id != "aftermath.the-price-of-fame"
                                })
                        }),
                        "promptReadyRoundFees",
                    )?;
                }
            }
        }
        Ok(())
    }

    // ts: Engine.collectReadyPayments
    fn collect_ready_payments(&mut self, timing: ReadyOrEndReady) -> EngineResult<()> {
        let turn = self.state.turn;
        let payments = self.state.ready_payments.take().unwrap_or_default();
        let due = |payment: &crate::model::ReadyPayments| {
            payment.turn == turn && payment.timing == timing
        };
        for payment in payments.iter().filter(|payment| due(payment)) {
            let recipient = faction(&self.state, &payment.seat_id)?;
            guard(
                !recipient.eliminated && !self.reaction_ready_skip(&recipient.seat_id),
                "collectReadyPayments",
            )?;
        }
        self.state.ready_payments = Some(
            payments
                .into_iter()
                .filter(|payment| !due(payment) && payment.turn >= turn)
                .collect(),
        );
        Ok(())
    }

    /// The per-card step of `finishReady`: end what is not kept, then ready the card.
    fn ready_one_card(&mut self, id: &str, turn: i64, keep: bool) -> EngineResult<()> {
        let card = self.ready_card(id)?;
        if self.reaction_card_ready_skip(card) {
            return Ok(());
        }
        if keep {
            let card = self.ready_card_mut(id)?;
            let generation = card.entry_generation;
            if let Some(skips) = card.ready_skips.as_mut() {
                skips.retain(|skip| skip.turn > turn && skip.generation == generation);
            }
            return Ok(());
        }
        if card.sustained_ability.is_some() {
            self.stop_sustained_ability(id)?;
        }
        let generation = self.ready_card(id)?.entry_generation;
        for action in self.state.source_actions.iter_mut().flatten() {
            if action.source_id == id
                && action.generation == generation
                && (action.boost.is_some()
                    || action
                        .leading_fleet_id
                        .as_deref()
                        .is_some_and(|fleet| !fleet.is_empty()))
            {
                action.stopped = Some(true);
            }
        }
        let card = self.ready_card_mut(id)?;
        card.leader_of = None;
        card.additional_leader_of = None;
        let card = self.ready_card(id)?;
        let skips_ready = card
            .ready_skips
            .iter()
            .flatten()
            .any(|skip| skip.generation == card.entry_generation && skip.turn == turn);
        if card.rotated && !card.neutralized && !skips_ready && !self.host_readying_blocked(card)? {
            if let Some(cost) = self.fame_ready_fee(card)? {
                let controller = card.controller_seat.clone();
                let name = self.def(card)?.name.clone();
                if self.payment_spendable(faction(&self.state, &controller)?)? < cost {
                    self.log("public", &format!("{name} remains rotated (cannot pay ready cost)."), None)?;
                } else if cost == 0.0 || self.pay_influence(&controller, cost)?.is_none() {
                    self.ready_card_mut(id)?.rotated = false;
                    if cost > 0.0 {
                        self.log("public", &format!("{} pays {cost} to ready {name}.", self.name(&controller)), None)?;
                    }
                }
            } else {
                self.ready_cost_guard(card)?;
                self.ready_card_mut(id)?.rotated = false;
            }
        }
        let card = self.ready_card_mut(id)?;
        let generation = card.entry_generation;
        if let Some(skips) = card.ready_skips.as_mut() {
            skips.retain(|skip| skip.turn > turn && skip.generation == generation);
        }
        card.sustain_leadership = false;
        Ok(())
    }

    fn fame_ready_fee(&self, host: &CardInstance) -> EngineResult<Option<f64>> {
        let mut sources = 0;
        let mut other_cost = false;
        for attached in self.reader().attached_cards(&host.id) {
            if attached.neutralized || !in_play_zone(attached.zone) {
                continue;
            }
            let Some(behavior) = self.behavior(attached)? else {
                continue;
            };
            if let Some(aftermath) = behavior.aftermath.as_ref() {
                if aftermath.recovery_constraint == Some(AftermathBehaviorRecoveryConstraint::Fame)
                    && !self.host_text_blanked(attached)?
                {
                    guard(behavior.id != "aftermath.the-price-of-fame", "finishReady: another Fame source")?;
                    sources += 1;
                }
                other_cost |= aftermath.host_ready_influence_cost.is_some()
                    || aftermath.host_ready_double_printed_cost_and_discard == Some(true);
            }
            other_cost |= behavior.enhancement.as_ref().is_some_and(|e| e.host_ready_round_cost.is_some());
        }
        if sources == 0 {
            return Ok(None);
        }
        guard(other_cost || self.reader().has_active_group_suppression(host), "finishReady: combined Ready fees")?;
        Ok(Some(self.mark_total(host, crate::model::MarkName::Destiny)? * f64::from(sources)))
    }

    fn prompt_fame_ready_fee(
        &mut self,
        remaining: &[FameReadyFee],
        keep: &[String],
        kept_actions: bool,
    ) -> EngineResult<()> {
        let Some(entry) = remaining.first() else {
            return self.finish_ready_after_fees(kept_actions, None, keep, None, false);
        };
        let mut seat = faction(&self.state, &entry.controller)?.clone();
        seat.applied_influence = 0;
        let mut options = Vec::new();
        if self.payment_spendable(&seat)? >= entry.cost.0 {
            options.push(json!({"id": "pay", "label": format!("Apply {} and ready", entry.cost.0)}));
        }
        options.push(json!({"id": "decline", "label": "Do not pay; leave rotated"}));
        let mut resume: serde_json::Map<String, serde_json::Value> = literal(json!({
            "flow": "ready-round-fee", "remaining": remaining, "keep": keep,
        }))?;
        if kept_actions {
            resume.insert("keptActions".to_owned(), json!([]));
        }
        let choice = self.choice(json!({
            "questionSourceId": entry.id, "chooserSeat": entry.controller, "kind": "list",
            "optional": false, "visibility": "public", "options": options, "min": 1, "max": 1,
            "prompt": format!("Apply {} influence to ready {}?", entry.cost.0, self.def(self.instance(&entry.id)?)?.name),
            "publicPrompt": "A player is choosing whether to pay a Ready-round cost.",
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn answer_fame_ready_fee(
        &mut self, actor: &str, pending: &PendingChoice, option: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let changed = || EngineError::Rejected("That Ready payment changed.".to_owned());
        let remaining: Vec<FameReadyFee> = literal(resume.get("remaining").cloned().ok_or_else(changed)?)?;
        let (entry, rest) = remaining.split_first().ok_or_else(changed)?;
        let host = self.instance(&entry.id)?;
        if entry.controller != actor || host.controller_seat != actor
            || host.entry_generation != entry.generation
            || self.fame_ready_fee(host)? != Some(entry.cost.0)
        {
            return Err(changed());
        }
        let mut keep: Vec<String> = literal(resume.get("keep").cloned().ok_or_else(changed)?)?;
        if option == "decline" {
            keep.push(entry.id.clone());
        } else if option != "pay" {
            return Err(EngineError::Rejected("Choose whether to pay.".to_owned()));
        }
        guard(
            resume.get("keptActions").is_some_and(|ids| ids.as_array().is_none_or(|ids| !ids.is_empty())),
            "ready-round-fee: sustained actions",
        )?;
        self.prompt_fame_ready_fee(rest, &keep, resume.get("keptActions").is_some())
    }

    /// `Engine.ledFleetWouldNeutralizeOnReady` for the one Ready target query.
    pub(crate) fn led_fleet_would_neutralize_on_ready(&self, host: &CardInstance) -> EngineResult<bool> {
        self.led_fleet_ready_risk(host, false)
    }

    fn led_fleet_ready_risk(&self, host: &CardInstance, normal_ready: bool) -> EngineResult<bool> {
        if self.host_text_blanked(host)?
            || !self.behavior(host)?.is_some_and(|behavior| {
                behavior.character.as_ref().is_some_and(|character| {
                    character.cannot_ready_if_led_fleet_would_neutralize == Some(true)
                })
            })
        {
            return Ok(false);
        }

        let fleet_ids = led_fleet_ids(&self.state, host);
        let mut simulated = self.state.clone();
        for card in simulated.instances.values_mut() {
            if normal_ready || card.id == host.id {
                card.rotated = false;
                card.leader_of = None;
                card.additional_leader_of = None;
            }
        }
        for action in simulated.source_actions.iter_mut().flatten() {
            if (action.source_id == host.id
                && action.generation == host.entry_generation
                && action.leading_fleet_id.as_deref().is_some_and(|id| !id.is_empty()))
                || normal_ready && (action.boost.is_some()
                    || action.leading_fleet_id.as_deref().is_some_and(|id| !id.is_empty()))
            {
                action.stopped = Some(true);
            }
        }

        for fleet_id in fleet_ids {
            let Some(fleet) = self.state.instances.get(fleet_id) else {
                continue;
            };
            if !self.in_play(fleet) || fleet.neutralized || fleet.normal_damage <= 0 {
                continue;
            }
            let simulated_fleet = simulated
                .instances
                .get(fleet_id)
                .ok_or(EngineError::Invariant("a led fleet in the ready simulation"))?;
            let definition = self.def(fleet)?;
            let ability = self
                .reader_over(&simulated)
                .pre_damage_ability(simulated_fleet, &definition, AbilityName::Military, &[])?;
            if fleet.normal_damage as f64 >= ability {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.hostReadyingBlocked
    pub(crate) fn host_readying_blocked(&self, host: &CardInstance) -> EngineResult<bool> {
        self.host_readying_blocked_inner(host, true)
    }

    /// Other Ready target restrictions; this query evaluates the led-fleet clause separately.
    pub(crate) fn ready_target_blocked_except_led_fleet(
        &self,
        host: &CardInstance,
    ) -> EngineResult<bool> {
        self.host_readying_blocked_inner(host, false)
    }

    fn host_readying_blocked_inner(
        &self,
        host: &CardInstance,
        reject_led_fleet_rule: bool,
    ) -> EngineResult<bool> {
        let turn = self.state.turn;
        if host
            .event_ready_locks
            .iter()
            .flatten()
            .any(|lock| lock.generation == host.entry_generation && lock.until_turn >= turn)
        {
            return Ok(true);
        }
        guard(
            self.state.source_actions.iter().flatten().any(|action| {
                action.boost.as_ref().is_some_and(|boost| {
                    boost.spec.ready_lock == Some(true)
                        && boost.targets.iter().any(|target| {
                            target.id == host.id && target.generation == host.entry_generation
                        })
                })
            }) || self.state.instances.values().any(|source| {
                source
                    .sustained_ability
                    .as_ref()
                    .is_some_and(|boost| boost.spec.ready_lock == Some(true))
            }),
            "hostReadyingBlocked: a ready lock",
        )?;
        let mut attached_cannot = false;
        // ts: Engine.liveHostEnhancements
        for source in self.reader().attached_cards(&host.id) {
            if source.attached_to.as_deref() != Some(host.id.as_str())
                || !self.in_play(source)
                || source.neutralized
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let Some(behavior) = self.behavior(source)? else {
                continue;
            };
            if behavior.aftermath.as_ref().is_some_and(|a| {
                a.recovery_constraint == Some(AftermathBehaviorRecoveryConstraint::Incantation)
            }) {
                return Ok(true);
            }
            attached_cannot |= behavior
                .enhancement
                .as_ref()
                .is_some_and(|e| e.host_cannot_ready == Some(true));
        }
        for source in self.state.instances.values() {
            guard(
                source.aftermath_control.is_some()
                    && source.attached_to.as_deref() == Some(host.id.as_str())
                    && self.behavior(source)?.is_some_and(|b| {
                        b.aftermath
                            .as_ref()
                            .is_some_and(|a| a.walkabout == Some(true))
                    }),
                "walkaboutRestriction",
            )?;
        }
        // R2: a character that readies only during the Ready round.
        if self.state.phase != PhaseName::Ready
            && !self.host_text_blanked(host)?
            && self.behavior(host)?.is_some_and(|rule| {
                rule.character.as_ref().is_some_and(|c| c.ready_only_during_ready == Some(true))
            })
        {
            return Ok(true);
        }
        Ok(attached_cannot || reject_led_fleet_rule && self.led_fleet_would_neutralize_on_ready(host)?)
    }

    // ts: Engine.hostReadyInfluenceCost
    /// A card that must pay to ready, or is discarded for doing so, is not translated.
    pub(crate) fn ready_cost_guard(&self, card: &CardInstance) -> EngineResult<()> {
        guard(
            self.reader().has_active_group_suppression(card),
            "hostReadyInfluenceCost: group suppression",
        )?;
        for attached in self.reader().attached_cards(&card.id) {
            if attached.attached_to.as_deref() != Some(card.id.as_str()) {
                continue;
            }
            guard(
                self.behavior(attached)?.is_some_and(|b| {
                    b.aftermath.as_ref().is_some_and(|a| {
                        a.host_ready_influence_cost.is_some()
                            || a.recovery_constraint
                                == Some(AftermathBehaviorRecoveryConstraint::Fame)
                            || a.host_ready_double_printed_cost_and_discard == Some(true)
                    }) || b
                        .enhancement
                        .as_ref()
                        .is_some_and(|e| e.host_ready_round_cost.is_some())
                }),
                "finishReady: a ready cost",
            )?;
        }
        Ok(())
    }

    // ts: Engine.hostReadyInfluenceCost
    /// Quotes the live Fame and host Ready fees supported by the native cost readers.
    pub(crate) fn host_ready_influence_cost(&self, card: &CardInstance) -> EngineResult<f64> {
        let ready_phase = self.state.phase == PhaseName::Ready;
        if ready_phase && self.reader().has_active_group_suppression(card) {
            return Err(EngineError::Unsupported("hostReadyInfluenceCost: group suppression"));
        }
        let mut cost = 0.0;
        for attached in self.reader().attached_cards(&card.id) {
            if attached.attached_to.as_deref() != Some(card.id.as_str())
                || attached.neutralized
                || !in_play_zone(attached.zone)
            {
                continue;
            }
            let Some(behavior) = self.behavior(attached)? else { continue; };
            let aftermath = behavior.aftermath.as_ref();
            if let Some(amount) = aftermath.and_then(|a| a.host_ready_influence_cost) {
                cost += amount.0;
            }
            if self.host_text_blanked(attached)? {
                continue;
            }
            if aftermath.is_some_and(|a| a.recovery_constraint == Some(AftermathBehaviorRecoveryConstraint::Fame)) {
                cost += self.mark_total(card, crate::model::MarkName::Destiny)?;
            }
            if ready_phase
                && let Some(amount) = behavior.enhancement.as_ref().and_then(|e| e.host_ready_round_cost) {
                    cost += amount.0;
                }
            if aftermath.is_some_and(|a| a.host_ready_double_printed_cost_and_discard == Some(true)) {
                return Err(EngineError::Unsupported("hostReadyInfluenceCost: double printed cost"));
            }
        }
        Ok(cost)
    }
    // ts: the ordinary automatic normal healing in Engine.finishReady, for Drazi War Fleet.
    fn apply_automatic_ready_healing(&mut self) -> EngineResult<()> {
        for id in self.instance_ids() {
            let card = self.instance(&id)?;
            if card.neutralized
                || self.reaction_card_ready_skip(card)
                || !in_play_zone(card.zone)
                || card.normal_damage <= 0
            {
                continue;
            }
            let own = if self.host_text_blanked(card)? {
                0.0
            } else {
                self.behavior(card)?
                    .and_then(|b| {
                        b.fleet
                            .as_ref()
                            .and_then(|f| f.ready_heal)
                            .or_else(|| b.character.as_ref().and_then(|c| c.ready_heal))
                            .or_else(|| b.location.as_ref().and_then(|l| l.ready_heal))
                    })
                    .map_or(0.0, |heal| heal.0)
            };
            let attached: f64 = self
                .active_host_enhancements(card)?
                .iter()
                .map(|e| e.host_ready_heal.map_or(0.0, |heal| heal.0))
                .sum();
            if own + attached <= 0.0 {
                continue;
            }
            guard(
                self.def(card)?.primary_type != CardType::Fleet,
                "finishReady: ready healing",
            )?;
            if card.normal_damage <= 0 || self.fleet_damage_removal_blocked(card)? {
                continue;
            }
            let removed = (card.normal_damage as f64 - self.normal_damage_floor(card)?)
                .clamp(0.0, own + attached);
            guard(
                self.healing_influence_cost(card, removed)? != 0.0,
                "finishReady: paid ready healing",
            )?;
            let removed = safe_integer(removed, "Ready healing amount")?;
            self.instance_mut(&id)?.normal_damage -= removed;
        }
        Ok(())
    }

    // ts: Engine.beginReadyHealing
    /// A source of Ready healing that chooses an amount is not translated.
    pub(crate) fn begin_ready_healing(&mut self) -> EngineResult<()> {
        let rounds = self.state.ready_rounds;
        for source in self.state.instances.values() {
            if self.reaction_card_ready_skip(source)
                || !self.in_play(source)
                || source.ready_healing_round == Some(rounds)
            {
                continue;
            }
            let Some(behavior) = self.behavior(source)? else {
                continue;
            };
            let own = behavior
                .character
                .as_ref()
                .is_some_and(|c| c.ready_healing.is_some());
            if !own
                && !behavior
                    .aftermath
                    .as_ref()
                    .is_some_and(|a| a.ready_healing.is_some())
            {
                continue;
            }
            let target = if own {
                Some(source.id.as_str())
            } else {
                source.attached_to.as_deref()
            };
            guard(
                !self.host_text_blanked(source)?
                    && target
                        .and_then(|target| self.state.instances.get(target))
                        .is_some_and(|target| self.in_play(target)),
                "promptReadyHealing",
            )?;
        }
        self.state.ready_healing_queue = None;
        self.finish_ready_benefits()
    }

    // ts: Engine.finishReadyBenefits
    fn finish_ready_benefits(&mut self) -> EngineResult<()> {
        self.apocalypse_ready_guard()?;
        let mut gains: Vec<(String, i64)> = Vec::new();
        for card in self.state.instances.values() {
            if !in_play_zone(card.zone) || card.neutralized {
                continue;
            }
            let extra = self
                .behavior(card)?
                .and_then(|b| b.character.as_ref().and_then(|c| c.extra_apply_per_turn))
                .map_or(0.0, |extra| extra.0);
            if extra > 0.0 {
                gains.push((
                    card.controller_seat.clone(),
                    safe_integer(extra, "temporaryInfluence")?,
                ));
            }
        }
        for card in self.state.instances.values() {
            if card.neutralized || !in_play_zone(card.zone) {
                continue;
            }
            let per_location = self
                .behavior(card)?
                .and_then(|b| {
                    b.aftermath
                        .as_ref()
                        .and_then(|a| a.host_extra_apply_per_loyal_location)
                })
                .map_or(0.0, |per| per.0);
            let Some(host) = card
                .attached_to
                .as_deref()
                .filter(|_| per_location != 0.0)
                .and_then(|host| self.state.instances.get(host))
            else {
                continue;
            };
            let seat = faction(&self.state, &host.controller_seat)?;
            let mut loyal = 0.0;
            for location in self.state.instances.values() {
                if location.controller_seat == seat.seat_id
                    && in_play_zone(location.zone)
                    && self.def(location)?.primary_type == CardType::Location
                    && self.loyal_to(location, Some(&seat.race))?
                {
                    loyal += 1.0;
                }
            }
            if loyal > 0.0 {
                gains.push((
                    seat.seat_id.clone(),
                    safe_integer(per_location * loyal, "temporaryInfluence")?,
                ));
            }
        }
        for (seat_id, amount) in gains {
            let seat = self
                .state
                .factions
                .iter_mut()
                .find(|seat| seat.seat_id == seat_id)
                .ok_or_else(|| EngineError::Rejected(format!("Unknown seat {seat_id}")))?;
            seat.temporary_influence += amount;
        }
        self.calculate_initiative()?;
        self.end_ready_mark_payment_guard()?;
        self.collect_ready_payments(ReadyOrEndReady::EndReady)?;
        let seats = self.seat_ids();
        self.prompt_flagship_transfers(TransferTiming::EndReady, &seats)
    }

    // ts: Engine.apocalypseReady
    fn apocalypse_ready_guard(&self) -> EngineResult<()> {
        if self.state.phase != PhaseName::Ready {
            return Ok(());
        }
        for card in self.state.instances.values() {
            if self.in_play(card)
                && !card.face_down
                && !card.rotated
                && !card.neutralized
                && !self.host_text_blanked(card)?
                && self.behavior(card)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .is_some_and(|e| e.apocalypse_box == Some(true))
                })
                && !self.reaction_card_ready_skip(card)
            {
                return unsupported("apocalypseReady");
            }
        }
        Ok(())
    }

    // ts: Engine.applyEndReadyMarkPayments
    fn end_ready_mark_payment_guard(&self) -> EngineResult<()> {
        let rounds = self.state.ready_rounds;
        for source in self.state.instances.values() {
            if self.behavior(source)?.is_some_and(|b| {
                b.enhancement
                    .as_ref()
                    .is_some_and(|e| e.end_ready_apply_per_faction_mark.is_some())
            }) && self.in_play(source)
                && !self.host_text_blanked(source)?
                && counter(source, "markPaymentReady") != Some(rounds)
            {
                return unsupported("applyEndReadyMarkPayments");
            }
        }
        Ok(())
    }

    // ts: Engine.promptOrderedDiscardEndReady, the printed Blue Narn ability.
    pub(super) fn prompt_ordered_discard_end_ready(
        &mut self,
        saved_queue: Option<Vec<crate::model::IdGeneration>>,
    ) -> EngineResult<()> {
        let queue = if let Some(queue) = saved_queue {
            queue
        } else {
            let mut queue = Vec::new();
            for card in self.state.instances.values() {
                if !self.reaction_card_ready_skip(card)
                    && self.behavior(card)?.is_some_and(|b| {
                        activated_of(&b).is_some_and(|a| a.end_ready_influence_cost.is_some())
                    })
                {
                    queue.push(crate::model::IdGeneration { id: card.id.clone(), generation: card.entry_generation });
                }
            }
            queue
        };
        for (index, entry) in queue.iter().enumerate() {
            let Some(card) = self.state.instances.get(&entry.id) else {
                continue;
            };
            let Some((actor, cost)) = self.ready_discard_source(&card.controller_seat, entry)? else {
                continue;
            };
            if self.payment_spendable(faction(&self.state, &actor)?)? < cost
                || self.ordered_discard_candidates(&actor, crate::model::ActivatedBehaviorOrderedDiscard::TopToDeck)?.is_empty()
            {
                continue;
            }
            let resume = literal(serde_json::json!({"flow": "ordered-discard-ready", "queue": queue.iter().skip(index).collect::<Vec<_>>()}))?;
            let choice = self.choice(serde_json::json!({
                "questionSourceId": entry.id, "chooserSeat": actor, "kind": "list",
                "optional": true, "visibility": "public",
                "prompt": "Rotate Blue Narn and apply 7 influence to move another player's top discard to the bottom of their deck?",
                "publicPrompt": "Blue Narn may act at the end of the Ready Round.",
                "options": [
                    {"id": "use", "label": "Apply 7 influence and use Blue Narn"},
                    {"id": "decline", "label": "Decline"},
                ],
                "min": 1, "max": 1,
            }), resume)?;
            self.prompt(choice);
            return Ok(());
        }
        self.leave_ready()
    }

    fn ready_discard_source(
        &self, actor: &str, entry: &crate::model::IdGeneration,
    ) -> EngineResult<Option<(String, f64)>> {
        let Some(card) = self.state.instances.get(&entry.id).filter(|card| {
            card.entry_generation == entry.generation
        }) else {
            return Ok(None);
        };
        let Some(behavior) = self.behavior(card)? else {
            return Ok(None);
        };
        let Some(ability) = activated_of(&behavior) else {
            return Ok(None);
        };
        let Some(cost) = ability.end_ready_influence_cost else {
            return Ok(None);
        };
        guard(
            behavior.id != "character.blue-narn"
                || ability.ordered_discard != Some(crate::model::ActivatedBehaviorOrderedDiscard::TopToDeck)
                || !ability.rotate
                || cost.0 != 7.0,
            "promptOrderedDiscardEndReady: a different ability",
        )?;
        Ok(self.ordered_discard_source_legal(actor, card, ability)?
            .then(|| (card.controller_seat.clone(), cost.0)))
    }

    pub(super) fn answer_ordered_discard_ready(
        &mut self, actor: &str, pending: &PendingChoice, option: &str,
    ) -> EngineResult<()> {
        let queue: Vec<crate::model::IdGeneration> = literal(pending.resume.get("queue").cloned().unwrap_or(serde_json::Value::Null))?;
        let source = queue.first().ok_or(EngineError::Invariant("an empty Ready discard queue"))?;
        if option == "decline" {
            return self.prompt_ordered_discard_end_ready(Some(queue.iter().skip(1).cloned().collect()));
        }
        let Some((_, cost)) = self.ready_discard_source(actor, source)? else {
            return Err(EngineError::Rejected("That discard ability is unavailable.".to_owned()));
        };
        if option != "use" || self.payment_spendable(faction(&self.state, actor)?)? < cost {
            return Err(EngineError::Rejected("That discard ability is unavailable.".to_owned()));
        }
        self.prompt_ordered_discard_target(actor, source, Some(&queue), crate::model::ActivatedBehaviorOrderedDiscard::TopToDeck)
    }

    pub(super) fn begin_blue_narn_discard(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        guard(self.state.phase != PhaseName::Action, "ordered-discard-target: outside Action")?;
        let source = crate::model::IdGeneration {
            id: id.to_owned(),
            generation: self.instance(id)?.entry_generation,
        };
        if self.ready_discard_source(actor, &source)?.is_none() {
            return Err(EngineError::Rejected("That discard ability is unavailable.".to_owned()));
        }
        self.prompt_ordered_discard_target(actor, &source, None, crate::model::ActivatedBehaviorOrderedDiscard::TopToDeck)
    }

    pub(super) fn begin_crystal_ball_discard(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        guard(self.state.phase != PhaseName::Action, "ordered-discard-target: outside Action")?;
        let source = crate::model::IdGeneration {
            id: id.to_owned(), generation: self.instance(id)?.entry_generation,
        };
        if !self.crystal_ball_discard_source(actor, &source)? {
            return Err(EngineError::Rejected("That discard ability is unavailable.".to_owned()));
        }
        self.prompt_ordered_discard_target(actor, &source, None, crate::model::ActivatedBehaviorOrderedDiscard::BottomToDeck)
    }

    fn crystal_ball_discard_source(&self, actor: &str, source: &crate::model::IdGeneration) -> EngineResult<bool> {
        let Some(card) = self.state.instances.get(&source.id).filter(|card| card.entry_generation == source.generation) else {
            return Ok(false);
        };
        let behavior = self.behavior(card)?;
        let Some(ability) = behavior.as_deref().filter(|behavior| behavior.id == "enhancement.galens-crystal-ball")
            .and_then(|behavior| activated_of(behavior))
        else {
            return Ok(false);
        };
        Ok(ability.ordered_discard == Some(crate::model::ActivatedBehaviorOrderedDiscard::BottomToDeck)
            && ability.target == crate::model::ActivatedBehaviorTarget::NoneValue
            && ability.rotate && ability.end_ready_influence_cost.is_none() && ability.ops.is_empty()
            && self.ordered_discard_source_legal(actor, card, ability)?
            && self.can_rotate_for_activation(card, actor)?)
    }

    pub(super) fn prompt_ordered_discard_target(
        &mut self,
        actor: &str,
        source: &crate::model::IdGeneration,
        queue: Option<&[crate::model::IdGeneration]>,
        kind: crate::model::ActivatedBehaviorOrderedDiscard,
    ) -> EngineResult<()> {
        let candidates = self.ordered_discard_candidates(actor, kind)?;
        if candidates.is_empty() {
            return Err(EngineError::Rejected("No eligible ordered discard card.".to_owned()));
        }
        let mut options = Vec::new();
        let mut entries = Vec::new();
        for card in candidates {
            options.push(serde_json::json!({
                "id": card.id,
                "label": format!("{} ({})", self.def(card)?.name, self.name(&card.owner_seat)),
            }));
            entries.push(serde_json::json!({"id": card.id, "generation": card.entry_generation, "owner": card.owner_seat}));
        }
        let mut resume: serde_json::Map<String, serde_json::Value> = literal(serde_json::json!({
            "flow": "ordered-discard-target",
            "sourceId": source.id,
            "sourceGeneration": source.generation,
            "entries": entries,
        }))?;
        if let Some(queue) = queue {
            resume.insert("readyQueue".to_owned(), serde_json::json!(queue));
        }
        let choice = self.choice(serde_json::json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": "Choose a discard card.",
            "publicPrompt": format!("{} is choosing a discard card.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn finish_blue_narn_discard(
        &mut self, actor: &str, pending: &PendingChoice, target: &str,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That discard source or target changed.".to_owned());
        let queue: Option<Vec<crate::model::IdGeneration>> = pending.resume.get("readyQueue").cloned()
            .map(literal).transpose()?;
        guard(
            queue.is_none() && self.state.phase != PhaseName::Action,
            "ordered-discard-target: outside Action",
        )?;
        let source = crate::model::IdGeneration {
            id: pending.resume.get("sourceId").and_then(serde_json::Value::as_str)
                .ok_or_else(changed)?.to_owned(),
            generation: pending.resume.get("sourceGeneration").and_then(serde_json::Value::as_i64)
                .ok_or_else(changed)?,
        };
        if queue.as_ref().is_some_and(|queue| queue.first() != Some(&source)) {
            return Err(changed());
        }
        let (kind, cost) = if queue.is_none() && self.crystal_ball_discard_source(actor, &source)? {
            (crate::model::ActivatedBehaviorOrderedDiscard::BottomToDeck, 0.0)
        } else {
            let (_, cost) = self.ready_discard_source(actor, &source)?.ok_or_else(changed)?;
            (crate::model::ActivatedBehaviorOrderedDiscard::TopToDeck, cost)
        };
        let card = self.ordered_discard_candidates(actor, kind)?
            .into_iter().find(|card| card.id == target).ok_or_else(changed)?;
        if !pending.resume.get("entries").and_then(serde_json::Value::as_array).is_some_and(|entries| {
            entries.iter().any(|entry| {
                entry.get("id").and_then(serde_json::Value::as_str) == Some(target)
                    && entry.get("generation").and_then(serde_json::Value::as_i64) == Some(card.entry_generation)
                    && entry.get("owner").and_then(serde_json::Value::as_str) == Some(card.owner_seat.as_str())
            })
        }) {
            return Err(changed());
        }
        let owner = card.owner_seat.clone();
        let name = self.def(card)?.name.clone();
        let source_name = self.def(self.instance(&source.id)?)?.name.clone();
        if queue.is_some() && let Some(error) = self.pay_influence(actor, cost)? {
            return Err(EngineError::Rejected(error));
        }
        self.rotate_for_cost(&source.id, actor)?;
        if queue.is_none() {
            self.begin_card_action(&source.id, "activate:default")?;
        }
        let mut order = self.state.deck_order.get(&owner).cloned().unwrap_or_default();
        order.retain(|id| id != target);
        order.push(target.to_owned());
        self.move_zone(target, ZoneName::Deck)?;
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let card = self.instance_mut(target)?;
        card.face_down = true;
        card.controller_seat = owner.clone();
        card.secret_key = format!("deck-{owner}-{serial}");
        self.set_deck_order(&owner, order)?;
        self.log("public", &format!("{source_name} retrieves {name} from its owner's discard pile."), None)?;
        if let Some(queue) = queue {
            self.prompt_ordered_discard_end_ready(Some(queue.iter().skip(1).cloned().collect()))
        } else {
            self.note_chance(actor, true)?;
            self.defer(actor, true, crate::model::PremonitionReplaysResumeStackType::AfterAction)
        }
    }

    // ts: Engine.leaveReady
    /// Agenda qualification at the end of the Ready Round is guarded; otherwise the Conflict
    /// Round opens.
    pub(crate) fn leave_ready(&mut self) -> EngineResult<()> {
        self.agenda_qualification_guard()?;
        self.state.phase = PhaseName::Conflict;
        self.state.ready_resources_open = None;
        self.state.substep = "declare".to_owned();
        self.state.cursor = 0;
        self.state.pass_marks = Vec::new();
        self.prompt_conflict()
    }

    // ts: Engine.promptAgendaQualification
    fn agenda_qualification_guard(&self) -> EngineResult<()> {
        let rounds = self.state.ready_rounds;
        for source in self.state.instances.values() {
            let Some(behavior) = self.behavior(source)? else {
                continue;
            };
            let Some(enhancement) = behavior.enhancement.as_ref() else {
                continue;
            };
            if !self.in_play(source) || source.neutralized || self.host_text_blanked(source)? {
                continue;
            }
            let host = source
                .attached_to
                .as_deref()
                .and_then(|host| self.state.instances.get(host));
            guard(
                enhancement.agenda_unrest_upkeep == Some(true)
                    && source.agenda_qualification_ready_round.map(|r| r.0) != Some(rounds as f64)
                    && host.is_some_and(|host| {
                        host.zone == ZoneName::Agenda && !self.reaction_card_ready_skip(host)
                    }),
                "promptAgendaQualification: Dissent",
            )?;
            guard(
                enhancement.check_agenda_sponsor_at_end_ready == Some(true) && !source.face_down,
                "promptAgendaQualification: agenda sponsors",
            )?;
        }
        Ok(())
    }
}
