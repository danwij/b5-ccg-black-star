//! Drone Fleet: it enters play with the cost, Military and effect text of a host-race fleet.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
    sponsor_costs::js_name,
};
use crate::model::{
    CardDefinition, CardInstance, CardInstanceCopiedCard, CardInstanceCopiedCardScope, CardInstanceDroneFleetPlan,
    CardType, IdentityClass, PendingChoice, ZoneName,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

// ts: composeCopiedDefinition, for the scope "drone"
pub(super) fn compose_drone_copy(raw: &CardDefinition, donor: &CardDefinition) -> CardDefinition {
    let mut definition = raw.clone();
    definition.printed_text.clone_from(&donor.printed_text);
    definition.effective_text_by_ruleset = donor.effective_text_by_ruleset.clone();
    definition.behavior_refs_by_ruleset = donor.behavior_refs_by_ruleset.clone();
    definition.printed_cost = donor.printed_cost;
    definition.undefined_influence_cost = donor.undefined_influence_cost;
    definition.printed_abilities.military = donor.printed_abilities.military;
    definition.identity_class = donor.identity_class;
    definition.irrevocable = donor.irrevocable;
    definition
}

impl Engine {
    // ts: Engine.copyEntryPhysicalKind, for a drone
    fn physical_drone(&self, card: &CardInstance) -> EngineResult<bool> {
        let Some(definition) = self.content.definition(&card.definition_id) else { return Ok(false) };
        Ok(self.definition_behavior(definition)?
            .and_then(|behavior| behavior.copy_entry_kind)
            .is_some_and(|kind| js_name(&kind).as_deref() == Some("drone")))
    }

    // ts: Engine.copyEntryPhysicalKind with copyEntryDronePrepared
    /// The printed copy-entry kind is a drone not yet staged with its donor.
    pub(crate) fn copy_entry_unprepared_drone(&self, card: &CardInstance) -> EngineResult<bool> {
        let prepared = card.drone_fleet_plan.as_ref().is_some_and(|plan| plan.generation == card.entry_generation)
            && card.copied_card.as_ref().is_some_and(|copy| copy.generation == card.entry_generation);
        Ok(!prepared && self.physical_drone(card)?)
    }

    // ts: Engine.copyEntryDroneDonors
    pub(super) fn copy_entry_drone_donors(&self, actor: &str, card: &CardInstance) -> EngineResult<Vec<&CardInstance>> {
        let mut donors = Vec::new();
        if !self.physical_drone(card)? || card.zone != ZoneName::Hand || self.zone_seat(card) != actor {
            return Ok(donors);
        }
        let mut existing = false;
        for other in self.state.instances.values() {
            if other.id != card.id && self.in_play(other) && self.physical_drone(other)? {
                if self.def(other)?.identity_class != IdentityClass::Multiple {
                    return Ok(donors);
                }
                existing = true;
            }
        }
        let race = faction(&self.state, actor)?.race.as_str();
        for donor in self.state.instances.values() {
            if donor.id == card.id || !self.in_play(donor) || donor.controller_seat != actor {
                continue;
            }
            let definition = self.def(donor)?;
            if definition.primary_type == CardType::Fleet
                && self.race(donor)?.as_deref() != Some("Drakh")
                && self.loyal_to(donor, Some(race))?
                && definition.printed_cost.is_some()
                && definition.undefined_influence_cost != Some(true)
                && (!existing || definition.identity_class == IdentityClass::Multiple)
            {
                donors.push(donor);
            }
        }
        Ok(donors)
    }

    // ts: Engine.copyEntryDroneStage
    /// The card as it is quoted and sponsored with this donor. Entry-only requirements and
    /// on-sponsor triggers are gained after sponsorship.
    pub(super) fn drone_staged(&self, card: &CardInstance, donor: &CardInstance) -> EngineResult<CardInstance> {
        let raw = self.content.definition(&card.definition_id)
            .ok_or(EngineError::Invariant("Drone Fleet: the printing"))?;
        let definition = self.def(donor)?.into_owned();
        let mut staged = card.clone();
        staged.copied_card = Some(literal::<CardInstanceCopiedCard>(json!({
            "generation": card.entry_generation, "scope": CardInstanceCopiedCardScope::Drone,
            "definition": CardDefinition {
                printed_cost: definition.printed_cost,
                identity_class: definition.identity_class,
                ..raw.clone()
            },
        }))?.into());
        staged.drone_fleet_plan = Some(literal::<CardInstanceDroneFleetPlan>(json!({
            "generation": card.entry_generation, "donorId": donor.id,
            "donorGeneration": donor.entry_generation, "definition": definition,
        }))?.into());
        Ok(staged)
    }

    // ts: Engine.copyEntryDroneValidate
    pub(super) fn copy_entry_drone_validate(&self, actor: &str, card_id: &str) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        if !self.physical_drone(card)? {
            return Ok(());
        }
        if let Some(plan) = card.drone_fleet_plan.as_ref().filter(|plan| plan.generation == card.entry_generation) {
            for donor in self.copy_entry_drone_donors(actor, card)? {
                if donor.id == plan.donor_id && plan.donor_generation == donor.entry_generation
                    && *self.def(donor)? == plan.definition
                {
                    return Ok(());
                }
            }
        }
        rejected("That Drone Fleet source changed.")
    }

    // ts: Engine.copyEntryDroneCommit
    pub(super) fn copy_entry_drone_commit(&mut self, card_id: &str) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        let Some(plan) = card.drone_fleet_plan.as_ref() else { return Ok(()) };
        if !self.physical_drone(card)? {
            return Ok(());
        }
        let printing = self.content.definition(&card.definition_id)
            .ok_or(EngineError::Invariant("Drone Fleet: the printing"))?;
        let definition = compose_drone_copy(printing, &plan.definition);
        let copied = literal::<CardInstanceCopiedCard>(json!({
            "generation": card.entry_generation, "scope": CardInstanceCopiedCardScope::Drone,
            "definition": definition,
            "source": {"id": plan.donor_id, "generation": plan.donor_generation},
        }))?;
        let card = self.instance_mut(card_id)?;
        card.copied_card = Some(copied.into());
        card.drone_fleet_plan = None;
        Ok(())
    }

    // ts: Engine.copyEntryDronePrompt
    /// `true` when the sponsorship waits for the donor.
    pub(super) fn copy_entry_drone_prompt(&mut self, actor: &str, card_id: &str) -> EngineResult<bool> {
        let card = self.instance(card_id)?;
        if !self.copy_entry_unprepared_drone(card)? {
            return Ok(false);
        }
        let seat = faction(&self.state, actor)?;
        let generation = card.entry_generation;
        let mut options = Vec::new();
        let mut entries = Map::new();
        for donor in self.copy_entry_drone_donors(actor, card)? {
            if !self.can_sponsor(seat, &self.drone_staged(card, donor)?, false, false)? {
                continue;
            }
            let definition = self.def(donor)?;
            let cost = definition.printed_cost.ok_or(EngineError::Invariant("Drone Fleet: the donor's cost"))?;
            options.push(json!({"id": donor.id, "label": format!("{} ({cost})", definition.name)}));
            entries.insert(donor.id.clone(), json!(donor.entry_generation));
        }
        if options.is_empty() {
            return rejected("There is no payable host-race fleet for Drone Fleet.");
        }
        let choice = self.choice(json!({
            "questionSourceId": card_id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": "public",
            "prompt": "Choose the fleet whose printed cost, Military and effect text Drone Fleet gains.",
            "publicPrompt": format!("{} is choosing a Drone Fleet source.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), literal(json!({
            "flow": "copy-entry-drone", "sourceId": card_id, "generation": generation, "entries": entries,
        }))?)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.copyEntryDroneFinish
    pub(super) fn copy_entry_drone_finish(
        &mut self, actor: &str, ids: &[String], pending: &PendingChoice,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That Drone Fleet choice changed.".to_owned());
        let [id] = ids else { return Err(changed()) };
        let card = pending.resume.get("sourceId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id))
            .filter(|card| pending.resume.get("generation").and_then(Value::as_i64) == Some(card.entry_generation))
            .ok_or_else(changed)?;
        let entry = pending.resume.get("entries").and_then(|entries| entries.get(id)).and_then(Value::as_i64);
        let donor = self.copy_entry_drone_donors(actor, card)?.into_iter()
            .find(|donor| &donor.id == id && Some(donor.entry_generation) == entry)
            .ok_or_else(changed)?;
        let staged = self.drone_staged(card, donor)?;
        let card_id = card.id.clone();
        *self.instance_mut(&card_id)? = staged;
        self.begin_sponsor(actor, &card_id, None)
    }
}
