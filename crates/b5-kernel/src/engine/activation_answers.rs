//! The answers to the prompts an activation opens (gameplay spine, milestone 22): the ability
//! choice, the target, the aftermath copies, the kept draw and the damage restore.
//!
//! The ability a prompt resumes is run by `activation_command`, with its field and op lists.

use super::activation_command::StrengthChoice;
use super::{
    Engine,
    action_options::{activated_of, character_activated_choices},
    error::{EngineError, EngineResult},
    zones::{js_string, js_truthy},
};
use crate::model::{ActivatedBehavior, PendingChoice, PremonitionReplaysResumeStackType, ZoneName};
use serde_json::Value;
use std::collections::BTreeSet;

/// The prompts this module answers.
const ANSWERED_FLOWS: [&str; 6] = [
    "activate-choice",
    "activate-target",
    "aftermath-copies",
    "location-draw-keep",
    "location-damage-restore",
    "activated-conflict-strength",
];

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

/// `choices.find((choice, index) => (choice.choiceId ?? `choice:${index}`) === key)`
fn choice_for<'a>(choices: &[&'a ActivatedBehavior], key: &str) -> Option<&'a ActivatedBehavior> {
    choices
        .iter()
        .enumerate()
        .find(|(index, choice)| match choice.choice_id.as_deref() {
            Some(id) => id == key,
            None => format!("choice:{index}") == key,
        })
        .map(|(_, choice)| *choice)
}

/// A card reference a prompt stored: `{id, generation, key}`.
struct DrawnRef {
    id: String,
    generation: Option<i64>,
    key: Option<String>,
}

impl Engine {
    /// The shadow probe of these answers: activate the card on the readied board, then answer up
    /// to three activation prompts, starting each list at option `pick`. With `stale`, the source
    /// changes entry before the first answer. Returns the flows answered, or the rejection.
    pub(crate) fn probe_activation_answer(
        &mut self,
        actor: &str,
        source_id: &str,
        pick: usize,
        stale: bool,
    ) -> EngineResult<Vec<String>> {
        self.probe_begin_activate(actor, source_id, true)?;
        if stale {
            self.state
                .instances
                .get_mut(source_id)
                .ok_or(EngineError::Invariant("a probed activation: the source"))?
                .entry_generation += 1;
        }
        let mut answered = Vec::new();
        for _ in 0..3 {
            let Some(pending) = self.state.pending.as_ref() else {
                break;
            };
            let Some(flow) = pending.flow().filter(|flow| ANSWERED_FLOWS.contains(flow)) else {
                break;
            };
            let flow = flow.to_owned();
            let count = usize::try_from(pending.min)
                .map_err(|_| EngineError::Invariant("a probed activation: the minimum"))?;
            let listed = pending.options.len();
            if listed == 0 || listed < count {
                break;
            }
            let ids: Vec<String> = pending
                .options
                .iter()
                .cycle()
                .skip(pick % listed)
                .take(count)
                .map(|option| option.id.clone())
                .collect();
            let chooser = pending.chooser_seat.clone();
            let mut args = crate::model::JsRecord::new();
            args.insert(
                "decisionId".to_owned(),
                Value::from(pending.decision_id.as_str()),
            )?;
            args.insert("optionIds".to_owned(), Value::from(ids))?;
            if let Some(error) = self.submit_choice(&chooser, &args)? {
                answered.push(error.message);
                break;
            }
            answered.push(flow);
        }
        Ok(answered)
    }

    /// `this.state.instances[id]?.entryGeneration` compared with a stored value by `===`.
    fn entry_is(&self, id: &str, expected: Option<&Value>) -> bool {
        let generation = self
            .state
            .instances
            .get(id)
            .map(|card| card.entry_generation);
        match expected {
            // `undefined === undefined`
            None => generation.is_none(),
            Some(value) => generation.is_some_and(|generation| value.as_i64() == Some(generation)),
        }
    }

    // ts: the activate-choice branch of Engine.resolveOptionNative, then beginActivateWithChoice
    pub(crate) fn finish_activation_choice(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let instance_id = js_string(pending.resume.get("instanceId"))?;
        if let Some(expected) = pending.resume.get("sourceGeneration")
            && !self.entry_is(&instance_id, Some(expected))
        {
            return rejected("That ability source changed.");
        }
        let Some(card) = self.state.instances.get(&instance_id) else {
            return rejected("That ability is not available while its text is blanked.");
        };
        if self.host_text_blanked(card)? {
            return rejected("That ability is not available while its text is blanked.");
        }
        let behavior = self.behavior(card)?;
        let behavior = behavior.as_deref().ok_or(EngineError::Unsupported(
            "activate-choice: a source without behavior",
        ))?;
        let choices = character_activated_choices(behavior);
        let Some(activated) = choice_for(&choices, option).or_else(|| activated_of(behavior))
        else {
            return rejected("That ability is not available.");
        };
        let activated = activated.clone();
        self.begin_activate_with_choice(actor, &instance_id, activated)
    }

    // ts: the activate-target branch of Engine.resolveOptionNative, then finishActivate
    pub(crate) fn finish_activation_target(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let choice_id = match pending.resume.get("choiceId") {
            value if js_truthy(value) => Some(js_string(value)?),
            _ => None,
        };
        let instance_id = js_string(pending.resume.get("instanceId"))?;
        let source_changed = pending
            .resume
            .get("sourceGeneration")
            .is_some_and(|expected| !self.entry_is(&instance_id, Some(expected)));
        let target_changed = pending
            .resume
            .get("targetGenerations")
            .and_then(|generations| generations.get(option))
            .is_some_and(|expected| !self.entry_is(option, Some(expected)));
        if source_changed || target_changed {
            return rejected("That ability choice refers to an earlier card entry.");
        }
        let card = self
            .state
            .instances
            .get(&instance_id)
            .ok_or(EngineError::Unsupported("activate-target: a missing source"))?;
        let behavior = self.behavior(card)?;
        let behavior = behavior.as_deref().ok_or(EngineError::Unsupported(
            "activate-target: a source without behavior",
        ))?;
        let choices = character_activated_choices(behavior);
        let selected = choice_id
            .as_deref()
            .and_then(|id| choice_for(&choices, id));
        let Some(activated) = selected.or_else(|| activated_of(behavior)) else {
            return rejected("That ability is not available.");
        };
        let activated = activated.clone();
        self.finish_activate(actor, &instance_id, Some(option), &activated, None)
    }

    // ts: the activated-conflict-strength branch of Engine.resolveOptionNative
    pub(crate) fn finish_conflict_strength(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        const CHANGED: &str = "That activation source changed.";
        let instance_id = js_string(pending.resume.get("instanceId"))?;
        if !self.entry_is(&instance_id, pending.resume.get("generation")) {
            return rejected(CHANGED);
        }
        let Some(source) = self.state.instances.get(&instance_id) else {
            return rejected(CHANGED);
        };
        // `role:amount`, or `support:seat:amount`.
        let (role, rest) = option
            .split_once(':')
            .ok_or(EngineError::Unsupported("activated-conflict-strength: a role"))?;
        let (side, paid) = rest.rsplit_once(':').unwrap_or(("", rest));
        let choice = StrengthChoice {
            paid: paid
                .parse::<f64>()
                .map_err(|_| EngineError::Unsupported("activated-conflict-strength: an amount"))?,
            role: role.to_owned(),
            side_seat: (role == "support").then(|| side.to_owned()),
        };
        let behavior = self.behavior(source)?;
        let behavior = behavior.as_deref().ok_or(EngineError::Unsupported(
            "activated-conflict-strength: a source without behavior",
        ))?;
        let wanted = pending.resume.get("choiceId").and_then(Value::as_str);
        let selected = character_activated_choices(behavior)
            .into_iter()
            .find(|choice| choice.choice_id.as_deref() == wanted);
        let Some(activated) = selected.or_else(|| activated_of(behavior)) else {
            return rejected("That ability is not available.");
        };
        let activated = activated.clone();
        let conflict_id = js_string(pending.resume.get("conflictId"))?;
        self.finish_activate_with(
            actor,
            &instance_id,
            Some(&conflict_id),
            &activated,
            None,
            Some(&choice),
        )
    }

    // ts: the location-damage-restore branch of Engine.resolveOptionNative
    pub(crate) fn finish_damage_restore(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        const CHANGED: &str = "That location entry changed.";
        let source_id = js_string(pending.resume.get("sourceId"))?;
        let Some(source) = self.state.instances.get(&source_id) else {
            return rejected(CHANGED);
        };
        if !self.entry_is(&source_id, pending.resume.get("generation"))
            || pending.resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
        {
            return rejected(CHANGED);
        }
        // finishActivate without a preselected ability: `activatedOf(behavior)`.
        let behavior = self.behavior(source)?;
        let Some(activated) = behavior.as_deref().and_then(|behavior| activated_of(behavior)) else {
            return rejected("That ability is not available.");
        };
        let activated = activated.clone();
        // The listed options are the decimal amounts.
        let amount = option
            .parse::<f64>()
            .map_err(|_| EngineError::Unsupported("location-damage-restore: an amount"))?;
        self.finish_activate(actor, &source_id, None, &activated, Some(amount))
    }

    // ts: the aftermath-copies branch of Engine.resolveOptionNative
    pub(crate) fn finish_aftermath_copies(
        &mut self,
        actor: &str,
        option_ids: &[String],
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        const CHANGED: &str = "Those aftermath copies changed.";
        let instance_id = js_string(pending.resume.get("instanceId"))?;
        let Some(source) = self.state.instances.get(&instance_id) else {
            return rejected(CHANGED);
        };
        let behavior = self.behavior(source)?;
        let ability = behavior
            .as_deref()
            .and_then(|behavior| behavior.aftermath.as_ref())
            .and_then(|aftermath| aftermath.activated.as_ref());
        let Some(ability) = ability else {
            return rejected(CHANGED);
        };
        let count = ability.discard_matching_aftermaths.map_or(0.0, |n| n.0);
        // A safe set size converts to f64 exactly.
        let chosen = option_ids.iter().collect::<BTreeSet<_>>().len() as f64;
        if !crate::model::js::truthy_number(count)
            || !self.entry_is(&instance_id, pending.resume.get("generation"))
            || source.controller_seat != actor
            || !self.in_play(source)
            || self.host_text_blanked(source)?
            || source.neutralized
            || chosen != count
        {
            return rejected(CHANGED);
        }
        // ts: Engine.aftermathCopyCandidates
        let identity = self.def(source)?.identity_key.clone();
        let generations = pending.resume.get("generations");
        for id in option_ids {
            let Some(copy) = self.state.instances.get(id) else {
                return rejected(CHANGED);
            };
            let definition = self.def(copy)?;
            let candidate = copy.uncontrolled_global != Some(true)
                && copy.controller_seat == actor
                && self.in_play(copy)
                && definition.primary_type == crate::model::CardType::Aftermath
                && definition.identity_key == identity;
            let expected = generations.and_then(|generations| generations.get(id));
            if !candidate || !self.entry_is(id, expected) {
                return rejected(CHANGED);
            }
        }
        let mut unblanked = false;
        for id in option_ids {
            let copy = self
                .state
                .instances
                .get(id)
                .ok_or(EngineError::Invariant("an aftermath copy"))?;
            if !self.host_text_blanked(copy)? {
                unblanked = true;
                break;
            }
        }
        if !unblanked {
            return rejected(CHANGED);
        }
        if source.neutralized_at_turn == Some(self.state.turn)
            || self.action_banned(source, "activate:default")?
        {
            return rejected("That aftermath cannot act.");
        }
        super::activation_command::command_ops(ability)?;
        let ops = ability.ops.clone();
        let action_id = self.begin_card_action(&instance_id, "activate:default")?;
        let previous = self.context.current_source_action_id.replace(action_id);
        let applied = self.discard_aftermath_copies(actor, &instance_id, option_ids, &ops);
        self.context.current_source_action_id = previous;
        applied?;
        self.note_chance(actor, true)?;
        if self.state.pending.is_some() {
            self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)
        } else {
            self.after_action(actor, true)
        }
    }

    /// The effects inside the aftermath's card action.
    fn discard_aftermath_copies(
        &mut self,
        actor: &str,
        source_id: &str,
        option_ids: &[String],
        ops: &[crate::model::EffectOp],
    ) -> EngineResult<()> {
        self.with_discard_batch(|engine| {
            for id in option_ids {
                engine.remove_instance(id, ZoneName::Discard)?;
            }
            Ok(())
        })?;
        self.apply_ops(actor, source_id, ops, &[])
    }

    // ts: the location-draw-keep branch of Engine.resolveOptionNative
    pub(crate) fn finish_draw_keep(
        &mut self,
        actor: &str,
        option_ids: &[String],
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        if pending.resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn) {
            return rejected("That drawn-card choice expired.");
        }
        let drawn: Vec<DrawnRef> = pending
            .resume
            .get("drawn")
            .and_then(Value::as_array)
            .ok_or(EngineError::Unsupported("location-draw-keep: no drawn list"))?
            .iter()
            .map(|entry| {
                Ok(DrawnRef {
                    id: js_string(entry.get("id"))?,
                    generation: entry.get("generation").and_then(Value::as_i64),
                    key: entry
                        .get("key")
                        .and_then(Value::as_str)
                        .map(str::to_owned),
                })
            })
            .collect::<EngineResult<_>>()?;
        // The stored entry is still in a hand, under the same entry and secret key.
        let held = |engine: &Engine, drawn: &DrawnRef| {
            engine.state.instances.get(&drawn.id).is_some_and(|card| {
                Some(card.entry_generation) == drawn.generation
                    && Some(card.secret_key.as_str()) == drawn.key.as_deref()
                    && card.zone == ZoneName::Hand
            })
        };
        for id in option_ids {
            let owned = drawn.iter().any(|entry| {
                &entry.id == id
                    && held(self, entry)
                    && self
                        .state
                        .instances
                        .get(id)
                        .is_some_and(|card| card.owner_seat == actor)
            });
            if !owned {
                return rejected("Choose a card from that draw.");
            }
        }
        let returned: Vec<String> = drawn
            .iter()
            .filter(|entry| !option_ids.contains(&entry.id) && held(self, entry))
            .map(|entry| entry.id.clone())
            .collect();
        for id in &returned {
            self.move_zone(id, ZoneName::Deck)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self
                .state
                .instances
                .get_mut(id)
                .ok_or(EngineError::Invariant("a returned card"))?;
            card.face_down = true;
            card.secret_key = format!("deck-return-{actor}-{serial}");
        }
        let mut order = returned.clone();
        order.extend(
            self.state
                .deck_order
                .get(actor)
                .ok_or(EngineError::Invariant("a returned card: the deck order"))?
                .iter()
                .cloned(),
        );
        self.set_deck_order(actor, order)?;
        let mut positions = Vec::new();
        for (position, id) in returned.iter().enumerate() {
            let card = self
                .state
                .instances
                .get(id)
                .ok_or(EngineError::Invariant("a returned card"))?;
            let position = super::helpers::length_i64(position, "a deck position")?;
            positions.push((position, card.definition_id.clone()));
        }
        self.remember_deck_positions(actor, actor, &positions)
    }
}
