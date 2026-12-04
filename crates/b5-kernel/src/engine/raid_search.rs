//! The Illegal Raid branch of the resolved conflict's private search.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
};
use crate::model::{CardType, ConflictBehaviorSearchOutcome, ConflictStateStatus, PendingChoice};
use serde_json::{Map, Value, json};

fn ability_increase_op(value: &Value) -> bool {
    match value {
        Value::Array(values) => values.iter().any(ability_increase_op),
        Value::Object(fields) => {
            let increases = match fields.get("op").and_then(Value::as_str) {
                Some("boostNonzeroFromRotationPsi" | "boostHighestAbility" | "increaseAllAbilities") => true,
                Some("continuousAbility") => fields.get("amount").and_then(Value::as_f64)
                    .is_some_and(|amount| amount > 0.0),
                _ => false,
            };
            increases || fields.values().any(ability_increase_op)
        }
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => false,
    }
}

impl Engine {
    pub(super) fn natchok_var_source(&self, source: &crate::model::CardInstance) -> EngineResult<bool> {
        Ok(self.behavior(source)?.is_some_and(|behavior| {
            behavior.id == "character.natchok-var"
                && behavior.character.as_ref().is_some_and(|effect| {
                    effect.recovery_service == Some(crate::model::CharacterBehaviorRecoveryService::Natchok)
                })
        }))
    }

    // ts: Engine.recoveryReady, Natchok's own controlled recovery service.
    pub(super) fn natchok_var_ready(
        &self, actor: &str, source: &crate::model::CardInstance,
    ) -> EngineResult<bool> {
        if self.state.phase != crate::model::PhaseName::Action || !self.in_play(source)
            || !self.character_action_authority(actor, source)?
            || self.character_action_rotated(source)?
            || (source.neutralized || source.neutralized_at_turn == Some(self.state.turn))
                && !self.leaders_world_theo_allowed(source)?
            || self.host_text_blanked(source)? || self.action_banned(source, "recovery-service")?
        {
            return Ok(false);
        }
        if source.controller_seat != actor {
            return Err(EngineError::Unsupported("Natchok Var: foreign recovery service"));
        }
        Ok(self.can_rotate_card_for_cost(source)?
            && self.payment_spendable(faction(&self.state, actor)?)? >= self.host_rotate_influence_cost(source)?)
    }

    // ts: Engine.positiveAbilityEvent
    fn natchok_ability_event(&self, card: &crate::model::CardInstance) -> EngineResult<bool> {
        use crate::card_rules::CardRulePack;
        use std::sync::OnceLock;
        static RULE_PACK: OnceLock<Result<CardRulePack, String>> = OnceLock::new();
        let definition = self.def(card)?;
        if definition.primary_type != CardType::Event {
            return Ok(false);
        }
        let pack = RULE_PACK.get_or_init(|| CardRulePack::builtin().map_err(|error| error.to_string()))
            .as_ref().map_err(|error| EngineError::Unrepresentable(error.clone()))?;
        let text = definition.effective_text_by_ruleset.get(&self.state.manifest.ruleset_id)
            .unwrap_or(&definition.printed_text);
        let normalized = text.split(super::traits::js_whitespace)
            .filter(|chunk| !chunk.is_empty()).collect::<Vec<_>>().join(" ");
        if pack.search_lists().character_ability_increase.contains(&normalized) {
            return Ok(true);
        }
        let behavior = self.definition_behavior(&definition)?;
        let Some(event) = behavior.as_ref().and_then(|behavior| behavior.event.as_ref()) else {
            return Ok(false);
        };
        let value = serde_json::to_value(event).map_err(|error| {
            EngineError::Unrepresentable(format!("Natchok Var event ability: {error}"))
        })?;
        Ok(ability_increase_op(&value))
    }

    pub(super) fn natchok_var_recovery(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let stale = || EngineError::Rejected("That recovery service is not available.".to_owned());
        let Some(source) = self.character_action_sources(actor, None)?.into_iter().find(|source| {
            option == format!("recovery-service:{}:{}", source.id, source.entry_generation)
        }) else { return Err(stale()); };
        if !self.natchok_var_source(source)? {
            return Err(EngineError::Unsupported("recovery-service: another source"));
        }
        if !self.natchok_var_ready(actor, source)? {
            return Err(stale());
        }
        let source_id = source.id.clone();
        let source_generation = source.entry_generation;
        let mut selected = None;
        for id in self.deck(actor) {
            let card = self.instance(&id)?;
            if self.natchok_ability_event(card)? {
                if card.owner_seat != actor {
                    return Err(EngineError::Unsupported("Natchok Var: non-owned deck custody"));
                }
                selected = Some(id);
                break;
            }
        }
        self.rotate_for_cost(&source_id, actor)?;
        self.begin_card_action(&source_id, "recovery-service")?;
        if let Some(id) = &selected {
            self.move_zone(id, crate::model::ZoneName::Hand)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(id)?;
            card.face_down = true;
            card.secret_key = format!("search-{serial}");
        }
        self.shuffle_owned_deck(actor, "natchok-var")?;
        if let Some(id) = selected {
            let card = self.instance(&id)?;
            let search = literal(json!({
                "sourceId":source_id,"sourceGeneration":source_generation,
                "actor":actor,"turn":self.state.turn,"sequence":self.state.sequence,
                "cards":[{"id":card.id,"generation":card.entry_generation,"key":card.secret_key}],
            }))?;
            self.state.doomed_searches.get_or_insert_default().push(search);
        }
        self.after_action(actor, true)
    }

    // ts: Engine.searchOutcomeCards (raid)
    fn raid_search_cards(&self, actor: &str) -> EngineResult<Vec<String>> {
        let own_race = &faction(&self.state, actor)?.race;
        let mut cards = Vec::new();
        for id in self.deck(actor) {
            let card = self.instance(&id)?;
            let definition = self.def(card)?;
            if definition.primary_type == CardType::Character
                && (definition.name == "Natchok Var"
                    || (self.race(card)?.is_some_and(|race| !race.is_empty())
                        && !self.loyal_to(card, Some("Neutral"))?
                        && !self.loyal_to(card, Some(own_race))?))
            {
                cards.push(id);
            }
        }
        Ok(cards)
    }

    // ts: Engine.beginSearchOutcome (raid, after the common outcome checks)
    pub(super) fn begin_raid_outcome(&mut self, id: &str) -> EngineResult<bool> {
        let conflict = self.conflict(id)?;
        let actor = conflict.initiator_seat.clone();
        let card_ids = self.raid_search_cards(&actor)?;
        if card_ids.is_empty() {
            self.conflict_mut(id)?.search_outcome_done = Some(true);
            self.mark_raid_search("A conflict shuffled a deck (REV01).");
            self.finish_search(&actor, &[])?;
            self.finish_raid_gain(id)?;
            return Ok(false);
        }

        let source = conflict.card_instance_id.as_deref()
            .ok_or(EngineError::Invariant("a Raid conflict has no card source"))?;
        let mut options = Vec::new();
        let mut entries = Map::new();
        for id in card_ids {
            let card = self.instance(&id)?;
            options.push(json!({"id": id, "label": self.def(card)?.name}));
            entries.insert(id, json!(card.entry_generation));
        }
        let partial = json!({
            "questionSourceId": source,
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "chooser",
            "prompt": "Choose a character from your deck.",
            "publicPrompt": format!("{} is searching their deck.", self.name(&actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let resume = Map::from_iter([
            ("flow".to_owned(), json!("search-outcome")),
            ("conflictId".to_owned(), json!(id)),
            ("turn".to_owned(), json!(self.state.turn)),
            ("kind".to_owned(), json!("raid")),
            ("entries".to_owned(), Value::Object(entries)),
        ]);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.finishSearchOutcome (raid)
    pub(super) fn finish_raid_outcome(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        if pending.resume.get("kind").and_then(Value::as_str) != Some("raid") {
            return Err(EngineError::Unsupported("finishSearchOutcome"));
        }
        let id = pending.resume.get("conflictId").and_then(Value::as_str).unwrap_or_default();
        let valid = self.state.conflicts.iter().any(|conflict| {
            conflict.id == id
                && conflict.initiator_seat == actor
                && conflict.status == ConflictStateStatus::Resolved
                && !conflict.search_outcome_done.unwrap_or(false)
        }) && self.state.resolving_conflict_id.as_deref() == Some(id)
            && pending.resume.get("turn").and_then(Value::as_i64) == Some(self.state.turn);
        if !valid {
            return Err(EngineError::Rejected("That result changed.".to_owned()));
        }

        let generation = pending.resume.get("entries")
            .and_then(|entries| entries.get(option))
            .and_then(Value::as_i64);
        if self.state.instances.get(option).map(|card| card.entry_generation) != generation
            || !self.raid_search_cards(actor)?.iter().any(|id| id == option)
        {
            return Err(EngineError::Rejected("That deck entry changed.".to_owned()));
        }
        self.with_conflict_benefit(id, |engine| {
            engine.mark_raid_search("A conflict searched and shuffled a private deck (REV01/REV03).");
            engine.finish_search(actor, &[option])
        })?;
        self.conflict_mut(id)?.search_outcome_done = Some(true);
        self.finish_raid_gain(id)?;
        self.continue_resolved_conflict(id)
    }

    fn mark_raid_search(&mut self, reason: &str) {
        if self.context.aftermath_play_context_id.is_none()
            && let Some(id) = self.context.conflict_reward_context_id.clone()
        {
            self.mark_conflict_irreversible(&id, reason);
        }
    }

    // ts: Engine.finishRaidGain
    fn finish_raid_gain(&mut self, id: &str) -> EngineResult<()> {
        if !self.printed_conflict_is(id, |conflict| {
            conflict.search_outcome == Some(ConflictBehaviorSearchOutcome::Raid)
        })? {
            return Ok(());
        }
        let conflict = self.conflict(id)?;
        let actor = conflict.initiator_seat.clone();
        if self.state.isa.exists && !self.active_isa_members().contains(&actor) {
            return Ok(());
        }
        let source = conflict.card_instance_id.clone()
            .ok_or(EngineError::Invariant("a Raid reward has no card source"))?;
        let gain = literal(json!({"op": "gainInfluence", "amount": 1}))?;
        self.with_conflict_benefit(id, |engine| engine.apply_ops(&actor, &source, &[gain], &[]))
    }
}
