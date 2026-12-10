//! What a few declarations ask for: Galen's Magic Rock and its search, the Plague council's species,
//! the factions of Let Them Fight, the targets of Strike at the Heart and Force Them Back, and the
//! tension and war that Attack Outpost causes.

use super::{
    Engine,
    attack_choices::rejected,
    declaration_sources::option_entry,
    error::{EngineError, EngineResult},
    helpers::{faction, length_i64, literal, safe_integer},
    sponsor_costs::tension_key,
};
use crate::model::{CardInstance, CardType, PendingChoice, ZoneName};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};

fn text<'p>(pending: &'p PendingChoice, key: &str) -> &'p str {
    pending.resume.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn number(pending: &PendingChoice, key: &str) -> Option<i64> {
    pending.resume.get(key).and_then(Value::as_i64)
}

impl Engine {
    // ts: Engine.searchReactionBeginRock
    pub(super) fn begin_magic_rock(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let (id, generation, _) = option_entry(option);
        if !self.search_reaction_rock_opportunity(actor)?
            || !self
                .search_reaction_rock_sources(actor)?
                .iter()
                .any(|(source, entry)| source == id && Some(*entry) == generation)
        {
            return rejected("That Galen's Magic Rock opportunity changed.");
        }
        self.remove_instance(id, ZoneName::Discard)?;
        let options = vec![
            json!({"id": "deck", "label": "Search your main deck"}),
            json!({"id": "crusade", "label": "Search your Crusade pile"}),
        ];
        self.continuity_prompt_with(actor, id, "search-rock-pile", options, Map::new(), true)
    }

    // ts: Engine.searchReactionRockLegal
    /// Tries the declaration in a copy of the match, as TypeScript does.
    fn magic_rock_legal(&self, actor: &str, card_id: &str) -> EngineResult<bool> {
        if !self.search_reaction_rock_opportunity(actor)? {
            return Ok(false);
        }
        let mut check = Self::new(self.state.clone(), self.content.clone());
        check.state.pending = None;
        check.state.cursor = match check.turn_order().iter().position(|seat| seat == actor) {
            Some(seat) => length_i64(seat, "cursor")?,
            None => -1,
        };
        check.move_zone(card_id, ZoneName::Hand)?;
        check.instance_mut(card_id)?.face_down = true;
        let option = format!("declare:{card_id}");
        let mut declare = || {
            check.prompt_conflict()?;
            let offered = check
                .state
                .pending
                .as_ref()
                .is_some_and(|pending| pending.options.iter().any(|entry| entry.id == option));
            if offered {
                check.resolve_declare(actor, &option)?;
            }
            Ok(offered)
        };
        match declare() {
            Ok(true) => {}
            Ok(false) | Err(EngineError::Rejected(_) | EngineError::Paused | EngineError::Refused(_)) => return Ok(false),
            Err(error) => return Err(error),
        }
        let cost = self
            .behavior(self.instance(card_id)?)?
            .and_then(|b| b.conflict.as_deref().and_then(|c| c.initiation_cost))
            .map_or(0.0, |cost| cost.0);
        Ok(self.payment_spendable(faction(&check.state, actor)?)? >= cost)
    }

    // ts: Engine.searchReactionRockCandidates
    fn magic_rock_candidates(&self, actor: &str, pile: &str) -> EngineResult<Vec<String>> {
        let ids: Vec<String> = if pile == "deck" {
            self.deck(actor)
        } else {
            self.state
                .crusade_order
                .get(actor)
                .into_iter()
                .flatten()
                .filter(|id| {
                    self.state
                        .instances
                        .get(id.as_str())
                        .is_some_and(|card| card.zone == ZoneName::Crusade && card.owner_seat == actor)
                })
                .cloned()
                .collect()
        };
        let mut candidates = Vec::new();
        for id in ids {
            if self.def(self.instance(&id)?)?.primary_type == CardType::Conflict && self.magic_rock_legal(actor, &id)? {
                candidates.push(id);
            }
        }
        Ok(candidates)
    }

    // ts: Engine.searchReactionChoice, the Magic Rock answers, after finishContinuityCard's checks
    pub(super) fn finish_magic_rock(
        &mut self,
        actor: &str,
        kind: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source_id = text(pending, "sourceId");
        if self
            .state
            .instances
            .get(source_id)
            .is_none_or(|source| Some(source.entry_generation) != number(pending, "generation"))
            || number(pending, "turn") != Some(self.state.turn)
        {
            return rejected("That effect entry expired.");
        }
        match kind {
            "search-rock-pile" => {
                if option != "deck" && option != "crusade" {
                    return rejected("Choose your main deck or Crusade pile.");
                }
                let mut options = vec![json!({"id": "none", "label": "Take no card"})];
                let mut entries = Map::new();
                for id in self.magic_rock_candidates(actor, option)? {
                    let card = self.instance(&id)?;
                    options.push(json!({"id": id, "label": self.def(card)?.name}));
                    entries.insert(id.clone(), json!(card.entry_generation));
                }
                let mut data = Map::new();
                data.insert("pile".to_owned(), json!(option));
                data.insert("entries".to_owned(), Value::Object(entries));
                self.continuity_prompt_with(actor, source_id, "search-rock-card", options, data, true)
            }
            "search-rock-card" => {
                let pile = text(pending, "pile");
                if option == "none" {
                    if pile == "deck" {
                        self.shuffle_owned_deck(actor, "galens-magic-rock")?;
                    }
                    self.state.pending = None;
                    return self.prompt_conflict();
                }
                let entry =
                    pending.resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64);
                if self.state.instances.get(option).is_none_or(|card| Some(card.entry_generation) != entry)
                    || !self.magic_rock_candidates(actor, pile)?.iter().any(|id| id == option)
                {
                    return rejected("Choose a conflict you can initiate from the searched pile.");
                }
                if pile == "deck" {
                    self.finish_search(actor, &[option])?;
                } else {
                    if let Some(order) = self.state.crusade_order.get_mut(actor) {
                        order.retain(|id| id != option);
                    }
                    self.move_zone(option, ZoneName::Hand)?;
                    let serial = self.state.next_serial;
                    self.state.next_serial += 1;
                    let card = self.instance_mut(option)?;
                    card.face_down = true;
                    card.secret_key = format!("hand-{actor}-{serial}");
                }
                let options = vec![
                    json!({"id": "keep", "label": "Keep the conflict in hand"}),
                    json!({"id": "initiate", "label": "Declare this conflict with +10 automatic support"}),
                ];
                let mut data = Map::new();
                data.insert("cardId".to_owned(), json!(option));
                data.insert("cardGeneration".to_owned(), json!(self.instance(option)?.entry_generation));
                self.continuity_prompt_with(actor, source_id, "search-rock-initiate", options, data, true)
            }
            _ => {
                let id = text(pending, "cardId");
                let card = self.state.instances.get(id).filter(|card| {
                    Some(card.entry_generation) == number(pending, "cardGeneration")
                        && card.zone == ZoneName::Hand
                        && self.zone_seat(card) == actor
                });
                let Some(card) = card else {
                    return rejected("The searched conflict left your hand.");
                };
                if option == "keep" {
                    self.state.pending = None;
                    return self.prompt_conflict();
                }
                let support = literal(json!({"turn": self.state.turn, "generation": card.entry_generation}))?;
                if option != "initiate" || !self.magic_rock_legal(actor, id)? {
                    return rejected("The searched conflict cannot be initiated now.");
                }
                self.instance_mut(id)?.search_magic_support = Some(support);
                self.state.pending = None;
                self.resolve_declare(actor, &format!("declare:{id}"))
            }
        }
    }

    // ts: the plague council branch of Engine.resolveDeclareWithBudgetQuote
    /// Whether the species is still to be chosen; a chosen one must be legal.
    pub(super) fn prompt_plague_species(
        &mut self,
        actor: &str,
        source_id: &str,
        chosen: Option<&str>,
    ) -> EngineResult<bool> {
        let species = self.plague_species()?;
        if let Some(chosen) = chosen {
            if !species.contains(&chosen) {
                return rejected("That species is no longer a legal target.");
            }
            return Ok(false);
        }
        if species.is_empty() {
            return rejected("There is no legal species to target.");
        }
        let options: Vec<Value> = species.into_iter().map(|id| json!({"id": id, "label": id})).collect();
        let resume = literal(json!({
            "flow": "plague-species", "sourceId": source_id,
            "generation": self.instance(source_id)?.entry_generation,
        }))?;
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Choose a Non-Aligned species not represented by a faction ambassador.",
                "publicPrompt": format!("{} is choosing a species.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(true)
    }

    pub(super) fn finish_plague_species(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let id = text(pending, "sourceId");
        if Some(self.must_control_hand(actor, id)?.entry_generation) != number(pending, "generation") {
            return rejected("That Plague entry changed.");
        }
        self.resolve_declare_naming(actor, &format!("declare:{id}"), Some(option))
    }

    fn partial_resume(&self, flow: &str, partial: &Map<String, Value>) -> EngineResult<Map<String, Value>> {
        let card = partial.get("cardInstanceId").and_then(Value::as_str).unwrap_or_default();
        let generation = self.instance(card)?.entry_generation;
        literal(json!({"flow": flow, "partial": partial, "generation": generation}))
    }

    /// The declared conflict kept in a prompt, and its card while that is the same entry.
    fn resumed_partial(&self, pending: &PendingChoice) -> EngineResult<(Map<String, Value>, Option<&CardInstance>)> {
        let partial = pending
            .resume
            .get("partial")
            .and_then(Value::as_object)
            .cloned()
            .ok_or(EngineError::Invariant("a declaration choice without its conflict"))?;
        let source = partial
            .get("cardInstanceId")
            .and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id))
            .filter(|source| Some(source.entry_generation) == number(pending, "generation"));
        Ok((partial, source))
    }

    // ts: the multilateral targets of Engine.resolveDeclareWithBudgetQuote
    pub(super) fn prompt_multilateral_targets(
        &mut self,
        actor: &str,
        partial: &Map<String, Value>,
    ) -> EngineResult<()> {
        let seats = self.multilateral_candidates(actor)?;
        let options: Vec<Value> = seats.iter().map(|id| json!({"id": id, "label": self.name(id)})).collect();
        let resume = self.partial_resume("multilateral-targets", partial)?;
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "target", "optional": false, "visibility": "public",
                "prompt": "Choose two or more opposing factions with mutual tensions of at least four.",
                "publicPrompt": format!("{} is selecting the factions that may be supported.", self.name(actor)),
                "options": options, "min": 2, "max": seats.len(),
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.multilateralTargetSetLegal
    fn multilateral_target_set_legal(&self, actor: &str, ids: &[String]) -> EngineResult<bool> {
        let allowed = self.multilateral_candidates(actor)?;
        if ids.len() < 2
            || ids.iter().collect::<HashSet<_>>().len() != ids.len()
            || !ids.iter().all(|id| allowed.contains(id))
        {
            return Ok(false);
        }
        let reader = self.reader();
        for (index, id) in ids.iter().enumerate() {
            let one = faction(&self.state, id)?;
            for other in ids.iter().skip(index + 1) {
                let other = faction(&self.state, other)?;
                if reader.faction_tension(one, other) < 4.0 || reader.faction_tension(other, one) < 4.0 {
                    return Ok(false);
                }
            }
        }
        Ok(true)
    }

    pub(super) fn finish_multilateral_targets(
        &mut self,
        actor: &str,
        option_ids: &[String],
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let (partial, source) = self.resumed_partial(pending)?;
        if source.is_none_or(|source| source.zone != ZoneName::Support || source.controller_seat != actor)
            || !self.multilateral_target_set_legal(actor, option_ids)?
        {
            return rejected("Choose at least two other factions with mutual tensions of four or more.");
        }
        let id = self.add_conflict(&partial)?;
        self.conflict_mut(&id)?.multilateral_targets = Some(option_ids.to_vec());
        self.next_declaration()
    }

    // ts: the heart target of Engine.resolveDeclareWithBudgetQuote
    pub(super) fn declare_heart_target(
        &mut self,
        actor: &str,
        card_id: &str,
        mut partial: Map<String, Value>,
    ) -> EngineResult<()> {
        let options = vec![
            json!({"id": "shadow", "label": "The Shadows"}),
            json!({"id": "vorlon", "label": "The Vorlons"}),
        ];
        let parts = vec![json!(self.state.turn)];
        let chosen = self.continuity_rule_decision(actor, card_id, "heart-target", parts, options, false)?;
        let Some(chosen) = chosen.filter(|id| id == "shadow" || id == "vorlon") else {
            return rejected("Choose the Shadows or Vorlons.");
        };
        partial.insert("elderTarget".to_owned(), json!(chosen));
        self.add_conflict(&partial)?;
        self.next_declaration()
    }

    // ts: the force-back choice of Engine.resolveDeclareWithBudgetQuote
    pub(super) fn prompt_force_back(&mut self, actor: &str, partial: &Map<String, Value>) -> EngineResult<()> {
        let options: Vec<Value> = ["diplomacy|shadow", "diplomacy|vorlon", "military|shadow", "military|vorlon"]
            .into_iter()
            .map(|id| json!({"id": id, "label": id.replace('|', " against ")}))
            .collect();
        let resume = self.partial_resume("force-back-declaration", partial)?;
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "chooser",
                "prompt": "Choose Diplomacy or Military against the Shadows or Vorlons.",
                "publicPrompt": format!("{} is choosing a conflict target and ability.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn finish_force_back(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let (mut partial, source) = self.resumed_partial(pending)?;
        let (kind, elder) = option.split_once('|').unwrap_or((option, ""));
        let allowed = match source {
            Some(source) => {
                let behavior = self.behavior(source)?;
                let spec = behavior.as_ref().and_then(|b| b.conflict.as_deref());
                self.conflict_shadow_war_allowed(actor, source, spec)?
            }
            None => false,
        };
        if !allowed || !matches!(kind, "diplomacy" | "military") || !matches!(elder, "shadow" | "vorlon") {
            return rejected("That Force Them Back declaration changed.");
        }
        partial.insert("type".to_owned(), json!(kind));
        partial.insert("elderTarget".to_owned(), json!(elder));
        self.add_conflict(&partial)?;
        self.next_declaration()
    }

    // ts: Engine.applyOutpostTension, with tensionIdentity
    /// Attack Outpost: war is checked before either directed tension increases.
    pub(super) fn apply_outpost_tension(
        &mut self,
        actor: &str,
        target_seat: &str,
        conflict_id: &str,
    ) -> EngineResult<()> {
        let own = faction(&self.state, actor)?;
        let target = faction(&self.state, target_seat)?;
        let same = own.race == target.race;
        let race = target.race.clone();
        let (from, to) = if same {
            (own.faction_id.clone(), target.faction_id.clone())
        } else {
            (self.political_race(own), self.political_race(target))
        };
        let outward = self.reader().faction_tension(own, target);
        let inward = self.reader().faction_tension(target, own);
        let mut operations = Vec::new();
        if outward >= 5.0 || inward >= 5.0 {
            let civil_before = self.state.civil_war_races.contains(&race);
            let before: HashSet<String> = self.state.relations.iter().map(|relation| relation.id.clone()).collect();
            let unrest: HashMap<String, i64> =
                self.state.factions.iter().map(|seat| (seat.seat_id.clone(), seat.unrest)).collect();
            self.declare_forced_war(actor, target_seat, actor, "")?;
            if same && !civil_before && self.state.civil_war_races.contains(&race) {
                operations.push(json!({"kind": "civilWar", "race": race}));
            }
            for relation in &self.state.relations {
                if relation.kind != "war" || before.contains(&relation.id) {
                    continue;
                }
                let mut operation = Map::new();
                operation.insert("kind".to_owned(), json!("war"));
                operation.insert("relationId".to_owned(), json!(relation.id));
                operation.insert("parties".to_owned(), json!(relation.parties));
                if let Some(during) = relation.during_civil_war {
                    operation.insert("duringCivilWar".to_owned(), json!(during));
                }
                let races = relation.civil_war_races_at_creation.as_deref().unwrap_or_default();
                operation.insert("civilWarRacesAtCreation".to_owned(), json!(races));
                operations.push(Value::Object(operation));
            }
            for seat in &self.state.factions {
                let amount = unrest.get(&seat.seat_id).map_or(0, |held| seat.unrest - held);
                if amount != 0 {
                    operations.push(json!({"kind": "unrest", "seatId": seat.seat_id, "amount": amount}));
                }
            }
        }
        for (key, before) in [(tension_key(&from, &to), outward), (tension_key(&to, &from), inward)] {
            if self.state.tensions.get(&key).is_none() {
                let held = safe_integer(before, "applyOutpostTension")?;
                self.state.tensions.insert(key.clone(), held)?;
            }
            let change = self.set_tension(&key, before + 1.0, Some(actor))? as f64 - before;
            self.record_tension_change(&key, change)?;
            let amount = safe_integer(change, "applyOutpostTension")?;
            operations.push(json!({"kind": "tension", "key": key, "amount": amount}));
        }
        let recorded = self.conflict_mut(conflict_id)?.initiation_operations.get_or_insert_default();
        for operation in operations {
            recorded.push(literal(operation)?);
        }
        Ok(())
    }
}
