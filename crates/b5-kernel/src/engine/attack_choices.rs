//! The decisions that start an attack: its abilities, the half damage a fleet's protector may
//! apply and a special attack's hand cost.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{literal, safe_integer},
    participation::{ability_named, ability_text},
};
use crate::model::{AbilityName, CardInstance, CardType, PendingChoice, ZoneName};
use serde_json::{Map, Value, json};

/// The abilities an attack's prompts already settled.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct AttackChoice {
    pub(crate) source: Option<AbilityName>,
    pub(crate) effective: Option<AbilityName>,
    pub(crate) defense: Option<AbilityName>,
}

/// A hand card given for an attack: its ID, generation and secret key.
pub(super) type HandPayment = (String, i64, Option<String>);

pub(super) fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

pub(super) fn resume_text<'a>(pending: &'a PendingChoice, key: &str) -> &'a str {
    pending.resume.get(key).and_then(Value::as_str).unwrap_or("")
}

fn resume_ability(pending: &PendingChoice, key: &str) -> Option<AbilityName> {
    ability_named(resume_text(pending, key))
}

pub(super) fn set(fields: &mut Value, key: &str, value: Value) {
    if let Some(fields) = fields.as_object_mut() {
        fields.insert(key.to_owned(), value);
    }
}

fn set_abilities(resume: &mut Value, abilities: &[(&str, Option<AbilityName>)]) {
    for (key, ability) in abilities {
        if let Some(ability) = ability {
            set(resume, key, json!(ability_text(*ability)));
        }
    }
}

impl Engine {
    /// Ask `partial` with the answer's `resume`.
    pub(super) fn ask(&mut self, partial: Value, resume: Value) -> EngineResult<()> {
        let resume: Map<String, Value> = literal(resume)?;
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    /// The card a prompt recorded, if its entry is still the same.
    pub(super) fn recorded(
        &self,
        pending: &PendingChoice,
        id: &str,
        generation: &str,
    ) -> Option<&CardInstance> {
        self.state.instances.get(resume_text(pending, id)).filter(|card| {
            pending.resume.get(generation).and_then(Value::as_i64) == Some(card.entry_generation)
        })
    }

    // ts: the attack-ability prompt of Engine.attack
    pub(super) fn prompt_attack_ability(
        &mut self,
        actor: &str,
        option: &str,
        attacker_id: &str,
        target_id: &str,
        options: &[(AbilityName, AbilityName)],
    ) -> EngineResult<()> {
        let options: Vec<Value> = options
            .iter()
            .map(|(effective, source)| {
                let (as_name, name) = (ability_text(*effective), ability_text(*source));
                let suffix = if source == effective { String::new() } else { format!(" as {as_name}") };
                json!({ "id": format!("{as_name}:{name}"), "label": format!("Attack using {name}{suffix}") })
            })
            .collect();
        let partial = json!({
            "questionSourceId": attacker_id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": "public", "prompt": "Choose the ability for this attack.",
            "publicPrompt": format!("{} is choosing an attack ability.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        });
        let resume = json!({
            "flow": "attack-ability", "action": option, "attackerId": attacker_id,
            "attackerGeneration": self.instance(attacker_id)?.entry_generation, "targetId": target_id,
            "targetGeneration": self.instance(target_id)?.entry_generation,
        });
        self.ask(partial, resume)
    }

    pub(super) fn finish_attack_ability(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        if self.recorded(pending, "attackerId", "attackerGeneration").is_none()
            || self.recorded(pending, "targetId", "targetGeneration").is_none()
        {
            return rejected("That attack entry changed.");
        }
        let (effective, source) = option.split_once(':').unwrap_or((option, ""));
        let choice = AttackChoice {
            source: ability_named(source),
            effective: ability_named(effective),
            defense: None,
        };
        self.attack_with(actor, resume_text(pending, "action"), choice)
    }

    // ts: Engine.promptAbilityUse, for an attack
    pub(super) fn prompt_attack_source(
        &mut self,
        actor: &str,
        option: &str,
        attacker_id: &str,
        target_id: &str,
        sources: &[AbilityName],
        effective: Option<AbilityName>,
    ) -> EngineResult<()> {
        let attacker = self.instance(attacker_id)?;
        let definition = self.def(attacker)?;
        let mut options = Vec::new();
        for source in sources {
            let value = self.reader().current_ability(attacker, definition.as_ref(), *source)?;
            let name = ability_text(*source);
            let value = crate::model::js::number_to_string(value);
            options.push(json!({ "id": name, "label": format!("{name} ({value})") }));
        }
        let partial = json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": "Choose the ability to use.",
            "publicPrompt": format!("{} is choosing an ability.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        });
        let mut resume = json!({
            "flow": "character-ability-use", "mode": "attack", "action": option, "instanceId": attacker_id,
            "generation": attacker.entry_generation, "targetId": target_id,
            "targetGeneration": self.instance(target_id)?.entry_generation,
        });
        set_abilities(&mut resume, &[("selectedEffective", effective)]);
        self.ask(partial, resume)
    }

    // ts: the character-ability-use answer of Engine.resolveOption, for an attack
    pub(super) fn finish_attack_source(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let current = self
            .recorded(pending, "instanceId", "generation")
            .is_some_and(|card| card.controller_seat == actor);
        if !current || self.recorded(pending, "targetId", "targetGeneration").is_none() {
            return rejected("That ability choice refers to an earlier entry.");
        }
        let Some(source) = ability_named(option) else {
            return rejected("Choose a legal source ability.");
        };
        let choice = AttackChoice {
            source: Some(source),
            effective: resume_ability(pending, "selectedEffective"),
            defense: None,
        };
        self.attack_with(actor, resume_text(pending, "action"), choice)
    }

    // ts: the combat-return-ability prompt of Engine.attack
    /// The abilities the target may return damage with, asked of its controller. `choice` holds
    /// the attack's own abilities.
    pub(super) fn prompt_return_ability(
        &mut self,
        actor: &str,
        option: &str,
        attacker_id: &str,
        target_id: &str,
        defenses: &[AbilityName],
        choice: AttackChoice,
    ) -> EngineResult<()> {
        let target = self.instance(target_id)?;
        let chooser = target.controller_seat.clone();
        let options: Vec<Value> = defenses
            .iter()
            .map(|source| {
                let name = ability_text(*source);
                let label = match choice.effective {
                    Some(effective) if effective != *source => format!("{name} as {}", ability_text(effective)),
                    _ => name.to_owned(),
                };
                json!({ "id": name, "label": label })
            })
            .collect();
        let mut resume = json!({
            "flow": "combat-return-ability", "action": option, "attackerSeat": actor,
            "attackerId": attacker_id,
            "attackerGeneration": self.instance(attacker_id)?.entry_generation,
            "targetId": target_id, "targetGeneration": target.entry_generation,
        });
        set_abilities(
            &mut resume,
            &[("selectedSource", choice.source), ("selectedEffective", choice.effective)],
        );
        let partial = json!({
            "questionSourceId": target_id, "chooserSeat": chooser, "kind": "list", "optional": false,
            "visibility": "public", "prompt": "Choose the ability for return damage.",
            "publicPrompt": format!("{} is choosing a return ability.", self.name(&chooser)),
            "options": options, "min": 1, "max": 1,
        });
        self.ask(partial, resume)
    }

    pub(super) fn finish_return_ability(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        if self.recorded(pending, "attackerId", "attackerGeneration").is_none()
            || self
                .recorded(pending, "targetId", "targetGeneration")
                .is_none_or(|target| target.controller_seat != actor)
        {
            return rejected("That combat entry changed.");
        }
        let choice = AttackChoice {
            source: resume_ability(pending, "selectedSource"),
            effective: resume_ability(pending, "selectedEffective"),
            defense: ability_named(option),
        };
        self.attack_with(resume_text(pending, "attackerSeat"), resume_text(pending, "action"), choice)
    }

    // ts: Engine.optionalHalfFleetSource
    fn optional_half_fleet_source(&self, target: &CardInstance) -> EngineResult<Option<&CardInstance>> {
        if self.def(target)?.primary_type != CardType::Fleet {
            return Ok(None);
        }
        let Some(race) = self.race(target)?.filter(|race| !race.is_empty()) else {
            return Ok(None);
        };
        for card in self.state.instances.values() {
            if !card.rotated
                && !card.neutralized
                && matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                && !self.host_text_blanked(card)?
                && self.behavior(card)?.is_some_and(|b| {
                    b.character.as_ref().is_some_and(|c| {
                        c.optional_half_damage_attacked_fleet_race.as_deref() == Some(race.as_str())
                    })
                })
            {
                return Ok(Some(card));
            }
        }
        Ok(None)
    }

    // ts: the optional-half-fleet prompt of Engine.attack
    /// Whether a protector was asked to halve the attack's damage.
    pub(super) fn prompt_optional_half(
        &mut self,
        actor: &str,
        option: &str,
        attacker_id: &str,
        target_id: &str,
        outside: bool,
        choice: AttackChoice,
    ) -> EngineResult<bool> {
        let target = self.instance(target_id)?;
        let Some(source) = self.optional_half_fleet_source(target)? else {
            return Ok(false);
        };
        let name = &self.def(source)?.name;
        let mut resume = json!({
            "flow": "optional-half-fleet", "attackOption": option, "attackerSeat": actor,
        });
        set_abilities(
            &mut resume,
            &[("selectedSource", choice.source), ("selectedEffective", choice.effective)],
        );
        if outside {
            let attacker = self.instance(attacker_id)?;
            set(&mut resume, "attackerGeneration", json!(attacker.entry_generation));
            set(&mut resume, "targetGeneration", json!(target.entry_generation));
            set(&mut resume, "halfSourceGeneration", json!(source.entry_generation));
        }
        let partial = json!({
            "questionSourceId": source.id, "chooserSeat": source.controller_seat,
            "kind": "optional-half-fleet", "optional": false, "visibility": "public",
            "prompt": format!("Apply {name} to halve attack damage to {}?", self.def(target)?.name),
            "publicPrompt": format!("{} may apply half damage.", self.name(&source.controller_seat)),
            "options": [
                { "id": format!("half:{}", source.id), "label": format!("Apply {name} (rotate)") },
                { "id": "decline", "label": "Decline" },
            ],
            "min": 1, "max": 1,
        });
        self.ask(partial, resume)?;
        Ok(true)
    }

    // ts: Engine.finishOptionalHalfFleet
    pub(super) fn finish_optional_half(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let attack = resume_text(pending, "attackOption");
        let outside = attack.ends_with(":outside");
        let mut parts = attack.split(':').skip(1);
        let (attacker_id, target_id) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
        let generation = |id: &str| self.state.instances.get(id).map(|card| card.entry_generation);
        let recorded = |key: &str| pending.resume.get(key).and_then(Value::as_i64);
        if outside
            && (generation(attacker_id) != recorded("attackerGeneration")
                || generation(target_id) != recorded("targetGeneration"))
        {
            return rejected("The outside attack entries changed.");
        }
        let half = option.strip_prefix("half:");
        if let Some(source_id) = half {
            let Some(source) = self.state.instances.get(source_id).filter(|source| {
                source.controller_seat == actor && !source.rotated && !source.neutralized
            }) else {
                return rejected("That half-damage effect is not available.");
            };
            if outside {
                let race = self.behavior(source)?.and_then(|b| {
                    b.character.as_ref()?.optional_half_damage_attacked_fleet_race.clone()
                });
                if Some(source.entry_generation) != recorded("halfSourceGeneration")
                    || !self.in_play(source)
                    || self.host_text_blanked(source)?
                    || !self.loyal_to(self.instance(target_id)?, race.as_deref())?
                {
                    return rejected("That damage protection changed.");
                }
            }
            let summary = format!("{} halves the attack damage.", self.def(source)?.name);
            self.mark_rotated(source_id)?;
            self.log("public", &summary, None)?;
        }
        let choice = AttackChoice {
            source: resume_ability(pending, "selectedSource"),
            effective: resume_ability(pending, "selectedEffective"),
            defense: None,
        };
        self.begin_attack(resume_text(pending, "attackerSeat"), attack, half.is_some(), choice, None)
    }

    // ts: the special-attack-discard step of Engine.beginAttackDamage
    /// Whether the attack's player was asked for the hand cards a special attack costs; cards
    /// already chosen are discarded instead. `option` is the attack's, `half` its forced half.
    #[expect(clippy::too_many_arguments, reason = "mirrors the TypeScript beginAttackDamage parameters")]
    pub(super) fn pay_attack_hand_cost(
        &mut self,
        actor: &str,
        option: &str,
        attacker_id: &str,
        target_id: &str,
        granted: bool,
        half: bool,
        choice: AttackChoice,
        payment: Option<&[HandPayment]>,
    ) -> EngineResult<bool> {
        let attacker = self.instance(attacker_id)?;
        let cost = self
            .special_attack_spec(attacker, granted)?
            .and_then(|spec| spec.discard_hand)
            .map_or(0.0, |cards| cards.0);
        if cost == 0.0 {
            return Ok(false);
        }
        let cost = safe_integer(cost, "special attack: discard hand")?;
        let hand = self.hand(actor)?;
        if let Some(payment) = payment {
            let unique: std::collections::HashSet<&str> =
                payment.iter().map(|(id, _, _)| id.as_str()).collect();
            if i64::try_from(unique.len()) != Ok(cost)
                || unique.len() != payment.len()
                || payment.iter().any(|(id, generation, key)| {
                    !hand.iter().any(|card| {
                        card.id == *id
                            && card.entry_generation == *generation
                            && Some(&card.secret_key) == key.as_ref()
                    })
                })
            {
                return rejected("Those attack costs changed.");
            }
            self.with_discard_batch(|engine| {
                for (id, _, _) in payment {
                    engine.remove_instance(id, ZoneName::Discard)?;
                }
                Ok(())
            })?;
            return Ok(false);
        }
        let mut options = Vec::new();
        let mut entries = Map::new();
        for card in hand {
            options.push(json!({ "id": card.id, "label": self.def(card)?.name }));
            entries.insert(
                card.id.clone(),
                json!({ "generation": card.entry_generation, "key": card.secret_key }),
            );
        }
        let mut resume = json!({
            "flow": "special-attack-discard", "actor": actor, "option": option, "forceHalfOnTarget": half,
        });
        set_abilities(
            &mut resume,
            &[
                ("selectedSource", choice.source),
                ("selectedEffective", choice.effective),
                ("returnSource", choice.defense),
            ],
        );
        for (key, value) in [
            ("attackerId", json!(attacker_id)),
            ("generation", json!(attacker.entry_generation)),
            ("targetId", json!(target_id)),
            ("targetGeneration", json!(self.instance(target_id)?.entry_generation)),
            ("turn", json!(self.state.turn)),
            ("entries", Value::Object(entries)),
        ] {
            set(&mut resume, key, value);
        }
        let partial = json!({
            "questionSourceId": attacker_id, "chooserSeat": actor, "kind": "hand-discard",
            "optional": false, "visibility": "chooser",
            "prompt": format!("Discard {cost} cards to enable this attack."),
            "publicPrompt": format!("{} is choosing attack costs.", self.name(actor)),
            "options": options, "min": cost, "max": cost,
        });
        self.ask(partial, resume)?;
        Ok(true)
    }

    pub(super) fn finish_attack_hand_cost(
        &mut self,
        actor: &str,
        option_ids: &[String],
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        if self.recorded(pending, "attackerId", "generation").is_none()
            || self.recorded(pending, "targetId", "targetGeneration").is_none()
            || pending.resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
            || resume_text(pending, "actor") != actor
        {
            return rejected("That attack entry changed.");
        }
        let entries = pending.resume.get("entries");
        let mut payment: Vec<HandPayment> = Vec::new();
        for id in option_ids {
            let entry = entries.and_then(|entries| entries.get(id));
            let Some(generation) = entry.and_then(|e| e.get("generation")).and_then(Value::as_i64) else {
                return rejected("Those attack costs changed.");
            };
            let key = entry.and_then(|e| e.get("key")).and_then(Value::as_str).map(str::to_owned);
            payment.push((id.clone(), generation, key));
        }
        let half = pending.resume.get("forceHalfOnTarget").and_then(Value::as_bool).unwrap_or(false);
        let choice = AttackChoice {
            source: resume_ability(pending, "selectedSource"),
            effective: resume_ability(pending, "selectedEffective"),
            defense: resume_ability(pending, "returnSource"),
        };
        self.begin_attack(actor, resume_text(pending, "option"), half, choice, Some(&payment))
    }
}
