//! The rewards of a conflict without a card: Pawns, the major victory of Master of All, meddling,
//! Eyes and Ears, the faction services and Come Join Us.
use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal},
};
use crate::model::{
    AbilityName, ConflictBehaviorConditionConflict, ConflictStateServiceGoal, ConflictStateStatus, ContinuityCardPolicy, OngoingCardPolicy, ZoneName,
};
use serde_json::{Value, json};

impl Engine {
    /// The cards of `applyConflictCardRewards` that only a conflict without a card reaches.
    pub(super) fn settle_generated_reward(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        if conflict.card_instance_id.as_deref().is_some_and(|card| !card.is_empty()) || conflict.won != Some(true) {
            return Ok(());
        }
        let canceled = conflict.status == ConflictStateStatus::Canceled;
        let blanked = conflict.declaration_blanked_at_reveal == Some(true);
        let actor = conflict.initiator_seat.clone();
        let behavior_id = conflict.behavior_id.clone();
        let Some(behavior) = get_behavior(Some(&behavior_id))? else {
            return Ok(());
        };
        let Some(rule) = behavior.conflict.as_ref() else {
            return Ok(());
        };
        let ambassador = self.ambassador_card(faction(&self.state, &actor)?).map(|card| card.id.clone());
        let conflict = self.conflict(id)?;
        let live = |source: Option<&str>| {
            source.filter(|source| self.state.instances.get(*source).is_some()).map(str::to_owned)
        };
        let entry = live(conflict.generated_source.as_ref()
            .and_then(|source| source.entry.as_ref()).map(|entry| entry.id.as_str()));
        if !canceled && !blanked && conflict.pawn_reward_applied != Some(true) && rule.pawn_conflict == Some(true) {
            let source = live(conflict.pawn_source_id.as_deref()).or_else(|| ambassador.clone());
            self.conflict_mut(id)?.pawn_reward_applied = Some(true);
            if let Some(source) = source {
                self.generated_ops(id, &actor, &source, json!({"op": "grantPawn"}), &[])?;
            }
        }
        if !blanked && rule.continuity_policy == Some(ContinuityCardPolicy::ColonyConflict) && self.take_service_outcome(id)?
            && (entry.is_some() || ambassador.is_some())
        {
            self.with_conflict_benefit(id, |engine| engine.politics_colony_conflict(&actor))?;
        }
        if !blanked && rule.continuity_policy == Some(ContinuityCardPolicy::MeddleWin) && self.take_service_outcome(id)?
            && let Some(source) = entry.clone().or_else(|| ambassador.clone())
        {
            self.with_conflict_benefit(id, |engine| engine.meddle_win(&actor, &source))?;
        }
        if !blanked && rule.ongoing_policy == Some(OngoingCardPolicy::MasterAll) && self.take_service_outcome(id)?
            && let Some(source) = entry.as_deref()
        {
            self.with_conflict_benefit(id, |engine| {
                engine.apply_ongoing_card(&actor, source, &json!({"kind": "master-all"}), &[])
            })?;
        }
        if !blanked && rule.condition_conflict == Some(ConflictBehaviorConditionConflict::Eyes) && self.take_service_outcome(id)?
            && let Some(source) = entry.as_deref()
        {
            self.generated_ops(id, &actor, source, json!({"op": "powerBonus", "amount": 1}), &[])?;
        }
        let service = rule.faction_service.as_ref().and_then(super::sponsor_costs::js_name);
        if !canceled && matches!(service.as_deref(), Some("blips" | "infiltrate")) && self.take_service_outcome(id)?
            && let Some(source) = entry.clone().or_else(|| ambassador.clone())
        {
            self.resolve_service_generated(id, &actor, &source, service.as_deref() == Some("blips"), ambassador.as_deref())?;
        }
        if !canceled && !blanked && behavior_id == "conflict.come-join-us" && self.take_service_outcome(id)?
            && let Some(source) = entry.as_deref()
        {
            self.generated_ops(id, &actor, source, json!({"op": "joinUsMark"}), &[])?;
        }
        Ok(())
    }

    // ts: Engine.politicsOperation, the colony-conflict kind
    pub(crate) fn politics_colony_conflict(&mut self, actor: &str) -> EngineResult<()> {
        let Some(conflict) = self.current_resolving()? else {
            return Ok(());
        };
        let Some(target) = conflict.target_location_id.as_deref().and_then(|id| self.state.instances.get(id)) else {
            return Ok(());
        };
        if !self.in_play(target) || conflict.target_location_generation != Some(target.entry_generation) {
            return Ok(());
        }
        let definition = self.def(target)?;
        let military = self.reader().current_ability(target, &definition, AbilityName::Military)?;
        if ((conflict.support - conflict.opposition) as f64) < military {
            return Ok(());
        }
        let capture = (target.politics_refuge.as_ref().map_or(0, Vec::len) as f64 + 1.0) * 5.0 >= military;
        let (target, conflict) = (target.id.clone(), conflict.id.clone());
        self.politics_grant_refuge(actor, &target, &conflict, capture)
    }

    // ts: Engine.politicsGrantRefuge
    pub(super) fn politics_grant_refuge(&mut self, actor: &str, target_id: &str, conflict_id: &str, capture: bool) -> EngineResult<()> {
        let generation = self.instance(target_id)?.entry_generation;
        let id = format!("refuge-{}", self.state.next_serial);
        self.state.next_serial += 1;
        self.instance_mut(target_id)?.politics_refuge.get_or_insert_default()
            .push(crate::model::CardInstancePoliticsRefuge { id: id.clone() });
        let mut receipt = serde_json::Map::new();
        receipt.insert("id".to_owned(), json!(id));
        if capture {
            let target = self.instance(target_id)?;
            receipt.insert("priorController".to_owned(), json!(target.controller_seat));
            receipt.insert("priorSuppressed".to_owned(), json!(target.suppressed));
            receipt.insert("priorCapturedFromSeat".to_owned(), json!(target.captured_from_seat));
            receipt.insert("priorCaptureMethod".to_owned(), json!(target.capture_method));
            if let Some(permission) = &target.colony_text_permission {
                receipt.insert("priorPermission".to_owned(), json!(permission));
            }
            if target.controller_seat != actor {
                let attached = self.attached_descendants(target_id)?;
                let mut snapshots = Vec::new();
                let mut hidden = false;
                for card in &attached {
                    let before = self.instance(card)?.clone();
                    hidden |= before.face_down;
                    snapshots.push((card.clone(), before));
                }
                if hidden
                    && let Some(context) = self.context.conflict_reward_context_id.clone()
                    && self.context.aftermath_play_context_id.is_none()
                {
                    self.mark_conflict_irreversible(&context, "Telepath Colony capture revealed discarded hidden attachments (REV03).");
                }
                let transfer = super::control_transfer::ControlTransfer {
                    until_end_of_turn: false,
                    capture: Some(crate::model::WarOrEffect::Effect),
                    conflict: Some(conflict_id),
                };
                self.transfer_control(target_id, actor, &transfer)?;
                let mut refs = Vec::new();
                for (card, before) in snapshots {
                    let after = self.instance(&card)?.entry_generation;
                    refs.push(json!({"id": card, "before": before, "afterGeneration": after}));
                }
                receipt.insert("attachments".to_owned(), Value::Array(refs));
            } else {
                let target = self.instance_mut(target_id)?;
                target.location_control_revision = Some(target.location_control_revision.unwrap_or(0) + 1);
            }
            if let Some(revision) = self.instance(target_id)?.location_control_revision {
                receipt.insert("captureRevision".to_owned(), json!(revision));
            }
            if self.in_play(self.instance(target_id)?) {
                let target = self.instance_mut(target_id)?;
                target.colony_text_permission = Some(Box::new(crate::model::CardInstanceColonyTextPermission {
                    generation: target.entry_generation, controller: actor.to_owned(),
                }));
                target.suppressed = false;
            }
        }
        let source = self.conflict(conflict_id)?.generated_source.as_ref()
            .and_then(|source| source.entry.as_ref()).map(|entry| entry.id.clone());
        let mut record = json!({
            "kind": "politicsRefuge", "seatId": actor, "amount": 1, "conflictId": conflict_id,
            "targetInstanceId": target_id, "targetEntryGeneration": generation, "politicsRefuge": receipt,
        });
        if let (Some(source), Some(fields)) = (source, record.as_object_mut()) {
            fields.insert("sourceInstanceId".to_owned(), json!(source));
        }
        self.record_benefit(record)
    }

    /// Whether the conflict's service outcome was still due; it is done afterwards.
    fn take_service_outcome(&mut self, id: &str) -> EngineResult<bool> {
        let conflict = self.conflict_mut(id)?;
        Ok(conflict.service_outcome_done.replace(true) != Some(true))
    }

    fn generated_ops(&mut self, id: &str, actor: &str, source: &str, op: Value, targets: &[String]) -> EngineResult<()> {
        let op = literal(op)?;
        self.with_conflict_benefit(id, |engine| engine.apply_ops(actor, source, &[op], targets))
    }

    // ts: Engine.resolveServiceGenerated
    fn resolve_service_generated(
        &mut self, id: &str, actor: &str, source: &str, blips: bool, ambassador: Option<&str>,
    ) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        if blips {
            if conflict.support - conflict.opposition < 5 {
                return Ok(());
            }
            let psi = conflict.target_beginning_psi.unwrap_or(0);
            let target = self.live_conflict_card_target(conflict).map(|target| target.id.clone());
            if let Some(target) = target {
                self.generated_ops(id, actor, source, json!({"op": "discardTarget"}), &[target])?;
            }
            if psi >= 10 {
                self.generated_ops(id, actor, source, json!({"op": "powerBonus", "amount": 1}), &[])?;
            }
            return Ok(());
        }
        let ability = conflict.service_ability;
        let target = conflict.target_faction_seat.clone().filter(|seat| !seat.is_empty());
        match conflict.service_goal {
            Some(ConflictStateServiceGoal::Gain) => {
                self.generated_ops(id, actor, source, json!({"op": "gainInfluence", "amount": 1}), &[])
            }
            Some(ConflictStateServiceGoal::Loss) => match target {
                Some(seat) => self.generated_ops(
                    id, actor, source, json!({"op": "loseInfluence", "amount": 1}), &[format!("seat:{seat}")],
                ),
                None => Ok(()),
            },
            Some(ConflictStateServiceGoal::Ability) => match (ability, ambassador) {
                (Some(ability), Some(host)) => self.generated_ops(
                    id, actor, source,
                    json!({"op": "continuousAbility", "ability": ability, "amount": 1, "until": "permanent"}),
                    &[host.to_owned()],
                ),
                (None, _) | (_, None) => Ok(()),
            },
            None => Ok(()),
        }
    }

    // ts: Engine.applyContinuityCard, the meddle-win kind
    pub(super) fn meddle_win(&mut self, actor: &str, source: &str) -> EngineResult<()> {
        let missing = || EngineError::Rejected("Missing meddling target race.".to_owned());
        let conflict = self.current_resolving()?.ok_or_else(missing)?;
        let race = conflict.target_race.clone().filter(|race| !race.is_empty()).ok_or_else(missing)?;
        let op = match conflict.r#type.as_str() {
            "intrigue" => json!({"op": "adjustUnrest", "amount": 1, "who": "target"}),
            "diplomacy" => json!({"op": "loseInfluence", "amount": 1, "who": "target"}),
            _ => {
                let tax = literal(json!({"op": "turnRule", "kind": "meddling-fleet-tax", "race": race}))?;
                return self.apply_ops(actor, source, &[tax], &[]);
            }
        };
        let op = literal(op)?;
        let seats: Vec<String> = active_factions(&self.state)
            .filter(|seat| seat.race == race).map(|seat| format!("seat:{}", seat.seat_id)).collect();
        for seat in seats {
            self.apply_ops(actor, source, std::slice::from_ref(&op), &[seat])?;
        }
        Ok(())
    }

    // ts: Engine.applyOps, the redirectConflictIncome and grantPawn ops
    pub(super) fn grant_conflict_permission(&mut self, actor: &str, pawn: bool) -> EngineResult<()> {
        let rewarded = self.context.conflict_reward_context_id.as_deref()
            .and_then(|id| self.state.conflicts.iter().find(|conflict| conflict.id == id));
        let conflict = match rewarded {
            Some(conflict) => conflict,
            None => self.current_resolving()?
                .ok_or_else(|| EngineError::Rejected("A resolving conflict is required.".to_owned()))?,
        };
        let turn = self.state.turn;
        if !pawn {
            let Some(target) = self.state.conflicts.iter().find(|entry| {
                Some(entry.id.as_str()) == conflict.target_conflict_id.as_deref()
                    && entry.status == ConflictStateStatus::Initiated
            }).map(|entry| entry.id.clone()) else {
                return Ok(());
            };
            let id = format!("income-redirect-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let redirect = literal(json!({"id": id, "conflictId": target, "actor": actor, "turn": turn}))?;
            self.state.conflict_income_redirects.get_or_insert_default().push(redirect);
            return self.record_benefit(json!({
                "kind": "conflictIncomeRedirect", "seatId": actor, "amount": 1,
                "ruleEffectId": id, "targetConflictId": target,
            }));
        }
        let Some(target) = self.live_conflict_card_target(conflict) else {
            return Ok(());
        };
        if faction(&self.state, &target.controller_seat)?.ambassador_instance_id.as_deref() == Some(target.id.as_str()) {
            return Ok(());
        }
        let (target, generation) = (target.id.clone(), target.entry_generation);
        let id = format!("pawn-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let grant = literal(json!({"id": id, "actor": actor, "targetId": target, "generation": generation}))?;
        self.state.pawn_permissions.get_or_insert_default().push(grant);
        let counters = self.instance_mut(&target)?.effect_counters.get_or_insert_default();
        let next = counters.get("pawn").copied().unwrap_or(0) + 1;
        counters.insert("pawn".to_owned(), next)?;
        self.record_benefit(json!({
            "kind": "pawnPermission", "seatId": actor, "amount": 1, "ruleEffectId": id,
            "targetInstanceId": target, "targetEntryGeneration": generation,
        }))
    }

    // ts: Engine.applyOps, the joinUsMark op
    pub(super) fn join_us_mark(&mut self) -> EngineResult<()> {
        let Some(conflict) = self.current_resolving()? else {
            return Ok(());
        };
        let Some(target) = self.live_conflict_card_target(conflict)
            .filter(|target| target.zone == ZoneName::Agenda && !target.face_down)
        else {
            return Ok(());
        };
        let (id, seat, generation) = (target.id.clone(), target.controller_seat.clone(), target.entry_generation);
        let counters = self.instance_mut(&id)?.effect_counters.get_or_insert_default();
        let next = counters.get("comeJoinMarks").copied().unwrap_or(0) + 1;
        counters.insert("comeJoinMarks".to_owned(), next)?;
        self.record_benefit(json!({
            "kind": "agendaConspiracy", "seatId": seat, "amount": 1,
            "targetInstanceId": id, "targetEntryGeneration": generation,
        }))
    }
}
