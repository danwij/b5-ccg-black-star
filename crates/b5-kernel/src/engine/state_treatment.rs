//! The events that neutralize, recover or rescue cards: their effects and choices.

use std::sync::OnceLock;

use serde_json::{Value, json};

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{action_active, controlled, faction, literal},
};
use crate::card_rules::CardRulePack;
use crate::model::{
    AbilityName, CardType, ConflictStateStatus, EffectOp, IdGeneration, MarkAmount, MarkName,
    PendingChoice, ZoneName,
};

const ALL_DAMAGE: i64 = 9_007_199_254_740_991;

impl Engine {
    // ts: Engine.stateTreatmentTargetLegal, the Vorlon rescue marks and participation
    pub(super) fn vorlon_rescue_target(&self, target_id: &str) -> EngineResult<bool> {
        let target = self.instance(target_id)?;
        let need: MarkAmount = literal(json!({"mark": "vorlon", "amount": 2}))?;
        Ok(target.zone == ZoneName::InnerCircle
            && self.mark_total(target, MarkName::Vorlon)? >= self.required_play_marks(&need, 0.0)?
            && self.state.conflicts.iter().any(|conflict| {
                conflict.status == ConflictStateStatus::Initiated
                    && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == target.id
                            && entry
                                .entry_generation
                                .is_none_or(|generation| generation == target.entry_generation)
                            && action_active(&self.state, entry.card_action_id.as_deref())
                    })
            }))
    }

    // ts: Engine.applyStateTreatment
    pub(super) fn apply_state_treatment(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let kind = op.get("kind").and_then(Value::as_str).unwrap_or("unnamed");
        let treatment = literal(json!(kind))?;
        if kind == "burnt" {
            return self.apply_burnt_treatment(actor, source_id, targets);
        }
        for id in targets {
            let changed = || EngineError::Rejected("That treatment target changed.".to_owned());
            let target = self.state.instances.get(id).ok_or_else(changed)?;
            if !self.state_treatment_target_legal(actor, treatment, target)? {
                return Err(changed());
            }
            if kind == "shadow-strike" {
                let military =
                    self.reader()
                        .current_ability(target, &*self.def(target)?, AbilityName::Military)?;
                if military <= self.play_shadow_influence(actor, self.instance(source_id)?)? {
                    self.set_direct_neutralization(actor, source_id, id, true)?;
                }
                continue;
            }
            self.treat_character(actor, source_id, kind, id)?;
        }
        Ok(())
    }

    /// One neutralized character recovered by Scapegoats, Regroup or the Vorlon rescue.
    fn treat_character(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: &str,
        id: &str,
    ) -> EngineResult<()> {
        if !self.instance(id)?.rotated {
            self.mark_rotated(id)?;
            let target = self.instance(id)?;
            let mut record = json!({
                "kind": "forcedRotation", "seatId": target.controller_seat, "amount": 1,
                "targetInstanceId": id, "targetEntryGeneration": target.entry_generation,
                "effectTurn": self.state.turn,
            });
            if let (Some(fields), Some(sequence)) =
                (record.as_object_mut(), target.rotation_sequence)
            {
                fields.insert("effectSequence".to_owned(), json!(sequence));
            }
            self.record_benefit(record)?;
        }
        self.set_direct_neutralization(actor, source_id, id, false)?;
        let targets = [id.to_owned()];
        let healing_banned =
            self.instance(id)?.cannot_heal_until_turn == Some(Some(self.state.turn));
        if kind != "scapegoats" || !healing_banned {
            let op: EffectOp = literal(json!({
                "op": "removeDamage", "kind": "normal", "amount": ALL_DAMAGE,
                "withoutHealing": kind == "vorlon-rescue",
            }))?;
            self.apply_ops(actor, source_id, &[op], &targets)?;
        }
        if kind != "scapegoats" {
            let op: EffectOp = literal(json!({
                "op": "removeDamage", "kind": "severe", "amount": ALL_DAMAGE,
            }))?;
            self.apply_ops(actor, source_id, &[op], &targets)?;
        }
        let ambassador = self
            .state
            .factions
            .iter()
            .any(|seat| seat.ambassador_instance_id.as_deref() == Some(id));
        if kind == "scapegoats" && !ambassador {
            let before = self.instance(id)?.zone;
            self.move_zone(id, ZoneName::Support)?;
            let target = self.instance(id)?;
            let record = json!({
                "kind": "rowTransition", "seatId": target.controller_seat, "amount": 1,
                "targetInstanceId": id, "targetEntryGeneration": target.entry_generation,
                "rowReceipt": {
                    "before": before, "after": target.zone,
                    "revision": target.row_revision.unwrap_or_default(),
                    "controller": target.controller_seat,
                },
            });
            self.record_benefit(record)?;
        }
        if kind == "regroup" {
            self.withdraw_character(actor, id, true)?;
        }
        if kind == "vorlon-rescue" {
            static RULES: OnceLock<Result<CardRulePack, String>> = OnceLock::new();
            let rules = RULES.get_or_init(|| CardRulePack::builtin().map_err(|error| error.to_string()))
                .as_ref().map_err(|error| EngineError::InvalidContent(error.clone()))?;
            for attachment_id in self.instance_ids() {
                let attachment = self.instance(&attachment_id)?;
                if attachment.attached_to.as_deref() == Some(id)
                    && self.in_play(attachment)
                    && matches!(
                        self.def(attachment)?.primary_type,
                        CardType::Enhancement | CardType::Aftermath
                    )
                    && !self.reader().card_irrevocable(attachment)?
                    && (rules.original_host_damage_printings().contains(&self.def(attachment)?.id)
                        || self.behavior(attachment)?.is_some_and(|behavior| {
                            behavior.aftermath.as_ref().and_then(|aftermath| aftermath.host_damage_when_rotated)
                                .is_some_and(|damage| damage.0 > 0.0)
                        }))
                {
                    let op = literal(json!({"op": "discardEnhancementReversibly"}))?;
                    self.apply_ops(actor, source_id, &[op], std::slice::from_ref(&attachment_id))?;
                }
            }
        }
        self.check_neutralization(id)
    }

    // ts: Engine.applyStateTreatment, the burnt kind
    fn apply_burnt_treatment(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let id = targets
            .first()
            .ok_or_else(|| EngineError::Rejected("That treatment target changed.".to_owned()))?;
        let definition = self.def(self.instance(id)?)?;
        let cap = match definition.printed_cost {
            Some(cost) if definition.undefined_influence_cost != Some(true) => cost.max(0),
            _ => 0,
        };
        self.set_direct_neutralization(actor, source_id, id, true)?;
        let maximum = cap.min(faction(&self.state, actor)?.applied_influence).max(0);
        let options: Vec<Value> = (0..=maximum)
            .map(|n| json!({"id": n.to_string(), "label": format!("Restore {n} influence")}))
            .collect();
        let Value::Object(resume) = json!({
            "flow": "neutralization-restore", "sourceId": source_id,
            "generation": self.instance(source_id)?.entry_generation,
            "sequence": self.state.sequence, "maximum": maximum,
        }) else {
            return Err(EngineError::Invariant("a restore resume is not an object"));
        };
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Choose how much applied influence to restore.",
                "publicPrompt": format!("{} may restore applied influence.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishNeutralizationRestore
    pub(super) fn finish_neutralization_restore(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        selected: &str,
    ) -> EngineResult<()> {
        let unavailable =
            || EngineError::Rejected("Choose an available restoration amount.".to_owned());
        let resume = &pending.resume;
        let source = resume
            .get("sourceId")
            .and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id))
            .filter(|card| {
                resume.get("generation").and_then(Value::as_i64) == Some(card.entry_generation)
            })
            .ok_or_else(unavailable)?
            .id
            .clone();
        let amount: i64 = selected.parse().map_err(|_| unavailable())?;
        let maximum = resume.get("maximum").and_then(Value::as_i64).ok_or_else(unavailable)?;
        if amount < 0 || amount > maximum || amount > faction(&self.state, actor)?.applied_influence
        {
            return Err(unavailable());
        }
        let play_id = resume.get("eventPlayId").and_then(Value::as_str);
        let record = self
            .state
            .event_plays
            .iter()
            .position(|play| {
                Some(play.id.as_str()) == play_id
                    && play.source_instance_id.as_deref() == Some(source.as_str())
            })
            .ok_or_else(|| EngineError::Rejected("The restoring event changed.".to_owned()))?;
        self.faction_mut(actor)?.applied_influence -= amount;
        if amount > 0 {
            let id = format!("op-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let operation = literal(json!({
                "id": id, "kind": "influenceRestoration", "seatId": actor, "amount": amount,
                "reversible": true, "reversed": false,
            }))?;
            self.state.operations.push(operation);
            self.state
                .event_plays
                .get_mut(record)
                .ok_or(EngineError::Invariant("the restoring event record"))?
                .operation_ids
                .push(id);
        }
        Ok(())
    }

    /// The neutralized Inner Circle characters Scapegoats can name.
    fn scapegoat_targets(&self, actor: &str) -> EngineResult<Vec<(String, i64)>> {
        let mut result = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if self.state_treatment_target_legal(actor, literal(json!("scapegoats"))?, card)?
                && !self.event_host_protected(actor, Some(&card.id), Some("character"), None)?
            {
                result.push((card.id.clone(), card.entry_generation));
            }
        }
        Ok(result)
    }

    // ts: the scapegoats selection of Engine.beginPlayWithBudgetQuote
    /// True when a selection prompt is open.
    pub(super) fn prepare_scapegoats(&mut self, actor: &str, source_id: &str) -> EngineResult<bool> {
        let targets = self.scapegoat_targets(actor)?;
        let source = self.instance(source_id)?;
        let generation = source.entry_generation;
        if let Some(selected) = &source.event_treatment_targets {
            if selected
                .iter()
                .any(|entry| !targets.contains(&(entry.id.clone(), entry.generation)))
            {
                return Err(EngineError::Rejected(
                    "A selected neutralized character changed.".to_owned(),
                ));
            }
            return Ok(false);
        }
        if targets.is_empty() {
            self.instance_mut(source_id)?.event_treatment_targets = Some(Vec::new());
            return Ok(false);
        }
        let mut options = Vec::new();
        let mut entries = serde_json::Map::new();
        for (id, entry) in &targets {
            options.push(json!({"id": id, "label": self.def(self.instance(id)?)?.name}));
            entries.insert(id.clone(), json!(entry));
        }
        let Value::Object(resume) = json!({
            "flow": "event-state-targets", "sourceId": source_id, "generation": generation,
            "entries": entries,
        }) else {
            return Err(EngineError::Invariant("a treatment resume is not an object"));
        };
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": true, "visibility": "public",
                "prompt": "Choose any number of your neutralized Inner Circle characters.",
                "publicPrompt": format!("{} is choosing characters to recover.", self.name(actor)),
                "options": options, "min": 0, "max": targets.len(),
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.finishStateTargets
    pub(super) fn finish_state_targets(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        ids: &[String],
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That event selection changed.".to_owned());
        let source = pending
            .resume
            .get("sourceId")
            .and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id))
            .ok_or_else(changed)?;
        if source.zone != ZoneName::Hand
            || self.zone_seat(source) != actor
            || pending.resume.get("generation").and_then(Value::as_i64)
                != Some(source.entry_generation)
        {
            return Err(changed());
        }
        let source = source.id.clone();
        let targets = self.scapegoat_targets(actor)?;
        let mut selected: Vec<IdGeneration> = Vec::new();
        for id in ids {
            let generation = pending
                .resume
                .get("entries")
                .and_then(|entries| entries.get(id))
                .and_then(Value::as_i64)
                .ok_or_else(changed)?;
            if selected.iter().any(|entry| entry.id == *id)
                || !targets.contains(&(id.clone(), generation))
            {
                return Err(changed());
            }
            selected.push(IdGeneration { id: id.clone(), generation });
        }
        self.instance_mut(&source)?.event_treatment_targets = Some(selected);
        self.finish_play(actor, &source, None)
    }
}
