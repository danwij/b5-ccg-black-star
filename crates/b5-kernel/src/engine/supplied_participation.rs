//! Activated abilities that supply strength to a conflict without making the card a
//! participant (`suppliedParticipation`, Number One): the role prompt and its answer.
//! The multi-conflict variant (Cynthia Torqueman) commits the card to each chosen conflict.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal},
    participation::{ability_text, role_text},
};
use crate::model::{ActivatedBehavior, CardInstance, PendingChoice, SupportOrOppose};
use serde_json::{Map, Value, json};

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition { Err(EngineError::Unsupported(path)) } else { Ok(()) }
}

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

fn text<'v>(plan: &'v Value, key: &str) -> &'v str {
    plan.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn ability_of(plan: &Value, key: &str) -> EngineResult<crate::model::AbilityName> {
    serde_json::from_value(plan.get(key).cloned().unwrap_or(Value::Null))
        .map_err(|_| EngineError::Invariant("strengthParticipation: a plan ability"))
}

impl Engine {
    // ts: Engine.strengthParticipationOptions
    pub(crate) fn strength_participation_options(
        &self,
        card: &CardInstance,
        excluded: &[String],
        only: Option<&str>,
    ) -> EngineResult<Vec<Value>> {
        let actor = self.character_action_seat(card)?.to_owned();
        let mut plans = Vec::new();
        for conflict in &self.state.conflicts {
            if excluded.contains(&conflict.id) || only.is_some_and(|id| id != conflict.id) {
                continue;
            }
            for role in [SupportOrOppose::Support, SupportOrOppose::Oppose] {
                if (role == SupportOrOppose::Oppose && conflict.multi_side)
                    || !self.can_participate(card, conflict, role, &actor)?
                {
                    continue;
                }
                for ability in self.participation_plan_abilities(card, conflict, role)? {
                    let sides: Vec<String> = if role == SupportOrOppose::Support {
                        if conflict.multi_side {
                            active_factions(&self.state).map(|seat| seat.seat_id.clone()).collect()
                        } else {
                            vec![conflict.initiator_seat.clone()]
                        }
                    } else {
                        vec![actor.clone()]
                    };
                    for side_seat in sides {
                        let mut value = Map::new();
                        value.insert("conflictId".into(), json!(conflict.id));
                        value.insert("role".into(), json!(role_text(role)));
                        value.insert("sideSeat".into(), json!(side_seat));
                        value.insert("source".into(), json!(ability_text(ability.source)));
                        value.insert("as".into(), json!(ability_text(ability.counts_as)));
                        if ability.half {
                            value.insert("half".into(), Value::Bool(true));
                        }
                        plans.push(Value::Object(value));
                    }
                }
            }
        }
        Ok(plans)
    }

    fn supplied_spec(&self, card: &CardInstance) -> EngineResult<Option<ActivatedBehavior>> {
        Ok(self.behavior(card)?.and_then(|behavior| super::action_options::activated_of(&behavior).cloned()))
    }

    // ts: Engine.supplyOnly, without the recipient-scope check of activeParticipationEffects
    fn supply_only_effect(&self, card: &CardInstance) -> bool {
        self.state.participation_effects.iter().flatten().any(|effect| {
            effect.kind == crate::model::ParticipationEffectKind::SupplyOnly
                && effect.target_id.as_deref() == Some(card.id.as_str())
        })
    }

    // ts: Engine.strengthParticipation
    pub(crate) fn strength_participation(
        &mut self,
        actor: &str,
        card_id: &str,
        plans: Vec<Value>,
        finish: bool,
        supplied_target: Option<String>,
    ) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        let spec = self.supplied_spec(card)?;
        let one_conflict = spec.as_ref().is_some_and(|spec| spec.supplied_participation == Some(true));
        let multi = spec.as_ref().is_some_and(|spec| spec.multi_conflict_participation == Some(true));
        let Some(spec) = spec.filter(|_| one_conflict || multi) else {
            return rejected("That participation action is not legal.");
        };
        guard(!one_conflict && self.supply_only_effect(card), "strengthParticipation: a supply-only character")?;
        let supplying = one_conflict;
        if !self.character_action_authority(actor, card)?
            || !self.in_play(card)
            || self.character_action_rotated(card)?
            || card.neutralized
            || card.neutralized_at_turn == Some(self.state.turn)
            || self.host_text_blanked(card)?
            || self.action_banned(card, "activate:default")?
        {
            return rejected("That participation action is not legal.");
        }
        if one_conflict && supplied_target.is_none() {
            return rejected("Choose an active conflict.");
        }
        let target = supplied_target.as_deref();
        let available = self.strength_participation_options(card, &[], target)?;
        let mut ids: Vec<&str> = plans.iter().map(|plan| text(plan, "conflictId")).collect();
        ids.sort_unstable();
        ids.dedup();
        if ids.len() != plans.len() || (one_conflict && plans.len() > 1) || plans.iter().any(|plan| !available.contains(plan)) {
            return rejected("A selected conflict role is no longer legal.");
        }
        let mut extra = 0.0;
        for plan in &plans {
            extra += self.futility_participation_cost(card, ability_of(plan, "source")?)?;
        }
        let base = spec.influence_cost.map_or(0.0, |cost| cost.0);
        let cost = base + self.host_rotate_influence_cost(card)? + extra;
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        if spendable < cost {
            return rejected("Not enough influence for that participation.");
        }
        if !finish {
            let excluded: Vec<String> = plans.iter().map(|plan| text(plan, "conflictId").to_owned()).collect();
            let mut choices = Vec::new();
            for plan in self.strength_participation_options(card, &excluded, target)? {
                if spendable >= cost + self.futility_participation_cost(card, ability_of(&plan, "source")?)? {
                    choices.push(plan);
                }
            }
            if one_conflict && choices.is_empty() {
                return rejected("That conflict no longer permits this ability.");
            }
            let name = self.def(card)?.name.clone();
            let mut options = Vec::new();
            if !one_conflict {
                options.push(json!({"id": "finish", "label": format!("Finish: {} conflicts", plans.len())}));
            }
            for (index, plan) in choices.iter().enumerate() {
                let conflict = self.conflict(text(plan, "conflictId"))?;
                let side = if text(plan, "role") == "oppose" {
                    format!(
                        "Oppose {} — {}",
                        self.conflict_title(conflict, actor)?,
                        self.side_standing_phrase(conflict, "oppose")?
                    )
                } else {
                    let seat = text(plan, "sideSeat");
                    let faction_name = if conflict.multi_side {
                        let name = self.name(seat);
                        let the = name.get(..3).is_some_and(|start| start.eq_ignore_ascii_case("the"))
                            && name.chars().nth(3).is_some_and(char::is_whitespace);
                        if the { format!("{name} in ") } else { format!("the {name} in ") }
                    } else {
                        String::new()
                    };
                    let standing_side = if conflict.multi_side { seat.to_owned() } else { conflict.initiator_seat.clone() };
                    format!(
                        "Support {faction_name}{} — {}",
                        self.conflict_title(conflict, actor)?,
                        self.side_standing_phrase(conflict, &standing_side)?
                    )
                };
                let half = if plan.get("half").is_some_and(|half| half == &Value::Bool(true)) { "half " } else { "" };
                options.push(json!({
                    "id": index.to_string(), "conflictId": text(plan, "conflictId"),
                    "label": format!("{side}: {half}{} as {}", text(plan, "source"), text(plan, "as")),
                }));
            }
            let generation = card.entry_generation;
            let mut resume = json!({
                "flow": "strength-participation", "sourceId": card_id, "generation": generation,
                "turn": self.state.turn, "plans": plans, "plansAvailable": choices,
            });
            if let (Some(target), Some(fields)) = (target, resume.as_object_mut()) {
                fields.insert("suppliedTarget".to_owned(), json!(target));
            }
            let resume = literal(resume)?;
            let prompt = if one_conflict {
                format!("Choose the ability and side {name} supplies. This does not make it a participant.")
            } else {
                format!("Choose another conflict role for {name}, or finish and rotate once.")
            };
            let choice = self.choice(
                json!({
                    "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                    "prompt": prompt,
                    "publicPrompt": format!("{} is choosing conflict roles for {name}.", self.name(actor)),
                    "options": options, "min": 1, "max": 1,
                }),
                resume,
            )?;
            self.prompt(choice);
            return Ok(());
        }
        if one_conflict && plans.len() != 1 {
            return rejected("Choose one conflict role.");
        }
        for plan in plans.iter().filter(|plan| text(plan, "role") == "oppose") {
            let voluntary = crate::model::VoluntaryOrMandatoryOrReversal::Voluntary;
            self.monitored_opposition(actor, text(plan, "conflictId"), voluntary)?;
        }
        if (base != 0.0 || extra != 0.0)
            && let Some(error) = self.pay_influence(actor, base + extra)?
        {
            return Err(EngineError::Rejected(error));
        }
        match plans.first().filter(|_| !supplying) {
            Some(first) => {
                let role: SupportOrOppose = serde_json::from_value(json!(text(first, "role")))
                    .map_err(|_| EngineError::Invariant("strengthParticipation: a plan role"))?;
                let conflict = self.conflict(text(first, "conflictId"))?.clone();
                self.rotate_participant(card_id, actor, role, &conflict)?;
            }
            None => self.rotate_for_cost(card_id, actor)?,
        }
        let action = self.begin_card_action(card_id, "activate:default")?;
        let previous = self.context.current_source_action_id.replace(action.clone());
        let result: EngineResult<()> = (|| {
            for plan in &plans {
                self.supply_strength(actor, card_id, plan, &action, supplying)?;
            }
            if one_conflict {
                self.apply_ops(actor, card_id, &spec.ops, &[card_id.to_owned()])?;
            }
            Ok(())
        })();
        self.context.current_source_action_id = previous;
        result?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    fn supply_strength(
        &mut self,
        actor: &str,
        card_id: &str,
        plan: &Value,
        action: &str,
        supplying: bool,
    ) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        let responsible = self.monitored_responsible_actor(actor, Some(card));
        let mut entry = json!({
            "monitoredCause": {"actor": responsible, "origin": "voluntary"},
            "instanceId": card_id, "entryGeneration": card.entry_generation, "cardActionId": action,
            "seatId": actor, "sideSeat": text(plan, "sideSeat"), "role": text(plan, "role"),
            "sourceAbility": text(plan, "source"), "asAbility": text(plan, "as"),
        });
        if plan.get("half") == Some(&Value::Bool(true))
            && let Some(fields) = entry.as_object_mut()
        {
            fields.insert("halfContribution".to_owned(), Value::Bool(true));
        }
        let conflict_id = text(plan, "conflictId").to_owned();
        let index = self
            .state
            .conflicts
            .iter()
            .position(|conflict| conflict.id == conflict_id)
            .ok_or(EngineError::Invariant("strengthParticipation: the conflict"))?;
        let entry: crate::model::Commitment = literal(entry)?;
        let role = entry.role;
        let conflict = self
            .state
            .conflicts
            .get_mut(index)
            .ok_or(EngineError::Invariant("strengthParticipation: the conflict"))?;
        if supplying {
            conflict.supplied_strength.get_or_insert_default().push(entry);
            return Ok(());
        }
        conflict.commitments.push(entry);
        self.apply_participation_entry(index, card_id, true, Some(role))
    }

    // ts: Engine.resolveOption, the strength-participation flow
    pub(crate) fn finish_strength_participation(
        &mut self,
        actor: &str,
        option_ids: &[String],
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let source_id = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let live = self.state.instances.get(&source_id).is_some_and(|source| {
            Some(source.entry_generation) == resume.get("generation").and_then(Value::as_i64)
        }) && resume.get("turn").and_then(Value::as_i64) == Some(self.state.turn);
        if !live {
            return rejected("That participation source changed.");
        }
        let mut plans: Vec<Value> = resume.get("plans").and_then(Value::as_array).cloned().unwrap_or_default();
        let options = resume.get("plansAvailable").and_then(Value::as_array).cloned().unwrap_or_default();
        let first = option_ids.first().map(String::as_str);
        let selected = match first {
            Some("finish") => None,
            other => {
                let plan = other
                    .and_then(|id| id.parse::<usize>().ok())
                    .and_then(|index| options.get(index).cloned());
                let Some(plan) = plan else {
                    return rejected("Choose a legal conflict role.");
                };
                Some(plan)
            }
        };
        plans.extend(selected);
        let target = resume.get("suppliedTarget").and_then(Value::as_str).map(str::to_owned);
        let finish = first == Some("finish") || target.is_some();
        self.strength_participation(actor, &source_id, plans, finish, target)
    }
}
