//! Neutralized fleet recovery (`neutralizedFleetRecovery`, Nova Dreadnoughts): rotate a
//! General and discard a card to return a neutralized fleet to hand.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal},
};
use crate::model::{CardInstance, CardType, PendingChoice, ZoneName};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

/// A recovery plan: `(id, source, target)`.
pub(crate) struct FleetRecoveryPlan {
    pub(crate) id: String,
    pub(crate) source: String,
    pub(crate) target: String,
}

impl Engine {
    // ts: Engine.nativeFleetActionSources
    fn native_fleet_action_sources(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if source.controller_seat == actor
                || (self.in_play(source)
                    && self.def(source)?.primary_type == CardType::Fleet
                    && self.defense_treaty_authority(actor, source)?)
            {
                sources.push(source);
            }
        }
        Ok(sources)
    }

    // ts: Engine.fleetRecoveryGenerals
    pub(super) fn fleet_recovery_generals(&self, actor: &str, source: &CardInstance) -> EngineResult<Vec<String>> {
        let trait_name = self.behavior(source)?.and_then(|behavior| {
            behavior.fleet.as_ref().and_then(|fleet| fleet.neutralized_fleet_recovery.as_ref().map(|spec| spec.rotate_trait.clone()))
        });
        let Some(trait_name) = trait_name.filter(|name| !name.is_empty()) else {
            return Ok(Vec::new());
        };
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        let mut generals = Vec::new();
        for card in self.character_action_sources(actor, None)? {
            let definition = self.def(card)?;
            if self.in_play(card)
                && definition.primary_type == CardType::Character
                && !self.character_action_rotated(card)?
                && !card.neutralized
                && card.neutralized_at_turn != Some(self.state.turn)
                && self.reader().has_character_trait(Some(card), &definition, &trait_name)?
                && !self.action_banned(card, "activate-cost")?
                && self.can_rotate_card_for_cost(card)?
                && spendable >= self.host_rotate_influence_cost(card)?
            {
                generals.push(card.id.clone());
            }
        }
        Ok(generals)
    }

    // ts: Engine.fleetRecoveryPlans
    pub(crate) fn fleet_recovery_plans(&self, actor: &str) -> EngineResult<Vec<FleetRecoveryPlan>> {
        let mut plans = Vec::new();
        let at_war = self.state.relations.iter()
            .any(|relation| relation.kind == "war" && relation.parties.iter().any(|party| party == actor));
        for source in self.native_fleet_action_sources(actor)? {
            let behavior = self.behavior(source)?;
            let Some(spec) = behavior.as_ref().and_then(|b| b.fleet.as_ref()).and_then(|f| f.neutralized_fleet_recovery.as_ref()) else {
                continue;
            };
            if !self.in_play(source)
                || self.host_text_blanked(source)?
                || self.action_banned(source, "fleet-recover")?
                || (spec.require_war && !at_war)
                || self.hand(actor)?.is_empty()
                || self.fleet_recovery_generals(actor, source)?.is_empty()
            {
                continue;
            }
            let identity = self.def(source)?.identity_key.clone();
            for target in controlled(&self.state.instances, actor) {
                if !self.in_play(target) || !target.neutralized {
                    continue;
                }
                let definition = self.def(target)?;
                let matches = match spec.target_name.as_deref().filter(|name| !name.is_empty()) {
                    Some(name) => definition.name == name,
                    None => definition.identity_key == identity,
                };
                if matches {
                    plans.push(FleetRecoveryPlan {
                        id: format!("fleet-recover:{}:{}:{}:{}", source.id, source.entry_generation, target.id, target.entry_generation),
                        source: source.id.clone(),
                        target: target.id.clone(),
                    });
                }
            }
        }
        Ok(plans)
    }

    fn fleet_recovery_live(&self, actor: &str, source: &str, target: &str) -> EngineResult<bool> {
        Ok(self.fleet_recovery_plans(actor)?.iter().any(|plan| plan.source == source && plan.target == target))
    }

    // ts: the fleet-recover: action option
    pub(crate) fn begin_fleet_recovery(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let Some(plan) = self.fleet_recovery_plans(actor)?.into_iter().find(|plan| plan.id == option) else {
            return rejected("That fleet recovery is unavailable.");
        };
        self.choose_fleet_recovery(actor, &plan.source, &plan.target, None)
    }

    // ts: Engine.chooseFleetRecovery
    fn choose_fleet_recovery(&mut self, actor: &str, source_id: &str, target_id: &str, general: Option<&str>) -> EngineResult<()> {
        if !self.fleet_recovery_live(actor, source_id, target_id)? {
            return rejected("That recovery is no longer legal.");
        }
        let cards: Vec<String> = match general {
            Some(_) => self.hand(actor)?.into_iter().map(|card| card.id.clone()).collect(),
            None => self.fleet_recovery_generals(actor, self.instance(source_id)?)?,
        };
        let mut options = Vec::new();
        let mut entries = Map::new();
        for id in &cards {
            let card = self.instance(id)?;
            options.push(json!({"id": id, "label": self.def(card)?.name}));
            entries.insert(id.clone(), json!(card.entry_generation));
        }
        let source_generation = self.instance(source_id)?.entry_generation;
        let target_generation = self.instance(target_id)?.entry_generation;
        let mut resume = json!({
            "flow": if general.is_some() { "fleet-recovery-discard" } else { "fleet-recovery-general" },
            "sourceId": source_id, "sourceGeneration": source_generation,
            "targetId": target_id, "targetGeneration": target_generation,
        });
        if let (Some(general), Some(fields)) = (general, resume.as_object_mut()) {
            let generation = self.instance(general)?.entry_generation;
            fields.insert("generalId".to_owned(), json!(general));
            fields.insert("generalGeneration".to_owned(), json!(generation));
        }
        if let Some(fields) = resume.as_object_mut() {
            fields.insert("entries".to_owned(), Value::Object(entries));
        }
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false,
                "visibility": if general.is_some() { "chooser" } else { "public" },
                "prompt": if general.is_some() { "Choose a card from your hand to discard." } else { "Choose a General to rotate." },
                "publicPrompt": format!("{} is paying fleet recovery costs.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            literal(resume)?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishFleetRecovery
    pub(crate) fn finish_fleet_recovery(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let r = &pending.resume;
        let text = |key: &str| r.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let number = |key: &str| r.get(key).and_then(Value::as_i64);
        let (source_id, target_id) = (text("sourceId"), text("targetId"));
        let live = |engine: &Engine, id: &str, key: &str| engine.state.instances.get(id).is_some_and(|card| Some(card.entry_generation) == number(key));
        let picked_live = self.state.instances.get(option).is_some_and(|card| {
            Some(card.entry_generation) == r.get("entries").and_then(|e| e.get(option)).and_then(Value::as_i64)
        });
        if !live(self, &source_id, "sourceGeneration") || !live(self, &target_id, "targetGeneration") || !picked_live
            || !self.fleet_recovery_live(actor, &source_id, &target_id)?
        {
            return rejected("That recovery entry changed.");
        }
        if pending.flow() == Some("fleet-recovery-general") {
            if !self.fleet_recovery_generals(actor, self.instance(&source_id)?)?.iter().any(|id| id == option) {
                return rejected("Choose a ready General.");
            }
            return self.choose_fleet_recovery(actor, &source_id, &target_id, Some(option));
        }
        let general = text("generalId");
        let picked = self.instance(option)?;
        if !live(self, &general, "generalGeneration")
            || !self.fleet_recovery_generals(actor, self.instance(&source_id)?)?.contains(&general)
            || picked.zone != ZoneName::Hand
            || self.zone_seat(picked) != actor
        {
            return rejected("That recovery cost changed.");
        }
        self.begin_card_action(&source_id, "fleet-recover")?;
        self.rotate_for_cost(&general, actor)?;
        self.remove_instance(option, ZoneName::Discard)?;
        for attached in self.attached_descendants(&target_id)? {
            self.remove_instance(&attached, ZoneName::Discard)?;
        }
        let target = self.instance(&target_id)?;
        let (owner, definition, generation) = (target.owner_seat.clone(), target.definition_id.clone(), target.entry_generation + 1);
        let fresh_id = self.make_instance(&owner, &definition, ZoneName::Hand)?;
        let mut fresh = self
            .state
            .instances
            .remove(&fresh_id)
            .ok_or(EngineError::Invariant("fleet recovery: the fresh instance"))?;
        self.move_zone(&target_id, ZoneName::Hand)?;
        fresh.id = target_id.clone();
        fresh.entry_generation = generation;
        *self.instance_mut(&target_id)? = fresh;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }
}
