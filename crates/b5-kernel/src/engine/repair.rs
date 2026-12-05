//! Native fleet repair and the action menu's fleet and location repair previews.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal, safe_integer},
};
use crate::model::{
    CardInstance, CardType, ConflictStateStatus, EventBehavior, JsNumber, VariableInfluenceSpec, EnhancementBehaviorUnmarkedFleetServices, FactionState, MarkName,
    MedicalServiceKind, PendingChoice, PhaseName, ZoneName, js,
};
use serde_json::{Value, json};

impl Engine {
    // ts: Engine.isaRepairMaximum
    pub(super) fn isa_repair_maximum(&self, source: &CardInstance) -> EngineResult<i64> {
        let printed = self.behavior(source)?.and_then(|behavior| {
            behavior.fleet.as_ref().and_then(|fleet| fleet.isa_ambassador_repair)
        }).map_or(0.0, |amount| amount.0);
        if printed <= 0.0 || source.normal_damage <= 0 {
            return Ok(0);
        }
        let cap = self.repair_cap_remaining(source)?.unwrap_or(f64::INFINITY);
        let maximum = js::min(source.normal_damage as f64, js::min(printed, cap));
        safe_integer(maximum, "ISA repair maximum")
    }

    pub(super) fn can_isa_ambassador_repair(
        &self, actor: &str, source: &CardInstance,
    ) -> EngineResult<bool> {
        if !self.active_isa_members().iter().any(|member| member == actor)
            || !self.in_play(source)
            || self.host_text_blanked(source)?
            || self.isa_repair_maximum(source)? <= 0
            || self.fleet_repair_blocked(source)?
        {
            return Ok(false);
        }
        let seat = faction(&self.state, actor)?;
        let Some(ambassador) = self.ambassador_card(seat) else { return Ok(false); };
        Ok(self.in_play(ambassador)
            && !ambassador.rotated
            && !ambassador.neutralized
            && ambassador.neutralized_at_turn != Some(self.state.turn)
            && !self.action_banned(ambassador, "isa-repair")?
            && self.can_rotate_card_for_cost(ambassador)?
            && self.payment_spendable(seat)? >= self.host_rotate_influence_cost(ambassador)?)
    }

    pub(super) fn begin_isa_ambassador_repair(&mut self, actor: &str, source: &str) -> EngineResult<()> {
        let source = self.instance(source)?;
        if !self.can_isa_ambassador_repair(actor, source)? {
            return Err(EngineError::Rejected("That ISA repair is not legal.".to_owned()));
        }
        let ambassador = self.ambassador_card(faction(&self.state, actor)?)
            .ok_or(EngineError::Invariant("ISA repair ambassador"))?;
        let source_name = self.def(source)?.name.clone();
        let options: Vec<_> = (1..=self.isa_repair_maximum(source)?).map(|amount| {
            json!({"id":amount.to_string(),"label":format!("Remove {amount} damage")})
        }).collect();
        let resume = literal(json!({
            "flow":"isa-ambassador-repair","sourceId":source.id,"generation":source.entry_generation,
            "ambassadorId":ambassador.id,"ambassadorGeneration":ambassador.entry_generation,
        }))?;
        let choice = self.choice(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
            "prompt":format!("Choose damage to remove from {source_name}."),
            "publicPrompt":format!("{} is choosing repair damage.",self.name(actor)),
            "options":options,"min":1,"max":1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn finish_isa_ambassador_repair(
        &mut self, actor: &str, option: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let stale = || EngineError::Rejected("That ISA repair payment or target changed.".to_owned());
        let id = pending.resume.get("sourceId").and_then(Value::as_str).ok_or_else(stale)?;
        let source = self.state.instances.get(id).ok_or_else(stale)?;
        let ambassador = self.ambassador_card(faction(&self.state, actor)?).ok_or_else(stale)?;
        let amount = option.parse::<i64>().map_err(|_| stale())?;
        let generation = source.entry_generation;
        if pending.resume.get("generation").and_then(Value::as_i64) != Some(generation)
            || pending.resume.get("ambassadorId").and_then(Value::as_str) != Some(ambassador.id.as_str())
            || pending.resume.get("ambassadorGeneration").and_then(Value::as_i64)
                != Some(ambassador.entry_generation)
            || amount < 1
            || !self.can_isa_ambassador_repair(actor, source)?
            || amount > self.isa_repair_maximum(source)?
        {
            return Err(stale());
        }
        let ambassador_id = ambassador.id.clone();
        let before = source.normal_damage;
        let ops = literal::<Vec<crate::model::EffectOp>>(json!([
            {"op":"removeDamage","kind":"normal","amount":amount,"repair":true}
        ]))?;
        self.rotate_for_cost(&ambassador_id, actor)?;
        let action_id = self.begin_card_action(&ambassador_id, "isa-repair")?;
        self.apply_ops(actor, id, &ops, &[id.to_owned()])?;
        let removed = before - self.instance(id)?.normal_damage;
        let receipt = crate::model::IsaRepairRecord {
            target_id: id.to_owned(),
            target_generation: JsNumber(generation as f64),
            amount: JsNumber(removed as f64),
        };
        let action = self.state.source_actions.iter_mut().flatten()
            .find(|action| action.id == action_id)
            .ok_or(EngineError::Invariant("ISA repair action"))?;
        action.isa_repair = Some(receipt);
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.medicalLazarenn
    /// Lazarenn's ordered recipient and treatment options, including the public payer's price.
    pub(crate) fn medical_lazarenn(
        &self,
        actor: Option<&str>,
        source: Option<&CardInstance>,
    ) -> EngineResult<Vec<Value>> {
        let mut reserve = 0.0;
        let mut has_ability = false;
        if let (Some(actor), Some(source)) = (actor, source) {
            let behavior = self.behavior(source)?;
            if let Some(ability) = behavior.as_deref().and_then(|behavior| super::action_options::activated_of(behavior)) {
                has_ability = true;
                if behavior.as_deref().is_none_or(|behavior| behavior.id != "character.lazarenn") {
                    return Err(EngineError::Unsupported("medicalLazarenn: another source"));
                }
                reserve = ability.influence_cost.map_or(0.0, |cost| cost.0)
                    + if actor != source.controller_seat {
                        ability.other_player_influence_cost.map_or(0.0, |cost| cost.0)
                    } else {
                        0.0
                    }
                    + if ability.rotate {
                        self.host_rotate_influence_cost(source)?
                    } else {
                        0.0
                    };
            }
        }

        let mut options = Vec::new();
        for card in self.state.instances.values() {
            if !self.in_play(card)
                || self.def(card)?.primary_type != CardType::Character
                || card.cannot_heal_until_turn.flatten() == Some(self.state.turn)
            {
                continue;
            }
            let name = self.def(card)?.name.clone();
            let normal = (card.normal_damage as f64 - self.normal_damage_floor(card)?).max(0.0);
            let non_aligned = self.loyal_to(card, Some("Non-Aligned"))?;
            let mut treatments = Vec::new();
            if non_aligned {
                treatments.push(("severe0", "remove 0 severe damage", 0.0));
            }
            if card.normal_damage as f64 > self.normal_damage_floor(card)? {
                treatments.push(("normal", "remove all normal damage", normal));
            }
            if card.severe_damage > 0 {
                treatments.push(("severe1", "remove 1 severe damage", 1.0));
            }
            if card.severe_damage >= 2 && non_aligned {
                treatments.push(("severe2", "remove 2 severe damage", 2.0));
            }
            for (mode, label, points) in treatments {
                if has_ability && let Some(actor) = actor {
                    let per_point = self.healing_influence_cost(card, 1.0)?;
                    if per_point > 0.0 {
                        let target_seat = faction(&self.state, &card.controller_seat)?;
                        let available = self.payment_spendable(target_seat)?
                            - if actor == card.controller_seat { reserve } else { 0.0 };
                        if points > (available / per_point).floor().max(0.0) {
                            continue;
                        }
                    }
                }
                options.push(json!({
                    "id": format!("{}|{}", card.id, mode),
                    "label": format!("{name}: {label}"),
                }));
            }
        }
        Ok(options)
    }

    // ts: Engine.medicalDonors
    /// Return the actor's ordered discard characters that left play and whose identity is absent
    /// from play. Reconciliation is observable state, just as it is in the TypeScript query.
    pub(crate) fn medical_donors(&mut self, actor: &str) -> EngineResult<Vec<CardInstance>> {
        self.reconcile_discard_ledger()?;

        let pile = self
            .state
            .discard_order
            .as_ref()
            .and_then(|order| order.get(actor))
            .cloned()
            .unwrap_or_default();
        if pile
            .iter()
            .enumerate()
            .any(|(index, id)| pile.iter().take(index).any(|earlier| earlier == id))
        {
            return Err(EngineError::Rejected(
                "Duplicate discard-order entry.".to_owned(),
            ));
        }

        let actual: Vec<&String> = self
            .state
            .instances
            .values()
            .filter(|card| card.zone == ZoneName::Discard && card.owner_seat == actor)
            .map(|card| &card.id)
            .collect();
        for id in &pile {
            if !self.state.instances.get(id).is_some_and(|card| {
                card.zone == ZoneName::Discard && card.owner_seat == actor
            }) {
                return Err(EngineError::Rejected(
                    "Discard order does not match the current owner and zone.".to_owned(),
                ));
            }
        }
        let unknown = self
            .state
            .discard_unknown
            .as_ref()
            .and_then(|entries| entries.get(actor))
            .cloned()
            .unwrap_or_default();
        if unknown
            .iter()
            .enumerate()
            .any(|(index, id)| unknown.iter().take(index).any(|earlier| earlier == id))
            || unknown.iter().any(|id| {
                pile.contains(id)
                    || !self.state.instances.get(id).is_some_and(|card| {
                        card.zone == ZoneName::Discard && card.owner_seat == actor
                    })
            })
        {
            return Err(EngineError::Rejected(
                "Invalid legacy discard tail.".to_owned(),
            ));
        }
        if !unknown.is_empty()
            || actual.len() != pile.len() + unknown.len()
            || actual
                .iter()
                .any(|id| !pile.contains(id) && !unknown.contains(id))
        {
            return Err(EngineError::Rejected(
                "Discard history is unavailable; do not infer order from instance enumeration."
                    .to_owned(),
            ));
        }

        let mut donors = Vec::new();
        for id in pile {
            let Some(card) = self.state.instances.get(&id) else {
                continue;
            };
            if card.discarded_from_play != Some(true) {
                continue;
            }
            let definition = self.def(card)?;
            if definition.primary_type != CardType::Character {
                continue;
            }
            let identity_key = definition.identity_key.clone();
            let mut identity_in_play = false;
            for live in self.state.instances.values() {
                if self.in_play(live) && self.def(live)?.identity_key == identity_key {
                    identity_in_play = true;
                    break;
                }
            }
            if !identity_in_play {
                donors.push(card.clone());
            }
        }
        Ok(donors)
    }

    // ts: Engine.medicalTokens and the repair cap on an individual recipient.
    fn fleet_support_repair_capacity(&self, actor: &str, fleet: &CardInstance) -> EngineResult<i64> {
        if fleet.controller_seat != actor || !self.in_play(fleet) || fleet.normal_damage <= 0
            || self.def(fleet)?.primary_type != CardType::Fleet || self.fleet_repair_blocked(fleet)?
        {
            return Ok(0);
        }
        let cap = self.repair_cap_remaining(fleet)?.unwrap_or(fleet.normal_damage as f64);
        safe_integer(js::min(cap, fleet.normal_damage as f64), "medical repair capacity")
    }

    // ts: Engine.medicalCharacters
    fn medical_characters(&self) -> EngineResult<Vec<&CardInstance>> {
        let mut cards = Vec::new();
        for card in self.state.instances.values() {
            if self.in_play(card) && self.def(card)?.primary_type == CardType::Character {
                cards.push(card);
            }
        }
        Ok(cards)
    }

    // ts: Engine.medicalHosts
    fn medical_hosts(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        Ok(self
            .medical_characters()?
            .into_iter()
            .filter(|card| {
                card.controller_seat == actor
                    && card.zone == ZoneName::InnerCircle
                    && !card.rotated
                    && !card.neutralized
                    && !self.state.factions.iter().any(|seat| {
                        seat.ambassador_instance_id.as_deref() == Some(card.id.as_str())
                    })
            })
            .collect())
    }

    // ts: Engine.medicalPakmara, with Engine.medicalHealingAffordable
    fn medical_pakmara(&self, actor: &str, source: &CardInstance) -> EngineResult<Vec<&CardInstance>> {
        let behavior = self.behavior(source)?;
        let ability = behavior.as_deref().and_then(|b| super::action_options::activated_of(b));
        let reserve = match ability {
            Some(ability) => {
                ability.influence_cost.map_or(0.0, |cost| cost.0)
                    + if ability.rotate { self.host_rotate_influence_cost(source)? } else { 0.0 }
            }
            None => 0.0,
        };
        let mut cards = Vec::new();
        for card in self.medical_characters()? {
            if card.cannot_heal_until_turn.flatten() == Some(self.state.turn)
                || !self.is_species_member(card, "Pak'ma'ra")?
            {
                continue;
            }
            let points = (card.normal_damage as f64 - self.normal_damage_floor(card)?).max(0.0)
                + card.severe_damage as f64;
            let per_point = self.healing_influence_cost(card, 1.0)?;
            if ability.is_some() && per_point > 0.0 {
                let available = self.payment_spendable(faction(&self.state, &card.controller_seat)?)?
                    - if actor == card.controller_seat { reserve } else { 0.0 };
                if points > (available / per_point).floor().max(0.0) {
                    continue;
                }
            }
            cards.push(card);
        }
        Ok(cards)
    }

    /// `medicalDonors` without reconciling the ledger, for legality.
    fn has_medical_donor(&self, actor: &str) -> EngineResult<bool> {
        let pile = self.state.discard_order.as_ref().and_then(|order| order.get(actor));
        'donor: for id in pile.into_iter().flatten() {
            let Some(card) = self.state.instances.get(id) else {
                continue;
            };
            if card.zone != ZoneName::Discard || card.discarded_from_play != Some(true) {
                continue;
            }
            let definition = self.def(card)?;
            if definition.primary_type != CardType::Character {
                continue;
            }
            for live in self.state.instances.values() {
                if self.in_play(live) && self.def(live)?.identity_key == definition.identity_key {
                    continue 'donor;
                }
            }
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.medicalTokens, as each holder with the tokens it can give
    fn medical_tokens(
        &self,
        actor: &str,
        kind: MedicalServiceKind,
        target: Option<&str>,
    ) -> EngineResult<Vec<(&CardInstance, i64)>> {
        let mut holders = Vec::new();
        for card in self.state.instances.values() {
            let count = if kind == MedicalServiceKind::Repair {
                self.fleet_support_repair_capacity(actor, card)?
            } else if self.in_play(card)
                && target != Some(card.id.as_str())
                && card.severe_damage > 0
                && !self.fleet_damage_removal_blocked(card)?
            {
                card.severe_damage
            } else {
                0
            };
            if count > 0 {
                holders.push((card, count));
            }
        }
        Ok(holders)
    }

    // ts: Engine.medicalServiceAvailable
    pub(super) fn medical_service_available(
        &self,
        actor: &str,
        source: &CardInstance,
        kind: MedicalServiceKind,
    ) -> EngineResult<bool> {
        Ok(match kind {
            MedicalServiceKind::Repair => true,
            MedicalServiceKind::Artifact => !self.medical_hosts(actor)?.is_empty(),
            MedicalServiceKind::Lazarenn => {
                !self.medical_lazarenn(Some(actor), Some(source))?.is_empty()
            }
            MedicalServiceKind::Nhuk => {
                self.has_medical_donor(actor)? && !self.medical_pakmara(actor, source)?.is_empty()
            }
        })
    }

    /// The ids the pending plan's recipient may be: Lazarenn's include the treatment.
    fn medical_recipients(
        &self,
        actor: &str,
        source: &CardInstance,
        kind: MedicalServiceKind,
    ) -> EngineResult<Vec<(String, String)>> {
        if kind == MedicalServiceKind::Lazarenn {
            return Ok(self
                .medical_lazarenn(Some(actor), Some(source))?
                .iter()
                .filter_map(|option| {
                    Some((option.get("id")?.as_str()?.to_owned(), option.get("label")?.as_str()?.to_owned()))
                })
                .collect());
        }
        let cards = if kind == MedicalServiceKind::Artifact {
            self.medical_hosts(actor)?
        } else {
            self.medical_pakmara(actor, source)?
        };
        cards
            .into_iter()
            .map(|card| Ok((card.id.clone(), self.def(card)?.name.clone())))
            .collect()
    }

    // ts: Engine.prepareMedicalService; true once the plan needs no further answer
    pub(super) fn prepare_medical_service(
        &mut self,
        actor: &str,
        source: &str,
        kind: MedicalServiceKind,
    ) -> EngineResult<bool> {
        let card = self.instance(source)?;
        let generation = card.entry_generation;
        let plan = card.medical_selection.as_deref().cloned().unwrap_or(
            crate::model::CardInstanceMedicalSelection {
                generation, target: None, donor: None, mode: None, tokens: None,
            },
        );
        if plan.generation != generation {
            return Err(EngineError::Rejected("That medical source entry changed.".to_owned()));
        }
        let donors = if kind == MedicalServiceKind::Nhuk { self.medical_donors(actor)? } else { Vec::new() };
        let card = self.instance(source)?;
        let mut options = Vec::new();
        let mut entries = serde_json::Map::new();
        let stage;
        let (mut minimum, mut maximum) = (1, 1);
        if kind != MedicalServiceKind::Repair && plan.target.is_none() {
            stage = "target";
            for (id, label) in self.medical_recipients(actor, card, kind)? {
                let instance = id.split_once('|').map_or(id.as_str(), |(instance, _)| instance);
                entries.insert(instance.to_owned(), json!(self.instance(instance)?.entry_generation));
                options.push(json!({"id":id,"label":label}));
            }
        } else {
            if let Some(chosen) = &plan.target {
                let wanted = match &plan.mode {
                    Some(mode) => format!(
                        "{}|{}",
                        chosen.id,
                        super::monitored_contracts::wire(mode)?
                    ),
                    None => chosen.id.clone(),
                };
                if self.instance(&chosen.id)?.entry_generation != chosen.generation
                    || !self.medical_recipients(actor, card, kind)?.iter().any(|(id, _)| *id == wanted)
                {
                    return Err(EngineError::Rejected("That medical recipient changed.".to_owned()));
                }
            }
            if kind == MedicalServiceKind::Nhuk && plan.donor.is_none() {
                stage = "donor";
                for donor in &donors {
                    entries.insert(donor.id.clone(), json!(donor.entry_generation));
                    options.push(json!({"id":donor.id,"label":self.def(donor)?.name}));
                }
            } else {
                if let Some(chosen) = &plan.donor
                    && !donors.iter().any(|donor| {
                        donor.id == chosen.id && donor.entry_generation == chosen.generation
                    })
                    && kind == MedicalServiceKind::Nhuk
                {
                    return Err(EngineError::Rejected("That discarded character changed.".to_owned()));
                }
                if !matches!(kind, MedicalServiceKind::Repair | MedicalServiceKind::Artifact) {
                    self.instance_mut(source)?.medical_selection = Some(Box::new(plan));
                    return Ok(true);
                }
                let target = plan.target.as_ref().map(|target| target.id.as_str());
                let holders = self.medical_tokens(actor, kind, target)?;
                let limit = if kind == MedicalServiceKind::Repair {
                    4
                } else {
                    holders.iter().map(|(_, count)| count).sum()
                };
                if let Some(tokens) = &plan.tokens {
                    let changed = tokens.iter().map(|token| token.count.0).sum::<f64>() > limit as f64
                        || tokens.iter().any(|token| {
                            token.count.0.fract() != 0.0
                                || token.count.0 < 1.0
                                || !holders.iter().any(|(holder, count)| {
                                    holder.id == token.id
                                        && holder.entry_generation as f64 == token.generation.0
                                        && *count as f64 >= token.count.0
                                })
                        });
                    if changed {
                        return Err(EngineError::Rejected("Those damage tokens changed.".to_owned()));
                    }
                    self.instance_mut(source)?.medical_selection = Some(Box::new(plan));
                    return Ok(true);
                }
                stage = "tokens";
                let damage = if kind == MedicalServiceKind::Repair { "normal" } else { "severe" };
                for (holder, count) in holders {
                    let name = self.def(holder)?.name.clone();
                    entries.insert(holder.id.clone(), json!(holder.entry_generation));
                    options.extend((1..=count).map(|token| json!({
                        "id":format!("{}#{token}", holder.id),
                        "label":format!("{name}: {damage} damage {token}"),
                    })));
                }
                minimum = 0;
                maximum = options.len().min(usize::try_from(limit).unwrap_or(0));
            }
        }
        let prompt = match stage {
            "tokens" => "Choose the damage tokens to move or repair, or choose none.",
            "donor" => "Remove a character discarded from play to pay for healing.",
            _ => "Choose a medical recipient and treatment.",
        };
        let choice = self.choice(json!({
            "chooserSeat":actor,"kind":"list","optional":minimum == 0,"visibility":"public",
            "prompt":prompt,
            "publicPrompt":format!("{} is choosing a medical service.", self.name(actor)),
            "options":options,"min":minimum,"max":maximum,
        }),literal(json!({
            "flow":"medical-service","sourceId":source,"generation":generation,
            "kind":kind,"stage":stage,"plan":plan,"entries":entries,
        }))?)?;
        self.prompt(choice);
        Ok(false)
    }

    // ts: Engine.finishMedicalService
    pub(super) fn finish_medical_service(
        &mut self, actor: &str, pending: &PendingChoice, choices: &[String],
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That medical source changed.".to_owned());
        let resume = |key: &str| pending.resume.get(key);
        let source = resume("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let card = self.instance(source)?;
        if resume("generation").and_then(Value::as_i64) != Some(card.entry_generation) {
            return Err(changed());
        }
        let behavior = self.behavior(card)?;
        let ability = behavior
            .as_deref()
            .and_then(|behavior| super::action_options::activated_of(behavior))
            .filter(|ability| {
                ability.medical_service.and_then(|kind| serde_json::to_value(kind).ok()).as_ref()
                    == resume("kind")
            })
            .cloned()
            .ok_or_else(changed)?;
        let mut plan = resume("plan").cloned().ok_or(EngineError::Invariant("medical-service: plan"))?;
        let entry = |id: &str| resume("entries").and_then(|entries| entries.get(id)).cloned();
        let first = || choices.first().ok_or_else(changed);
        let (key, value) = match resume("stage").and_then(Value::as_str) {
            Some("target") => {
                let (id, mode) = match first()?.split_once('|') {
                    Some((id, mode)) => (id, Some(mode)),
                    None => (first()?.as_str(), None),
                };
                if let (Some(mode), Some(fields)) = (mode, plan.as_object_mut()) {
                    fields.insert("mode".to_owned(), json!(mode));
                }
                ("target", json!({"id":id,"generation":entry(id)}))
            }
            Some("donor") => ("donor", json!({"id":first()?,"generation":entry(first()?)})),
            _ => {
                let mut counts: Vec<(&str, i64)> = Vec::new();
                for choice in choices {
                    let id = choice.rsplit_once('#').map_or(choice.as_str(), |(id, _)| id);
                    match counts.iter_mut().find(|(seen, _)| *seen == id) {
                        Some((_, count)) => *count += 1,
                        None => counts.push((id, 1)),
                    }
                }
                ("tokens", counts.iter().map(|(id, count)| {
                    json!({"id":id,"generation":entry(id),"count":count})
                }).collect::<Value>())
            }
        };
        if let Some(fields) = plan.as_object_mut() {
            fields.insert(key.to_owned(), value);
        }
        let plan = Box::new(literal(plan)?);
        let previous = self.instance_mut(source)?.medical_selection.replace(plan);
        let result = self.finish_activate(actor, source, None, &ability, None);
        if result.is_err()
            && let Some(source) = self.state.instances.get_mut(source)
        {
            source.medical_selection = previous;
        }
        result
    }

    // ts: Engine.applyMedicalService
    pub(super) fn apply_medical_service(
        &mut self,
        actor: &str,
        source: &str,
        kind: MedicalServiceKind,
    ) -> EngineResult<()> {
        let plan = self.instance_mut(source)?.medical_selection.take()
            .ok_or(EngineError::Invariant("a medical selection"))?;
        let tokens = plan.tokens.unwrap_or_default();
        if kind == MedicalServiceKind::Repair {
            for token in tokens {
                let op = literal(json!({
                    "op":"removeDamage","kind":"normal","amount":token.count,"repair":true,
                }))?;
                self.apply_ops(actor, source, &[op], &[token.id])?;
            }
            return Ok(());
        }
        let target = plan.target.ok_or(EngineError::Invariant("a medical recipient"))?;
        let whole_damage = |kind: &str| literal(json!({
            "op":"removeDamage","kind":kind,"amount":9_007_199_254_740_991_i64,
        }));
        match kind {
            MedicalServiceKind::Artifact => {
                self.set_direct_neutralization(actor, source, &target.id, true)?;
                let card = self.instance(&target.id)?;
                if !self.in_play(card) || card.entry_generation != target.generation {
                    return Ok(());
                }
                for token in tokens {
                    let op = literal(json!({
                        "op":"removeDamage","kind":"severe","amount":token.count,"withoutHealing":true,
                    }))?;
                    self.apply_ops(actor, source, &[op], std::slice::from_ref(&token.id))?;
                    let amount = safe_integer(token.count.0, "medical damage tokens")?;
                    let turn = self.state.turn;
                    let card = self.instance_mut(&target.id)?;
                    card.severe_damage += amount;
                    card.last_damage_turn = Some(turn);
                    let seat = card.controller_seat.clone();
                    self.record_benefit(json!({
                        "kind":"damage","severeDamage":true,"seatId":seat,"amount":amount,
                        "targetInstanceId":target.id,"targetEntryGeneration":target.generation,
                    }))?;
                }
            }
            MedicalServiceKind::Lazarenn => {
                let mode = plan.mode.map(|mode| super::monitored_contracts::wire(&mode)).transpose()?;
                let op = match mode.as_deref() {
                    Some("normal") => whole_damage("normal")?,
                    mode => literal(json!({"op":"removeDamage","kind":"severe","amount":match mode {
                        Some("severe2") => 2,
                        Some("severe0") => 0,
                        _ => 1,
                    }}))?,
                };
                self.apply_ops(actor, source, &[op], &[target.id])?;
            }
            MedicalServiceKind::Nhuk | MedicalServiceKind::Repair => {
                let donor = plan.donor.ok_or(EngineError::Invariant("a medical donor"))?;
                self.remove_instance(&donor.id, ZoneName::Removed)?;
                let ops = [whole_damage("normal")?, whole_damage("severe")?];
                self.apply_ops(actor, source, &ops, std::slice::from_ref(&target.id))?;
                self.set_direct_neutralization(actor, source, &target.id, false)?;
                self.check_neutralization(&target.id)?;
            }
        }
        Ok(())
    }

    // ts: Engine.fleetDamageRemovalBlocked
    pub(super) fn fleet_damage_removal_blocked(&self, card: &CardInstance) -> EngineResult<bool> {
        Ok(self.in_play(card)
            && self.behavior(card)?.is_some_and(|b| {
                b.fleet.as_ref().and_then(|f| f.damage_removal_blocked) == Some(true)
            })
            && !self.host_text_blanked(card)?)
    }

    // ts: Engine.fleetRepairBlocked
    pub(crate) fn fleet_repair_blocked(&self, card: &CardInstance) -> EngineResult<bool> {
        if self.fleet_damage_removal_blocked(card)? {
            return Ok(true);
        }
        if self.def(card)?.primary_type != CardType::Fleet {
            return Ok(false);
        }
        for source in self.state.instances.values() {
            if self.in_play(source)
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .is_some_and(|e| e.block_fleet_repair.is_some())
                })
                && !self.host_text_blanked(source)?
                && self
                    .faction_enhancement_targets(source)?
                    .contains(&card.controller_seat)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.hostRepairMaxPerTurn
    pub(super) fn host_repair_max_per_turn(&self, card: &CardInstance) -> EngineResult<f64> {
        let mut cap = 0.0;
        for attached in self.state.instances.values() {
            if attached.attached_to.as_deref() != Some(card.id.as_str())
                || attached.neutralized
                || !matches!(attached.zone, ZoneName::Support | ZoneName::InnerCircle)
            {
                continue;
            }
            let amount = self
                .behavior(attached)?
                .and_then(|b| b.aftermath.as_ref()?.host_repair_max_per_turn)
                .map_or(0.0, |amount| amount.0);
            if amount > 0.0 {
                cap = if cap == 0.0 {
                    amount
                } else {
                    js::min(cap, amount)
                };
            }
        }
        Ok(cap)
    }

    /// The normal damage left under the card's repair cap this turn, if it has one.
    fn repair_cap_remaining(&self, card: &CardInstance) -> EngineResult<Option<f64>> {
        let cap = self.host_repair_max_per_turn(card)?;
        let removed = card.normal_damage_removed_this_turn.unwrap_or(0) as f64;
        Ok((cap > 0.0).then(|| js::max(0.0, cap - removed)))
    }

    // ts: Engine.repairAmountOptions, the maximum
    fn repair_maximum(&self, card: &CardInstance) -> EngineResult<f64> {
        let damage = card.normal_damage as f64;
        Ok(self
            .repair_cap_remaining(card)?
            .map_or(damage, |remaining| js::min(remaining, damage)))
    }

    // ts: Engine.variableMax and variableEventDiscount, for event repair.
    pub(super) fn event_repair_amounts(
        &self,
        actor: &str,
        target: &CardInstance,
        per_point: f64,
    ) -> EngineResult<(i64, i64, f64)> {
        let seat = faction(&self.state, actor)?;
        let mut discount = if seat.gathering_discount_until_turn == Some(self.state.turn) {
            4.0
        } else {
            0.0
        };
        if target.controller_seat == actor && self.in_play(target) && !self.host_text_blanked(target)? {
            discount += self.behavior(target)?
                .and_then(|behavior| behavior.character.as_ref()?.own_event_on_self_discount)
                .map_or(0.0, |amount| amount.0);
        }
        let step = safe_integer(per_point, "a repair payment denomination")?;
        if step <= 0 {
            return Err(EngineError::Unsupported("event repair: an invalid payment denomination"));
        }
        let spendable = self.payment_development_spendable(seat, &self.final_payment_hooks(), None)?;
        let maximum = js::min(spendable.floor() + discount, self.repair_maximum(target)? * per_point);
        let count = safe_integer((maximum / per_point).floor(), "a repair payment count")?;
        Ok((step, count, discount))
    }

    // ts: Engine.eventRecoveryChoices, without live conflict deltas.
    pub(super) fn emergency_repair_quotes(
        &self,
        actor: &str,
        source: &CardInstance,
        event: &EventBehavior,
        target_id: Option<&str>,
    ) -> EngineResult<Option<Vec<Value>>> {
        let Some(VariableInfluenceSpec::Repair(spec)) = event.variable_influence.as_ref() else {
            return Ok(None);
        };
        if source.controller_seat != actor || source.zone != ZoneName::Hand || !event.ops.is_empty() {
            return Ok(None);
        }
        let written = serde_json::to_value(event)
            .map_err(|error| EngineError::Unrepresentable(format!("event repair behavior: {error}")))?;
        if !written.as_object().is_some_and(|fields| fields.keys().all(|key| {
            matches!(key.as_str(), "influenceCost" | "target" | "recordEffects" | "variableInfluence" | "ops")
        })) {
            return Ok(None);
        }
        let spendable = self.actor_spendable(actor)?;
        let mut quotes = Vec::new();
        for target in self.ordinary_event_targets(actor, source, event)? {
            if target.face_down || target_id.is_some_and(|id| id != target.id) {
                continue;
            }
            let (step, count, discount) = self.event_repair_amounts(actor, target, spec.per_point.0)?;
            let maximum = if self.fleet_damage_removal_blocked(target)? {
                0.0
            } else {
                js::min(self.repair_maximum(target)?, js::max(0.0, target.normal_damage as f64 - self.normal_damage_floor(target)?))
            };
            for index in 0..=count {
                let payment = index.checked_mul(step)
                    .ok_or(EngineError::Unsupported("event repair: payment overflow"))?;
                let cost = js::max(0.0, payment as f64 - discount);
                if cost > spendable {
                    continue;
                }
                let removed = js::min(index as f64, maximum);
                if removed > 0.0 && self.state.conflicts.iter().any(|conflict| {
                    !conflict.face_down && !conflict.multi_side
                        && conflict.status == ConflictStateStatus::Initiated
                }) {
                    return Err(EngineError::Unsupported("eventRecoveryChoices: live conflict deltas"));
                }
                quotes.push(json!({
                    "sourceRef": source.id, "targetRef": target.id,
                    "rotatesSource": false, "consumesSource": true, "paymentAmount": payment,
                    "survivalThreatsAvoided": 0, "conflictGains": [],
                    "normalRemoved": JsNumber(removed), "severeRemoved": 0,
                    "unneutralizes": false, "influenceCost": JsNumber(cost),
                }));
            }
        }
        Ok((!quotes.is_empty()).then_some(quotes))
    }

    // ts: Engine.unmarkedFleetServices
    fn unmarked_fleet_services(
        &self,
        actor: &str,
    ) -> EngineResult<Vec<EnhancementBehaviorUnmarkedFleetServices>> {
        let seat = faction(&self.state, actor)?;
        if self.faction_mark_total(seat, MarkName::Shadow)? != 0.0
            || self.faction_mark_total(seat, MarkName::Vorlon)? != 0.0
        {
            return Ok(Vec::new());
        }
        let mut result = Vec::new();
        for source in self.state.instances.values() {
            if !self.in_play(source) || source.face_down || self.host_text_blanked(source)? {
                continue;
            }
            if let Some(spec) = self
                .behavior(source)?
                .and_then(|b| b.enhancement.as_ref()?.unmarked_fleet_services.clone())
            {
                result.push(spec);
            }
        }
        Ok(result)
    }

    // ts: Engine.repairInfluenceCost
    pub(super) fn repair_influence_cost(
        &self,
        card: &CardInstance,
        amount: f64,
    ) -> EngineResult<f64> {
        if self
            .active_host_enhancements(card)?
            .iter()
            .any(|effect| effect.host_repairs_without_influence == Some(true))
        {
            return Ok(0.0);
        }
        let mut per_influence = 1.0;
        if self.def(card)?.primary_type == CardType::Fleet {
            for spec in self.unmarked_fleet_services(&card.controller_seat)? {
                per_influence = js::max(per_influence, spec.repair_per_influence.0);
            }
        }
        Ok((amount / per_influence).ceil())
    }

    /// The influence a repair of this card is paid from.
    fn repair_spendable(&self, seat: &FactionState, card: &CardInstance) -> EngineResult<f64> {
        if self.def(card)?.primary_type == CardType::Fleet {
            self.payment_development_spendable(seat, &self.final_payment_hooks(), None)
        } else {
            self.payment_spendable(seat)
        }
    }

    // ts: Engine.canRepair
    pub(crate) fn can_repair(
        &self,
        seat: &FactionState,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        // TypeScript asks about blocked repairs and the rotation first; both are pure, so the
        // card's own necessary conditions may be tested before them.
        let kind = self.def(card)?.primary_type;
        if (kind != CardType::Fleet && kind != CardType::Location)
            || card.neutralized
            || card.rotated
            || card.normal_damage <= 0
        {
            return Ok(false);
        }
        if self.fleet_repair_blocked(card)?
            || !self.can_rotate_card_to_repair(card, &seat.seat_id)?
        {
            return Ok(false);
        }
        Ok(self.repair_maximum(card)? > 0.0
            && self.repair_spendable(seat, card)? >= self.repair_influence_cost(card, 1.0)?)
    }

    // ts: Engine.repairRecoveryPreview
    fn repair_recovery_preview(&self, card: &CardInstance, amount: f64) -> EngineResult<Value> {
        let cost = self.repair_influence_cost(card, amount)?;
        Ok(json!({
            "sourceRef": card.id,
            "targetRef": card.id,
            "normalRemoved": safe_integer(amount, "a recovery preview")?,
            "severeRemoved": 0,
            "unneutralizes": false,
            "influenceCost": safe_integer(cost, "a recovery preview")?,
        }))
    }

    // ts: Engine.repairAmountOptions
    fn repair_amount_options(&self, card: &CardInstance) -> EngineResult<(i64, Vec<i64>)> {
        let maximum = safe_integer(self.repair_maximum(card)?, "a repair amount")?;
        let controller = faction(&self.state, &card.controller_seat)?;
        let mut affordable = Vec::new();
        for amount in 1..=maximum {
            if self.repair_spendable(controller, card)?
                >= self.repair_influence_cost(card, amount as f64)?
            {
                affordable.push(amount);
            }
        }
        Ok((maximum, affordable))
    }

    fn repair_prompts_for_amount(
        &self,
        card: &CardInstance,
        maximum: i64,
        affordable: &[i64],
    ) -> EngineResult<bool> {
        Ok(maximum > 1
            && (self.repair_influence_cost(card, maximum as f64)? == 0.0
                || !self.unmarked_fleet_services(&card.controller_seat)?.is_empty()
                || !affordable.contains(&maximum)))
    }

    // ts: Engine.repairRecoveryChoices
    pub(crate) fn repair_recovery_choices(&self, card: &CardInstance) -> EngineResult<Vec<Value>> {
        let (maximum, affordable) = self.repair_amount_options(card)?;
        let amounts = if self.repair_prompts_for_amount(card, maximum, &affordable)? {
            affordable
        } else {
            vec![maximum]
        };
        amounts
            .into_iter()
            .map(|amount| self.repair_recovery_preview(card, amount as f64))
            .collect()
    }

    pub(super) fn begin_fleet_repair(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        self.repair_fleet(actor, id, None)
    }

    pub(super) fn finish_fleet_repair_amount(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let id = pending.resume.get("instanceId").and_then(Value::as_str);
        let generation = pending.resume.get("generation").and_then(Value::as_i64);
        let card = id
            .and_then(|id| self.state.instances.get(id))
            .filter(|card| {
                Some(card.entry_generation) == generation && card.controller_seat == actor
            })
            .ok_or_else(|| EngineError::Rejected("That repair target has changed.".to_owned()))?;
        let id = card.id.clone();
        let amount = option.parse().map_err(|_| {
            EngineError::Rejected("That repair amount is not legal.".to_owned())
        })?;
        self.repair_fleet(actor, &id, Some(amount))
    }

    // ts: Engine.repair, with a fleet in the Action round
    fn repair_fleet(&mut self, actor: &str, id: &str, chosen: Option<i64>) -> EngineResult<()> {
        let card = self.state.instances.get(id)
            .ok_or_else(|| EngineError::Rejected("That repair is not legal.".to_owned()))?;
        if self.state.phase != PhaseName::Action || self.def(card)?.primary_type != CardType::Fleet {
            return Err(EngineError::Unsupported("repair: outside native fleet repair"));
        }
        if card.controller_seat != actor
            || !self.in_play(card)
            || !self.can_repair(faction(&self.state, actor)?, card)?
        {
            return Err(EngineError::Rejected("That repair is not legal.".to_owned()));
        }
        let (maximum, affordable) = self.repair_amount_options(card)?;
        if chosen.is_none() && self.repair_prompts_for_amount(card, maximum, &affordable)? {
            let name = &self.def(card)?.name;
            let mut options = Vec::new();
            for amount in affordable {
                let preview = self.repair_recovery_preview(card, amount as f64)?;
                let cost = self.repair_influence_cost(card, amount as f64)?;
                options.push(json!({
                    "id": amount.to_string(),
                    "label": format!("Repair {amount} normal damage ({cost} influence)"),
                    "recoveryChoices": [preview],
                }));
            }
            let generation = card.entry_generation;
            let choice = self.choice(
                json!({
                    "chooserSeat": actor, "kind": "amount", "optional": false,
                    "visibility": "public",
                    "prompt": format!("How much normal damage should {name} repair?"),
                    "publicPrompt": format!("{name} is choosing a repair amount."),
                    "options": options, "min": 1, "max": 1,
                }),
                literal(json!({"flow": "repair-amount", "instanceId": id, "generation": generation}))?,
            )?;
            self.prompt(choice);
            return Ok(());
        }
        let amount = chosen.unwrap_or(maximum);
        if amount <= 0 || amount > maximum {
            return Err(EngineError::Rejected("That repair amount is not legal.".to_owned()));
        }
        let cost = self.repair_influence_cost(card, amount as f64)?;
        if let Some(error) = self.pay_development_influence(actor, cost)? {
            return Err(EngineError::Rejected(error));
        }
        self.mark_rotated_for_cost(id)?;
        self.begin_card_action(id, "repair")?;
        let card = self.instance_mut(id)?;
        card.normal_damage -= amount;
        card.normal_damage_removed_this_turn =
            Some(card.normal_damage_removed_this_turn.unwrap_or(0) + amount);
        self.discard_aftermaths_on_fully_repaired_fleet(id)?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.applyApplicableOps, removeNormalDamage.
    pub(super) fn remove_normal_damage_for_repair(
        &mut self,
        id: &str,
        amount: f64,
    ) -> EngineResult<()> {
        let target = self.instance(id)?;
        let remaining = self.repair_cap_remaining(target)?.unwrap_or(amount);
        let available = js::max(0.0, target.normal_damage as f64 - self.normal_damage_floor(target)?);
        let removed = safe_integer(js::min(amount, js::min(remaining, available)), "removeNormalDamage")?;
        let target = self.instance_mut(id)?;
        target.normal_damage -= removed;
        target.normal_damage_removed_this_turn =
            Some(target.normal_damage_removed_this_turn.unwrap_or(0) + removed);
        self.discard_aftermaths_on_fully_repaired_fleet(id)
    }

    // ts: Engine.discardAftermathsOnHostFullyRepaired
    pub(super) fn discard_aftermaths_on_fully_repaired_fleet(&mut self, host_id: &str) -> EngineResult<()> {
        let host = self.instance(host_id)?;
        if host.normal_damage + host.severe_damage > 0 {
            return Ok(());
        }
        self.with_discard_batch(|engine| {
            let ids: Vec<_> = engine.state.instances.keys().cloned().collect();
            for id in ids {
                let attached = engine.instance(&id)?;
                if attached.attached_to.as_deref() != Some(host_id)
                    || attached.neutralized
                    || !matches!(attached.zone, ZoneName::InnerCircle | ZoneName::Support)
                    || !engine.behavior(attached)?.is_some_and(|behavior| {
                        behavior.aftermath.as_ref()
                            .is_some_and(|after| after.discard_when_host_fully_repaired == Some(true))
                    })
                {
                    continue;
                }
                engine.remove_instance(&id, ZoneName::Discard)?;
                engine.instance_mut(&id)?.face_down = false;
                let aftermath = &engine.def(engine.instance(&id)?)?.name;
                let fleet = &engine.def(engine.instance(host_id)?)?.name;
                engine.log("public", &format!("{aftermath} is discarded ({fleet} fully repaired)."), None)?;
            }
            Ok(())
        })
    }

    // ts: Engine.freeRepairSources
    pub(crate) fn free_repair_sources(
        &self,
        actor: &str,
        target: &CardInstance,
    ) -> EngineResult<Vec<&CardInstance>> {
        let turn = self.state.turn;
        if target.controller_seat != actor
            || !self.in_play(target)
            || self.def(target)?.primary_type != CardType::Fleet
            || target.rotated
            || target.neutralized
            || target.neutralized_at_turn == Some(turn)
            || target.normal_damage <= 0
            || !self.loyal_to(target, Some("Drakh"))?
            || self.fleet_repair_blocked(target)?
            || !self.can_rotate_card_for_cost(target)?
        {
            return Ok(Vec::new());
        }
        if self.repair_cap_remaining(target)? == Some(0.0) {
            return Ok(Vec::new());
        }
        let definition = self.def(target)?;
        let military = definition.printed_abilities.military.unwrap_or(0)
            + target.printed_delta.military.unwrap_or(0);
        let mut sources = Vec::new();
        for source in controlled(&self.state.instances, actor) {
            let Some(maximum) = self.behavior(source)?.and_then(|b| {
                b.fleet
                    .as_ref()?
                    .free_small_drakh_repair
                    .as_ref()
                    .map(|spec| spec.printed_maximum.0)
            }) else {
                continue;
            };
            if self.in_play(source)
                && !source.neutralized
                && !self.host_text_blanked(source)?
                && source.normal_damage == 0
                && source.severe_damage == 0
                && military as f64 <= maximum
            {
                sources.push(source);
            }
        }
        Ok(sources)
    }

    // ts: Engine.freeRepairRecoveryPreview
    /// The repaired fleet pays the rotation opportunity, even if the provider is rotated.
    pub(crate) fn free_repair_recovery_preview(
        &self,
        target: &CardInstance,
        provider: &CardInstance,
    ) -> EngineResult<Value> {
        let amount = if self.fleet_damage_removal_blocked(target)? {
            0.0
        } else {
            let repair = self
                .behavior(provider)?
                .and_then(|b| {
                    b.fleet
                        .as_ref()?
                        .free_small_drakh_repair
                        .as_ref()
                        .map(|spec| spec.amount.0)
                })
                .ok_or(EngineError::Invariant("a free repair provider"))?;
            let above_floor = js::max(
                0.0,
                target.normal_damage as f64 - self.normal_damage_floor(target)?,
            );
            let uncapped = js::min(repair, above_floor);
            self.repair_cap_remaining(target)?
                .map_or(uncapped, |remaining| js::min(uncapped, remaining))
        };
        Ok(json!({
            "sourceRef": target.id,
            "targetRef": target.id,
            "normalRemoved": safe_integer(amount, "a recovery preview")?,
            "severeRemoved": 0,
            "unneutralizes": false,
            "influenceCost": safe_integer(
                self.host_rotate_influence_cost(target)?,
                "a recovery preview",
            )?,
        }))
    }

    /// The probe `canRepairHarmed`: the card readied and damaged on a copy, then everything the
    /// action menu asks about repairing it.
    pub(crate) fn probe_harmed_repair(&mut self, id: &str, damage: i64) -> EngineResult<Value> {
        let card = self
            .state
            .instances
            .get_mut(id)
            .ok_or(EngineError::Invariant("canRepairHarmed: a card"))?;
        card.normal_damage = damage;
        card.rotated = false;
        card.neutralized = false;
        let card = self
            .state
            .instances
            .get(id)
            .ok_or(EngineError::Invariant("canRepairHarmed: a card"))?;
        let actor = card.controller_seat.as_str();
        let seat = faction(&self.state, actor)?;
        let mut free = Vec::new();
        for source in self.free_repair_sources(actor, card)? {
            free.push(json!({
                "id": source.id,
                "preview": self.free_repair_recovery_preview(card, source)?,
            }));
        }
        let repairable = self.can_repair(seat, card)?;
        let choices = if repairable {
            self.repair_recovery_choices(card)?
        } else {
            Vec::new()
        };
        Ok(json!({ "repairable": repairable, "choices": choices, "free": free }))
    }
}
