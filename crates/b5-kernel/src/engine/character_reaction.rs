//! Queued character damage reactions: participation damage to one's own character, and the
//! optional damage of a discarded card.
use super::{
    Engine,
    error::{EngineError, EngineResult},
};
use crate::model::{CardType, CharacterReactions, Pending, PendingChoice};
use serde_json::{Map, Value, json};

impl Engine {
    // ts: Engine.characterReactionTargets
    fn character_reaction_targets(&self, reaction: &CharacterReactions) -> EngineResult<Vec<String>> {
        let mut targets = Vec::new();
        for card in self.state.instances.values() {
            if self.in_play(card)
                && self.def(card)?.primary_type == CardType::Character
                && match reaction.race.as_deref().filter(|race| !race.is_empty()) {
                    Some(race) => self.loyal_to(card, Some(race))?,
                    None => true,
                }
                && (!reaction.own || (card.controller_seat == reaction.actor && !card.neutralized))
            {
                targets.push(card.id.clone());
            }
        }
        Ok(targets)
    }

    // ts: Engine.promptCharacterReaction
    pub(crate) fn prompt_character_reaction(&mut self) -> EngineResult<bool> {
        if self.state.character_reaction_resume.is_some() {
            return Ok(true);
        }
        while let Some(reaction) = self.state.character_reactions.as_ref().and_then(|queue| queue.first()).cloned() {
            let targets = self.character_reaction_targets(&reaction)?;
            if targets.is_empty() {
                if let Some(queue) = self.state.character_reactions.as_mut() {
                    queue.remove(0);
                }
                continue;
            }
            let mut options = Vec::new();
            let mut generations = Map::new();
            for id in &targets {
                let card = self.instance(id)?;
                options.push(json!({ "id": id, "label": self.def(card)?.name }));
                generations.insert(id.clone(), json!(card.entry_generation));
            }
            if reaction.optional {
                options.push(json!({ "id": "decline", "label": "Do not apply damage" }));
            }
            let partial = json!({
                "questionSourceId": reaction.source_id, "chooserSeat": reaction.actor, "kind": "list",
                "optional": false, "visibility": "public",
                "prompt": format!("Choose a character to suffer {} damage.", reaction.amount),
                "publicPrompt": "A player is choosing a character damage target.",
                "options": options, "min": 1, "max": 1,
            });
            let mut resume = Map::new();
            resume.insert("flow".to_owned(), json!("character-reaction"));
            resume.insert("targets".to_owned(), Value::Object(generations));
            let choice = self.choice(partial, resume)?;
            self.state.character_reaction_resume = Some(Pending { pending: self.state.pending.take() });
            self.prompt(choice);
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.resolveOptionNative, kind "character-reaction"
    pub(crate) fn finish_character_reaction(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let rejected = |message: &str| EngineError::Rejected(message.to_owned());
        let reaction = self
            .state
            .character_reactions
            .as_ref()
            .and_then(|queue| queue.first())
            .filter(|reaction| reaction.actor == actor)
            .cloned()
            .ok_or_else(|| rejected("That character reaction is stale."))?;
        if option == "decline" {
            if !reaction.optional {
                return Err(rejected("This damage is mandatory."));
            }
        } else {
            let generation = pending.resume.get("targets").and_then(|targets| targets.get(option)).and_then(Value::as_i64);
            let legal = self.state.instances.get(option).is_some_and(|target| Some(target.entry_generation) == generation)
                && self.character_reaction_targets(&reaction)?.iter().any(|id| id == option);
            if !legal {
                return Err(rejected("That damage target is no longer legal."));
            }
        }
        if let Some(queue) = self.state.character_reactions.as_mut() {
            queue.remove(0);
        }
        self.state.pending = self.state.character_reaction_resume.take().and_then(|resume| resume.pending);
        if option != "decline" {
            self.rotation_rule_damage(option, reaction.amount as f64, &reaction.source_id, false)?;
        }
        Ok(())
    }
}
