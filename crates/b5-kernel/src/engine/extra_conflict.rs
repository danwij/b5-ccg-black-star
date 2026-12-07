//! John Sheridan's additional conflict (`initiateHandConflictExtra`): the activation, its
//! target check and the immediate declaration it opens.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::controlled,
    payments::apply_influence,
};
use crate::model::{ImmediateDeclaration, PendingChoice, PhaseName, PremonitionReplaysResumeStackType};
use serde_json::{Map, Value, json};
use std::collections::BTreeSet;

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.immediateDeclarationOptions, with a reserve and a rotating card
    /// The payment and the rotation are made on a copy; the payer is a copy of the faction, so
    /// TypeScript's `payInfluence` is a plain `applyInfluence`.
    pub(crate) fn immediate_declaration_entries_reserved(
        &self,
        actor: &str,
        reserve: f64,
        rotating_id: Option<&str>,
        card_only: bool,
        candidates: Option<&BTreeSet<String>>,
    ) -> EngineResult<Vec<(String, String)>> {
        let mut declared = Engine::new(self.state.clone(), self.content.clone());
        if let Some(card) = rotating_id.and_then(|id| declared.state.instances.get_mut(id)) {
            card.rotated = true;
        }
        if apply_influence(declared.faction_mut(actor)?, reserve)?.is_some() {
            return Ok(Vec::new());
        }
        declared.immediate_declaration_entries(actor, card_only, candidates)
    }

    /// The reserve TypeScript holds back for Sheridan's activation: 3 per earlier action chance
    /// plus his rotation cost.
    fn extra_hand_conflict_reserve(&self, actor: &str, source: &crate::model::CardInstance) -> EngineResult<(f64, f64)> {
        let cost = (3 * self.action_chance_ordinal(actor)) as f64;
        Ok((cost, cost + self.host_rotate_influence_cost(source)?))
    }

    // ts: Engine.actionOptions, the label of an `activate:` option
    pub(crate) fn activation_label(
        &self,
        actor: &str,
        card: &crate::model::CardInstance,
        behavior: &crate::model::Behavior,
    ) -> EngineResult<String> {
        let name = &self.def(card)?.name;
        if !behavior.character.as_ref().is_some_and(|c| c.initiate_hand_conflict_extra == Some(true)) {
            return Ok(format!("Use ability on {name}."));
        }
        let (_, reserve) = self.extra_hand_conflict_reserve(actor, card)?;
        Ok(format!(
            "Rotate {name}: apply {} extra influence and initiate a conflict card.",
            crate::model::js::number_to_string(reserve)
        ))
    }

    // ts: Engine.activatedTargetLegal, the initiateHandConflictExtra clause
    pub(crate) fn extra_hand_conflict_target_legal(
        &self,
        actor: &str,
        source: &crate::model::CardInstance,
    ) -> EngineResult<bool> {
        let mut conflict = false;
        for card in self.agenda_round_conflict_cards(actor)? {
            if self.behavior(card)?.is_some_and(|b| b.conflict.is_some()) {
                conflict = true;
                break;
            }
        }
        if !conflict {
            return Ok(false);
        }
        let (_, reserve) = self.extra_hand_conflict_reserve(actor, source)?;
        Ok(!self.immediate_declaration_entries_reserved(actor, reserve, Some(&source.id), true, None)?.is_empty())
    }

    // ts: Engine.beginActivate, the initiateHandConflictExtra branch
    pub(crate) fn begin_extra_hand_conflict(&mut self, actor: &str, instance_id: &str) -> EngineResult<()> {
        let card = self.instance(instance_id)?;
        if self.host_text_blanked(card)?
            || !self.in_play(card)
            || card.neutralized_at_turn == Some(self.state.turn)
            || !self.can_rotate_for_activation(card, actor)?
        {
            return rejected("That additional conflict ability is unavailable.");
        }
        let required = match self.feint_duty(actor) {
            Some(duty) if self.feint_sheridans(actor)?.contains(&format!("activate:{instance_id}")) => {
                Some(duty.card_id.clone())
            }
            _ => None,
        };
        let candidates = required.as_ref().map(|id| BTreeSet::from([format!("declare:{id}")]));
        let (cost, reserve) = self.extra_hand_conflict_reserve(actor, card)?;
        if self
            .immediate_declaration_entries_reserved(actor, reserve, Some(instance_id), true, candidates.as_ref())?
            .is_empty()
        {
            return rejected("No legal conflict card can be initiated.");
        }
        if let Some(error) = self.pay_influence(actor, cost)? {
            return rejected(&error);
        }
        self.begin_card_action(instance_id, "activate:default")?;
        self.rotate_for_activation(instance_id, actor)?;
        self.begin_immediate_declaration(actor, instance_id, true, required)?;
        self.note_chance(actor, true)?;
        self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)
    }

    // ts: Engine.feintSheridans
    /// The Sheridan activations that can initiate the conflict a Feint duty requires.
    pub(crate) fn feint_sheridans(&self, actor: &str) -> EngineResult<Vec<String>> {
        let Some(duty) = self.feint_duty(actor) else { return Ok(Vec::new()) };
        if self.state.phase != PhaseName::Action || self.state.substep == "mercenary" {
            return Ok(Vec::new());
        }
        let required = BTreeSet::from([format!("declare:{}", duty.card_id)]);
        let mut out = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card)
                || self.host_text_blanked(card)?
                || card.neutralized
                || card.neutralized_at_turn == Some(self.state.turn)
                || self.action_banned(card, "activate")?
                || !self.behavior(card)?.is_some_and(|b| {
                    b.character.as_ref().is_some_and(|c| c.initiate_hand_conflict_extra == Some(true))
                })
                || !self.can_rotate_for_activation(card, actor)?
            {
                continue;
            }
            let (_, reserve) = self.extra_hand_conflict_reserve(actor, card)?;
            if !self
                .immediate_declaration_entries_reserved(actor, reserve, Some(&card.id), true, Some(&required))?
                .is_empty()
            {
                out.push(format!("activate:{}", card.id));
            }
        }
        Ok(out)
    }

    // ts: Engine.resolveActionNative, its Feint duty
    pub(crate) fn feint_option_allowed(&self, actor: &str, option: &str) -> EngineResult<()> {
        let feint = self.feint_sheridans(actor)?;
        if !feint.is_empty() && !feint.iter().any(|id| id == option) {
            return rejected("Feint requires the revealed conflict at your next legal opportunity.");
        }
        Ok(())
    }

    // ts: Engine.beginImmediateDeclaration
    fn begin_immediate_declaration(
        &mut self,
        actor: &str,
        event_id: &str,
        card_only: bool,
        required: Option<String>,
    ) -> EngineResult<()> {
        let generation = self.instance(event_id)?.entry_generation;
        let candidates = required.as_ref().map(|id| BTreeSet::from([format!("declare:{id}")]));
        self.state.immediate_declaration = Some(ImmediateDeclaration {
            required_card_id: required,
            actor: actor.to_owned(),
            event_id: event_id.to_owned(),
            generation,
            before_ids: self.state.conflicts.iter().map(|conflict| conflict.id.clone()).collect(),
            cursor: self.state.cursor,
            ordinal: self.action_chance_ordinal(actor),
            choosing: true,
            normal_slot: None,
            additional_action: None,
            card_only: Some(card_only),
        });
        let options = self.immediate_declaration_entries(actor, card_only, candidates.as_ref())?;
        if options.is_empty() {
            self.state.immediate_declaration = None;
            return Ok(());
        }
        let options: Vec<Value> = options.into_iter().map(|(id, label)| json!({"id": id, "label": label})).collect();
        let partial = json!({
            "questionSourceId": event_id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": "chooser", "prompt": "Choose a legal conflict source to initiate immediately.",
            "publicPrompt": format!("{} is choosing a conflict source.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        });
        let resume = Map::from_iter([
            ("flow".to_owned(), json!("immediate-declaration-source")),
            ("eventId".to_owned(), json!(event_id)),
            ("generation".to_owned(), json!(generation)),
        ]);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, the immediate-declaration-source answer
    pub(crate) fn finish_immediate_declaration_source(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let legal = match self.state.immediate_declaration.as_ref() {
            Some(frame)
                if frame.actor == actor
                    && pending.resume.get("eventId").and_then(Value::as_str) == Some(frame.event_id.as_str())
                    && pending.resume.get("generation").and_then(Value::as_i64) == Some(frame.generation) =>
            {
                let card_only = frame.card_only.unwrap_or(false);
                self.immediate_declaration_options(actor, card_only, None)?.iter().any(|id| id == option)
            }
            _ => false,
        };
        if !legal {
            return rejected("That conflict source is no longer legal.");
        }
        if let Some(frame) = self.state.immediate_declaration.as_mut() {
            frame.choosing = false;
        }
        self.faction_mut(actor)?.conflict_declared = false;
        self.resolve_declare(actor, option)
    }
}
