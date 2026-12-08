//! The Ready Round (gameplay spine, milestone 9): `beginReady` through the readying of cards to
//! the next turn's first Conflict declaration. Sustain decisions, flagship transfers, Ready
//! healing choices and card duties of the round are guarded: each is refused whenever a card or
//! record that could make TypeScript act or prompt is present.

use super::{
    Engine,
    action_options::{activated_of, activation_choices},
    activation_options::supported,
    error::{EngineError, EngineResult},
    helpers::{action_active, active_factions, controlled, faction, literal, safe_integer},
    sponsor_costs::js_name,
    stat_reads::led_fleet_ids,
};
use crate::model::{
    ABILITIES, AbilityName, AftermathBehaviorRecoveryConstraint,
    CardActionRecord, CardActionRecordBoost, CardInstance, CardInstanceBeginningTurnPsi,
    CardType, ConflictStateStatus, ContinuityCardPolicy, DeferredPoliticalRulesKind,
    EnhancementOrContingencyOrAftermath, FactionStateBeginningTurnRating, JsNumber, JsRecord, MarkName,
    MatchState, PhaseName,
    PendingChoice, ReadyOrEndReady, ResponseCardPolicy, SustainedBoostSpecKind, ZoneName, js,
};

use serde_json::{Value, json};

#[derive(serde::Serialize, serde::Deserialize)]
struct ReadyFee {
    id: String,
    generation: i64,
    controller: String,
    cost: JsNumber,
}

/// The fleet an action leads (ts: a truthy `leadingFleetId`).
fn led_fleet(action: &CardActionRecord) -> Option<&str> {
    action.leading_fleet_id.as_deref().filter(|id| !id.is_empty())
}

/// Adds an ID to a set kept in insertion order.
fn include(ids: &mut Vec<String>, id: &str) {
    if !ids.iter().any(|held| held == id) {
        ids.push(id.to_owned());
    }
}

fn unique(ids: Vec<String>) -> Vec<String> {
    let mut kept = Vec::with_capacity(ids.len());
    for id in ids {
        include(&mut kept, &id);
    }
    kept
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
        self.settle_loyalty_contests()?;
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
        self.reconcile_response_recalled()?;
        self.response_lorien_ready()?;
        self.apply_beginning_turn_mark_floors()?;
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
        self.reaction_ready_payments()?;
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

    fn set_ready_counter(&mut self, id: &str, key: &str, value: i64) -> EngineResult<()> {
        self.ready_card_mut(id)?.effect_counters.get_or_insert_default().insert(key.to_owned(), value)?;
        Ok(())
    }

    // ts: Engine.settleLoyaltyContests
    /// The one highest bidder keeps the entered card; the other entries are discarded.
    fn settle_loyalty_contests(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        for index in 0..self.state.loyalty_contests.as_ref().map_or(0, Vec::len) {
            let Some(contest) = self.state.loyalty_contests.as_mut().and_then(|list| list.get_mut(index)) else {
                continue;
            };
            if contest.settled == Some(true) || contest.due_turn >= turn {
                continue;
            }
            contest.settled = Some(true);
            let contest = contest.clone();
            let values: Vec<i64> =
                contest.entries.iter().map(|entry| contest.bids.get(&entry.seat).copied().unwrap_or(-1)).collect();
            let highest = values.iter().copied().max().unwrap_or(-1);
            let unique = highest >= 0 && values.iter().filter(|value| **value == highest).count() == 1;
            for (entry, value) in contest.entries.iter().zip(values) {
                let Some(card) = self.state.instances.get(&entry.id) else { continue };
                if !self.in_play(card)
                    || card.entry_generation != entry.generation
                    || card.controller_seat != entry.seat
                    || unique && value == highest
                    || faction(&self.state, &entry.seat)?.ambassador_instance_id.as_deref() == Some(entry.id.as_str())
                {
                    continue;
                }
                self.remove_instance(&entry.id, ZoneName::Discard)?;
            }
        }
        Ok(())
    }

    // ts: Engine.reactionReadyPayments
    fn reaction_ready_payments(&mut self) -> EngineResult<()> {
        let turn = self.state.turn as f64;
        for index in 0..self.state.reaction_dues.as_ref().map_or(0, Vec::len) {
            let Some(due) = self.state.reaction_dues.as_ref().and_then(|dues| dues.get(index)) else {
                continue;
            };
            if due.turn.0 != turn || due.settled == Some(true) || self.reaction_ready_skip(&due.actor) {
                continue;
            }
            let (actor, owed) = (due.actor.clone(), due.amount.0);
            if let Some(due) = self.state.reaction_dues.as_mut().and_then(|dues| dues.get_mut(index)) {
                due.settled = Some(true);
            }
            let amount = owed.min(self.payment_spendable(faction(&self.state, &actor)?)?);
            if let Some(error) = self.pay_influence(&actor, amount)? {
                return Err(EngineError::Rejected(error));
            }
        }
        Ok(())
    }

    // ts: Engine.responseLorienReady
    fn response_lorien_ready(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        let sources: Vec<(String, String)> = self
            .response_sources(ResponseCardPolicy::Lorien)?
            .into_iter()
            .map(|source| (source.id.clone(), source.controller_seat.clone()))
            .collect();
        for (source, actor) in sources {
            let card = self.ready_card(&source)?;
            if self.reaction_card_ready_skip(card) || counter(card, "lorienReady") == Some(turn) {
                continue;
            }
            self.set_ready_counter(&source, "lorienReady", turn)?;
            let held: Vec<String> = controlled(&self.state.instances, &actor)
                .into_iter()
                .filter(|card| self.in_play(card))
                .map(|card| card.id.clone())
                .collect();
            for id in held {
                for mark in [MarkName::Shadow, MarkName::Vorlon] {
                    if self.purge_mark_blocked(mark)? {
                        continue;
                    }
                    let count = self.simple_purgeable_total(self.ready_card(&id)?, mark)?;
                    if count != 0.0 {
                        let count = safe_integer(count, "purgeable marks")?;
                        let op = literal(json!({"op": "purgeMark", "mark": mark, "amount": count, "upTo": true}))?;
                        self.apply_ops(&actor, &source, &[op], std::slice::from_ref(&id))?;
                    }
                }
            }
        }
        Ok(())
    }

    // ts: Engine.applyBeginningTurnMarkFloors
    fn apply_beginning_turn_mark_floors(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        for id in self.instance_ids() {
            let source = self.ready_card(&id)?;
            let Some(divisor) = self
                .behavior(source)?
                .and_then(|b| b.enhancement.as_ref().and_then(|e| e.begin_turn_unrest_per_combined_elder_marks))
                .map(|divisor| divisor.0)
                .filter(|divisor| *divisor != 0.0)
            else {
                continue;
            };
            if !self.in_play(source)
                || self.host_text_blanked(source)?
                || counter(source, "markFloorTurn") == Some(turn)
            {
                continue;
            }
            self.set_ready_counter(&id, "markFloorTurn", turn)?;
            let seats: Vec<String> = active_factions(&self.state).map(|seat| seat.seat_id.clone()).collect();
            for seat_id in seats {
                let seat = faction(&self.state, &seat_id)?;
                let marks = self.faction_mark_total(seat, MarkName::Shadow)?
                    + self.faction_mark_total(seat, MarkName::Vorlon)?;
                let floor = safe_integer((marks / divisor).ceil().min(5.0), "an unrest floor")?;
                if seat.unrest < floor {
                    let op = literal(json!({"op": "adjustUnrest", "amount": floor - seat.unrest}))?;
                    self.apply_ops(&seat_id, &id, &[op], &[])?;
                }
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
        let sources: Vec<String> = self.continuity_sources(ContinuityCardPolicy::Cyborg, false)?
            .into_iter().map(|source| source.id.clone()).collect();
        for source_id in sources {
            let source = self.instance(&source_id)?;
            if self.reaction_card_ready_skip(source) || counter(source, "cyborgReady") == Some(turn) {
                continue;
            }
            let source = self.instance_mut(&source_id)?;
            source.effect_counters.get_or_insert_default().insert("cyborgReady".to_owned(), turn)?;
            let host = source.attached_to.clone().and_then(|id| self.state.instances.get(&id))
                .filter(|host| self.in_play(host)).map(|host| host.id.clone());
            if let Some(host_id) = host {
                let host = self.instance_mut(&host_id)?;
                host.cyborg_damage.get_or_insert(JsNumber(0.0)).0 += 1.0;
                host.normal_damage += 1;
                self.check_neutralization(&host_id)?;
            }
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
            let source = entry.get("sourceId").and_then(Value::as_str).unwrap_or_default();
            let host = entry.get("hostId").and_then(Value::as_str).unwrap_or_default();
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
    fn flagship_moves(&self, timing: TransferTiming, actor: &str) -> EngineResult<Vec<Value>> {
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
        let timing = match resume.get("timing").and_then(Value::as_str) {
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
            .and_then(|index| resume.get("moves").and_then(Value::as_array).and_then(|moves| moves.get(index)))
            .ok_or_else(|| EngineError::Rejected("Choose a valid Flagship destination.".to_owned()))?;
        let text = |key: &str| entry.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let number = |key: &str| entry.get(key).and_then(Value::as_i64);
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
        self.damaged_fleet_ready_damage()?;
        let mut group_damage = Vec::new();
        for source in self.state.instances.values() {
            if self.reaction_card_ready_skip(source) {
                continue;
            }
            let Some(behavior) = self.behavior(source)? else {
                continue;
            };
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
        }
        // The oracle collects all recipients before applying any group damage.
        for (source, target) in group_damage {
            if self.effect_application_allows(&target)?
                && self.effect_source_applies(self.instance(&source)?, self.instance(&target)?, None, &[])?
            {
                self.add_damage_from(Some(&source), &target, 4.0)?;
                self.check_neutralization(&target)?;
            }
        }
        let rounds = self.state.ready_rounds;
        for id in self.instance_ids() {
            let source = self.ready_card(&id)?;
            let Some(side) = self
                .behavior(source)?
                .and_then(|b| b.location.as_ref().and_then(|l| l.ready_elder_influence))
            else {
                continue;
            };
            if self.reaction_card_ready_skip(source)
                || !self.in_play(source)
                || source.face_down
                || source.neutralized
                || self.host_text_blanked(source)?
                || counter(source, "readyElder") == Some(rounds)
            {
                continue;
            }
            self.set_ready_counter(&id, "readyElder", rounds)?;
            self.grant_elder_influence(side)?;
        }
        self.state.ready_rounds += 1;
        self.reset_ready_turn_state();
        let seats = self.seat_ids();
        self.prompt_flagship_transfers(TransferTiming::Ready, &seats)
    }

    /// A damaged fleet that takes more damage each Ready Round, from its own text.
    fn damaged_fleet_ready_damage(&mut self) -> EngineResult<()> {
        for id in self.instance_ids() {
            let card = self.ready_card(&id)?;
            if self.reaction_card_ready_skip(card)
                || !in_play_zone(card.zone)
                || card.neutralized
                || card.normal_damage <= 0
                || self.host_text_blanked(card)?
            {
                continue;
            }
            let damage = self
                .behavior(card)?
                .and_then(|b| b.fleet.as_ref().and_then(|fleet| fleet.ready_damage_if_damaged))
                .map_or(0.0, |damage| damage.0);
            if damage <= 0.0 {
                continue;
            }
            if self.effect_application_allows(&id)? && self.effect_source_applies(card, card, None, &[])? {
                self.add_damage_from(Some(&id), &id, damage)?;
            }
            self.check_neutralization(&id)?;
        }
        Ok(())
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

    // ts: Engine.walkaboutRestriction
    /// Whether an attached Walkabout keeps the host from readying or, with `sustain`, sustaining.
    pub(crate) fn walkabout_restriction(&self, host: &CardInstance, sustain: bool) -> EngineResult<bool> {
        let turn = self.state.turn as f64;
        for source in self.state.instances.values() {
            let Some(data) = source.aftermath_control.as_deref() else {
                continue;
            };
            let Some(start) = data.start_turn else {
                continue;
            };
            let end = if sustain { Some(start) } else { data.ready_until };
            if data.host_generation == host.entry_generation
                && source.attached_to.as_deref() == Some(host.id.as_str())
                && turn >= start.0
                && end.is_some_and(|end| turn <= end.0)
                && self.in_play(source)
                && !source.neutralized
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|behavior| {
                    behavior.aftermath.as_ref().is_some_and(|aftermath| aftermath.walkabout == Some(true))
                })
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.canSustainLeadership
    pub(crate) fn can_sustain_leadership(&self, card: &CardInstance, fleet_id: Option<&str>) -> EngineResult<bool> {
        if card.neutralized || !self.in_play(card) || self.walkabout_restriction(card, true)? {
            return Ok(false);
        }
        for id in led_fleet_ids(&self.state, card) {
            if fleet_id.is_some_and(|wanted| wanted != id) {
                continue;
            }
            let fleet = self.ready_card(id)?;
            let half = self.state.source_actions.iter().flatten().any(|action| {
                action.source_id == card.id
                    && action.generation == card.entry_generation
                    && action.leading_fleet_id.as_deref() == Some(id)
                    && action.half_leadership == Some(true)
                    && action.stopped != Some(true)
                    && !action.canceled
            });
            if half && !self.alyt_legal(card, fleet, true)? || !self.fleet_leader_allowed(card, fleet)? {
                continue;
            }
            if fleet.normal_damage == 0 && fleet.severe_damage == 0
                || self.host_text_blanked(card)?
                || !self.behavior(card)?.is_some_and(|behavior| {
                    behavior.character.as_ref().is_some_and(|character| {
                        character.cannot_sustain_leading_damaged_fleet == Some(true)
                    })
                })
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.canSustainAbility, of the card's own sustained ability
    pub(crate) fn can_sustain_ability(&self, source: &CardInstance) -> EngineResult<bool> {
        match source.sustained_ability.as_deref() {
            Some(action) => self.can_sustain_action(source, action),
            None => Ok(false),
        }
    }

    // ts: Engine.canSustainAbility
    pub(crate) fn can_sustain_action(&self, source: &CardInstance, action: &CardActionRecordBoost) -> EngineResult<bool> {
        let spec = &action.spec;
        if action.generation != source.entry_generation
            || !source.rotated
            || !self.in_play(source)
            || self.walkabout_restriction(source, true)?
            || source.neutralized
                && spec.works_while_neutralized != Some(true)
                && !self.leaders_world_theo_sustained(source, action)
            || spec.ready_lock != Some(true)
                && spec.pacification.is_none()
                && spec.assistant != Some(true)
                && self.host_text_blanked(source)?
            || self.state.source_actions.iter().flatten().any(|record| {
                record.boost.as_ref().is_some_and(|boost| boost.id == action.id)
                    && (record.canceled || record.stopped == Some(true))
            })
        {
            return Ok(false);
        }
        // The boosted cards that are still the entries in play the action chose.
        let targets = || {
            action.targets.iter().filter_map(|entry| {
                self.state
                    .instances
                    .get(&entry.id)
                    .filter(|target| target.entry_generation == entry.generation && self.in_play(target))
            })
        };
        let boosted = |target: &CardInstance| {
            target.continuous.iter().any(|modifier| {
                modifier.sustain_action_id.as_deref() == Some(action.id.as_str()) && modifier.amount > 0
            })
        };
        // ts: Engine.politicsCanSustain
        if let Some(pacification) = spec.pacification.as_ref() {
            if !self.is_teep(source)? {
                return Ok(false);
            }
            let active = self.state.source_actions.iter().flatten().filter(|record| {
                record.boost.as_ref().and_then(|boost| boost.spec.pacification.as_ref())
                    .is_some_and(|other| other.conflict_id == pacification.conflict_id)
                    && record.source_id != source.id
                    && record.stopped != Some(true)
                    && !record.canceled
                    && record.boost_until_turn.unwrap_or(-1) >= self.state.turn
                    && self.state.instances.get(&record.source_id).is_some_and(|card| card.rotated)
            }).count();
            return Ok((active as f64) < pacification.limit as f64);
        }
        if spec.mindwalkers == Some(true) {
            let provider = spec.permission_source_id.as_ref().and_then(|id| self.state.instances.get(id));
            let Some(provider) = provider else {
                return Ok(false);
            };
            if Some(provider.entry_generation) != spec.permission_source_generation
                || !self.in_play(provider)
                || self.host_text_blanked(provider)?
            {
                return Ok(false);
            }
            for target in targets() {
                if self.reaction_mindwalker_target(source, target)? {
                    return Ok(true);
                }
            }
            return Ok(false);
        }
        if spec.kind == SustainedBoostSpecKind::SheridanMarks || spec.ready_lock == Some(true) {
            return Ok(targets().next().is_some());
        }
        if spec.kind == SustainedBoostSpecKind::SuppressStrife {
            return Ok(targets().any(|target| {
                self.state.action_grants.iter().flatten().any(|grant| {
                    grant.sustain_action_id.as_deref() == Some(action.id.as_str())
                        && grant.target_id == target.id
                        && grant.generation == target.entry_generation
                        && grant.turn >= self.state.turn
                        && action_active(&self.state, Some(grant.action_id.as_str()))
                })
            }));
        }
        if spec.assistant == Some(true) {
            return Ok(targets().any(boosted));
        }
        let Some(behavior) = self.behavior(source)? else {
            return Ok(false);
        };
        let activated = activation_choices(&behavior)
            .into_iter()
            .find(|choice| {
                choice.sustained_boost.as_ref().is_some_and(|boost| {
                    boost.kind == spec.kind && boost.ability == spec.ability
                })
            })
            .or_else(|| activated_of(&behavior));
        let Some(activated) = activated.filter(|choice| {
            choice.sustained_boost.is_some()
                && choice.influence_cost.is_none_or(|cost| cost.0 == 0.0)
                && choice.discard_self != Some(true)
                && choice.printed_payment.is_none()
        }) else {
            return Ok(false);
        };
        let own = spec.exclusive_target_key.as_deref().is_some_and(|key| !key.is_empty())
            || spec.damage_resist.is_some_and(|amount| amount != 0)
            || spec.psi_contribution.is_some_and(|amount| amount != 0);
        let seat = source.controller_seat.as_str();
        for target in targets() {
            if !own && !boosted(target) {
                continue;
            }
            let legal = if spec.actor_ambassador == Some(true) {
                faction(&self.state, seat)?.ambassador_instance_id.as_deref() == Some(target.id.as_str())
                    && self.activation_target_legal(seat, source, supported(activated)?, None, None)?
            } else if let Some(name) = spec.all_named.as_deref().filter(|name| !name.is_empty()) {
                self.def(target)?.name == name
            } else if activated.require_target_current_ability.is_some() {
                let mut unboosted = target.clone();
                unboosted.continuous.retain(|modifier| {
                    modifier.sustain_action_id.as_deref() != Some(action.id.as_str())
                });
                self.activation_target_legal(seat, source, supported(activated)?, Some(&unboosted), Some(&target.id))?
            } else {
                self.activation_target_legal(seat, source, supported(activated)?, Some(target), Some(&target.id))?
            };
            if legal {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.leadersWorldTheoSustained
    fn leaders_world_theo_sustained(&self, source: &CardInstance, action: &CardActionRecordBoost) -> bool {
        let record = self.state.source_actions.iter().flatten().find(|record| {
            record.source_id == source.id
                && record.generation == source.entry_generation
                && record.boost.as_ref().is_some_and(|boost| boost.id == action.id)
        });
        self.reader().theo_action_neutralization_allowed(source, record.map(|record| record.id.as_str()))
    }

    // ts: Engine.reactionMindwalkerTarget
    pub(super) fn reaction_mindwalker_target(&self, teep: &CardInstance, target: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(target)?;
        let Some(cost) = definition.printed_cost else {
            return Ok(false);
        };
        if !self.in_play(target)
            || definition.primary_type != CardType::Character
            || definition.undefined_influence_cost == Some(true)
            || self.effect_untargetable(target)?
            || self.mark_total(target, MarkName::Shadow)? <= 0.0
        {
            return Ok(false);
        }
        let loyalties = self.reader().effective_loyalties(target, &definition)?;
        Ok(loyalties.iter().flatten().any(|race| race == "Neutral" || race == "Shadow")
            && (cost as f64) < self.reader().current_ability(teep, self.def(teep)?.as_ref(), AbilityName::Psi)?)
    }

    // ts: Engine.martialLawRecord
    /// The card's latest martial-law action that still holds, or `record` when it is one.
    pub(super) fn martial_law_record<'a>(
        &'a self, card: &CardInstance, record: Option<&'a CardActionRecord>,
    ) -> EngineResult<Option<&'a CardActionRecord>> {
        let candidates: Vec<&CardActionRecord> = match record {
            Some(record) => vec![record],
            None => self.state.source_actions.iter().flatten().rev().collect(),
        };
        for action in candidates {
            let Some(grant) = action.martial_law.as_ref() else {
                continue;
            };
            if action.source_id != card.id
                || action.generation != card.entry_generation
                || action.canceled
                || action.stopped == Some(true)
                || card.controller_seat != grant.actor
                || card.neutralized
                || !self.in_play(card)
                || !(action.preserved || card.rotated && card.rotation_sequence == action.rotation_sequence)
            {
                continue;
            }
            if let Some(source) = self.state.instances.get(&grant.source_id)
                && source.entry_generation == grant.source_generation
                && self.in_play(source)
                && source.enhanced_faction_seat.as_deref() == Some(grant.actor.as_str())
                && !self.host_text_blanked(source)?
            {
                return Ok(Some(action));
            }
        }
        Ok(None)
    }

    // ts: Engine.copyEntryNetCanSustain
    pub(super) fn copy_entry_net_can_sustain(&self, source: &CardInstance) -> EngineResult<bool> {
        let Some(saved) = source.changeling_net.as_ref() else {
            return Ok(false);
        };
        let Some(host) = self.copy_entry_net_host(source)? else {
            return Ok(false);
        };
        Ok(source.rotated
            && saved.generation == source.entry_generation
            && saved.host_id == host.id
            && saved.host_generation == host.entry_generation
            && !saved.host_action_id.is_empty()
            && action_active(&self.state, Some(saved.host_action_id.as_str()))
            && action_active(&self.state, Some(saved.action_id.as_str())))
    }

    /// Whether any action of the rotated card may be sustained.
    fn can_sustain(&self, card: &CardInstance) -> EngineResult<bool> {
        if card.sustain_leadership && self.can_sustain_leadership(card, None)? {
            return Ok(true);
        }
        for boost in self.sustained_actions(card) {
            if self.can_sustain_action(card, boost)? {
                return Ok(true);
            }
        }
        Ok(self.martial_law_record(card, None)?.is_some() || self.copy_entry_net_can_sustain(card)?)
    }

    fn skips_ready(&self, card: &CardInstance) -> bool {
        card.ready_skips
            .iter()
            .flatten()
            .any(|skip| skip.generation == card.entry_generation && skip.turn == self.state.turn)
    }

    // ts: Engine.continueReadySustain
    pub(super) fn continue_ready_sustain(&mut self) -> EngineResult<()> {
        if self.sustain_forbidden() {
            return self.finish_ready(Vec::new(), None, false);
        }
        let (mut offered, mut forced) = (Vec::new(), Vec::new());
        for card in self.state.instances.values() {
            if self.reaction_card_ready_skip(card) || !card.rotated || !self.can_sustain(card)? {
                continue;
            }
            let mut refreshed = faction(&self.state, &card.controller_seat)?.clone();
            refreshed.applied_influence = 0;
            if self.skips_ready(card)
                || self.host_ready_influence_cost(card)? > self.payment_spendable(&refreshed)?
            {
                forced.push(card.id.clone());
            } else {
                offered.push(card.id.clone());
            }
        }
        self.prompt_sustain_sources(&offered, forced, None)
    }

    // ts: Engine.sustainRecordOptions
    fn sustain_record_options(&self, source: &CardInstance) -> EngineResult<Vec<&CardActionRecord>> {
        let led = led_fleet_ids(&self.state, source);
        let mut records = Vec::new();
        for action in self.state.source_actions.iter().flatten() {
            if action.source_id != source.id
                || action.generation != source.entry_generation
                || action.canceled
                || action.stopped == Some(true)
            {
                continue;
            }
            let mut sustained = action.key == "copy-entry:changeling" && self.copy_entry_net_can_sustain(source)?
                || action.martial_law.is_some() && self.martial_law_record(source, Some(action))?.is_some();
            if !sustained && let Some(boost) = action.boost.as_ref() {
                sustained = self.can_sustain_action(source, boost)?;
            }
            if !sustained && let Some(fleet) = led_fleet(action) {
                sustained = led.contains(&fleet) && self.can_sustain_leadership(source, Some(fleet))?;
            }
            if sustained {
                records.push(action);
            }
        }
        Ok(records)
    }

    // ts: Engine.leadershipSustainPreview
    fn leadership_sustain_preview(&self, source: &CardInstance, fleet_id: Option<&str>) -> EngineResult<Option<Value>> {
        let led: Vec<&str> = led_fleet_ids(&self.state, source)
            .into_iter()
            .filter(|id| fleet_id.is_none_or(|wanted| wanted == *id))
            .collect();
        if led.is_empty() || !self.public_development_quote_safe() {
            return Ok(None);
        }
        let mut position = self.state.clone();
        for card in position.instances.values_mut() {
            card.leader_of = None;
        }
        for action in position.source_actions.iter_mut().flatten() {
            if led_fleet(action).is_some() {
                action.stopped = Some(true);
            }
        }
        let leadership = self.reader().current_ability(source, self.def(source)?.as_ref(), AbilityName::Leadership)?;
        let mut fleets = Vec::new();
        for id in led {
            let Some(target) = self.state.instances.get(id).filter(|card| !card.face_down && !card.neutralized) else {
                continue;
            };
            let baseline = self.greatest_pre_damage_over(&position, target)?;
            let current = self.greatest_pre_damage_over(&self.state, target)?;
            // Preserve every eligible leader when their combined removal threatens the fleet.
            let adjustment = current - self.neutralization_threshold(target)?;
            let damage = target.normal_damage as f64;
            fleets.push(json!({
                "targetRef": id,
                "atRiskWithoutLeadership": damage >= js::max(1.0, baseline - adjustment)
                    && damage < js::max(1.0, current - adjustment),
                "leadership": JsNumber(leadership),
            }));
        }
        Ok((!fleets.is_empty()).then(|| json!({ "sourceRef": source.id, "fleets": fleets })))
    }

    // ts: greatestPreDamage (stats.ts)
    fn greatest_pre_damage_over(&self, state: &MatchState, card: &CardInstance) -> EngineResult<f64> {
        let base = self.def(card)?;
        let reader = self.reader_over(state);
        let definition = reader.effective_instance_definition(card, &base)?;
        let mut greatest: f64 = 0.0;
        for ability in ABILITIES {
            greatest = js::max(greatest, reader.pre_damage_ability(card, &definition, ability, &[])?);
        }
        Ok(greatest)
    }

    // ts: Engine.sustainedSupportPreview
    fn sustained_support_preview(&self, source: &CardInstance, action_id: Option<&str>) -> EngineResult<Option<Value>> {
        let quoted = self.behavior(source)?.is_some_and(|behavior| {
            matches!(behavior.id.as_str(), "character.narn-agitator" | "enhancement.drop-your-barriers")
                || behavior.group.as_ref().and_then(|group| group.activated.as_ref())
                    .and_then(|activated| activated.sustained_boost.as_ref())
                    .is_some_and(|boost| boost.target_half_psi == Some(true))
        });
        if !quoted || !self.public_development_quote_safe() {
            return Ok(None);
        }
        let mut targets = Vec::new();
        for boost in self.sustained_actions(source) {
            let other = action_id.is_some_and(|id| {
                !self.state.source_actions.iter().flatten().any(|action| {
                    action.id == id && action.boost.as_ref().is_some_and(|saved| saved.id == boost.id)
                })
            });
            if other || !self.can_sustain_action(source, boost)? {
                continue;
            }
            for entry in &boost.targets {
                let Some(target) = self.state.instances.get(&entry.id)
                    .filter(|target| target.entry_generation == entry.generation)
                else {
                    continue;
                };
                if let Some(amount) = boost.spec.psi_contribution.filter(|amount| *amount != 0) {
                    let capacity = self.neutralization_threshold(target)? - target.normal_damage as f64;
                    targets.push(json!({
                        "targetRef": target.id, "ability": "psi", "amount": amount, "atRisk": false,
                        "incomingPsiPenalty": boost.spec.psi_attacked_penalty.unwrap_or(0),
                        "remainingCapacity": JsNumber(js::max(0.0, capacity)),
                    }));
                    continue;
                }
                let abilities: Vec<AbilityName> = if boost.spec.kind == SustainedBoostSpecKind::Nonzero {
                    ABILITIES.into_iter().filter(|ability| {
                        target.continuous.iter().any(|modifier| {
                            modifier.sustain_action_id.as_deref() == Some(boost.id.as_str())
                                && modifier.ability == *ability
                        })
                    }).collect()
                } else {
                    boost.spec.ability.into_iter().collect()
                };
                let mut without = self.clone();
                without.ready_card_mut(&target.id)?.continuous.retain(|modifier| {
                    modifier.sustain_action_id.as_deref() != Some(boost.id.as_str())
                });
                let copy = without.ready_card(&target.id)?;
                let mut risk = !target.neutralized
                    && target.normal_damage > 0
                    && target.normal_damage as f64 >= without.neutralization_threshold(copy)?;
                for ability in abilities {
                    let amount = self.reader().current_ability(target, self.def(target)?.as_ref(), ability)?
                        - without.reader().current_ability(copy, without.def(copy)?.as_ref(), ability)?;
                    targets.push(json!({
                        "targetRef": target.id, "ability": ability,
                        "amount": JsNumber(js::max(0.0, amount)), "atRisk": risk,
                    }));
                    risk = false;
                }
            }
        }
        Ok(Some(json!({ "sourceRef": source.id, "targets": targets })))
    }

    // ts: Engine.sustainOptionLabel
    fn sustain_option_label(&self, source: &CardInstance, action: Option<&CardActionRecord>) -> EngineResult<String> {
        let card_name = |card: &CardInstance| -> EngineResult<String> {
            Ok(if card.face_down { "a face-down card".to_owned() } else { self.def(card)?.name.clone() })
        };
        let name = self.def(source)?.name.clone();
        let fleets: Vec<&str> = match action {
            Some(action) => led_fleet(action).into_iter().collect(),
            None => led_fleet_ids(&self.state, source),
        };
        if !fleets.is_empty() {
            let mut names = Vec::new();
            for fleet in fleets.iter().filter_map(|id| self.state.instances.get(*id)) {
                names.push(card_name(fleet)?);
            }
            return Ok(format!("{name}\nLead {}", names.join(", ")));
        }
        if action.is_some_and(|action| action.martial_law.is_some()) {
            return Ok(format!("{name}\nMaintain martial law"));
        }
        if action.is_some_and(|action| action.key == "copy-entry:changeling") {
            return Ok(format!("{name}\nContinue the copied action"));
        }
        let boost = action.and_then(|action| action.boost.as_ref()).or(source.sustained_ability.as_deref());
        let Some(boost) = boost else {
            return Ok(name);
        };
        let mut lines = vec![name];
        for entry in &boost.targets {
            let Some(target) = self.state.instances.get(&entry.id)
                .filter(|target| target.entry_generation == entry.generation && self.in_play(target))
            else {
                continue;
            };
            let target_name = card_name(target)?;
            if boost.spec.ready_lock == Some(true) {
                lines.push(format!("Keep {target_name} from readying"));
                continue;
            }
            let mut bonuses = Vec::new();
            for bonus in target.continuous.iter().filter(|bonus| {
                bonus.sustain_action_id.as_deref() == Some(boost.id.as_str()) && bonus.amount > 0
            }) {
                let ability = js_name(&bonus.ability).ok_or(EngineError::Invariant("a sustained bonus ability"))?;
                let mut letters = ability.chars();
                let first = letters.next().ok_or(EngineError::Invariant("an empty ability name"))?;
                bonuses.push(format!("+{} {}{}", bonus.amount, first.to_ascii_uppercase(), letters.as_str()));
            }
            lines.push(if bonuses.is_empty() {
                format!("Continue effect on {target_name}")
            } else {
                format!("{} for {target_name}", bonuses.join(", "))
            });
        }
        Ok(lines.join("\n"))
    }

    // ts: Engine.promptSustainSources
    pub(super) fn prompt_sustain_sources(
        &mut self, ids: &[String], keep: Vec<String>, kept_actions: Option<Vec<String>>,
    ) -> EngineResult<()> {
        let selected = if let Some(selected) = kept_actions {
            selected
        } else {
            let mut selected = Vec::new();
            for id in &keep {
                let records = self.sustain_record_options(self.ready_card(id)?)?;
                selected.extend(records.into_iter().map(|action| action.id.clone()));
            }
            selected
        };
        let Some(first) = ids.first() else {
            return self.finish_ready(keep, Some(selected), false);
        };
        let chooser = self.ready_card(first)?.controller_seat.clone();
        let mut remaining = Vec::new();
        let mut options = vec![json!({ "id": "sustain:none", "label": "Sustain nothing" })];
        for id in ids {
            let source = self.ready_card(id)?;
            if source.controller_seat != chooser {
                remaining.push(id);
                continue;
            }
            let records = self.sustain_record_options(source)?;
            if records.len() <= 1 {
                options.push(self.sustain_option(
                    source, format!("sustain:{id}"), records.first().copied(), false,
                )?);
            } else {
                for action in records {
                    let option_id = format!("sustain-action:{}", action.id);
                    options.push(self.sustain_option(source, option_id, Some(action), true)?);
                }
            }
        }
        let resume = literal(json!({
            "flow": "sustain", "remaining": remaining, "keep": keep, "keptActions": selected,
        }))?;
        let choice = self.choice(json!({
            "chooserSeat": chooser, "kind": "sustain", "optional": true, "visibility": "public",
            "prompt": "Check the actions you want to continue. Their cards stay rotated.",
            "publicPrompt": "Sustain decisions are being made.",
            "min": 1, "max": options.len() - 1, "options": options,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    /// One option of `promptSustainSources`. Only an option for one of several records (`single`)
    /// limits its quotes to that record.
    fn sustain_option(
        &self, source: &CardInstance, option_id: String, action: Option<&CardActionRecord>, single: bool,
    ) -> EngineResult<Value> {
        let mut option = serde_json::Map::new();
        option.insert("id".to_owned(), Value::from(option_id));
        option.insert("label".to_owned(), Value::from(self.sustain_option_label(source, action)?));
        let quoted = action.filter(|_| single);
        if let Some(quote) = self.sustained_support_preview(source, quoted.map(|action| action.id.as_str()))? {
            option.insert("sustainedSupport".to_owned(), quote);
        }
        let fleet = quoted.and_then(led_fleet);
        if (!single || fleet.is_some())
            && let Some(quote) = self.leadership_sustain_preview(source, fleet)?
        {
            option.insert("leadershipSustain".to_owned(), quote);
        }
        Ok(Value::Object(option))
    }

    // ts: Engine.finishSustain
    pub(super) fn finish_sustain(
        &mut self, actor: &str, pending: &PendingChoice, options: &[String],
    ) -> EngineResult<()> {
        let turn = self.state.turn;
        let mut chosen = Vec::new();
        for action in self.state.source_actions.iter().flatten() {
            chosen.push(options.iter().any(|option| match option.strip_prefix("sustain-action:") {
                Some(id) => id == action.id,
                None => {
                    option.strip_prefix("sustain:") == Some(action.source_id.as_str())
                        && action.boost.is_some()
                        && action.stopped != Some(true)
                        && !action.canceled
                        && self.state.instances.get(&action.source_id)
                            .is_some_and(|source| source.entry_generation == action.generation)
                }
            }));
        }
        for (action, chosen) in self.state.source_actions.iter_mut().flatten().zip(chosen) {
            if chosen {
                action.boost_until_turn = Some(turn);
            }
        }
        if options.len() > 1 && options.iter().any(|option| option == "sustain:none") {
            return Err(EngineError::Rejected("Choose actions or sustain nothing.".to_owned()));
        }
        let saved = |key: &str| -> EngineResult<Vec<String>> {
            literal(pending.resume.get(key).cloned().unwrap_or_else(|| json!([])))
        };
        let (mut keep, mut actions) = (saved("keep")?, saved("keptActions")?);
        for option in options.iter().filter(|option| *option != "sustain:none") {
            let record = option.strip_prefix("sustain-action:").and_then(|id| {
                self.state.source_actions.iter().flatten().find(|action| action.id == id)
            });
            let id = record.map(|record| record.source_id.as_str()).or_else(|| option.strip_prefix("sustain:"));
            let source = id.and_then(|id| self.state.instances.get(id));
            let refused = || EngineError::Rejected("That action cannot be sustained.".to_owned());
            let source = source
                .filter(|source| source.controller_seat == actor && source.rotated)
                .ok_or_else(refused)?;
            if !self.can_sustain(source)? {
                return Err(refused());
            }
            let records = self.sustain_record_options(source)?;
            match record {
                Some(record) if !records.iter().any(|action| action.id == record.id) => {
                    return Err(EngineError::Rejected("That sustained action changed.".to_owned()));
                }
                Some(record) => actions.push(record.id.clone()),
                None => actions.extend(records.into_iter().map(|action| action.id.clone())),
            }
            keep.push(source.id.clone());
        }
        self.prompt_sustain_sources(&saved("remaining")?, keep, Some(actions))
    }

    // ts: Engine.finishReady
    /// `keep` holds the cards that stay rotated, `kept_actions` the sustained actions when the
    /// round asked for them.
    pub(super) fn finish_ready(
        &mut self, keep: Vec<String>, kept_actions: Option<Vec<String>>, fees_chosen: bool,
    ) -> EngineResult<()> {
        let mut keep = unique(keep);
        let mut kept_actions = kept_actions.map(unique);
        for id in self.instance_ids() {
            let source = self.ready_card(&id)?;
            if !source.rotated || !self.led_fleet_ready_risk(source, Some((&keep, kept_actions.as_deref())))? {
                continue;
            }
            for action in self.state.source_actions.iter().flatten() {
                if action.source_id == id
                    && action.generation == source.entry_generation
                    && led_fleet(action).is_some()
                    && !action.canceled
                    && action.stopped != Some(true)
                    && let Some(kept) = kept_actions.as_mut()
                {
                    include(kept, &action.id);
                }
            }
            include(&mut keep, &id);
        }
        if !fees_chosen {
            let fees = self.ready_round_fees(&keep)?;
            if !fees.is_empty() {
                return self.prompt_ready_round_fees(&fees, keep, kept_actions);
            }
        }
        if let Some(kept) = kept_actions.as_mut() {
            // The enhancement sustains its host's performed action without rotating that host.
            for source in self.state.instances.values() {
                if let Some(net) = source.changeling_net.as_ref()
                    && keep.contains(&source.id)
                    && kept.contains(&net.action_id)
                    && self.copy_entry_net_can_sustain(source)?
                {
                    include(kept, &net.host_action_id);
                }
            }
            let ended: Vec<bool> = self.state.source_actions.iter().flatten().map(|action| {
                (action.boost.is_some()
                    || led_fleet(action).is_some()
                    || action.martial_law.is_some()
                    || action.key == "copy-entry:changeling")
                    && !kept.contains(&action.id)
                    && !self.state.instances.get(&action.source_id)
                        .is_some_and(|source| self.reaction_card_ready_skip(source))
            }).collect();
            for (action, ended) in self.state.source_actions.iter_mut().flatten().zip(ended) {
                if ended {
                    action.stopped = Some(true);
                }
            }
        }
        // Clear last turn's applied influence first, so ready costs stick for this turn.
        if self.state.ready_resources_open != Some(true) {
            let skipping: Vec<bool> =
                self.state.factions.iter().map(|seat| self.reaction_ready_skip(&seat.seat_id)).collect();
            for (seat, skip) in self.state.factions.iter_mut().zip(skipping) {
                if !skip {
                    seat.applied_influence = 0;
                    seat.restricted_restorations = Some(Vec::new());
                }
            }
        }
        self.collect_ready_payments(ReadyOrEndReady::Ready)?;
        for id in self.instance_ids() {
            self.ready_one_card(&id, &mut keep)?;
        }
        // Declining one boost may neutralize another source which had elected to sustain.
        for _ in 0..self.state.instances.len() {
            let mut invalid = Vec::new();
            for card in self.state.instances.values() {
                if card.sustained_ability.is_some() && !self.can_sustain_ability(card)? {
                    invalid.push(card.id.clone());
                }
            }
            if invalid.is_empty() {
                break;
            }
            for id in invalid {
                self.stop_sustained_ability(&id)?;
            }
        }
        self.apply_automatic_ready_healing()?;
        for id in self.instance_ids() {
            self.check_neutralization(&id)?;
        }
        self.apply_ready_control_effects(true)?;
        self.begin_ready_healing()
    }

    // ts: Engine.collectReadyPayments
    pub(super) fn collect_ready_payments(&mut self, timing: ReadyOrEndReady) -> EngineResult<()> {
        let turn = self.state.turn;
        let payments = self.state.ready_payments.take().unwrap_or_default();
        let due = |payment: &crate::model::ReadyPayments| {
            payment.turn == turn && payment.timing == timing
        };
        let (due, rest): (Vec<_>, Vec<_>) = payments.into_iter().partition(|payment| due(payment));
        self.state.ready_payments = Some(rest.into_iter().filter(|payment| payment.turn >= turn).collect());
        for payment in due {
            let recipient = faction(&self.state, &payment.seat_id)?;
            if recipient.eliminated || self.reaction_ready_skip(&recipient.seat_id) {
                continue;
            }
            let per_mark = match payment.per_mark {
                Some(mark) => self.faction_mark_total(recipient, mark)?,
                None => 1.0,
            };
            let per_free_trade = if payment.per_free_trade == Some(true) {
                let mut count = 0.0;
                for relation in &self.state.relations {
                    if relation.parties.contains(&payment.seat_id) && self.reader().active_free_trade(relation)? {
                        count += 1.0;
                    }
                }
                count
            } else {
                1.0
            };
            let amount = payment.amount as f64 * per_mark * per_free_trade;
            let start = self.state.operations.len();
            let prior = std::mem::replace(&mut self.context.recording_event_effects, true);
            let op = literal(json!({"op": "forceApplyInfluence", "basis": "fixed", "amount": amount}))?;
            let result = self.apply_ops(&payment.seat_id, &payment.source_id, &[op], &[format!("seat:{}", payment.seat_id)]);
            self.context.recording_event_effects = prior;
            result?;
            let added: Vec<String> = self.state.operations.iter().skip(start).map(|op| op.id.clone()).collect();
            if let Some(parent) = self
                .state
                .event_plays
                .iter_mut()
                .find(|play| play.operation_ids.contains(&payment.operation_id))
            {
                parent.operation_ids.extend(added);
            }
        }
        Ok(())
    }

    /// The per-card step of `finishReady`: end what is not kept, then ready the card.
    fn ready_one_card(&mut self, id: &str, keep: &mut Vec<String>) -> EngineResult<()> {
        let turn = self.state.turn;
        let card = self.ready_card(id)?;
        if self.reaction_card_ready_skip(card) {
            return Ok(());
        }
        let skips_ready = self.skips_ready(card);
        let seat = card.controller_seat.clone();
        if card.rotated && !keep.iter().any(|kept| kept == id) && !self.sustain_forbidden() {
            let cost = self.host_ready_influence_cost(card)?;
            if (skips_ready || cost > 0.0 && cost > self.payment_spendable(faction(&self.state, &seat)?)?)
                && (self.can_sustain_ability(card)?
                    || card.sustain_leadership && self.can_sustain_leadership(card, None)?)
            {
                keep.push(id.to_owned());
            }
        }
        let kept = keep.iter().any(|kept| kept == id);
        if let Some(own) = card.sustained_ability.as_ref()
            && (!kept
                || self.state.source_actions.iter().flatten().any(|action| {
                    action.stopped == Some(true) && action.boost.as_ref().is_some_and(|boost| boost.id == own.id)
                }))
        {
            self.stop_sustained_ability(id)?;
        }
        if !kept {
            let generation = self.ready_card(id)?.entry_generation;
            for action in self.state.source_actions.iter_mut().flatten() {
                if action.source_id == id
                    && action.generation == generation
                    && (action.boost.is_some() || led_fleet(action).is_some())
                {
                    action.stopped = Some(true);
                }
            }
            let card = self.ready_card_mut(id)?;
            card.leader_of = None;
            card.additional_leader_of = None;
        }
        let card = self.ready_card(id)?;
        if card.rotated && !kept && !skips_ready && !self.host_readying_blocked(card)? {
            let cost = self.host_ready_influence_cost(card)?;
            let name = self.def(card)?.name.clone();
            if cost > 0.0 && self.payment_spendable(faction(&self.state, &seat)?)? < cost {
                self.log("public", &format!("{name} remains rotated (cannot pay ready cost)."), None)?;
            } else {
                if cost > 0.0 && self.pay_influence(&seat, cost)?.is_some() {
                    return Ok(());
                }
                self.ready_card_mut(id)?.rotated = false;
                self.discard_paid_ready_aftermaths(id)?;
                if cost > 0.0 {
                    self.log("public", &format!("{} pays {cost} to ready {name}.", self.name(&seat)), None)?;
                }
            }
        }
        let card = self.ready_card_mut(id)?;
        let generation = card.entry_generation;
        if let Some(skips) = card.ready_skips.as_mut() {
            skips.retain(|skip| skip.turn > turn && skip.generation == generation);
        }
        if !kept {
            card.sustain_leadership = false;
        }
        Ok(())
    }

    // ts: Engine.discardPaidReadyAftermaths
    pub(crate) fn discard_paid_ready_aftermaths(&mut self, host_id: &str) -> EngineResult<()> {
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if source.attached_to.as_deref() == Some(host_id)
                && self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|behavior| {
                    behavior.aftermath.as_ref().is_some_and(|aftermath| {
                        aftermath.host_ready_double_printed_cost_and_discard == Some(true)
                    })
                })
            {
                sources.push(source.id.clone());
            }
        }
        if sources.is_empty() {
            return Ok(());
        }
        self.with_discard_batch(|engine| {
            for id in &sources {
                engine.remove_instance(id, ZoneName::Discard)?;
            }
            Ok(())
        })
    }

    /// The rotated cards whose controllers choose whether to pay a Ready-round cost.
    fn ready_round_fees(&self, keep: &[String]) -> EngineResult<Vec<ReadyFee>> {
        let mut fees = Vec::new();
        for card in self.state.instances.values() {
            if !card.rotated || !self.in_play(card) || keep.contains(&card.id) {
                continue;
            }
            let mut charged = self.reader().has_active_group_suppression(card);
            // ts: Engine.liveHostEnhancements
            for source in self.reader().attached_cards(&card.id) {
                if charged
                    || source.attached_to.as_deref() != Some(card.id.as_str())
                    || !self.in_play(source)
                    || source.neutralized
                    || self.host_text_blanked(source)?
                {
                    continue;
                }
                let Some(behavior) = self.behavior(source)? else {
                    continue;
                };
                charged = behavior.enhancement.as_ref().and_then(|e| e.host_ready_round_cost)
                    .is_some_and(|cost| cost.0 > 0.0)
                    || behavior.aftermath.as_ref().and_then(|a| a.recovery_constraint)
                        == Some(AftermathBehaviorRecoveryConstraint::Fame)
                        && self.mark_total(card, MarkName::Destiny)? > 0.0;
            }
            if charged && !self.host_readying_blocked(card)? {
                fees.push(ReadyFee {
                    id: card.id.clone(),
                    generation: card.entry_generation,
                    controller: card.controller_seat.clone(),
                    cost: JsNumber(self.host_ready_influence_cost(card)?),
                });
            }
        }
        Ok(fees)
    }

    // ts: Engine.promptReadyRoundFees
    fn prompt_ready_round_fees(
        &mut self, remaining: &[ReadyFee], keep: Vec<String>, kept_actions: Option<Vec<String>>,
    ) -> EngineResult<()> {
        let Some(entry) = remaining.first() else {
            return self.finish_ready(keep, kept_actions, true);
        };
        let mut seat = faction(&self.state, &entry.controller)?.clone();
        seat.applied_influence = 0;
        let mut options = Vec::new();
        if self.payment_spendable(&seat)? >= entry.cost.0 {
            options.push(json!({"id": "pay", "label": format!("Apply {} and ready", entry.cost.0)}));
        }
        options.push(json!({"id": "decline", "label": "Do not pay; leave rotated"}));
        let mut resume: serde_json::Map<String, Value> = literal(json!({
            "flow": "ready-round-fee", "remaining": remaining, "keep": keep,
        }))?;
        if let Some(kept) = kept_actions {
            resume.insert("keptActions".to_owned(), json!(kept));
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

    // ts: the ready-round-fee answer
    pub(super) fn answer_ready_round_fee(
        &mut self, actor: &str, pending: &PendingChoice, option: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let changed = || EngineError::Rejected("That Ready payment changed.".to_owned());
        let remaining: Vec<ReadyFee> = literal(resume.get("remaining").cloned().ok_or_else(changed)?)?;
        let (entry, rest) = remaining.split_first().ok_or_else(changed)?;
        let host = self.instance(&entry.id)?;
        if entry.controller != actor || host.controller_seat != actor
            || host.entry_generation != entry.generation
            || self.host_ready_influence_cost(host)? != entry.cost.0
        {
            return Err(changed());
        }
        let mut keep: Vec<String> = literal(resume.get("keep").cloned().ok_or_else(changed)?)?;
        if option == "decline" {
            keep.push(entry.id.clone());
        } else if option != "pay" {
            return Err(EngineError::Rejected("Choose whether to pay.".to_owned()));
        }
        let kept_actions = match resume.get("keptActions") {
            Some(kept) => Some(literal(kept.clone())?),
            None => None,
        };
        self.prompt_ready_round_fees(rest, keep, kept_actions)
    }

    /// `Engine.ledFleetWouldNeutralizeOnReady` for the one Ready target query.
    pub(crate) fn led_fleet_would_neutralize_on_ready(&self, host: &CardInstance) -> EngineResult<bool> {
        self.led_fleet_ready_risk(host, None)
    }

    // ts: Engine.ledFleetWouldNeutralizeOnReady
    /// With `ready`, the cards and actions the Ready Round keeps: every other one ends first.
    fn led_fleet_ready_risk(
        &self, host: &CardInstance, ready: Option<(&[String], Option<&[String]>)>,
    ) -> EngineResult<bool> {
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
            if card.id == host.id || ready.is_some_and(|(keep, _)| !keep.contains(&card.id)) {
                card.rotated = false;
                card.leader_of = None;
                card.additional_leader_of = None;
            }
        }
        for action in simulated.source_actions.iter_mut().flatten() {
            let leading = led_fleet(action).is_some();
            let ends = ready.is_some_and(|(keep, kept_actions)| match kept_actions {
                Some(kept) => !kept.contains(&action.id),
                None => !keep.contains(&action.source_id),
            });
            if leading && action.source_id == host.id && action.generation == host.entry_generation
                || ends && (leading || action.boost.is_some())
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
            let definition = self.def(fleet)?;
            let ability = self
                .reader_over(&simulated)
                .pre_damage_ability(fleet, &definition, AbilityName::Military, &[])?;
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
        for source in self.state.instances.values().filter(|source| source.rotated) {
            for boost in self.sustained_actions(source) {
                if boost.spec.ready_lock == Some(true)
                    && boost.targets.iter().any(|target| {
                        target.id == host.id && target.generation == host.entry_generation
                    })
                    && self.can_sustain_action(source, boost)?
                {
                    return Ok(true);
                }
            }
        }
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
        if self.walkabout_restriction(host, false)? {
            return Ok(true);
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
        let mut cost = if ready_phase { self.reader().group_suppression_ready_cost(card) as f64 } else { 0.0 };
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
                cost += self.mark_total(card, MarkName::Destiny)?;
            }
            if ready_phase
                && let Some(amount) = behavior.enhancement.as_ref().and_then(|e| e.host_ready_round_cost) {
                    cost += amount.0;
                }
            if aftermath.is_some_and(|a| a.host_ready_double_printed_cost_and_discard == Some(true)) {
                cost += self.def(card)?.printed_cost.map_or(f64::INFINITY, |printed| 2.0 * printed as f64);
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

    // ts: Engine.readyHealingSpec
    fn ready_healing_spec(&self, source: &CardInstance) -> EngineResult<Option<(f64, f64, bool)>> {
        let Some(behavior) = self.behavior(source)? else {
            return Ok(None);
        };
        let own = behavior.character.as_ref().and_then(|c| c.ready_healing.as_ref());
        let spec = behavior
            .aftermath
            .as_ref()
            .and_then(|a| a.ready_healing.as_ref())
            .or(own)
            .map(|spec| (spec.normal.0, spec.severe.0, own.is_some()));
        Ok(spec)
    }

    // ts: Engine.readyHealingTarget
    fn ready_healing_target(&self, source: &CardInstance) -> EngineResult<Option<String>> {
        let own = self
            .behavior(source)?
            .is_some_and(|b| b.character.as_ref().is_some_and(|c| c.ready_healing.is_some()));
        Ok(if own { Some(source.id.clone()) } else { source.attached_to.clone() })
    }

    // ts: Engine.beginReadyHealing
    pub(crate) fn begin_ready_healing(&mut self) -> EngineResult<()> {
        let round = self.state.ready_rounds;
        let mut queue = Vec::new();
        for source in self.state.instances.values() {
            if self.reaction_card_ready_skip(source)
                || !self.in_play(source)
                || self.host_text_blanked(source)?
                || self.ready_healing_spec(source)?.is_none()
                || source.ready_healing_round == Some(round)
            {
                continue;
            }
            let Some(target) = self
                .ready_healing_target(source)?
                .and_then(|id| self.state.instances.get(&id))
                .filter(|target| self.in_play(target))
            else {
                continue;
            };
            queue.push(crate::model::ReadyHealingQueue {
                source_id: source.id.clone(),
                generation: source.entry_generation,
                target_id: target.id.clone(),
                target_generation: target.entry_generation,
                actor: source.controller_seat.clone(),
                round,
            });
        }
        self.state.ready_healing_queue = Some(queue);
        self.prompt_ready_healing()
    }

    // ts: Engine.promptReadyHealing
    fn prompt_ready_healing(&mut self) -> EngineResult<()> {
        while let Some(entry) = self.state.ready_healing_queue.as_ref().and_then(|queue| queue.first()).cloned() {
            let source = self.state.instances.get(&entry.source_id);
            let target = self.state.instances.get(&entry.target_id);
            let live = match (source, target) {
                (Some(source), Some(target)) => match self.ready_healing_spec(source)? {
                    Some(spec)
                        if self.in_play(source)
                            && self.in_play(target)
                            && source.entry_generation == entry.generation
                            && target.entry_generation == entry.target_generation
                            && self.ready_healing_target(source)?.as_deref() == Some(target.id.as_str())
                            && !self.host_text_blanked(source)? =>
                    {
                        Some((spec, target.normal_damage, target.severe_damage, self.def(target)?.name.clone()))
                    }
                    _ => None,
                },
                _ => None,
            };
            let Some(((normal, severe, own), normal_damage, severe_damage, target_name)) = live else {
                if let Some(queue) = self.state.ready_healing_queue.as_mut() {
                    queue.remove(0);
                }
                continue;
            };
            self.instance_mut(&entry.source_id)?.ready_healing_round = Some(entry.round);
            let normal_max = safe_integer(normal.min(normal_damage as f64), "Ready healing")?;
            let severe_max = safe_integer(severe.min(severe_damage as f64), "Ready healing")?;
            let mut options = vec![json!({"id": "none", "label": "Remove no damage"})];
            for amount in 1..=normal_max {
                options.push(json!({"id": format!("normal:{amount}"), "label": format!("Remove {amount} normal damage")}));
            }
            for amount in 1..=severe_max {
                options.push(json!({"id": format!("severe:{amount}"), "label": format!("Remove {amount} severe damage")}));
            }
            if own {
                let full = [format!("normal:{normal_max}"), format!("severe:{severe_max}")];
                let available: Vec<Value> = options
                    .iter()
                    .filter(|option| {
                        option.get("id").and_then(Value::as_str).is_some_and(|id| id != "none" && full.iter().any(|f| f == id))
                    })
                    .cloned()
                    .collect();
                if !available.is_empty() {
                    options = available;
                }
            }
            let choice = self.choice(json!({
                "chooserSeat": entry.actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": format!("Choose Ready-round healing for {target_name}."),
                "publicPrompt": format!("{} is choosing Ready-round healing.", self.name(&entry.actor)),
                "options": options, "min": 1, "max": 1,
            }), literal(json!({
                "flow": "ready-healing", "sourceId": entry.source_id, "generation": entry.generation,
                "targetId": entry.target_id, "targetGeneration": entry.target_generation, "round": entry.round,
            }))?)?;
            self.prompt(choice);
            return Ok(());
        }
        self.state.ready_healing_queue = None;
        self.finish_ready_benefits()
    }

    // ts: Engine.finishReadyHealing
    pub(crate) fn finish_ready_healing(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let entry = self.state.ready_healing_queue.as_ref().and_then(|queue| queue.first()).cloned();
        let read = |key: &str| pending.resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let (source_id, target_id) = (read("sourceId"), read("targetId"));
        let Some(entry) = entry.filter(|entry| entry.source_id == source_id && entry.actor == actor) else {
            return Err(EngineError::Rejected("That Ready healing choice changed.".to_owned()));
        };
        let source = self.state.instances.get(&source_id);
        let target = self.state.instances.get(&target_id);
        if option == "none"
            && let (Some(source), Some(target)) = (source, target)
            && self.behavior(source)?.is_some_and(|b| b.character.as_ref().is_some_and(|c| c.ready_healing.is_some()))
            && target.normal_damage + target.severe_damage > 0
        {
            return Err(EngineError::Rejected("This character must remove available damage.".to_owned()));
        }
        if option != "none" {
            let changed = || EngineError::Rejected("That Ready healing entry changed.".to_owned());
            let (Some(source), Some(target)) = (source, target) else {
                return Err(changed());
            };
            let Some((normal, severe, _)) = self.ready_healing_spec(source)? else {
                return Err(changed());
            };
            if source.controller_seat != actor
                || source.entry_generation != entry.generation
                || target.entry_generation != entry.target_generation
                || self.ready_healing_target(source)?.as_deref() != Some(target.id.as_str())
                || !self.in_play(source)
                || !self.in_play(target)
                || self.host_text_blanked(source)?
            {
                return Err(changed());
            }
            let (kind, value) = option.split_once(':').unwrap_or((option, ""));
            let amount = value.parse::<i64>().ok();
            let limit = match kind {
                "normal" => Some(normal.min(target.normal_damage as f64)),
                "severe" => Some(severe.min(target.severe_damage as f64)),
                _ => None,
            };
            let Some((amount, _)) = amount.zip(limit).filter(|(amount, limit)| *amount >= 1 && *amount as f64 <= *limit) else {
                return Err(EngineError::Rejected("Choose an available healing amount.".to_owned()));
            };
            let op = literal(json!({"op": "removeDamage", "kind": kind, "amount": amount}))?;
            self.apply_ops(actor, &source_id, &[op], &[target_id])?;
        }
        if let Some(queue) = self.state.ready_healing_queue.as_mut()
            && !queue.is_empty()
        {
            queue.remove(0);
        }
        self.prompt_ready_healing()
    }

    // ts: Engine.finishReadyBenefits
    fn finish_ready_benefits(&mut self) -> EngineResult<()> {
        self.apocalypse_ready()?;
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
        self.apply_end_ready_mark_payments()?;
        self.collect_ready_payments(ReadyOrEndReady::EndReady)?;
        let seats = self.seat_ids();
        self.prompt_flagship_transfers(TransferTiming::EndReady, &seats)
    }

    // ts: Engine.apocalypseBoxes
    fn apocalypse_boxes(&self) -> EngineResult<Vec<String>> {
        let mut boxes = Vec::new();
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
                boxes.push(card.id.clone());
            }
        }
        Ok(boxes)
    }

    // ts: Engine.apocalypseReady
    fn apocalypse_ready(&mut self) -> EngineResult<()> {
        if self.state.phase != PhaseName::Ready {
            return Ok(());
        }
        let rounds = self.state.ready_rounds;
        for source_id in self.apocalypse_boxes()? {
            let source = self.instance(&source_id)?;
            let actor = source.controller_seat.clone();
            let rotation = source.rotation_sequence;
            let declined = source
                .effect_counters
                .as_ref()
                .and_then(|counters| counters.get("apocalypseDeclined").copied())
                == Some(rounds);
            let Some(host) = source
                .attached_to
                .as_deref()
                .and_then(|id| self.state.instances.get(id))
                .filter(|host| self.in_play(host))
            else {
                continue;
            };
            if self.def(host)?.primary_type != CardType::Character
                || !self.can_rotate_card_for_cost(source)?
                || declined
            {
                continue;
            }
            let (host_id, host_generation) = (host.id.clone(), host.entry_generation);
            let cards: Vec<String> = self.deck(&actor).into_iter().take(5).collect();
            let fee = self.agenda_round_fee(&actor)?;
            let cost = self.host_rotate_influence_cost(source)?;
            if self.payment_spendable(faction(&self.state, &actor)?)? < cost + cards.len() as f64 * fee {
                continue;
            }
            let use_box = self.continuity_rule_decision(
                &actor,
                &source_id,
                "apocalypse-ready",
                vec![json!(rounds), json!(host_id), json!(host_generation), json!(rotation)],
                vec![
                    json!({ "id": "decline", "label": "Do not rotate Apocalypse Box" }),
                    json!({ "id": "use", "label": "Rotate Apocalypse Box and reveal the deck prefix" }),
                ],
                false,
            )?;
            if use_box.as_deref() != Some("use") {
                self.instance_mut(&source_id)?
                    .effect_counters
                    .get_or_insert_default()
                    .insert("apocalypseDeclined".to_owned(), rounds)?;
                continue;
            }
            self.rotate_for_cost(&source_id, &actor)?;
            self.begin_card_action(&source_id, "apocalypse-box")?;
            let observers: Vec<String> = active_factions(&self.state).map(|seat| seat.seat_id.clone()).collect();
            for (position, card_id) in cards.iter().enumerate() {
                // ts: Engine.agendaRoundRequiredInformationReveal
                let fee = self.agenda_round_fee(&actor)?;
                if fee != 0.0 && !fee.is_nan() && self.pay_influence(&actor, fee)?.is_some() {
                    return Err(EngineError::Rejected("The additional reveal requirement cannot be paid.".to_owned()));
                }
                let card = self.instance(card_id)?;
                let (definition_id, name) = (card.definition_id.clone(), self.def(card)?.name.clone());
                self.log("public", &format!("{} reveals {name} for Apocalypse Box.", self.name(&actor)), None)?;
                for observer in &observers {
                    self.remember_deck_positions(observer, &actor, &[(safe_integer(position as f64, "a deck position")?, definition_id.clone())])?;
                }
            }
            let mut amounts = literal::<crate::model::PublicCardMarks>(json!({}))?;
            for mark in [MarkName::Destiny, MarkName::Doom, MarkName::Conspiracy, MarkName::Strife] {
                let mut count = 0;
                for card_id in &cards {
                    let printed = &self.def(self.instance(card_id)?)?.printed_marks;
                    count += match mark {
                        MarkName::Destiny => printed.destiny,
                        MarkName::Doom => printed.doom,
                        MarkName::Conspiracy => printed.conspiracy,
                        MarkName::Strife | MarkName::Shadow | MarkName::Vorlon => printed.strife,
                    }
                    .unwrap_or(0);
                }
                if count == 0 {
                    continue;
                }
                let before = self.mark_total(self.instance(&host_id)?, mark)?;
                let op = literal(json!({ "op": "addMark", "mark": mark, "amount": count }))?;
                self.apply_ops(&actor, &source_id, &[op], std::slice::from_ref(&host_id))?;
                let gained = safe_integer((self.mark_total(self.instance(&host_id)?, mark)? - before).max(0.0), "an Apocalypse mark gain")?;
                match mark {
                    MarkName::Destiny => amounts.destiny = Some(gained),
                    MarkName::Conspiracy => amounts.conspiracy = Some(gained),
                    MarkName::Strife => amounts.strife = Some(gained),
                    MarkName::Doom | MarkName::Shadow | MarkName::Vorlon => {}
                }
            }
            let turn = self.state.turn;
            self.state.apocalypse_purges.get_or_insert_default().push(crate::model::ApocalypsePurges {
                host_id: host_id.clone(),
                generation: host_generation,
                source_id: source_id.clone(),
                turn,
                amounts,
                done: None,
            });
            let mut order: Vec<String> = Vec::new();
            let entries: Vec<Value> = cards
                .iter()
                .map(|id| Ok(json!([id, self.instance(id)?.entry_generation])))
                .collect::<EngineResult<_>>()?;
            while order.len() < cards.len() {
                let mut choices = Vec::new();
                for id in cards.iter().filter(|id| !order.contains(id)) {
                    choices.push(json!({ "id": id, "label": self.def(self.instance(id)?)?.name }));
                }
                let picked = self.continuity_rule_decision(
                    &actor,
                    &source_id,
                    "apocalypse-order",
                    vec![json!(rounds), json!(entries), json!(order)],
                    choices,
                    true,
                )?;
                let Some(id) = picked.filter(|id| cards.contains(id) && !order.contains(id)) else {
                    return Err(EngineError::Rejected("Choose the next card in the deck prefix.".to_owned()));
                };
                order.push(id);
            }
            if !cards.is_empty() {
                let rest: Vec<String> = self.state.deck_order.get(&actor).into_iter().flatten().skip(cards.len()).cloned().collect();
                let mut deck = order.clone();
                deck.extend(rest);
                self.set_deck_order(&actor, deck)?;
                let mut known = Vec::new();
                for (position, id) in order.iter().enumerate() {
                    known.push((safe_integer(position as f64, "a deck position")?, self.instance(id)?.definition_id.clone()));
                }
                self.remember_deck_positions(&actor, &actor, &known)?;
            }
        }
        Ok(())
    }

    // ts: Engine.applyEndReadyMarkPayments
    pub(super) fn apply_end_ready_mark_payments(&mut self) -> EngineResult<()> {
        let rounds = self.state.ready_rounds;
        for id in self.instance_ids() {
            let source = self.ready_card(&id)?;
            let Some(mark) = self
                .behavior(source)?
                .and_then(|b| b.enhancement.as_ref().and_then(|e| e.end_ready_apply_per_faction_mark))
            else {
                continue;
            };
            if !self.in_play(source)
                || self.host_text_blanked(source)?
                || counter(source, "markPaymentReady") == Some(rounds)
            {
                continue;
            }
            self.set_ready_counter(&id, "markPaymentReady", rounds)?;
            let seats: Vec<String> = active_factions(&self.state)
                .filter(|seat| !self.reaction_ready_skip(&seat.seat_id))
                .map(|seat| seat.seat_id.clone())
                .collect();
            for seat in seats {
                let amount = self.faction_mark_total(faction(&self.state, &seat)?, mark)?;
                let op = literal(json!({"op": "forceApplyInfluence", "basis": "fixed", "amount": amount}))?;
                self.apply_ops(&seat, &id, &[op], &[format!("seat:{seat}")])?;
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
        let queue: Vec<crate::model::IdGeneration> = literal(pending.resume.get("queue").cloned().unwrap_or(Value::Null))?;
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
        let mut resume: serde_json::Map<String, Value> = literal(serde_json::json!({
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
            id: pending.resume.get("sourceId").and_then(Value::as_str)
                .ok_or_else(changed)?.to_owned(),
            generation: pending.resume.get("sourceGeneration").and_then(Value::as_i64)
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
        if !pending.resume.get("entries").and_then(Value::as_array).is_some_and(|entries| {
            entries.iter().any(|entry| {
                entry.get("id").and_then(Value::as_str) == Some(target)
                    && entry.get("generation").and_then(Value::as_i64) == Some(card.entry_generation)
                    && entry.get("owner").and_then(Value::as_str) == Some(card.owner_seat.as_str())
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
    pub(crate) fn leave_ready(&mut self) -> EngineResult<()> {
        if self.prompt_agenda_qualification()? {
            return Ok(());
        }
        self.state.phase = PhaseName::Conflict;
        self.state.ready_resources_open = None;
        self.state.substep = "declare".to_owned();
        self.state.cursor = 0;
        self.state.pass_marks = Vec::new();
        self.prompt_conflict()
    }

    /// An unblanked Dissent in play: its controller pays for unrest or loses the agenda's text.
    fn dissent_live(&self, source: &CardInstance) -> EngineResult<bool> {
        Ok(self.in_play(source)
            && !source.neutralized
            && self.behavior(source)?.is_some_and(|b| {
                b.enhancement.as_ref().is_some_and(|e| e.agenda_unrest_upkeep == Some(true))
            })
            && !self.host_text_blanked(source)?)
    }

    // ts: Engine.promptAgendaQualification
    /// True when a Dissent asks for its payment.
    fn prompt_agenda_qualification(&mut self) -> EngineResult<bool> {
        let rounds = self.state.ready_rounds;
        let done = Some(JsNumber(rounds as f64));
        for source in self.state.instances.values() {
            if source.agenda_qualification_ready_round == done || !self.dissent_live(source)? {
                continue;
            }
            let host = source.attached_to.as_deref().and_then(|host| self.state.instances.get(host));
            let Some(host) =
                host.filter(|host| host.zone == ZoneName::Agenda && !self.reaction_card_ready_skip(host))
            else {
                continue;
            };
            let actor = host.controller_seat.clone();
            let seat = faction(&self.state, &actor)?;
            let cost = seat.unrest;
            let mut options = Vec::new();
            if self.payment_spendable(seat)? >= cost as f64 {
                options.push(serde_json::json!({"id": "pay", "label": format!("Apply {cost} influence")}));
            }
            options.push(serde_json::json!({
                "id": "blank", "label": "Do not apply influence; blank agenda",
            }));
            let resume = literal(serde_json::json!({
                "flow": "dissent-upkeep", "sourceId": source.id, "generation": source.entry_generation,
                "hostId": host.id, "hostGeneration": host.entry_generation, "turn": self.state.turn,
                "readyRound": rounds, "cost": cost,
            }))?;
            let partial = serde_json::json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": format!(
                    "Apply {cost} influence for Dissent, or blank your agenda for the rest of this turn."
                ),
                "publicPrompt": format!("{} must resolve Dissent.", self.name(&actor)),
                "options": options, "min": 1, "max": 1,
            });
            let choice = self.choice(partial, resume)?;
            self.prompt(choice);
            return Ok(true);
        }
        let mut reservations = None;
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !source.face_down
                && !source.neutralized
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement.as_ref().is_some_and(|e| e.check_agenda_sponsor_at_end_ready == Some(true))
                })
                && !self.host_text_blanked(source)?
            {
                reservations = Some(source.id.clone());
                break;
            }
        }
        let Some(reservations) = reservations else {
            return Ok(false);
        };
        let agendas: Vec<(String, String)> = self
            .state
            .instances
            .values()
            .filter(|card| {
                card.zone == ZoneName::Agenda
                    && card.agenda_qualification_ready_round != done
                    && !self.reaction_card_ready_skip(card)
            })
            .map(|card| (card.id.clone(), card.controller_seat.clone()))
            .collect();
        for (agenda, seat) in agendas {
            self.instance_mut(&agenda)?.agenda_qualification_ready_round = done;
            if !self.agenda_sponsor_qualified(&agenda)? {
                let op = literal(serde_json::json!({"op": "suppressTextUntilEot", "anyCard": true}))?;
                self.apply_ops(&seat, &reservations, &[op], &[agenda])?;
            }
        }
        Ok(false)
    }

    // ts: the dissent-upkeep answer of Engine.resolveOption
    pub(super) fn finish_dissent_upkeep(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let text = |key: &str| pending.resume.get(key).and_then(Value::as_str).unwrap_or_default();
        let number = |key: &str| pending.resume.get(key).and_then(Value::as_i64);
        let (source_id, host_id) = (text("sourceId"), text("hostId"));
        let unrest = faction(&self.state, actor)?.unrest;
        let legal = match (self.state.instances.get(source_id), self.state.instances.get(host_id)) {
            (Some(source), Some(host)) => {
                self.dissent_live(source)?
                    && Some(source.entry_generation) == number("generation")
                    && source.attached_to.as_deref() == Some(host_id)
                    && host.zone == ZoneName::Agenda
                    && Some(host.entry_generation) == number("hostGeneration")
                    && host.controller_seat == actor
                    && self.state.phase == PhaseName::Ready
                    && Some(self.state.turn) == number("turn")
                    && Some(self.state.ready_rounds) == number("readyRound")
                    && Some(unrest) == number("cost")
            }
            _ => false,
        };
        if !legal {
            return Err(EngineError::Rejected("That Dissent payment opportunity changed.".to_owned()));
        }
        if option == "pay" {
            if let Some(error) = self.pay_influence(actor, unrest as f64)? {
                return Err(EngineError::Rejected(error));
            }
        } else {
            let op = literal(serde_json::json!({"op": "suppressTextUntilEot", "anyCard": true}))?;
            self.apply_ops(actor, source_id, &[op], &[host_id.to_owned()])?;
        }
        let rounds = self.state.ready_rounds;
        self.instance_mut(source_id)?.agenda_qualification_ready_round = Some(JsNumber(rounds as f64));
        self.leave_ready()
    }
}
