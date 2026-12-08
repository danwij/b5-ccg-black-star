//! From the reveal into the Action Round (gameplay spine, milestone 1): `completeVerdictReveal`,
//! the action-start payments and the action prompt. Card-specific prompts on the way are guarded
//! as in `declarations.rs`: nothing happens unless a card that could prompt is present, and such
//! a card is not translated yet.

use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
};
use crate::model::{
    JsNumber, PendingChoice, PublicCardAbilities,
    AbilityName, ConflictStateStatus, EnhancementBehaviorConflictControl, PendingActiveSeat, PhaseName,
};
use serde_json::{Map, Value, json};

fn unsupported<T>(path: &'static str) -> EngineResult<T> {
    Err(EngineError::Unsupported(path))
}

impl Engine {
    /// Whether any in-play card's behavior satisfies `test`.
    pub(crate) fn any_in_play_behavior(
        &self,
        test: impl Fn(&crate::model::Behavior) -> bool,
    ) -> EngineResult<bool> {
        for source in self.state.instances.values() {
            if self.in_play(source) && self.behavior(source)?.is_some_and(|behavior| test(&behavior)) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.completeVerdictReveal
    pub(crate) fn complete_verdict_reveal(&mut self) -> EngineResult<()> {
        if self.prompt_settlement_partner()? {
            if let Some(pending) = self.state.pending.as_mut() {
                pending.resume.insert("afterReveal".to_owned(), true.into())?;
            }
            return Ok(());
        }
        self.prompt_verdict_tension()?;
        if self.pending_flow() == Some("conflict-declaration-tension") {
            self.state.verdict_reveal_pending = Some(true);
            return Ok(());
        }
        self.state.verdict_reveal_pending = None;
        let turn = self.state.turn;
        // continueMuddyExchanges: needs a Muddy the Waters enhancement in play.
        if self.any_in_play_behavior(|behavior| {
            behavior
                .enhancement
                .as_ref()
                .is_some_and(|enhancement| enhancement.muddy_waters == Some(true))
        })? {
            return unsupported("continueMuddyExchanges");
        }
        self.state.action_first_seat = None;
        self.state.phase = PhaseName::Action;
        "actions".clone_into(&mut self.state.substep);
        self.state.pass_marks = Vec::new();
        self.state.cursor = 0;
        if self.state.skip_action_round_until_turn == Some(turn) {
            return unsupported("completeVerdictReveal: Impasse skips the Action round");
        }
        self.prompt_action_start_payments()
    }

    // ts: Engine.promptActionStartPayments
    pub(crate) fn prompt_action_start_payments(&mut self) -> EngineResult<()> {
        // ts: Engine.promptCallingShots
        if self.any_in_play_behavior(|behavior| {
            behavior
                .enhancement
                .as_ref()
                .is_some_and(|enhancement| enhancement.calling_shots == Some(true))
        })? {
            return unsupported("promptActionStartPayments: Calling the Shots");
        }
        let turn = self.state.turn;
        let due = |engine: &Self, source: &crate::model::CardInstance| -> EngineResult<Option<String>> {
            let Some(host) = engine.state.instances.get(source.attached_to.as_deref().unwrap_or_default()) else {
                return Ok(None);
            };
            Ok((engine.in_play(host)
                && engine.in_play(source)
                && !source.neutralized
                && !engine.host_text_blanked(source)?
                && source.action_start_payment_turn.is_none_or(|paid| paid.0 != turn as f64))
            .then(|| host.id.clone()))
        };
        for source in self.state.instances.values() {
            if !self
                .behavior(source)?
                .is_some_and(|b| b.aftermath.as_ref().is_some_and(|a| a.unrest_upkeep == Some(true)))
            {
                continue;
            }
            let Some(host_id) = due(self, source)? else {
                continue;
            };
            let host = self.instance(&host_id)?;
            let actor = host.controller_seat.clone();
            let cost = faction(&self.state, &actor)?.unrest;
            let mut options = Vec::new();
            if self.payment_spendable(faction(&self.state, &actor)?)? >= cost as f64 {
                options.push(json!({"id": "pay", "label": format!("Apply {cost} influence")}));
            }
            options.push(json!({"id": "unrest", "label": "Increase unrest by 1"}));
            let resume = json!({
                "flow": "resentment-upkeep", "sourceId": source.id, "generation": source.entry_generation,
                "hostId": host.id, "hostGeneration": host.entry_generation, "cost": cost, "turn": turn,
            });
            let choice = self.choice(json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": format!("Apply {cost} influence or increase unrest by 1."),
                "publicPrompt": format!("{} must resolve Public Resentment.", self.name(&actor)),
                "options": options, "min": 1, "max": 1,
            }), literal(resume)?)?;
            self.prompt(choice);
            return Ok(());
        }
        for source in self.state.instances.values() {
            let Some(spec) = self
                .behavior(source)?
                .and_then(|b| b.aftermath.as_ref().and_then(|a| a.host_action_start_payment.clone()))
            else {
                continue;
            };
            let Some(host_id) = due(self, source)? else {
                continue;
            };
            let host = self.instance(&host_id)?;
            let actor = host.controller_seat.clone();
            let (source_name, host_name) = (self.def(source)?.name.clone(), self.def(host)?.name.clone());
            let ability = serde_json::to_value(spec.otherwise_zero)
                .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
            let ability_name = ability.as_str().unwrap_or_default().to_owned();
            let cost = crate::model::js::number_to_string(spec.cost.0);
            let mut options = Vec::new();
            if self.payment_spendable(faction(&self.state, &actor)?)? >= spec.cost.0 {
                options.push(json!({"id": "pay", "label": format!("Apply {cost} influence")}));
            }
            options.push(json!({"id": "zero", "label": format!("Do not pay; {ability_name} becomes zero")}));
            let resume = json!({
                "flow": "action-start-payment", "sourceId": source.id, "generation": source.entry_generation,
                "hostId": host.id, "hostGeneration": host.entry_generation, "cost": spec.cost,
                "ability": ability, "turn": turn,
            });
            let choice = self.choice(json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": format!("Apply {cost} influence for {source_name}, or set {host_name}'s {ability_name} to zero this turn."),
                "publicPrompt": format!("{} must resolve {source_name}.", self.name(&actor)),
                "options": options, "min": 1, "max": 1,
            }), literal(resume)?)?;
            self.prompt(choice);
            return Ok(());
        }
        self.prompt_action(false)
    }

    /// The checks both action-start payment answers share; the source and host IDs.
    fn action_start_payment_entries(
        &self,
        actor: &str,
        pending: &PendingChoice,
        message: &str,
    ) -> EngineResult<(String, String)> {
        let read = |key: &str| pending.resume.get(key);
        let source = self.state.instances.get(read("sourceId").and_then(Value::as_str).unwrap_or_default());
        let host = self.state.instances.get(read("hostId").and_then(Value::as_str).unwrap_or_default());
        let (Some(source), Some(host)) = (source, host) else {
            return Err(EngineError::Rejected(message.to_owned()));
        };
        let valid = self.in_play(source)
            && self.in_play(host)
            && !source.neutralized
            && !self.host_text_blanked(source)?
            && source.attached_to.as_deref() == Some(host.id.as_str())
            && read("generation").and_then(Value::as_i64) == Some(source.entry_generation)
            && read("hostGeneration").and_then(Value::as_i64) == Some(host.entry_generation)
            && host.controller_seat == actor
            && self.state.phase == PhaseName::Action
            && read("turn").and_then(Value::as_i64) == Some(self.state.turn);
        if !valid {
            return Err(EngineError::Rejected(message.to_owned()));
        }
        Ok((source.id.clone(), host.id.clone()))
    }

    // ts: Engine.resolveOptionNative, flow "resentment-upkeep"
    pub(crate) fn finish_resentment_upkeep(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let message = "That unrest upkeep changed.";
        let (source_id, host_id) = self.action_start_payment_entries(actor, pending, message)?;
        let turn = self.state.turn;
        let unrest = faction(&self.state, actor)?.unrest;
        if self.instance(&source_id)?.action_start_payment_turn.is_some_and(|paid| paid.0 == turn as f64)
            || pending.resume.get("cost").and_then(Value::as_i64) != Some(unrest)
        {
            return Err(EngineError::Rejected(message.to_owned()));
        }
        if option == "pay" {
            if let Some(error) = self.pay_influence(actor, unrest as f64)? {
                return Err(EngineError::Rejected(error));
            }
        } else {
            let op = literal(json!({"op": "adjustUnrest", "amount": 1, "who": "target", "record": true}))?;
            self.apply_ops(actor, &source_id, &[op], &[host_id])?;
        }
        self.instance_mut(&source_id)?.action_start_payment_turn = Some(JsNumber(turn as f64));
        self.prompt_action_start_payments()
    }

    // ts: Engine.resolveOptionNative, flow "action-start-payment"
    pub(crate) fn finish_action_start_payment(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let message = "That Action-start payment changed.";
        let (source_id, host_id) = self.action_start_payment_entries(actor, pending, message)?;
        let spec = self
            .behavior(self.instance(&source_id)?)?
            .and_then(|b| b.aftermath.as_ref().and_then(|a| a.host_action_start_payment.clone()));
        let Some(spec) = spec.filter(|spec| {
            pending.resume.get("cost").and_then(Value::as_f64) == Some(spec.cost.0)
                && pending.resume.get("ability").cloned() == serde_json::to_value(spec.otherwise_zero).ok()
        }) else {
            return Err(EngineError::Rejected(message.to_owned()));
        };
        let turn = self.state.turn;
        if option == "pay" {
            if let Some(error) = self.pay_influence(actor, spec.cost.0)? {
                return Err(EngineError::Rejected(error));
            }
        } else {
            let host = self.instance_mut(&host_id)?;
            let zero = host
                .ability_zero_until_turn
                .get_or_insert_with(|| Box::new(PublicCardAbilities {
                    diplomacy: None, intrigue: None, military: None, psi: None, leadership: None,
                }));
            let slot = match spec.otherwise_zero {
                AbilityName::Diplomacy => &mut zero.diplomacy,
                AbilityName::Intrigue => &mut zero.intrigue,
                AbilityName::Military => &mut zero.military,
                AbilityName::Psi => &mut zero.psi,
                AbilityName::Leadership => &mut zero.leadership,
            };
            *slot = Some(turn);
            self.check_neutralization(&host_id)?;
        }
        self.instance_mut(&source_id)?.action_start_payment_turn = Some(JsNumber(turn as f64));
        self.prompt_action_start_payments()
    }

    // ts: Engine.promptAction
    pub(crate) fn prompt_action(&mut self, mercenary: bool) -> EngineResult<()> {
        if mercenary {
            return unsupported("promptAction: a mercenary action");
        }
        // reconcileDefenseTreaties: needs a converted treaty enhancement in play.
        if self.any_in_play_behavior(|behavior| {
            behavior.enhancement.as_ref().is_some_and(|enhancement| {
                enhancement.conflict_control == Some(EnhancementBehaviorConflictControl::Treaty)
            })
        })? {
            return unsupported("reconcileDefenseTreaties");
        }
        // bindFavorObligations: needs an unbound obligation.
        if self.state.favor_obligations.iter().flatten().any(|grant| {
            !crate::model::js::truthy_str(grant.conflict_id.as_deref())
        }) {
            return unsupported("bindFavorObligations");
        }
        self.state.ongoing_consents = None;
        self.state.media_permissions = None;
        self.state.vorlon_dream_payment = None;
        let seats = self.turn_order();
        if seats.is_empty() {
            return unsupported("finishMatchNoPlayers");
        }
        if self.state.immediate_action_burst.is_none()
            && !self.state.pass_marks.is_empty()
            && seats.iter().all(|seat| self.state.pass_marks.contains(seat))
        {
            return unsupported("endAction");
        }
        let cursor = usize::try_from(self.state.cursor)
            .map_err(|_| EngineError::Invariant("cursor is negative"))?;
        let seat_id = seats
            .get(cursor % seats.len())
            .cloned()
            .ok_or(EngineError::Invariant("promptAction: no seat"))?;
        self.state.action_opportunity_seat = Some(seat_id.clone());
        self.state.active_seat = Some(seat_id.clone());
        // The seat's faction duties are offered with this opportunity.
        let mut duties = Vec::new();
        for source in self.state.instances.values() {
            if self.action_duty_cost(&seat_id, source)?.is_some() {
                duties.push(source.id.clone());
            }
        }
        let turn = self.state.turn;
        for id in duties {
            self.instance_mut(&id)?
                .action_duty_offered
                .get_or_insert_default()
                .insert(seat_id.clone(), turn)?;
        }
        self.offer_action(&seat_id)
    }

    // ts: Engine.finishConflictVerdictChoice, the declaration choice.
    pub(super) fn finish_verdict_tension(
        &mut self, actor: &str, choice: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let missing = || EngineError::Rejected("That conflict is missing.".to_owned());
        let id = pending.resume.get("conflictId").and_then(Value::as_str).ok_or_else(missing)?;
        let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == id).ok_or_else(missing)?;
        let source = conflict.card_instance_id.as_deref()
            .and_then(|id| self.state.instances.get(id)).ok_or_else(missing)?;
        if conflict.target_faction_seat.as_deref() != Some(actor)
            || pending.resume.get("generation").and_then(Value::as_i64) != Some(source.entry_generation)
            || conflict.status != ConflictStateStatus::Initiated
        {
            return Err(EngineError::Rejected("That declaration choice expired.".to_owned()));
        }
        let military = match conflict.behavior_id.as_str() {
            "conflict.test-their-mettle" => true,
            "conflict.disinformation" => false,
            _ => return unsupported("resolveOptionNative: declaration tension"),
        };
        let expected = if military { "military" } else { "increase" };
        if choice != "decline" && choice != expected {
            let reason = if military {
                "Choose whether Military is allowed."
            } else {
                "Choose whether to increase tension."
            };
            return Err(EngineError::Rejected(reason.to_owned()));
        }
        let checkpoint = self.clone();
        let initiator = conflict.initiator_seat.clone();
        let result: EngineResult<()> = (|| {
            if choice == "military" {
                let abilities = &mut self.conflict_mut(id)?.alternate_participation_abilities;
                if !abilities.contains(&AbilityName::Military) {
                    abilities.push(AbilityName::Military);
                }
            } else if choice == "increase" {
                let from = faction(&self.state, actor)?;
                let to = faction(&self.state, &initiator)?;
                let key = super::sponsor_costs::tension_key(&from.race, &to.race);
                let before = self.state.tensions.get(&key).copied().unwrap_or(2);
                self.set_tension(&key, before as f64 + 1.0, None)?;
                let after = self.state.tensions.get(&key).copied().unwrap_or(2);
                self.record_tension_change(&key, (after - before) as f64)?;
                self.check_shadow_war_threshold()?;
                self.record_babylon_milestone()?;
            }
            if let Some(previous) = self.state.verdict_tension_resume.take() {
                self.state.pending = previous.pending;
                self.state.active_seat = previous.active_seat;
            }
            if self.state.verdict_reveal_pending == Some(true) {
                self.complete_verdict_reveal()?;
            }
            Ok(())
        })();
        if result.as_ref().is_err_and(|error| {
            !matches!(error, EngineError::Paused | EngineError::Settled | EngineError::Rejected(_))
        }) {
            *self = checkpoint;
        }
        result
    }

    // ts: Engine.promptVerdictTension
    /// Offer the target of a revealed conflict its tension or Military choice, once.
    pub(crate) fn prompt_verdict_tension(&mut self) -> EngineResult<()> {
        if self.pending_flow() == Some("conflict-declaration-tension") {
            return Ok(());
        }
        let turn = self.state.turn;
        let mut found = None;
        for (index, conflict) in self.state.conflicts.iter().enumerate() {
            if conflict.status != ConflictStateStatus::Initiated
                || conflict.initiated_turn != Some(turn)
                || conflict.verdict_tension_offered == Some(true)
                || conflict.declaration_blanked_at_reveal == Some(true)
            {
                continue;
            }
            let behavior = get_behavior(Some(conflict.behavior_id.as_str()))?;
            let rule = behavior.as_ref().and_then(|b| b.conflict.as_ref());
            let military = rule.is_some_and(|c| c.target_chooses_military == Some(true));
            let tension = rule.is_some_and(|c| c.offer_target_tension == Some(true));
            let Some(target) = conflict
                .target_faction_seat
                .clone()
                .filter(|seat| !seat.is_empty())
            else {
                continue;
            };
            if military || tension {
                found = Some((
                    index,
                    conflict.id.clone(),
                    conflict.card_instance_id.clone(),
                    target,
                    military,
                ));
                break;
            }
        }
        let Some((index, conflict_id, card_id, actor, military)) = found else {
            return Ok(());
        };
        let source = card_id
            .and_then(|id| self.state.instances.get(&id))
            .map(|card| (card.id.clone(), card.entry_generation));
        super::helpers::at_mut(&mut self.state.conflicts, index, "conflicts")?
            .verdict_tension_offered = Some(true);
        let Some((source_id, generation)) = source else {
            return Ok(());
        };
        self.state.verdict_tension_resume = Some(PendingActiveSeat {
            pending: self.state.pending.clone(),
            active_seat: self.state.active_seat.clone(),
        });
        let name = self.name(&actor);
        let (prompt, public, options) = if military {
            (
                "Allow Military to support or oppose this conflict?",
                format!("{name} may allow Military participation."),
                json!([
                    { "id": "decline", "label": "Diplomacy only" },
                    { "id": "military", "label": "Allow Military" },
                ]),
            )
        } else {
            (
                "Increase your race tension toward the initiator by 1?",
                format!("{name} may increase tension."),
                json!([
                    { "id": "decline", "label": "Keep tension" },
                    { "id": "increase", "label": "Increase tension by 1" },
                ]),
            )
        };
        let partial = json!({
            "questionSourceId": source_id,
            "chooserSeat": actor,
            "kind": "list",
            "optional": true,
            "visibility": "public",
            "prompt": prompt,
            "publicPrompt": public,
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("conflict-declaration-tension"));
        resume.insert("conflictId".to_owned(), Value::from(conflict_id));
        resume.insert("generation".to_owned(), Value::from(generation));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }
}
