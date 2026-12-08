//! Special attack abilities (gameplay spine, milestone 40): which card may make one, with which
//! ability, and the tied highest ability its target chooses. A special attack that costs hand
//! cards and one a tactical attack grants stay refused by name.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::faction,
    participation::{ability_named, ability_text},
};
use crate::model::{AbilityName, CardInstance, CardType, PendingChoice, SpecialAttackSpec};
use serde_json::{Map, Value, json};

impl Engine {
    // ts: Engine.specialAttackSpec
    pub(crate) fn special_attack_spec(
        &self,
        attacker: &CardInstance,
        granted: bool,
    ) -> EngineResult<Option<SpecialAttackSpec>> {
        if let Some(plan) = self.state.tactical_attack.as_ref().filter(|attack| attack.started).map(|attack| &attack.plan)
            && plan.attacker_id == attacker.id
            && plan.attacker_generation == attacker.entry_generation
        {
            use crate::model::{SpecialAttackSpecAbility, TacticalAttackPlanKind};
            let ability = match plan.kind {
                TacticalAttackPlanKind::Breach => Some(SpecialAttackSpecAbility::Leadership),
                TacticalAttackPlanKind::Lashing => Some(SpecialAttackSpecAbility::TargetHighest),
                TacticalAttackPlanKind::Hostile
                | TacticalAttackPlanKind::Rampage
                | TacticalAttackPlanKind::Dragon
                | TacticalAttackPlanKind::ShotDark => None,
            };
            if let Some(ability) = ability {
                return Ok(Some(SpecialAttackSpec {
                    ability,
                    cost: None,
                    target_races: None,
                    target_teep: None,
                    target_mark: None,
                    retaliation: None,
                    discard_after_attack: None,
                    discard_hand: None,
                    target_fleets: None,
                }));
            }
        }
        if !granted && !self.host_text_blanked(attacker)? {
            let inherent = self
                .behavior(attacker)?
                .and_then(|b| b.character.as_ref()?.special_attack.clone());
            if inherent.is_some() {
                return Ok(inherent);
            }
        }
        Ok(attacker
            .granted_special_attack
            .as_ref()
            .filter(|grant| {
                grant.generation == attacker.entry_generation && grant.until_turn >= self.state.turn
            })
            .map(|grant| grant.spec.clone()))
    }

    // ts: Engine.specialAttackAbilities
    pub(crate) fn special_attack_abilities(
        &self,
        attacker: &CardInstance,
        target: &CardInstance,
        granted: bool,
    ) -> EngineResult<Vec<AbilityName>> {
        if self.def(attacker)?.primary_type != CardType::Character {
            return Ok(Vec::new());
        }
        let Some(spec) = self.special_attack_spec(attacker, granted)? else {
            return Ok(Vec::new());
        };
        let definition = self.def(target)?;
        if definition.primary_type != CardType::Character
            && !(spec.target_fleets == Some(true) && definition.primary_type == CardType::Fleet)
        {
            return Ok(Vec::new());
        }
        let reader = self.reader();
        if let Some(races) = &spec.target_races
            && !reader
                .effective_loyalties(target, &definition)?
                .iter()
                .any(|race| {
                    let race = race.as_deref().unwrap_or("Neutral");
                    races.iter().any(|wanted| wanted == race)
                })
        {
            return Ok(Vec::new());
        }
        if let Some(mark) = spec.target_mark
            && self.mark_total(target, mark)? <= 0.0
        {
            return Ok(Vec::new());
        }
        if spec.target_teep == Some(true)
            && reader.pre_damage_ability(target, &definition, AbilityName::Psi, &[])? <= 0.0
        {
            return Ok(Vec::new());
        }
        let name = serde_json::to_value(spec.ability)
            .map_err(|error| EngineError::Unrepresentable(format!("a special ability: {error}")))?;
        if let Some(ability) = name.as_str().and_then(ability_named) {
            return Ok(vec![ability]);
        }
        // `target-highest`, in TypeScript's order.
        let mut values = Vec::new();
        for ability in [
            AbilityName::Diplomacy,
            AbilityName::Intrigue,
            AbilityName::Leadership,
            AbilityName::Psi,
            AbilityName::Military,
        ] {
            values.push((ability, reader.current_ability(target, &definition, ability)?));
        }
        let greatest = values
            .iter()
            .fold(f64::NEG_INFINITY, |best, (_, value)| best.max(*value));
        Ok(values
            .into_iter()
            .filter(|(_, value)| *value == greatest)
            .map(|(ability, _)| ability)
            .collect())
    }

    /// The special branch of `outsideAttackAbility`.
    pub(crate) fn special_outside_ability(
        &self,
        attacker: &CardInstance,
        target: &CardInstance,
        granted: bool,
        rotation_payer: &str,
    ) -> EngineResult<Option<AbilityName>> {
        let abilities = self.special_attack_abilities(attacker, target, granted)?;
        let cost = self
            .special_attack_spec(attacker, granted)?
            .and_then(|spec| spec.cost)
            .map_or(0.0, |cost| cost.0);
        if self.payment_spendable(faction(&self.state, rotation_payer)?)? < cost {
            return Ok(None);
        }
        for ability in abilities {
            if !self.attack_use_sources(attacker, ability, target)?.is_empty() {
                return Ok(Some(ability));
            }
        }
        Ok(None)
    }

    // ts: the special-attack-ability prompt of Engine.attack
    pub(crate) fn prompt_special_attack_ability(
        &mut self,
        actor: &str,
        option: &str,
        attacker_id: &str,
        target_id: &str,
        abilities: &[AbilityName],
    ) -> EngineResult<()> {
        let card = |engine: &Self, id: &str| -> EngineResult<(String, i64)> {
            let card = engine
                .state
                .instances
                .get(id)
                .ok_or(EngineError::Invariant("a special attack card"))?;
            Ok((card.controller_seat.clone(), card.entry_generation))
        };
        let (_, attacker_generation) = card(self, attacker_id)?;
        let (chooser, target_generation) = card(self, target_id)?;
        let options: Vec<Value> = abilities
            .iter()
            .map(|ability| json!({ "id": ability_text(*ability), "label": ability_text(*ability) }))
            .collect();
        let partial = json!({
            "questionSourceId": attacker_id,
            "chooserSeat": chooser,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose the target's highest ability for this special attack.",
            "publicPrompt": format!("{} is choosing a tied highest ability.", self.name(&chooser)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        for (key, value) in [
            ("flow", json!("special-attack-ability")),
            ("action", json!(option)),
            ("attackerSeat", json!(actor)),
            ("attackerId", json!(attacker_id)),
            ("attackerGeneration", json!(attacker_generation)),
            ("targetId", json!(target_id)),
            ("targetGeneration", json!(target_generation)),
        ] {
            resume.insert(key.to_owned(), value);
        }
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: the special-attack-ability answer of Engine.resolveOptionNative
    pub(crate) fn finish_special_attack_ability(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let text = |key: &str| pending.resume.get(key).and_then(Value::as_str).unwrap_or("");
        let entry = |id: &str, generation: &str| {
            self.state.instances.get(text(id)).filter(|card| {
                pending.resume.get(generation).and_then(Value::as_i64) == Some(card.entry_generation)
            })
        };
        let (Some(attacker), Some(target)) = (
            entry("attackerId", "attackerGeneration"),
            entry("targetId", "targetGeneration"),
        ) else {
            return Err(EngineError::Rejected(
                "That special attack entry changed.".to_owned(),
            ));
        };
        if target.controller_seat != actor {
            return Err(EngineError::Rejected(
                "That special attack entry changed.".to_owned(),
            ));
        }
        let action = text("action").to_owned();
        let granted = action.ends_with(":granted");
        let abilities = self.special_attack_abilities(attacker, target, granted)?;
        let Some(ability) = ability_named(option).filter(|ability| abilities.contains(ability))
        else {
            return Err(EngineError::Rejected(
                "That is not a highest target ability.".to_owned(),
            ));
        };
        // TypeScript asks `abilityUseSources` here without the target.
        if self.unopposed_attack_sources(attacker, ability)?.is_empty() {
            let controller = attacker.controller_seat.clone();
            let name = self.def(attacker)?.name.clone();
            self.log(
                "public",
                &format!("{name} cannot use the selected ability; no influence is applied."),
                None,
            )?;
            self.state.cursor = self
                .turn_order()
                .iter()
                .position(|seat| *seat == controller)
                .and_then(|position| i64::try_from(position).ok())
                .unwrap_or(-1);
            return self.prompt_action(false);
        }
        let seat = text("attackerSeat").to_owned();
        self.attack_with(&seat, &action, super::attack_choices::AttackChoice {
            effective: Some(ability),
            ..Default::default()
        })
    }
}
