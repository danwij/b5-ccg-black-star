//! Targeted conflict resolutions (`promptTargetedResolution`): Dogfight, Seeing Shadows,
//! Serendipity, Trial by Fire and the Inner Circle removal.
use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal},
};
use crate::model::{
    CardType, ConflictBehaviorTargetedResolution as Targeted, ConflictStateStatus, EffectOp, MarkName,
    PendingChoice, PendingDiscardRetrievalAfterTargetedConflict, ZoneName,
};
use serde_json::{Map, Value, json};

fn kind_name(kind: Targeted) -> &'static str {
    match kind {
        Targeted::Dogfight => "dogfight",
        Targeted::SeeingShadows => "seeing-shadows",
        Targeted::Serendipity => "serendipity",
        Targeted::TrialFire => "trial-fire",
    }
}

fn op(value: Value) -> EngineResult<EffectOp> {
    literal(value)
}

impl Engine {
    fn targeted_kind(&self, id: &str) -> EngineResult<Option<Targeted>> {
        let conflict = self.conflict(id)?;
        Ok(get_behavior(Some(&conflict.behavior_id))?
            .and_then(|behavior| behavior.conflict.as_ref().and_then(|rule| rule.targeted_resolution)))
    }

    // ts: Engine.promptTargetedResolution
    pub(super) fn prompt_targeted_resolution(&mut self, id: &str) -> EngineResult<bool> {
        let Some(kind) = self.targeted_kind(id)? else { return Ok(false) };
        let conflict = self.conflict(id)?;
        if conflict.won != Some(true) || conflict.declaration_blanked_at_reveal == Some(true)
            || conflict.targeted_reward_done == Some(true)
        {
            return Ok(false);
        }
        self.conflict_mut(id)?.targeted_reward_done = Some(true);
        let conflict = self.conflict(id)?;
        let Some(source) = conflict.card_instance_id.clone().filter(|source| self.state.instances.contains_key(source)) else {
            return Ok(false);
        };
        if kind == Targeted::Serendipity
            && let Some(target) = self.live_conflict_card_target(conflict)
        {
            let (initiator, target) = (conflict.initiator_seat.clone(), target.id.clone());
            let unrest = faction(&self.state, &self.instance(&target)?.controller_seat)?.unrest;
            let ops = [op(json!({"op": "neutralizeReversibly"}))?, op(json!({"op": "dealSevereDamage", "amount": unrest}))?];
            self.with_conflict_benefit(id, |engine| engine.apply_ops(&initiator, &source, &ops, &[target]))?;
        }
        let remaining = if kind == Targeted::SeeingShadows {
            Self::conflict_outcome_margin(self.conflict(id)?).div_euclid(5)
        } else {
            0
        };
        if kind == Targeted::SeeingShadows && remaining == 0 {
            return Ok(false);
        }
        self.prompt_targeted_choice(id, kind, remaining)
    }

    // ts: Engine.targetedResolutionOptions
    fn targeted_resolution_options(&self, id: &str, kind: Targeted) -> EngineResult<Vec<String>> {
        let conflict = self.conflict(id)?;
        let actor = conflict.initiator_seat.as_str();
        let mut cards = Vec::new();
        match kind {
            Targeted::SeeingShadows => {
                if self.purge_mark_blocked(MarkName::Shadow)? {
                    return Ok(cards);
                }
                let seat = conflict.target_faction_seat.as_deref().unwrap_or_default();
                for card in controlled(&self.state.instances, seat) {
                    if self.in_play(card) && self.def(card)?.primary_type == CardType::Character
                        && self.simple_purgeable_total(card, MarkName::Shadow)? >= self.required_purge(&card.controller_seat, 1.0)?
                    {
                        cards.push(card.id.clone());
                    }
                }
            }
            Targeted::TrialFire => {
                for card in self.state.instances.values() {
                    if card.owner_seat == actor && card.zone == ZoneName::Discard
                        && self.def(card)?.primary_type == CardType::Agenda
                    {
                        cards.push(card.id.clone());
                    }
                }
            }
            Targeted::Dogfight | Targeted::Serendipity => {
                let ambassador = faction(&self.state, actor)?.ambassador_instance_id.clone();
                for card in controlled(&self.state.instances, actor) {
                    if card.zone == ZoneName::InnerCircle && self.def(card)?.primary_type == CardType::Character
                        && ambassador.as_deref() != Some(card.id.as_str()) && !card.neutralized
                        && card.normal_damage == 0 && card.severe_damage == 0
                    {
                        cards.push(card.id.clone());
                    }
                }
            }
        }
        Ok(cards)
    }

    // ts: Engine.promptTargetedChoice
    fn prompt_targeted_choice(&mut self, id: &str, kind: Targeted, remaining: i64) -> EngineResult<bool> {
        let conflict = self.conflict(id)?;
        let (initiator, source) = (conflict.initiator_seat.clone(), conflict.card_instance_id.clone().unwrap_or_default());
        let cards = if kind == Targeted::Dogfight { Vec::new() } else { self.targeted_resolution_options(id, kind)? };
        if kind != Targeted::Dogfight && cards.is_empty() {
            if kind == Targeted::TrialFire {
                self.finish_trial_fire(id, &source)?;
            }
            return Ok(false);
        }
        let source_card = self.instance(&source)?;
        let mut options = Vec::new();
        let mut entries = Map::new();
        if kind == Targeted::Dogfight {
            options.extend(["shadow", "vorlon", "babylon"].map(|pool| json!({"id": pool, "label": pool})));
        } else {
            options.push(json!({"id": "decline", "label": "Decline"}));
            for card in &cards {
                let card = self.instance(card)?;
                options.push(json!({"id": card.id, "label": self.def(card)?.name}));
                entries.insert(card.id.clone(), json!(card.entry_generation));
            }
        }
        let prompt = match kind {
            Targeted::Dogfight => "Choose which influence pool loses two.".to_owned(),
            Targeted::SeeingShadows => format!("Purge up to {remaining} more Shadow Marks, or finish."),
            Targeted::TrialFire => "Take an agenda from your discard pile, or decline.".to_owned(),
            Targeted::Serendipity => "Remove an undamaged Inner Circle character to gain one influence, or decline.".to_owned(),
        };
        let choice = json!({
            "chooserSeat": initiator, "kind": "list", "optional": false,
            "visibility": if kind == Targeted::TrialFire { "chooser" } else { "public" },
            "prompt": prompt,
            "publicPrompt": format!("{} is resolving {}.", self.name(&initiator), self.def(source_card)?.name),
            "options": options, "min": 1, "max": 1,
        });
        let resume = literal(json!({
            "flow": "targeted-resolution", "kind": kind_name(kind), "conflictId": id, "sourceId": source,
            "generation": source_card.entry_generation, "remaining": remaining, "entries": entries,
        }))?;
        let choice = self.choice(choice, resume)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.finishTrialFire
    pub(super) fn finish_trial_fire(&mut self, id: &str, _source: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        if let Some(target) = self.live_conflict_card_target(conflict)
            && Self::conflict_outcome_margin(conflict) >= 10
        {
            let (target, seat) = (target.id.clone(), target.controller_seat.clone());
            self.with_conflict_benefit(id, |engine| {
                engine.top_deck_entry(&target, &seat)?;
                engine.shuffle_owned_deck(&seat, "trial-by-fire")
            })?;
        }
        Ok(())
    }

    // ts: Engine.finishTargetedResolution
    pub(super) fn finish_targeted_resolution(
        &mut self, actor: &str, option: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let changed = || EngineError::Rejected("That conflict reward changed.".to_owned());
        let id = resume.get("conflictId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let source = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let kind: Targeted = serde_json::from_value(resume.get("kind").cloned().unwrap_or(Value::Null))
            .map_err(|_| changed())?;
        let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == id).ok_or_else(changed)?;
        let live = self.state.instances.get(&source)
            .is_some_and(|card| resume.get("generation").and_then(Value::as_i64) == Some(card.entry_generation));
        if conflict.won != Some(true) || conflict.status != ConflictStateStatus::Resolved
            || actor != conflict.initiator_seat || !live
        {
            return Err(changed());
        }
        if kind != Targeted::Dogfight && option != "decline" {
            let current = self.state.instances.get(option).map(|card| card.entry_generation);
            if !self.targeted_resolution_options(&id, kind)?.iter().any(|card| card == option)
                || current != resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64)
            {
                return Err(EngineError::Rejected("That reward target changed.".to_owned()));
            }
        }
        self.with_conflict_benefit(&id, |engine| {
            let target = [option.to_owned()];
            match kind {
                Targeted::Dogfight => {
                    let loss = match option {
                        "shadow" => "loseShadowInfluence",
                        "vorlon" => "loseVorlonInfluence",
                        "babylon" => "loseBabylonInfluence",
                        _ => return Err(EngineError::Rejected("Choose an influence pool.".to_owned())),
                    };
                    let ops = [
                        op(json!({"op": loss, "amount": 2}))?,
                        op(json!({"op": "convertConflict", "cardType": "aftermath", "target": "faction", "subtypes": ["Won"]}))?,
                    ];
                    engine.apply_ops(actor, &source, &ops, &[])
                }
                _ if option == "decline" => Ok(()),
                Targeted::SeeingShadows => {
                    engine.apply_ops(actor, &source, &[op(json!({"op": "purgeMark", "mark": "shadow", "amount": 1}))?], &target)
                }
                Targeted::TrialFire => engine.apply_ops(actor, &source, &[op(json!({"op": "retrieveDiscardToHand"}))?], &target),
                Targeted::Serendipity => {
                    let ops = [op(json!({"op": "removeFromGame"}))?, op(json!({"op": "gainInfluence", "amount": 1}))?];
                    engine.apply_ops(actor, &source, &ops, &target)
                }
            }
        })?;
        let remaining = resume.get("remaining").and_then(Value::as_i64).unwrap_or(0);
        if kind == Targeted::SeeingShadows && option != "decline" && remaining > 1
            && self.prompt_targeted_choice(&id, kind, remaining - 1)?
        {
            return Ok(());
        }
        if kind == Targeted::TrialFire && option != "decline" && self.state.pending_discard_retrieval.is_some() {
            let target = self.instance(option)?;
            let (generation, owner) = (target.entry_generation, target.owner_seat.clone());
            if let Some(retrieval) = self.state.pending_discard_retrieval.as_mut() {
                retrieval.generation = Some(generation);
                retrieval.owner_seat = Some(owner);
                retrieval.after_targeted_conflict = Some(PendingDiscardRetrievalAfterTargetedConflict {
                    conflict_id: id.clone(), source_id: source.clone(),
                });
            }
            return self.open_discard_retrieve_responses();
        }
        if kind == Targeted::TrialFire {
            self.finish_trial_fire(&id, &source)?;
        }
        self.continue_resolved_conflict(&id)
    }
}
