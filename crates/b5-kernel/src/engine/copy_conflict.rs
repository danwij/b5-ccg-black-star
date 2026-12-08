//! Reverse Engineering: where a copy of an enhancement could go, and the chosen destination.

use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal},
};
use crate::model::{
    BehaviorCopyEntryKind, CardDefinition, CardInstance, CardInstanceCopiedCard, CardInstanceCopiedCardScope,
    CardType, ConflictStateCopyConflictPlan, ConflictStateCopyConflictPlanKind, EnhancementBehaviorConflictControl,
    EnhancementBehaviorPaidDrawCost, IdentityClass, PendingChoice, TargetOrGlobal, ZoneName,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

fn yes(value: Option<bool>) -> bool {
    value == Some(true)
}

/// ts: composeCopiedDefinition, for the scope "all"
fn compose_full_copy(raw: &CardDefinition, donor: &CardDefinition) -> CardDefinition {
    CardDefinition {
        id: raw.id.clone(),
        printing_ids: raw.printing_ids.clone(),
        image_refs: raw.image_refs.clone(),
        printing_copyright_year: raw.printing_copyright_year,
        printing_copyright_basis: raw.printing_copyright_basis,
        ..donor.clone()
    }
}

impl Engine {
    // ts: Engine.copyTreatyDestinations
    fn copy_treaty_destinations(
        &self, actor: &str, definition: &CardDefinition,
    ) -> EngineResult<Option<Vec<(String, String)>>> {
        if !self.definition_behavior(definition)?.is_some_and(|behavior| {
            behavior.enhancement.as_ref().is_some_and(|enhancement| {
                enhancement.conflict_control == Some(EnhancementBehaviorConflictControl::Treaty)
            })
        }) {
            return Ok(None);
        }
        let treaty = get_behavior(Some("conflict.defense-treaty"))?;
        let rule = treaty.as_ref().and_then(|behavior| behavior.conflict.as_ref())
            .ok_or(EngineError::Invariant("the Defense Treaty conflict"))?;
        let mut seats = Vec::new();
        for seat in active_factions(&self.state) {
            if self.reviewed_conflict_target_legal(actor, rule, &seat.seat_id)? {
                seats.push((seat.seat_id.clone(), format!("Defense Treaty with {}", self.name(&seat.seat_id))));
            }
        }
        Ok(Some(seats))
    }

    // ts: Engine.copyConflictCandidate
    fn copy_conflict_candidate(
        &self, actor: &str, definition: &CardDefinition, physical: Option<&CardInstance>,
    ) -> EngineResult<CardInstance> {
        let mut card = match physical {
            Some(card) => card.clone(),
            None => {
                let mut card = self.ambassador_card(faction(&self.state, actor)?)
                    .ok_or(EngineError::Invariant("a copy candidate: the ambassador"))?.clone();
                card.id = format!("copy-candidate-{actor}");
                card.definition_id = definition.id.clone();
                card
            }
        };
        let raw = self.content.definition(&card.definition_id)
            .ok_or(EngineError::Invariant("a copy candidate: the printing"))?;
        card.copied_card = Some(literal::<CardInstanceCopiedCard>(json!({
            "generation": card.entry_generation, "scope": CardInstanceCopiedCardScope::All,
            "definition": compose_full_copy(raw, definition),
        }))?.into());
        card.owner_seat = actor.to_owned();
        card.controller_seat = actor.to_owned();
        card.zone = ZoneName::Support;
        card.face_down = false;
        card.attached_to = None;
        card.enhanced_faction_seat = None;
        Ok(card)
    }

    // ts: Engine.copyEnhancementDestinations
    /// The `(id, label)` of every legal destination.
    pub(super) fn copy_enhancement_destinations(
        &self, actor: &str, definition: &CardDefinition, physical: Option<&CardInstance>,
    ) -> EngineResult<Vec<(String, String)>> {
        if let Some(treaty) = self.copy_treaty_destinations(actor, definition)? {
            return Ok(treaty.into_iter().map(|(id, label)| (format!("treaty:{id}"), label)).collect());
        }
        let candidate = self.copy_conflict_candidate(actor, definition, physical)?;
        let behavior = self.behavior(&candidate)?;
        let Some(effect) = behavior.as_ref().and_then(|behavior| behavior.enhancement.as_ref()) else {
            return Ok(Vec::new());
        };
        let mut options = Vec::new();
        let attaches = effect.attach_to.is_some() || yes(effect.squadron);
        if attaches {
            for host in self.state.instances.values() {
                if self.enhancement_attachment_legal(&candidate, host)?
                    && !self.copy_in_play(&candidate.id, definition, Some(&host.id))?
                {
                    options.push((format!("host:{}", host.id), self.def(host)?.name.clone()));
                }
            }
        }
        let faction_effect = definition.subtypes.iter().any(|kind| kind.to_lowercase() == "faction")
            || yes(effect.target_faction)
            || effect.faction_cost.as_ref().is_some_and(|cost| cost.scope == TargetOrGlobal::Target)
            || effect.faction_build_limit.is_some()
            || effect.blocks_standard_victory_at_unrest.is_some()
            || effect.paid_draw_cost == Some(EnhancementBehaviorPaidDrawCost::HandGroupsOfFour)
            || yes(effect.requires_conflict_win_to_check_victory)
            || effect.block_fleet_repair.is_some();
        if faction_effect {
            for seat in self.legal_faction_enhancement_targets(&candidate, false)? {
                let label = self.name(&seat);
                options.push((format!("seat:{seat}"), label.to_string()));
            }
            for host in self.legal_isa_enhancement_hosts(&candidate)? {
                options.push((format!("host:{}", host.id), self.def(host)?.name.clone()));
            }
        }
        // R2:p101:e1: a Multiple copy needs a new target; the donor already occupies the table.
        if !attaches && !faction_effect
            && (definition.identity_class != IdentityClass::Multiple
                || !self.copy_in_play(&candidate.id, definition, None)?)
        {
            options.push(("global".to_owned(), "The table".to_owned()));
        }
        Ok(options)
    }

    /// Another card in play (on this host, if one is given) has the copied identity.
    fn copy_in_play(&self, candidate: &str, definition: &CardDefinition, host: Option<&str>) -> EngineResult<bool> {
        for other in self.state.instances.values() {
            if other.id != candidate
                && self.in_play(other)
                && host.is_none_or(|host| other.attached_to.as_deref() == Some(host))
                && self.def(other)?.identity_key == definition.identity_key
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.promptCopyEnhancementDestination
    pub(super) fn prompt_copy_enhancement_destination(
        &mut self, actor: &str, conflict_id: &str, donor_id: &str,
    ) -> EngineResult<()> {
        let source = self.conflict(conflict_id)?.card_instance_id.as_deref()
            .and_then(|id| self.state.instances.get(id))
            .ok_or(EngineError::Invariant("Reverse Engineering: the conflict card"))?;
        let generation = source.entry_generation;
        let definition = self.def(self.instance(donor_id)?)?.into_owned();
        let destinations = self.copy_enhancement_destinations(actor, &definition, Some(source))?;
        if destinations.is_empty() {
            return rejected("The copied enhancement has no legal destination.");
        }
        let mut entries = Map::new();
        for (id, _) in &destinations {
            if let Some(host) = id.strip_prefix("host:") {
                entries.insert(id.clone(), json!(self.instance(host)?.entry_generation));
            }
        }
        let options: Vec<Value> = destinations.iter().map(|(id, label)| json!({"id": id, "label": label})).collect();
        self.conflict_mut(conflict_id)?.copy_conflict_plan = Some(ConflictStateCopyConflictPlan {
            kind: ConflictStateCopyConflictPlanKind::Reverse,
            definition,
            source_generation: generation,
            destination: None,
            destination_generation: None,
        });
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "chooser",
            "prompt": "Choose the copied enhancement's destination.",
            "publicPrompt": format!("{} is choosing a conflict destination.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), literal(json!({
            "flow": "copy-enhancement-destination", "conflictId": conflict_id,
            "sourceGeneration": generation, "entries": entries,
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishCopyEnhancementDestination
    pub(super) fn finish_copy_enhancement_destination(
        &mut self, actor: &str, option: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That copied conflict entry changed.".to_owned());
        let conflict = pending.resume.get("conflictId").and_then(Value::as_str)
            .and_then(|id| self.state.conflicts.iter().find(|conflict| conflict.id == id))
            .ok_or_else(changed)?;
        let source = conflict.card_instance_id.as_deref().and_then(|id| self.state.instances.get(id))
            .ok_or_else(changed)?;
        let plan = conflict.copy_conflict_plan.as_ref()
            .filter(|plan| plan.kind == ConflictStateCopyConflictPlanKind::Reverse)
            .ok_or_else(changed)?;
        if conflict.initiator_seat != actor
            || pending.resume.get("sourceGeneration").and_then(Value::as_i64) != Some(source.entry_generation)
            || !self.in_play(source)
        {
            return Err(changed());
        }
        let enhancement = match self.live_conflict_card_target(conflict) {
            Some(donor) => self.def(donor)?.primary_type == CardType::Enhancement,
            None => false,
        };
        if !enhancement
            || !self.copy_enhancement_destinations(actor, &plan.definition, Some(source))?
                .iter().any(|(id, _)| id == option)
        {
            return rejected("That copied enhancement destination is no longer legal.");
        }
        let generation = match option.strip_prefix("host:") {
            Some(host) => {
                let generation = self.instance(host)?.entry_generation;
                if pending.resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64)
                    != Some(generation)
                {
                    return rejected("That destination entry changed.");
                }
                Some(generation)
            }
            None => None,
        };
        let conflict_id = conflict.id.clone();
        let plan = self.conflict_mut(&conflict_id)?.copy_conflict_plan.as_mut().ok_or_else(changed)?;
        plan.destination = Some(option.to_owned());
        if generation.is_some() {
            plan.destination_generation = generation;
        }
        self.state.cursor += 1;
        self.prompt_conflict()
    }

    // ts: Engine.copyConflictReward
    /// `true` when the conflict copies a card, so that it has no other reward. The copy entering
    /// play is not translated; every result without one is.
    pub(super) fn copy_conflict_reward(&mut self, id: &str) -> EngineResult<bool> {
        let conflict = self.conflict(id)?;
        let kind = get_behavior(Some(&conflict.behavior_id))?.and_then(|behavior| behavior.copy_entry_kind);
        if !matches!(kind, Some(BehaviorCopyEntryKind::Reverse | BehaviorCopyEntryKind::Agenda)) {
            return Ok(false);
        }
        if yes(conflict.copy_conflict_done) {
            return Ok(true);
        }
        self.conflict_mut(id)?.copy_conflict_done = Some(true);
        let conflict = self.conflict(id)?;
        let (Some(plan), Some(source)) = (
            conflict.copy_conflict_plan.as_ref(),
            conflict.card_instance_id.as_deref().and_then(|id| self.state.instances.get(id)),
        ) else {
            return Ok(true);
        };
        if !yes(conflict.won) || !yes(conflict.reward_threshold_met) || yes(conflict.declaration_blanked_at_reveal)
            || !self.in_play(source) || source.entry_generation != plan.source_generation
        {
            return Ok(true);
        }
        if kind == Some(BehaviorCopyEntryKind::Agenda) {
            return Err(EngineError::Unsupported("copyConflictReward: a copied agenda"));
        }
        let actor = conflict.initiator_seat.as_str();
        let Some(donor) = self.live_conflict_card_target(conflict) else { return Ok(true) };
        let definition = self.def(donor)?;
        if definition.primary_type != CardType::Enhancement {
            return Ok(true);
        }
        let Some(destination) = plan.destination.as_deref() else { return Ok(true) };
        if !self.copy_enhancement_destinations(actor, &definition, Some(source))?
            .iter().any(|(id, _)| id == destination)
            || destination.strip_prefix("host:").is_some_and(|host| {
                self.state.instances.get(host).map(|host| host.entry_generation) != plan.destination_generation
            })
        {
            return Ok(true);
        }
        if definition.identity_class != IdentityClass::Multiple || !self.identity_allows(&definition, Some(actor))? {
            let source = source.id.clone();
            self.remove_instance(&source, ZoneName::Discard)?;
            return Ok(true);
        }
        Err(EngineError::Unsupported("copyConflictReward: a copied enhancement"))
    }
}
