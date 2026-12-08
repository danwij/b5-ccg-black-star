//! The recovery and faction services of the action menu: `recoveryActions`, `beginServiceAction`,
//! `beginFactionService`, `finishFactionService`, `createServiceConflict` and
//! `finishRecoveryChoice`.

use super::{
    Engine,
    action_options::Collected,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal},
    sponsor_costs::js_name,
    sponsor_sources::RotationPurpose,
};
use crate::model::{
    AftermathBehaviorRecoveryService, AgendaBehaviorFactionService, CardInstance, CardType,
    CultSponsorship, NativeCharacterActionKind, PendingChoice, PhaseName, TurnRuleKind, ZoneName, js::JsNumber,
};
use serde_json::{Map, Value, json};

/// One `fighterMoves` entry: option id, label, squadron and destination host.
struct FighterMove {
    id: String,
    label: String,
    card: String,
    host: String,
}

fn stale(message: &str) -> EngineError {
    EngineError::Rejected(message.to_owned())
}

impl Engine {
    // ts: the recoveryService ?? factionService chain of Engine.recoveryActions
    fn recovery_kind(&self, source: &CardInstance) -> EngineResult<Option<String>> {
        let Some(behavior) = self.behavior(source)? else {
            return Ok(None);
        };
        Ok(behavior.character.as_ref().and_then(|b| b.recovery_service.as_ref()).and_then(js_name)
            .or_else(|| behavior.enhancement.as_ref().and_then(|b| b.recovery_service.as_ref()).and_then(js_name))
            .or_else(|| behavior.aftermath.as_ref().and_then(|b| b.recovery_service.as_ref()).and_then(js_name))
            .or_else(|| behavior.agenda.as_ref().and_then(|b| b.faction_service.as_ref()).and_then(js_name))
            .or_else(|| behavior.group.as_ref().and_then(|b| b.recovery_service.as_ref()).and_then(js_name)))
    }

    // ts: Engine.recoveryReady
    pub(crate) fn recovery_ready(&self, actor: &str, source: &CardInstance, key: &str) -> EngineResult<bool> {
        Ok(self.character_action_authority(actor, source)?
            && self.state.phase == PhaseName::Action
            && self.in_play(source)
            && !self.character_action_rotated(source)?
            && (!source.neutralized && source.neutralized_at_turn != Some(self.state.turn)
                || self.leaders_world_theo_allowed(source)?)
            && !self.host_text_blanked(source)?
            && !self.action_banned(source, key)?
            && self.can_rotate_card(source, actor, RotationPurpose::Cost)?
            && self.payment_spendable(faction(&self.state, actor)?)? >= self.host_rotate_influence_cost(source)?)
    }

    // ts: Engine.serviceSourceReady
    fn service_source_ready(&self, actor: &str, source: &CardInstance) -> EngineResult<bool> {
        let behavior = self.behavior(source)?;
        let agenda = behavior.as_ref().and_then(|b| b.agenda.as_ref()).and_then(|a| a.faction_service);
        if agenda == Some(AgendaBehaviorFactionService::Infiltrate) {
            return Ok(source.controller_seat == actor
                && self.state.phase == PhaseName::Action
                && source.zone == ZoneName::Agenda
                && !source.face_down
                && !self.host_text_blanked(source)?
                && !self.action_banned(source, "recovery-service")?
                && self.active_turn_rules(TurnRuleKind::NoConflicts).is_empty()
                && self.payment_spendable(faction(&self.state, actor)?)? >= self.agenda_declaration_cost(source)?);
        }
        let cult = behavior.as_ref().and_then(|b| b.aftermath.as_ref()).and_then(|a| a.recovery_service)
            == Some(AftermathBehaviorRecoveryService::Cult);
        self.recovery_ready(actor, source, if cult { "sponsor" } else { "recovery-service" })
    }

    // ts: Engine.factionServiceTargets
    pub(super) fn faction_service_targets(
        &self,
        actor: &str,
        source: &CardInstance,
        kind: &str,
    ) -> EngineResult<Vec<(String, String, Option<i64>)>> {
        if kind == "infiltrate" {
            return Ok(vec![
                ("gain".to_owned(), "Gain one influence".to_owned(), None),
                ("loss".to_owned(), "Another faction loses one influence".to_owned(), None),
                ("ability".to_owned(), "Permanently increase an ambassador ability".to_owned(), None),
            ]);
        }
        let race = faction(&self.state, actor)?.race.clone();
        let mut targets = Vec::new();
        for card in self.state.instances.values() {
            if !self.in_play(card)
                || self.def(card)?.primary_type != CardType::Character
                || card.face_down && !card.neutralized
            {
                continue;
            }
            let legal = if kind == "blips" {
                card.controller_seat != actor
                    && self.loyal_to(card, Some("Neutral"))?
                    && self.is_teep(card)?
                    && self.isa_declaration_allowed(actor, "psi", "generated.hunting-the-blips",
                        Some(&card.controller_seat), Some(&card.id))?
            } else {
                self.loyal_to(card, Some(&race))? && source.chosen_effect_race.is_some()
            };
            if legal {
                targets.push((card.id.clone(), self.def(card)?.name.clone(), Some(card.entry_generation)));
            }
        }
        Ok(targets)
    }

    // ts: Engine.fighterMoves
    fn fighter_moves(&self, source: &CardInstance) -> EngineResult<Vec<FighterMove>> {
        let actor = &source.controller_seat;
        let mut out = Vec::new();
        let Some(location) = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id)) else {
            return Ok(out);
        };
        if !self.in_play(location) || &location.controller_seat != actor {
            return Ok(out);
        }
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card)
                || !self.behavior(card)?.is_some_and(|b| b.enhancement.as_ref().is_some_and(|e| e.squadron == Some(true)))
            {
                continue;
            }
            let Some(old) = card.attached_to.as_deref().and_then(|id| self.state.instances.get(id)) else {
                continue;
            };
            if &old.controller_seat != actor {
                continue;
            }
            let mut destinations = Vec::new();
            if old.id == location.id {
                for fleet in controlled(&self.state.instances, actor) {
                    if self.in_play(fleet) && self.def(fleet)?.primary_type == CardType::Fleet {
                        destinations.push(fleet);
                    }
                }
            } else if self.def(old)?.primary_type == CardType::Fleet {
                destinations.push(location);
            }
            for host in destinations {
                if self.enhancement_attachment_legal(card, host)? {
                    out.push(FighterMove {
                        id: format!("{}|{}", card.id, host.id),
                        label: format!("Move {} to {}", self.def(card)?.name, self.def(host)?.name),
                        card: card.id.clone(),
                        host: host.id.clone(),
                    });
                }
            }
        }
        Ok(out)
    }

    // ts: Engine.withCultQuote
    fn cult_quote(&self, source: &CardInstance, card: &CardInstance) -> EngineResult<CultSponsorship> {
        let host = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id))
            .ok_or_else(|| stale("Cult of Personality has no character."))?;
        Ok(CultSponsorship {
            source_id: source.id.clone(),
            source_generation: JsNumber(source.entry_generation as f64),
            host_id: host.id.clone(),
            host_generation: JsNumber(host.entry_generation as f64),
            card_id: card.id.clone(),
            card_generation: JsNumber(card.entry_generation as f64),
            hand_key: card.secret_key.clone(),
            turn: JsNumber(self.state.turn as f64),
        })
    }

    // ts: Engine.cultCards
    /// Each hand card is quoted on a copy of the engine with the Cult sponsorship set.
    fn cult_cards(&self, source: &CardInstance) -> EngineResult<Vec<String>> {
        let actor = &source.controller_seat;
        if !self.recovery_ready(actor, source, "sponsor")? {
            return Ok(Vec::new());
        }
        let mut cards = Vec::new();
        for card in self.hand(actor)? {
            let mut quoted = self.clone();
            quoted.state.cult_sponsorship = Some(self.cult_quote(source, card)?);
            if quoted.can_sponsor(faction(&quoted.state, actor)?, card, false, false)? {
                cards.push(card.id.clone());
            }
        }
        Ok(cards)
    }

    // ts: Engine.recoveryActions
    pub(crate) fn recovery_actions(&self, actor: &str, collected: &mut Collected) -> EngineResult<()> {
        for source in self.character_action_sources(actor, None)? {
            if !self.service_source_ready(actor, source)? {
                continue;
            }
            let Some(kind) = self.recovery_kind(source)? else {
                continue;
            };
            let name = self.def(source)?.name.clone();
            let id = format!("recovery-service:{}:{}", source.id, source.entry_generation);
            let label = match kind.as_str() {
                "blips" | "infiltrate" | "rabble" => {
                    if self.faction_service_targets(actor, source, &kind)?.is_empty() {
                        continue;
                    }
                    format!("{name}: {}", match kind.as_str() {
                        "blips" => "rotate to hunt a Neutral teep",
                        "infiltrate" => "apply influence to initiate Intrigue",
                        _ => "rotate to grant attack damage",
                    })
                }
                "natchok" => format!("Rotate {name}: find the first ability-increasing event"),
                "fighter-base" if !self.fighter_moves(source)?.is_empty() => format!("Rotate {name}: transfer a squadron"),
                "cult" if !self.cult_cards(source)?.is_empty() => format!("Rotate {name}: sponsor using the attached character"),
                _ => continue,
            };
            self.character_action_offer(collected, source, json!({"id": id, "label": label}),
                NativeCharacterActionKind::Effect, None)?;
        }
        Ok(())
    }

    // ts: Engine.beginServiceAction
    pub(crate) fn begin_service_action(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let unavailable = || stale("That recovery service is not available.");
        let mut parts = option.split(':').skip(1);
        let (id, generation) = (parts.next().unwrap_or_default(), parts.next().unwrap_or_default());
        let source = self.state.instances.get(id).ok_or_else(unavailable)?;
        if source.entry_generation.to_string() != generation {
            return Err(unavailable());
        }
        let mut offers = Collected::default();
        self.recovery_actions(actor, &mut offers)?;
        if !offers.options.iter().any(|offer| offer.get("id").and_then(Value::as_str) == Some(option)) {
            return Err(unavailable());
        }
        let kind = self.recovery_kind(source)?.unwrap_or_default();
        match kind.as_str() {
            "blips" | "infiltrate" | "rabble" => return self.begin_faction_service(actor, id, &kind),
            "natchok" => return self.natchok_var_recovery(actor, option),
            _ => {}
        }
        let source = self.instance(id)?;
        let moves = if kind == "fighter-base" { self.fighter_moves(source)? } else { Vec::new() };
        let cards = if kind == "cult" { self.cult_cards(source)? } else { Vec::new() };
        let host = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id));
        let mut options = Vec::new();
        let mut entries = Map::new();
        for card_id in &cards {
            let card = self.instance(card_id)?;
            options.push(json!({"id": card.id, "label": self.def(card)?.name}));
            entries.insert(card.id.clone(), json!({"generation": card.entry_generation, "key": card.secret_key}));
        }
        let mut saved = Map::new();
        for step in &moves {
            options.push(json!({"id": step.id, "label": step.label}));
            let card = self.instance(&step.card)?;
            saved.insert(step.id.clone(), json!({
                "cardGeneration": card.entry_generation,
                "hostGeneration": self.instance(&step.host)?.entry_generation,
                "oldHost": card.attached_to,
            }));
        }
        let cult = kind == "cult";
        let resume = literal(json!({
            "flow": "recovery-service", "sourceId": source.id, "generation": source.entry_generation, "kind": kind,
            "hostId": host.map(|host| host.id.clone()), "hostGeneration": host.map(|host| host.entry_generation),
            "entries": entries, "moves": saved,
        }))?;
        let choice = self.choice(json!({
            "questionSourceId": source.id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": if cult { "chooser" } else { "public" },
            "prompt": if cult { "Choose a hand card for Cult of Personality to sponsor." } else { "Choose a squadron transfer." },
            "publicPrompt": format!("{} is using {}.", self.name(actor), self.def(source)?.name),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.beginFactionService
    fn begin_faction_service(&mut self, actor: &str, source_id: &str, kind: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        if !self.service_source_ready(actor, source)?
            || kind == "blips" && !self.active_turn_rules(TurnRuleKind::NoConflicts).is_empty()
        {
            return Err(stale("That agenda service is unavailable."));
        }
        let targets = self.faction_service_targets(actor, source, kind)?;
        if targets.is_empty() {
            return Err(stale("No legal target remains."));
        }
        let mut entries = Map::new();
        for (id, _, generation) in &targets {
            if let Some(generation) = generation {
                entries.insert(id.clone(), json!(generation));
            }
        }
        let options: Vec<Value> = targets.iter().map(|(id, label, _)| json!({"id": id, "label": label})).collect();
        let resume = literal(json!({
            "flow": "faction-service", "sourceId": source.id, "generation": source.entry_generation, "kind": kind,
            "stage": if kind == "infiltrate" { "goal" } else { "target" }, "entries": entries,
        }))?;
        let choice = self.choice(json!({
            "questionSourceId": source.id, "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": if kind == "infiltrate" { "Choose the Intrigue conflict's goal." } else { "Choose a character." },
            "publicPrompt": format!("{} is using {}.", self.name(actor), self.def(source)?.name),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishFactionService
    pub(crate) fn finish_faction_service(&mut self, actor: &str, id: &str, pending: &PendingChoice) -> EngineResult<()> {
        let resume = &pending.resume;
        let text = |key: &str| resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let (source_id, kind, stage) = (text("sourceId"), text("kind"), text("stage"));
        let source = self.state.instances.get(&source_id).filter(|source| {
            resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
        }).ok_or_else(|| stale("That service source changed."))?;
        if !self.service_source_ready(actor, source)? {
            return Err(stale("That service source changed."));
        }
        let abilities: Vec<String> = super::participation::ABILITIES.iter().filter_map(js_name).collect();
        if kind == "infiltrate" && stage == "goal" {
            if !["gain", "loss", "ability"].contains(&id) {
                return Err(stale("Choose a conflict goal."));
            }
            if id == "gain" {
                return self.create_service_conflict(actor, &source_id, &kind, Some("gain"), None, None);
            }
            let options: Vec<Value> = if id == "loss" {
                active_factions(&self.state).filter(|f| f.seat_id != actor)
                    .map(|f| json!({"id": f.seat_id, "label": self.name(&f.seat_id)})).collect()
            } else {
                abilities.iter().map(|a| json!({"id": a, "label": a})).collect()
            };
            if options.is_empty() {
                return Err(stale("No legal target faction remains."));
            }
            let mut next: Map<String, Value> = resume.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
            next.insert("stage".to_owned(), json!(id));
            let choice = self.choice(json!({
                "questionSourceId": source_id, "chooserSeat": actor, "kind": "list", "optional": false,
                "visibility": "public",
                "prompt": if id == "loss" { "Choose another faction." } else { "Choose the ability to increase." },
                "publicPrompt": format!("{} is completing the conflict goal.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }), next)?;
            self.prompt(choice);
            return Ok(());
        }
        if kind == "infiltrate" {
            let loss_ok = active_factions(&self.state).any(|f| f.seat_id == id && id != actor);
            if stage == "loss" && !loss_ok || stage == "ability" && !abilities.iter().any(|a| a == id) {
                return Err(stale("That conflict goal changed."));
            }
            return if stage == "loss" {
                self.create_service_conflict(actor, &source_id, &kind, Some("loss"), Some(id), None)
            } else {
                self.create_service_conflict(actor, &source_id, &kind, Some("ability"), None, Some(id))
            };
        }
        let saved = resume.get("entries").and_then(|entries| entries.get(id)).and_then(Value::as_i64);
        let target_ok = self.state.instances.get(id).is_some_and(|target| Some(target.entry_generation) == saved)
            && self.faction_service_targets(actor, source, &kind)?.iter().any(|(target, _, _)| target == id);
        if !target_ok {
            return Err(stale("That character entry changed."));
        }
        if kind == "blips" {
            return self.create_service_conflict(actor, &source_id, &kind, None, Some(id), None);
        }
        let target_race = source.chosen_effect_race.clone()
            .ok_or(EngineError::Invariant("a rabble service without a chosen race"))?;
        self.rotate_for_cost(&source_id, actor)?;
        let action_id = self.begin_card_action(&source_id, "recovery-service")?;
        let generation = self.instance(id)?.entry_generation;
        let turn = self.state.turn;
        self.state.rabble_bonuses.get_or_insert_with(Vec::new).push(crate::model::RabbleBonuses {
            consumed: None,
            source_id,
            action_id,
            actor: actor.to_owned(),
            host_id: id.to_owned(),
            generation,
            target_race,
            turn,
        });
        self.after_action(actor, true)
    }

    // ts: Engine.createServiceConflict
    fn create_service_conflict(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: &str,
        goal: Option<&str>,
        target_id: Option<&str>,
        ability: Option<&str>,
    ) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let spec = self.behavior(source)?.and_then(|b| b.agenda.as_ref().and_then(|a| a.declaration_conflict.clone()))
            .ok_or(EngineError::Invariant("a faction service without a declaration conflict"))?;
        let target = target_id.and_then(|id| self.state.instances.get(id));
        let target_seat = target.map(|t| t.controller_seat.clone()).or_else(|| target_id.map(str::to_owned));
        if !self.active_turn_rules(TurnRuleKind::NoConflicts).is_empty()
            || !self.isa_declaration_allowed(actor, &spec.r#type, &spec.behavior_id, target_seat.as_deref(),
                target.map(|t| t.id.as_str()))?
        {
            return Err(stale("That conflict cannot be initiated."));
        }
        let cost = self.agenda_declaration_cost(source)?;
        let rotation = if kind == "blips" { self.host_rotate_influence_cost(source)? } else { 0.0 };
        if self.payment_spendable(faction(&self.state, actor)?)? < cost + rotation {
            return Err(stale("Not enough influence."));
        }
        let beginning_psi = target.map_or(0, |target| {
            target.beginning_turn_psi.as_ref()
                .filter(|psi| psi.turn == self.state.turn && psi.generation == target.entry_generation)
                .map_or(0, |psi| psi.value)
        });
        if let Some(error) = self.pay_influence(actor, cost)? {
            return Err(EngineError::Rejected(error));
        }
        if kind == "blips" {
            self.rotate_for_cost(source_id, actor)?;
        }
        self.begin_card_action(source_id, "recovery-service")?;
        let generated_source = self.conflict_source(self.instance(source_id)?)?;
        let cost = super::helpers::safe_integer(cost, "a service conflict cost")?;
        let mut partial: Map<String, Value> = literal(json!({
            "origin": "agenda", "generatedSource": generated_source, "initiatorSeat": actor,
            "type": spec.r#type, "behaviorId": spec.behavior_id, "cardInstanceId": null, "faceDown": false,
            "status": "initiated", "resolveFirst": false,
            "rewardMargin": if kind == "blips" { json!(5) } else { Value::Null },
            "multiSide": false, "war": false, "automaticOpposition": 0, "initiationInfluenceCost": cost,
        }))?;
        if let Some(goal) = goal {
            partial.insert("serviceGoal".to_owned(), json!(goal));
        }
        if let Some(ability) = ability {
            partial.insert("serviceAbility".to_owned(), json!(ability));
        }
        if kind == "blips" {
            partial.insert("targetBeginningPsi".to_owned(), json!(beginning_psi));
        }
        let conflict_id = self.add_conflict(&partial)?;
        let target_faction = if kind == "blips" { target_seat } else if goal == Some("loss") { target_id.map(str::to_owned) } else { None };
        let target_card = if kind == "blips" { target_id.map(str::to_owned) } else { None };
        let conflict = self.state.conflicts.iter_mut().find(|c| c.id == conflict_id)
            .ok_or(EngineError::Invariant("the service conflict"))?;
        conflict.target_faction_seat = target_faction;
        conflict.target_card_id = target_card;
        self.after_action(actor, true)
    }

    // ts: Engine.finishRecoveryChoice
    pub(crate) fn finish_recovery_choice(&mut self, actor: &str, id: &str, pending: &PendingChoice) -> EngineResult<()> {
        let resume = &pending.resume;
        let text = |key: &str| resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let (source_id, kind, host_id) = (text("sourceId"), text("kind"), text("hostId"));
        let changed = || stale("That service source or host changed.");
        let source = self.state.instances.get(&source_id).ok_or_else(changed)?;
        let host = self.state.instances.get(&host_id);
        if resume.get("generation").and_then(Value::as_i64) != Some(source.entry_generation)
            || !self.recovery_ready(actor, source, if kind == "cult" { "sponsor" } else { "recovery-service" })?
            || host.is_none_or(|host| source.attached_to.as_deref() != Some(host.id.as_str())
                || resume.get("hostGeneration").and_then(Value::as_i64) != Some(host.entry_generation))
        {
            return Err(changed());
        }
        if kind == "cult" {
            let entry = resume.get("entries").and_then(|entries| entries.get(id));
            let card = self.hand(actor)?.into_iter().find(|card| card.id == id);
            let legal = card.is_some_and(|card| {
                entry.and_then(|e| e.get("generation")).and_then(Value::as_i64) == Some(card.entry_generation)
                    && entry.and_then(|e| e.get("key")).and_then(Value::as_str) == Some(card.secret_key.as_str())
            });
            if !legal || !self.cult_cards(source)?.iter().any(|card| card == id) {
                return Err(stale("Choose a current legal hand card."));
            }
            let quote = self.cult_quote(source, self.instance(id)?)?;
            self.state.cult_sponsorship = Some(quote);
            return self.begin_sponsor(actor, id, None);
        }
        let saved = resume.get("moves").and_then(|moves| moves.get(id)).cloned();
        let step = self.fighter_moves(source)?.into_iter().find(|step| step.id == id);
        let (Some(step), Some(saved)) = (step, saved) else {
            return Err(stale("That squadron move changed."));
        };
        let card = self.instance(&step.card)?;
        let old_host = saved.get("oldHost").and_then(Value::as_str).unwrap_or_default().to_owned();
        if saved.get("cardGeneration").and_then(Value::as_i64) != Some(card.entry_generation)
            || saved.get("hostGeneration").and_then(Value::as_i64) != Some(self.instance(&step.host)?.entry_generation)
            || card.attached_to.as_deref() != Some(old_host.as_str())
        {
            return Err(stale("That squadron move changed."));
        }
        self.rotate_for_cost(&source_id, actor)?;
        let action_id = self.begin_card_action(&source_id, "recovery-service")?;
        let prior = self.context.current_source_action_id.replace(action_id);
        let moved = self.move_squadron(actor, &step, &old_host);
        self.context.current_source_action_id = prior;
        moved?;
        self.after_action(actor, true)
    }

    /// The attachment of `finishRecoveryChoice`'s squadron transfer, under its card action.
    fn move_squadron(&mut self, actor: &str, step: &FighterMove, old_host: &str) -> EngineResult<()> {
        let old_generation = self.instance(old_host)?.entry_generation;
        self.attach_with_mark_gain(&step.card, &step.host)?;
        let card = self.instance(&step.card)?;
        let host = self.instance(&step.host)?;
        let benefit = json!({
            "kind": "attachmentMove", "seatId": actor, "amount": 1,
            "targetInstanceId": card.id, "targetEntryGeneration": card.entry_generation,
            "attachmentMove": {"from": old_host, "fromGeneration": old_generation,
                "to": host.id, "toGeneration": host.entry_generation},
        });
        self.record_benefit(benefit)?;
        self.reconcile_attached_mark_purges()
    }
}
