//! Participant tactics (ts: participantTacticPlans, prepareParticipantTactic, applyParticipantTactic):
//! the compulsory participant choice and effect of At Any Cost, and the directed joins of the marked
//! and predestined tactics.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
    participation::{Chosen, ability_text},
    participation_grant::{GrantCount, ParticipationGrant},
};
use crate::model::{
    CardInstanceParticipantTacticChoice, CardType, ConflictStateStatus, EffectOp, IdGeneration,
    JsNumber, ParticipantTacticKind, PendingChoice, RoundSneakArgsSelectedPermission, SupportOrOppose, ZoneName,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

#[derive(Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CostPlan {
    target_id: String,
    target_generation: i64,
    conflict_id: String,
    role: SupportOrOppose,
}

/// A permission as TypeScript writes it: `{source, as, half?}`.
fn permission_json(permission: Chosen) -> Value {
    let mut value = json!({"source": ability_text(permission.source), "as": ability_text(permission.counts_as)});
    if permission.half && let Some(fields) = value.as_object_mut() {
        fields.insert("half".to_owned(), Value::Bool(true));
    }
    value
}

fn chosen(permission: &RoundSneakArgsSelectedPermission) -> Chosen {
    Chosen { source: permission.source, counts_as: permission.r#as, half: permission.half == Some(true), highest: false }
}

impl Engine {
    pub(super) fn at_any_cost_plans(&self, actor: &str) -> EngineResult<Vec<CostPlan>> {
        let mut plans = Vec::new();
        for conflict in self.state.conflicts.iter()
            .filter(|conflict| conflict.status == ConflictStateStatus::Initiated)
        {
            for card in self.state.instances.values() {
                if card.zone != ZoneName::Support || !card.neutralized
                    || self.def(card)?.primary_type != CardType::Character
                    || !conflict.commitments.iter().any(|entry| {
                        entry.instance_id == card.id
                            && entry.entry_generation.is_none_or(|generation| generation == card.entry_generation)
                    })
                    || self.state.attack_history.iter().flatten().any(|attack| {
                        attack.attacker_id == card.id && attack.attacker_generation == card.entry_generation
                            && attack.turn == self.state.turn
                    })
                    || self.event_host_protected(actor, Some(&card.id), Some("any-in-play"), None)?
                {
                    continue;
                }
                plans.push(CostPlan {
                    target_id: card.id.clone(),
                    target_generation: card.entry_generation,
                    conflict_id: conflict.id.clone(),
                    role: SupportOrOppose::Support,
                });
            }
        }
        Ok(plans)
    }

    // ts: Engine.participantTacticPlans
    pub(super) fn participant_tactic_plans(&self, actor: &str, kind: ParticipantTacticKind) -> EngineResult<Vec<CostPlan>> {
        if kind == ParticipantTacticKind::Cost {
            return self.at_any_cost_plans(actor);
        }
        let predest = kind == ParticipantTacticKind::Predest;
        let turn = self.state.turn;
        let mut plans = Vec::new();
        for conflict in self.state.conflicts.iter().filter(|conflict| conflict.status == ConflictStateStatus::Initiated) {
            if predest {
                // `conflictTraits`: the initiating card's recorded traits, else its printed bold traits.
                let traits = match &conflict.initiating_card_traits {
                    Some(traits) => traits.clone(),
                    None => match conflict.card_instance_id.as_deref().and_then(|id| self.state.instances.get(id)) {
                        Some(card) => self.def(card)?.bold_traits.clone(),
                        None => Vec::new(),
                    },
                };
                if conflict.initiator_seat != actor || conflict.initiated_turn != Some(turn) || conflict.multi_side
                    || !traits.iter().any(|name| name.to_lowercase().contains("babylon 4"))
                {
                    continue;
                }
            }
            for card in self.state.instances.values() {
                if !self.in_play(card) || self.event_host_protected(actor, Some(&card.id), Some("any-in-play"), None)? {
                    continue;
                }
                if (kind == ParticipantTacticKind::Marked && self.def(card)?.primary_type != CardType::Character)
                    || card.rotated || card.neutralized || card.neutralized_at_turn == Some(turn)
                {
                    continue;
                }
                if predest {
                    let Some(cost) = self.def(card)?.printed_cost else { continue };
                    let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
                    if spendable < (cost as f64 / 2.0).ceil() + self.host_rotate_influence_cost(card)? {
                        continue;
                    }
                }
                let roles: &[SupportOrOppose] = if predest {
                    &[SupportOrOppose::Support]
                } else {
                    &[SupportOrOppose::Support, SupportOrOppose::Oppose]
                };
                for role in roles {
                    if self.directed_join_legal(actor, card, conflict, *role, GrantCount::Owner, false)? {
                        plans.push(CostPlan {
                            target_id: card.id.clone(),
                            target_generation: card.entry_generation,
                            conflict_id: conflict.id.clone(),
                            role: *role,
                        });
                    }
                }
            }
        }
        Ok(plans)
    }

    fn selected_cost_plan(&self, actor: &str, source: &str, kind: ParticipantTacticKind) -> EngineResult<CostPlan> {
        let card = self.instance(source)?;
        let choice = card.participant_tactic_choice.as_ref()
            .ok_or_else(|| EngineError::Rejected("Choose a participant first.".to_owned()))?;
        if choice.generation.0 == card.entry_generation as f64 {
            for plan in self.participant_tactic_plans(actor, kind)? {
                if plan.target_id == choice.target_id
                    && plan.target_generation as f64 == choice.target_generation.0
                    && plan.conflict_id == choice.conflict_id && plan.role == choice.role
                {
                    return Ok(plan);
                }
            }
        }
        Err(EngineError::Rejected("That participant entry changed.".to_owned()))
    }

    // ts: Engine.prepareParticipantTactic
    pub(super) fn prepare_participant_tactic(
        &mut self,
        actor: &str,
        source: &str,
        kind: ParticipantTacticKind,
    ) -> EngineResult<bool> {
        let card = self.instance(source)?;
        let generation = card.entry_generation;
        if let Some(choice) = card.participant_tactic_choice.clone() {
            let plan = self.selected_cost_plan(actor, source, kind)?;
            if kind == ParticipantTacticKind::Cost {
                return Ok(false);
            }
            let target = self.instance(&plan.target_id)?.clone();
            let conflict = self.conflict(&plan.conflict_id)?.clone();
            if choice.permission.is_none() {
                let mut permissions = self.contextual_participation_options(&target, &conflict, plan.role)?;
                if permissions.is_empty() {
                    permissions.push(self.participation_ability(&target, &conflict, plan.role)?);
                }
                let options: Vec<Value> = permissions.iter().enumerate().map(|(index, permission)| {
                    let shown = ability_text(permission.source);
                    let label = if permission.counts_as == permission.source {
                        shown.to_owned()
                    } else {
                        format!("{shown} as {}", ability_text(permission.counts_as))
                    };
                    json!({"id": index.to_string(), "label": label})
                }).collect();
                let resume = literal(json!({
                    "flow": "participant-tactic-ability", "sourceId": source, "generation": generation,
                    "permissions": permissions.iter().map(|permission| permission_json(*permission)).collect::<Vec<_>>(),
                }))?;
                let chooser = target.controller_seat.clone();
                let choice = self.choice(json!({
                    "questionSourceId": source, "chooserSeat": chooser, "kind": "list",
                    "optional": false, "visibility": "public",
                    "prompt": "Choose the participant's ability.",
                    "publicPrompt": format!("{} is choosing a participation ability.", self.name(&chooser)),
                    "options": options, "min": 1, "max": 1,
                }), resume)?;
                self.prompt(choice);
                return Ok(true);
            }
            // `requestMediaPermission`: guarded wherever a Media source could ask.
            self.media_permission_guard(actor, &conflict)?;
            return Ok(false);
        }
        let plans = self.participant_tactic_plans(actor, kind)?;
        if plans.is_empty() {
            return Err(EngineError::Rejected("No legal participant target.".to_owned()));
        }
        let mut options = Vec::new();
        for (index, plan) in plans.iter().enumerate() {
            let target = self.def(self.instance(&plan.target_id)?)?;
            let title = self.conflict_title(self.conflict(&plan.conflict_id)?, actor)?;
            let role = if plan.role == SupportOrOppose::Support { "support" } else { "oppose" };
            options.push(json!({"id": index.to_string(), "label": format!("{} — {title} ({role})", target.name)}));
        }
        let resume = literal(json!({
            "flow": "participant-tactic-target", "sourceId": source,
            "generation": generation, "plans": plans,
        }))?;
        let choice = self.choice(json!({
            "questionSourceId": source, "chooserSeat": actor, "kind": "target",
            "optional": false, "visibility": "public",
            "prompt": "Choose a participant and conflict.",
            "publicPrompt": format!("{} is choosing a participant and conflict.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(true)
    }

    pub(super) fn answer_at_any_cost(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let changed = || EngineError::Rejected("That event entry changed.".to_owned());
        let source = resume.get("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let card = self.state.instances.get(source).filter(|card| {
            card.zone == ZoneName::Hand
                && resume.get("generation").and_then(Value::as_i64) == Some(card.entry_generation)
        }).ok_or_else(changed)?;
        let payer = card.controller_seat.clone();
        let generation = card.entry_generation;
        if pending.flow() == Some("participant-tactic-ability") {
            let permissions: Vec<RoundSneakArgsSelectedPermission> =
                literal(resume.get("permissions").cloned().unwrap_or(Value::Null))?;
            let permission = option.parse::<usize>().ok().and_then(|index| permissions.get(index)).cloned();
            let choice = self.instance_mut(source)?.participant_tactic_choice.as_mut()
                .ok_or_else(|| EngineError::Rejected("The selection is missing.".to_owned()))?;
            choice.permission = permission;
            return self.finish_play(&payer, source, None);
        }
        if payer != actor {
            return Err(changed());
        }
        let plans: Vec<CostPlan> = literal(resume.get("plans").cloned().unwrap_or(Value::Null))?;
        let plan = option.parse::<usize>().ok().and_then(|index| plans.get(index))
            .ok_or_else(|| EngineError::Rejected("Choose a participant first.".to_owned()))?;
        self.instance_mut(source)?.participant_tactic_choice = Some(Box::new(CardInstanceParticipantTacticChoice {
            generation: JsNumber(generation as f64),
            target_id: plan.target_id.clone(),
            target_generation: JsNumber(plan.target_generation as f64),
            conflict_id: plan.conflict_id.clone(),
            role: plan.role,
            permission: None,
        }));
        self.finish_play(&payer, source, None)
    }

    // ts: Engine.applyParticipantTactic
    pub(super) fn apply_participant_tactic(
        &mut self,
        actor: &str,
        source: &str,
        kind: ParticipantTacticKind,
    ) -> EngineResult<()> {
        if kind == ParticipantTacticKind::Cost {
            return self.apply_at_any_cost(actor, source);
        }
        let choice = self.instance(source)?.participant_tactic_choice.clone()
            .ok_or_else(|| EngineError::Rejected("Choose a participant first.".to_owned()))?;
        let plan = self.selected_cost_plan(actor, source, kind)
            .map_err(|_| EngineError::Rejected("That participant target changed.".to_owned()))?;
        let target = self.instance(&plan.target_id)?.clone();
        let conflict = self.conflict(&plan.conflict_id)?.clone();
        // TypeScript reads `p.permission!`.
        let permission = choice.permission.as_ref().map(chosen)
            .ok_or(EngineError::Invariant("participant tactic: no permission"))?;
        let grant = ParticipationGrant::new(actor, &target.controller_seat, GrantCount::Owner, false);
        let prior = self.context.participation_grant.replace(Some(grant.clone()));
        let still = self.contextual_participation_options(&target, &conflict, plan.role).and_then(|options| {
            Ok(options.iter().any(|option| option.source == permission.source && option.counts_as == permission.counts_as)
                || self.participation_ability(&target, &conflict, plan.role)?.source == permission.source)
        });
        self.context.participation_grant.replace(prior);
        if !still? {
            return Err(EngineError::Rejected("That participation ability changed.".to_owned()));
        }
        let turn = self.state.turn;
        if kind == ParticipantTacticKind::Predest {
            let ban = format!("aftermath-ban-{}", self.state.next_serial);
            self.state.next_serial += 1;
            self.instance_mut(&target.id)?.aftermath_bans.get_or_insert_default()
                .push(literal(json!({"id": ban, "generation": target.entry_generation, "turn": turn}))?);
            self.record_benefit(json!({
                "kind": "aftermathBan", "seatId": target.controller_seat, "amount": 1, "ruleEffectId": ban,
                "targetInstanceId": target.id, "targetEntryGeneration": target.entry_generation,
            }))?;
            let reversal = IdGeneration { id: source.to_owned(), generation: self.instance(source)?.entry_generation };
            let grant = ParticipationGrant { reversal_source: Some(reversal), ..grant };
            let option = format!("support:{}:{}", target.id, conflict.id);
            self.with_participation_grant(Some(grant), |engine| engine.participate_silently(actor, &option, Some(permission)))?;
        } else {
            let change = format!("marked-out-{}", self.state.next_serial);
            self.state.next_serial += 1;
            self.record_benefit(json!({
                "kind": "participationWithdrawal", "seatId": actor, "amount": 0, "addedParticipationId": change,
                "targetInstanceId": target.id, "targetEntryGeneration": target.entry_generation, "effectTurn": turn,
            }))?;
            let mut entry = json!({
                "participationChangeId": change, "instanceId": target.id, "entryGeneration": target.entry_generation,
                "seatId": target.controller_seat, "sideSeat": target.controller_seat, "role": "participant",
                "sourceAbility": ability_text(permission.source), "asAbility": ability_text(permission.counts_as),
            });
            if permission.half && let Some(fields) = entry.as_object_mut() {
                fields.insert("halfContribution".to_owned(), Value::Bool(true));
            }
            let index = self.state.conflicts.iter().position(|entry| entry.id == conflict.id)
                .ok_or(EngineError::Invariant("participant tactic: the conflict is gone"))?;
            self.conflict_mut(&conflict.id)?.commitments.push(literal(entry)?);
            self.apply_participation_entry(index, &target.id, false, None)?;
        }
        self.instance_mut(source)?.participant_tactic_choice = None;
        Ok(())
    }

    pub(super) fn apply_at_any_cost(&mut self, actor: &str, source: &str) -> EngineResult<()> {
        let plan = self.selected_cost_plan(actor, source, ParticipantTacticKind::Cost)?;
        let target = &plan.target_id;
        if self.effect_source_applies(self.instance(source)?, self.instance(target)?, Some(actor), &[])? {
            let removals: [EffectOp; 2] = [
                literal(json!({"op": "removeDamage", "kind": "normal", "amount": MAX_SAFE_INTEGER}))?,
                literal(json!({"op": "removeDamage", "kind": "severe", "amount": MAX_SAFE_INTEGER}))?,
            ];
            self.apply_ops(actor, source, &removals, std::slice::from_ref(target))?;
            self.set_direct_neutralization(actor, source, target, false)?;
        }
        let conflicts: Vec<_> = self.state.conflicts.iter().filter(|conflict| {
            conflict.status == ConflictStateStatus::Initiated && conflict.commitments.iter().any(|entry| {
                entry.instance_id == *target
                    && entry.entry_generation.is_none_or(|generation| generation == plan.target_generation)
            })
        }).map(|conflict| conflict.id.clone()).collect();
        for conflict in conflicts {
            let id = format!("at-cost-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let modifier = literal(json!({
                "id": id, "kind": "cost", "actor": actor, "turn": self.state.turn, "sourceId": source,
                "recipient": {"id": target, "generation": plan.target_generation},
            }))?;
            self.conflict_mut(&conflict)?.modifiers.get_or_insert_default().push(modifier);
            self.record_benefit(json!({
                "kind": "conflictModifier", "seatId": actor, "amount": 1,
                "ruleEffectId": id, "targetConflictId": conflict,
            }))?;
        }
        self.instance_mut(source)?.participant_tactic_choice = None;
        Ok(())
    }
}
