//! Foreign character actions (gameplay spine, milestone 37): the Draal, Racial Ties and Sworn to
//! Shadows permissions as action options, the start of a permission, and the director's answer.
//!
//! A frame whose acting seat is the card's controller (Draal) leaves every controller-based read
//! exact. A frame that hands a card to another seat (`foreign_seat_frame`) is guarded where the
//! code reads `controller_seat` for the acting seat.

use super::{
    CharacterPaymentContext, Engine, IdGeneration,
    blanking::unstuck_placeholder,
    error::{EngineError, EngineResult},
    helpers::faction,
};
use crate::model::{
    CardInstance, CardType, CharacterBehaviorForeignAction, EnhancementBehaviorForeignAction,
    ForeignCharacterAction, ForeignCharacterActionKind, PendingChoice,
};
use serde_json::{Map, Value, json};

const PREFIX: &str = "foreign-character:";

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

fn option_id(option: &Value) -> &str {
    option.get("id").and_then(Value::as_str).unwrap_or_default()
}

/// `foreign-character:` and the JSON array TypeScript's `JSON.stringify` writes.
fn permission_id(frame: &ForeignCharacterAction) -> EngineResult<String> {
    serde_json::to_string(&(
        &frame.source_id,
        frame.source_generation,
        &frame.target_id,
        frame.target_generation,
        frame.kind,
    ))
    .map(|parts| format!("{PREFIX}{parts}"))
    .map_err(|error| EngineError::Unrepresentable(format!("a foreign action option: {error}")))
}

impl Engine {
    /// A live frame gives some card to a seat other than its controller.
    pub(crate) fn foreign_seat_frame(&self) -> bool {
        self.foreign_character_frames()
            .iter()
            .any(|frame| frame.action_faction != frame.controller)
    }

    // ts: Engine.characterActionAuthority
    pub(crate) fn character_action_authority(
        &self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        if unstuck_placeholder(Some(card)) {
            return Ok(false);
        }
        if card.controller_seat == actor {
            return Ok(true);
        }
        for frame in self.foreign_character_frames() {
            if frame.action_faction == actor
                && frame.target_id == card.id
                && frame.target_generation == card.entry_generation
                && self.foreign_character_grant_valid(frame)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.characterActionSeat
    pub(crate) fn character_action_seat<'a>(
        &'a self,
        card: &'a CardInstance,
    ) -> EngineResult<&'a str> {
        for frame in self.foreign_character_frames() {
            if frame.target_id == card.id
                && frame.target_generation == card.entry_generation
                && self.foreign_character_grant_valid(frame)?
            {
                return Ok(&frame.action_faction);
            }
        }
        Ok(&card.controller_seat)
    }

    // ts: Engine.foreignActionFrame
    pub(super) fn foreign_action_frame(
        &self,
        actor: &str,
        source: &CardInstance,
        target: &CardInstance,
        kind: ForeignCharacterActionKind,
    ) -> ForeignCharacterAction {
        let action_faction = if kind == ForeignCharacterActionKind::Draal {
            target.controller_seat.clone()
        } else {
            actor.to_owned()
        };
        ForeignCharacterAction {
            id: format!(
                "foreign-character-{}-{}-{}-{}-{}",
                source.id,
                source.entry_generation,
                target.id,
                target.entry_generation,
                self.state.next_serial
            ),
            kind,
            director: actor.to_owned(),
            payer: action_faction.clone(),
            action_faction,
            payment_key: None,
            controller: target.controller_seat.clone(),
            target_id: target.id.clone(),
            target_generation: target.entry_generation,
            source_id: source.id.clone(),
            source_generation: source.entry_generation,
            event_sequence: None,
            event_play_id: None,
            turn: self.state.turn,
            rotation_prepaid: false,
            rotation_consumed: None,
            rotation_sequence: None,
            selected_option: None,
            committed_action_id: None,
            parent: self.state.foreign_character_action.clone().map(Box::new),
        }
    }

    // ts: Engine.withForeignCharacterSelection and Engine.withForcedEffectApplication
    /// The frame stays in the state when it already is the current one, so the action's changes to
    /// it survive, as TypeScript mutates the same object.
    fn with_foreign_selection<T>(
        &mut self,
        frame: &ForeignCharacterAction,
        run: impl FnOnce(&mut Engine) -> EngineResult<T>,
    ) -> EngineResult<T> {
        let current = self
            .state
            .foreign_character_action
            .as_ref()
            .is_some_and(|held| held.id == frame.id);
        let previous = (!current).then(|| {
            let previous = self.state.foreign_character_action.take();
            self.state.foreign_character_action = Some(frame.clone());
            previous
        });
        let selection = self
            .context
            .native_character_selection
            .replace(IdGeneration {
                id: frame.target_id.clone(),
                generation: frame.target_generation,
            });
        let event = self.context.event_payment_source.take();
        let character = self.context.character_payment_context.take();
        let result = run(self);
        self.context.event_payment_source = event;
        self.context.character_payment_context = character;
        self.context.native_character_selection = selection;
        if let Some(previous) = previous
            && self
                .state
                .foreign_character_action
                .as_ref()
                .is_some_and(|held| held.id == frame.id)
        {
            self.state.foreign_character_action = previous;
        }
        result
    }

    // ts: Engine.foreignNativeOptions
    /// `offers_only` skips the option previews, for callers that only test or match the IDs.
    pub(super) fn foreign_native_options(
        &mut self,
        frame: &ForeignCharacterAction,
        offers_only: bool,
    ) -> EngineResult<Vec<Value>> {
        if !self.foreign_character_grant_valid(frame)? {
            return Ok(Vec::new());
        }
        let previous = std::mem::replace(&mut self.context.offers_only, offers_only);
        let result = self.with_foreign_selection(frame, |engine| {
            let mut options = engine.action_options(&frame.action_faction)?;
            options.retain(|option| {
                engine
                    .offers
                    .offers
                    .get(&format!("{}|{}", frame.action_faction, option_id(option)))
                    .is_some_and(|performer| {
                        performer.id == frame.target_id
                            && performer.generation == frame.target_generation
                    })
            });
            Ok(options)
        });
        self.context.offers_only = previous;
        result
    }

    // ts: Engine.foreignCharacterActions
    pub(crate) fn foreign_character_actions(&mut self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut options = Vec::new();
        if self.context.native_character_selection.is_some()
            || self.state.foreign_character_action.is_some()
            || self.bogged_down(actor)
        {
            return Ok(options);
        }
        let ids: Vec<String> = self.state.instances.values().map(|c| c.id.clone()).collect();
        for source_id in &ids {
            let source = self.instance(source_id)?;
            if !self.in_play(source) || source.face_down || self.host_text_blanked(source)? {
                continue;
            }
            let behavior = self.behavior(source)?;
            let draal = behavior.as_ref().is_some_and(|b| {
                b.character.as_ref().is_some_and(|c| {
                    c.foreign_action == Some(CharacterBehaviorForeignAction::Draal)
                })
            });
            let kind = match behavior
                .as_ref()
                .and_then(|b| b.enhancement.as_ref())
                .and_then(|e| e.foreign_action)
            {
                Some(EnhancementBehaviorForeignAction::Racial) => {
                    Some(ForeignCharacterActionKind::Racial)
                }
                Some(EnhancementBehaviorForeignAction::Sworn) => {
                    Some(ForeignCharacterActionKind::Sworn)
                }
                _ => None,
            };
            drop(behavior);
            if draal && source.controller_seat == actor && !source.neutralized {
                for target_id in &ids {
                    let target = self.instance(target_id)?;
                    if !self.in_play(target)
                        || !self.draal_target(target)?
                        || self.effect_untargetable(target)?
                        || unstuck_placeholder(Some(target))
                        || self.payment_spendable(faction(&self.state, actor)?)? < 5.0
                    {
                        continue;
                    }
                    let frame = self.foreign_action_frame(
                        actor,
                        self.instance(source_id)?,
                        target,
                        ForeignCharacterActionKind::Draal,
                    );
                    let label = format!(
                        "Apply 5 influence: choose a legal action for {}",
                        self.def(target)?.name
                    );
                    if self.foreign_native_options(&frame, true)?.is_empty() {
                        continue;
                    }
                    options.push(json!({ "id": permission_id(&frame)?, "label": label }));
                }
            }
            let Some(kind) = kind else {
                continue;
            };
            let source = self.instance(source_id)?;
            let Some(target) = source
                .attached_to
                .as_deref()
                .and_then(|id| self.state.instances.get(id))
            else {
                continue;
            };
            let frame = self.foreign_action_frame(actor, source, target, kind);
            if !self.foreign_character_grant_valid(&frame)? {
                continue;
            }
            let racial = kind == ForeignCharacterActionKind::Racial;
            let mut reserved = 0.0;
            if racial {
                if target.rotated || !self.can_rotate_foreign_character(target)? {
                    continue;
                }
                self.character_quote_guard()?;
                reserved = 5.0 + self.host_rotate_influence_cost(target)?;
                if self.payment_spendable(faction(&self.state, actor)?)? < reserved {
                    continue;
                }
            }
            let label = format!(
                "{}choose a legal action for {} ({})",
                if racial {
                    "Apply 5 influence and rotate: "
                } else {
                    ""
                },
                self.def(target)?.name,
                self.def(source)?.name
            );
            // ts: Engine.withPaymentReservation
            let previous = self.context.payment_reservations.clone();
            *self
                .context
                .payment_reservations
                .get_or_insert_default()
                .entry(actor.to_owned())
                .or_insert(0.0) += reserved;
            let native = self.foreign_native_options(&frame, true);
            self.context.payment_reservations = previous;
            if native?.is_empty() {
                continue;
            }
            options.push(json!({ "id": permission_id(&frame)?, "label": label }));
        }
        Ok(options)
    }

    // ts: Engine.canRotateCard, for an effect rotation by another seat
    /// A character takes the same checks as its controller's cost rotation; the fleet rules differ.
    fn can_rotate_foreign_character(&self, card: &CardInstance) -> EngineResult<bool> {
        if self.def(card)?.primary_type != CardType::Character {
            return Err(EngineError::Unsupported("canRotateCard: a foreign rotation"));
        }
        self.can_rotate_card_for_cost(card)
    }

    // ts: Engine.startForeignCharacterAction
    pub(crate) fn start_foreign_character_action(
        &mut self,
        actor: &str,
        option: &str,
    ) -> EngineResult<()> {
        if !self
            .foreign_character_actions(actor)?
            .iter()
            .any(|candidate| option_id(candidate) == option)
        {
            return rejected("That foreign character permission no longer applies.");
        }
        let parts = option.strip_prefix(PREFIX).unwrap_or_default();
        let (source_id, _, target_id, _, kind): (
            String,
            i64,
            String,
            i64,
            ForeignCharacterActionKind,
        ) = serde_json::from_str(parts).map_err(|error| {
            EngineError::Unrepresentable(format!("a foreign action option: {error}"))
        })?;
        let mut frame = self.foreign_action_frame(
            actor,
            self.instance(&source_id)?,
            self.instance(&target_id)?,
            kind,
        );
        self.state.next_serial += 1;
        self.state.foreign_character_action = Some(frame.clone());
        if kind == ForeignCharacterActionKind::Draal {
            // A faction action: the source is not the performer.
            if let Some(error) = self.pay_influence(actor, 5.0)? {
                return Err(EngineError::Rejected(error));
            }
        } else if kind == ForeignCharacterActionKind::Racial {
            let key = self.pay_and_rotate_for_racial(actor, &target_id)?;
            let rotation_sequence = self.instance(&target_id)?.rotation_sequence;
            let held = self
                .state
                .foreign_character_action
                .as_mut()
                .ok_or(EngineError::Invariant("a foreign action frame"))?;
            held.payment_key = Some(key);
            held.rotation_prepaid = true;
            held.rotation_sequence = rotation_sequence;
            frame = held.clone();
        }
        self.prompt_foreign_character_action(&frame)
    }

    // ts: Engine.withCharacterPaymentActor around the Racial Ties payment and Engine.rotateCard
    fn pay_and_rotate_for_racial(&mut self, actor: &str, target_id: &str) -> EngineResult<String> {
        let card = self.instance(target_id)?;
        let latest = self
            .latest_card_action(&card.id, card.entry_generation)
            .map(|action| action.id.clone());
        let key = serde_json::to_string(&(
            self.state.turn,
            actor,
            self.action_chance_ordinal(actor),
            &card.id,
            card.entry_generation,
            card.rotation_sequence.unwrap_or(0),
            latest,
            Value::Null,
        ))
        .map_err(|error| EngineError::Unrepresentable(format!("a payment key: {error}")))?;
        let previous = self
            .context
            .character_payment_context
            .replace(CharacterPaymentContext {
                actor: actor.to_owned(),
                card_id: card.id.clone(),
                generation: card.entry_generation,
                key: key.clone(),
            });
        let result = self.rotate_foreign_character(actor, target_id);
        self.context.character_payment_context = previous;
        result.map(|()| key)
    }

    fn rotate_foreign_character(&mut self, actor: &str, target_id: &str) -> EngineResult<()> {
        if let Some(error) = self.pay_influence(actor, 5.0)? {
            return Err(EngineError::Rejected(error));
        }
        let card = self.instance(target_id)?;
        if card.rotated {
            return Ok(());
        }
        if !self.can_rotate_foreign_character(card)? {
            return rejected("That card cannot rotate for this action.");
        }
        let cost = self.host_rotate_influence_cost(card)?;
        if cost > 0.0
            && let Some(error) = self.pay_influence(actor, cost)?
        {
            return Err(EngineError::Rejected(error));
        }
        self.mark_rotated_for_cost(target_id)
    }

    // ts: Engine.promptForeignCharacterAction
    fn prompt_foreign_character_action(
        &mut self,
        frame: &ForeignCharacterAction,
    ) -> EngineResult<()> {
        let options = self.foreign_native_options(frame, false)?;
        if options.is_empty() {
            return rejected("The selected character has no legal public native action.");
        }
        let partial = json!({
            "questionSourceId": frame.source_id,
            "chooserSeat": frame.director,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose this source's legal action.",
            "publicPrompt": format!("{} is directing a public card action.", self.name(&frame.director)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("foreign-character-action"));
        resume.insert("frameId".to_owned(), Value::from(frame.id.clone()));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.cancelForeignPaymentAttempt
    pub(super) fn cancel_foreign_payment_attempt(&mut self, actor: &str) -> EngineResult<bool> {
        let Some(frame) = self.state.foreign_character_action.as_mut().filter(|frame| frame.action_faction == actor)
        else {
            return Ok(false);
        };
        frame.selected_option = None;
        let frame = frame.clone();
        // The options are empty when the grant is no longer valid.
        if !self.foreign_native_options(&frame, false)?.is_empty() {
            self.prompt_foreign_character_action(&frame)?;
            return Ok(true);
        }
        // Earlier committed grant costs and the physical rotation are retained.
        self.state.foreign_character_action = frame.parent.map(|parent| *parent);
        self.state.pending = None;
        self.note_chance(&frame.director, true)?;
        self.after_action(&frame.director, true)?;
        Ok(true)
    }

    // ts: Engine.finishForeignCharacterAction
    pub(crate) fn finish_foreign_character_action(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let frame_id = pending.resume.get("frameId").and_then(Value::as_str);
        let Some(frame) = self
            .state
            .foreign_character_action
            .clone()
            .filter(|frame| Some(frame.id.as_str()) == frame_id)
        else {
            return rejected("That foreign character source or entry has changed.");
        };
        if !self.foreign_character_grant_valid(&frame)? {
            return rejected("That foreign character source or entry has changed.");
        }
        if actor != frame.director
            || !self
                .foreign_native_options(&frame, true)?
                .iter()
                .any(|candidate| option_id(candidate) == option)
        {
            return rejected("Choose a current legal public action of the selected source.");
        }
        let held = self
            .state
            .foreign_character_action
            .as_mut()
            .ok_or(EngineError::Invariant("a foreign action frame"))?;
        held.selected_option = Some(option.to_owned());
        let frame = held.clone();
        self.with_foreign_selection(&frame, |engine| {
            engine.resolve_action(&frame.action_faction, option)
        })?;
        let current = self
            .state
            .foreign_character_action
            .as_ref()
            .is_some_and(|held| held.id == frame.id);
        if current
            && let Some(next) = self.state.pending.as_mut()
            && next.chooser_seat == frame.action_faction
            && serde_json::to_value(next.visibility).is_ok_and(|value| value == "public")
            && !matches!(next.kind.as_str(), "action" | "mercenary-action")
        {
            next.resume.insert(
                "foreignChoiceActor".to_owned(),
                Value::from(frame.action_faction.clone()),
            )?;
            next.chooser_seat.clone_from(&frame.director);
        }
        Ok(())
    }
}
