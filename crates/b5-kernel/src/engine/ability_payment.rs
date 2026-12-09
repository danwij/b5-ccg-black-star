//! Rise of the Republic: an ability paid by rotating characters for a total of one ability.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal},
    participation::number,
    sponsor_costs::tension_key,
};
use crate::model::js;
use crate::model::{
    AbilityAmount, ActivatedBehavior, CardInstance, CardType, EffectOp, PendingChoice,
    PremonitionReplaysResumeStackType, ZoneName,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

/// The payment of an ability that raises the actor's own tension toward a chosen race.
pub(super) fn ability_payment(ability: &ActivatedBehavior) -> Option<&AbilityAmount> {
    use crate::model::ActivatedBehaviorTarget;
    ability.rotate_ability_cost.as_ref().filter(|_| {
        !ability.rotate && ability.allow_rotated == Some(true) && ability.once_per_turn == Some(true)
            && ability.target == ActivatedBehaviorTarget::NoneValue && ability.validate_targets == Some(true)
            && ability.pick_own_tension_race == Some(true) && ability.signed_delta.is_none()
            && ability.choice_id.is_none() && ability.influence_cost.is_none()
            && matches!(ability.ops.as_slice(), [EffectOp::Object164(_)])
    })
}

impl Engine {
    // ts: Engine.ownTensionRaces, with includeSameRaceFactions
    pub(super) fn payment_tension_races(&self, actor: &str) -> EngineResult<Vec<String>> {
        let own = &faction(&self.state, actor)?.race;
        let mut races = Vec::new();
        for seat in active_factions(&self.state).filter(|seat| seat.seat_id != actor) {
            let race = if &seat.race == own { &seat.faction_id } else { &seat.race };
            if !races.contains(race) {
                races.push(race.clone());
            }
        }
        Ok(races)
    }

    fn payment_ability(&self, card: &CardInstance, spec: &AbilityAmount) -> EngineResult<f64> {
        let definition = self.def(card)?;
        self.reader().current_ability(card, &definition, spec.ability)
    }

    // ts: Engine.abilityRotationCandidates
    fn ability_rotation_candidates(&self, actor: &str, spec: &AbilityAmount) -> EngineResult<Vec<&CardInstance>> {
        let mut cards = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                && self.def(card)?.primary_type == CardType::Character
                && !card.rotated
                && !card.neutralized
                && card.neutralized_at_turn != Some(self.state.turn)
                && !self.action_banned(card, "activate-cost")?
                && self.can_rotate_card_for_cost(card)?
                && self.payment_ability(card, spec)? > 0.0
            {
                cards.push(card);
            }
        }
        Ok(cards)
    }

    // ts: Engine.abilityPaymentAffordable
    /// The cheapest completion, over the strengths the remaining cards can reach, is affordable.
    fn ability_payment_affordable(
        &self, actor: &str, spec: &AbilityAmount, selected: &[&CardInstance], remaining: &[&CardInstance],
    ) -> EngineResult<bool> {
        let (mut paid, mut cost) = (0.0, 0.0);
        for card in selected {
            paid += self.payment_ability(card, spec)?;
            cost += self.host_rotate_influence_cost(card)?;
        }
        let goal = (spec.amount as f64 - paid).max(0.0);
        let mut prices = vec![(0.0_f64, cost)];
        for card in remaining {
            let (strength, price) = (self.payment_ability(card, spec)?, self.host_rotate_influence_cost(card)?);
            for (reached, spent) in prices.clone() {
                let next = goal.min(reached + strength);
                let total = spent + price;
                match prices.iter_mut().find(|(known, _)| known.total_cmp(&next).is_eq()) {
                    Some((_, known)) => *known = known.min(total),
                    None => prices.push((next, total)),
                }
            }
        }
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        Ok(prices.iter().any(|(reached, price)| reached.total_cmp(&goal).is_eq() && *price <= spendable))
    }

    /// The cards that can be rotated next and still leave an affordable completion.
    fn ability_payment_options(
        &self, actor: &str, spec: &AbilityAmount, selected: &[&CardInstance],
    ) -> EngineResult<Vec<&CardInstance>> {
        let unselected: Vec<&CardInstance> = self.ability_rotation_candidates(actor, spec)?.into_iter()
            .filter(|card| !selected.iter().any(|chosen| chosen.id == card.id)).collect();
        let mut options = Vec::new();
        for card in &unselected {
            let mut chosen = selected.to_vec();
            chosen.push(card);
            let others: Vec<&CardInstance> = unselected.iter().copied().filter(|other| other.id != card.id).collect();
            if self.ability_payment_affordable(actor, spec, &chosen, &others)? {
                options.push(*card);
            }
        }
        Ok(options)
    }

    // ts: Engine.activatedTargetLegal, its rotateAbilityCost and pickOwnTensionRace clauses
    pub(super) fn ability_payment_legal(&self, actor: &str, spec: &AbilityAmount) -> EngineResult<bool> {
        Ok(self.ability_payment_affordable(actor, spec, &[], &self.ability_rotation_candidates(actor, spec)?)?
            && !self.payment_tension_races(actor)?.is_empty())
    }

    // ts: Engine.abilityPaymentPreview
    pub(super) fn ability_payment_preview(
        &self, actor: &str, source: &CardInstance, selected_refs: &[String],
    ) -> EngineResult<Option<Value>> {
        let behavior = self.behavior(source)?;
        let Some(activated) = behavior.as_ref().and_then(|behavior| super::action_options::activated_of(behavior)) else {
            return Ok(None);
        };
        let Some(spec) = activated.rotate_ability_cost.as_ref() else { return Ok(None) };
        let selected: Vec<&CardInstance> = selected_refs.iter()
            .filter_map(|id| self.state.instances.get(id)).collect();
        let (mut ability, mut cost) = (0.0, 0.0);
        for card in &selected {
            ability += self.payment_ability(card, spec)?;
            cost += self.host_rotate_influence_cost(card)?;
        }
        let mut candidates = Vec::new();
        for card in self.ability_payment_options(actor, spec, &selected)? {
            candidates.push(json!({
                "cardRef": card.id, "ability": number(self.payment_ability(card, spec)?)?,
                "influenceCost": number(self.host_rotate_influence_cost(card)?)?,
            }));
        }
        let own = faction(&self.state, actor)?;
        let mut preview = json!({
            "sourceRef": source.id, "ability": spec.ability, "required": spec.amount, "selectedRefs": selected_refs,
            "selectedAbility": number(ability)?, "selectedInfluenceCost": number(cost)?,
            "availableInfluence": number(self.payment_spendable(own)?)?, "candidates": candidates,
        });
        if activated.pick_own_tension_race == Some(true)
            && let [EffectOp::Object164(op)] = activated.ops.as_slice()
            && let Some(fields) = preview.as_object_mut()
        {
            let mut changes = Vec::new();
            for to in self.payment_tension_races(actor)? {
                let same_race = self.state.factions.iter().any(|seat| seat.faction_id == to && seat.race == own.race);
                let from = if same_race { &own.faction_id } else { &own.race };
                let key = tension_key(from, &to);
                let before = self.state.tensions.get(&key).copied().unwrap_or(2) as f64;
                changes.push(json!({
                    "optionId": format!("race:{to}"), "from": from, "to": to, "before": number(before)?,
                    "after": number(self.preview_tension(&key, before + op.amount.0)?)?,
                }));
            }
            fields.insert("tensionChanges".to_owned(), Value::Array(changes));
        }
        Ok(Some(preview))
    }

    /// The source of a pending choice of this ability.
    pub(super) fn ability_payment_pending(&self, pending: &PendingChoice) -> EngineResult<bool> {
        if pending.flow() == Some("activate-ability-payment") {
            return Ok(true);
        }
        if pending.flow() != Some("activate-own-tension-race") {
            return Ok(false);
        }
        let Some(source) = pending.resume.get("instanceId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id)) else { return Ok(false) };
        Ok(self.behavior(source)?.is_some_and(|behavior| {
            super::action_options::activated_of(&behavior).is_some_and(|ability| ability_payment(ability).is_some())
        }))
    }

    // ts: the activate-own-tension-race and activate-ability-payment answers of Engine.resolveOptionNative
    pub(super) fn answer_ability_payment(
        &mut self, actor: &str, option: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let paying = pending.flow() == Some("activate-ability-payment");
        let changed = || EngineError::Rejected(
            if paying { "That ability payment entry changed." } else { "That group entry changed." }.to_owned(),
        );
        let source = pending.resume.get("instanceId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id))
            .filter(|card| pending.resume.get("generation").and_then(Value::as_i64) == Some(card.entry_generation))
            .ok_or_else(changed)?.id.clone();
        if !paying {
            return self.activate_ability_payment(actor, &source, Some(option), &[]);
        }
        let mut selected: Vec<(String, i64)> = Vec::new();
        for entry in pending.resume.get("selected").and_then(Value::as_array).into_iter().flatten() {
            let (Some(id), Some(generation)) = (
                entry.get("id").and_then(Value::as_str), entry.get("generation").and_then(Value::as_i64),
            ) else {
                return Err(EngineError::Invariant("an ability payment: a selected entry"));
            };
            selected.push((id.to_owned(), generation));
        }
        let chosen = self.state.instances.get(option).filter(|card| {
            pending.resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64)
                == Some(card.entry_generation)
        }).ok_or_else(changed)?;
        selected.push((chosen.id.clone(), chosen.entry_generation));
        let destination = pending.resume.get("destination").and_then(Value::as_str)
            .ok_or(EngineError::Invariant("an ability payment: the destination"))?;
        self.activate_ability_payment(actor, &source, Some(destination), &selected)
    }

    // ts: Engine.finishActivate, pickOwnTensionRace with rotateAbilityCost
    /// Asks for the race, then for one character at a time, and runs the ability once it is paid.
    pub(super) fn activate_ability_payment(
        &mut self, actor: &str, source: &str, destination: Option<&str>, selected: &[(String, i64)],
    ) -> EngineResult<()> {
        let card = self.instance(source)?;
        let generation = card.entry_generation;
        let behavior = self.behavior(card)?.ok_or(EngineError::Invariant("an ability payment: the behavior"))?;
        let activated = super::action_options::activated_of(&behavior)
            .ok_or(EngineError::Invariant("an ability payment: the ability"))?;
        // Only Rise of the Republic has `rotateAbilityCost`; `activate` checked its shape before the first question.
        let spec = ability_payment(activated).ok_or(EngineError::Invariant("rotateAbilityCost: another ability"))?;
        if self.host_text_blanked(card)? {
            return rejected("That ability is not available.");
        }
        if !self.activation_actor_allowed(actor, card, activated)? || !self.in_play(card) || card.neutralized
            || card.neutralized_at_turn == Some(self.state.turn)
        {
            return rejected("That card cannot use its ability.");
        }
        if !self.shared_activation_available(actor, card, activated)? {
            return rejected("Choose a legal target.");
        }
        let races = self.payment_tension_races(actor)?;
        let Some(destination) = destination else {
            let options: Vec<Value> = races.iter()
                .map(|race| json!({"id": format!("race:{race}"), "label": race})).collect();
            let choice = self.choice(json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Choose a race for your tension change.",
                "publicPrompt": format!("{} is choosing a tension destination.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }), literal(json!({
                "flow": "activate-own-tension-race", "instanceId": source, "generation": generation,
            }))?)?;
            self.prompt(choice);
            return Ok(());
        };
        if !destination.strip_prefix("race:").is_some_and(|race| races.iter().any(|known| known == race)) {
            return rejected("That tension destination is not legal.");
        }
        let candidates = self.ability_rotation_candidates(actor, spec)?;
        let mut cards: Vec<&CardInstance> = Vec::new();
        for (id, generation) in selected {
            let card = candidates.iter().copied()
                .find(|card| &card.id == id && card.entry_generation == *generation)
                .filter(|card| !cards.iter().any(|chosen| chosen.id == card.id));
            let Some(card) = card else { return rejected("That ability payment changed.") };
            cards.push(card);
        }
        let (mut total, mut cost) = (0.0, 0.0);
        for card in &cards {
            total += self.payment_ability(card, spec)?;
            cost += self.host_rotate_influence_cost(card)?;
        }
        if total < spec.amount as f64 {
            let name = literal::<String>(json!(spec.ability))?;
            let mut options = Vec::new();
            let mut entries = Map::new();
            for card in self.ability_payment_options(actor, spec, &cards)? {
                let strength = js::number_to_string(self.payment_ability(card, spec)?);
                options.push(json!({"id": card.id, "label": format!("{}: {strength} {name}", self.def(card)?.name)}));
                entries.insert(card.id.clone(), json!(card.entry_generation));
            }
            if options.is_empty() {
                return rejected("No affordable completion of this ability payment remains.");
            }
            let chosen: Vec<Value> = selected.iter()
                .map(|(id, generation)| json!({"id": id, "generation": generation})).collect();
            let prompt = format!("Choose a character to apply {name} ({}/{}).",
                js::number_to_string(total), spec.amount);
            let choice = self.choice(json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public", "prompt": prompt,
                "publicPrompt": format!("{} is choosing an ability payment.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }), literal(json!({
                "flow": "activate-ability-payment", "instanceId": source, "generation": generation,
                "destination": destination, "selected": chosen, "entries": entries,
            }))?)?;
            self.prompt(choice);
            return Ok(());
        }
        if cost > self.payment_spendable(faction(&self.state, actor)?)? {
            return rejected("The selected rotations are not affordable.");
        }
        let ops = activated.ops.clone();
        for (id, _) in selected {
            self.rotate_for_cost(id, actor)?;
            self.begin_card_action(id, "activate-cost")?;
        }
        if self.action_banned(self.instance(source)?, "activate:default")? {
            return rejected("That canceled ability cannot be repeated this turn.");
        }
        let action = self.begin_card_action(source, "activate:default")?;
        let previous = self.context.current_source_action_id.replace(action);
        let applied = self.apply_ops(actor, source, &ops, &[format!("seat:{actor}"), destination.to_owned()]);
        self.context.current_source_action_id = previous;
        applied?;
        let summary = format!("{} uses {}'s ability.", self.name(actor), self.def(self.instance(source)?)?.name);
        self.log("public", &summary, None)?;
        self.note_chance(actor, true)?;
        if self.state.pending.is_some() {
            self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)
        } else {
            self.after_action(actor, true)
        }
    }
}
