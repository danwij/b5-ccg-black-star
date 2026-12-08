//! The Illegal Raid branch of the resolved conflict's private search.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
};
use crate::model::{CardType, ConflictBehaviorSearchOutcome, ConflictStateStatus, PendingChoice};
use serde_json::{Map, Value, json};

fn ability_increase_op(value: &Value) -> bool {
    match value {
        Value::Array(values) => values.iter().any(ability_increase_op),
        Value::Object(fields) => {
            let increases = match fields.get("op").and_then(Value::as_str) {
                Some("boostNonzeroFromRotationPsi" | "boostHighestAbility" | "increaseAllAbilities") => true,
                Some("continuousAbility") => fields.get("amount").and_then(Value::as_f64)
                    .is_some_and(|amount| amount > 0.0),
                _ => false,
            };
            increases || fields.values().any(ability_increase_op)
        }
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => false,
    }
}

impl Engine {
    pub(super) fn natchok_var_source(&self, source: &crate::model::CardInstance) -> EngineResult<bool> {
        Ok(self.behavior(source)?.is_some_and(|behavior| {
            behavior.id == "character.natchok-var"
                && behavior.character.as_ref().is_some_and(|effect| {
                    effect.recovery_service == Some(crate::model::CharacterBehaviorRecoveryService::Natchok)
                })
        }))
    }

    // ts: Engine.recoveryReady, Natchok's own controlled recovery service.
    pub(super) fn natchok_var_ready(
        &self, actor: &str, source: &crate::model::CardInstance,
    ) -> EngineResult<bool> {
        if self.state.phase != crate::model::PhaseName::Action || !self.in_play(source)
            || !self.character_action_authority(actor, source)?
            || self.character_action_rotated(source)?
            || (source.neutralized || source.neutralized_at_turn == Some(self.state.turn))
                && !self.leaders_world_theo_allowed(source)?
            || self.host_text_blanked(source)? || self.action_banned(source, "recovery-service")?
        {
            return Ok(false);
        }
        if source.controller_seat != actor {
            return Err(EngineError::Unsupported("Natchok Var: foreign recovery service"));
        }
        Ok(self.can_rotate_card_for_cost(source)?
            && self.payment_spendable(faction(&self.state, actor)?)? >= self.host_rotate_influence_cost(source)?)
    }

    fn natchok_ability_event(&self, card: &crate::model::CardInstance) -> EngineResult<bool> {
        self.positive_ability_event(self.def(card)?.as_ref())
    }

    // ts: Engine.positiveAbilityEvent
    pub(super) fn positive_ability_event(&self, definition: &crate::model::CardDefinition) -> EngineResult<bool> {
        use crate::card_rules::CardRulePack;
        use std::sync::OnceLock;
        static RULE_PACK: OnceLock<Result<CardRulePack, String>> = OnceLock::new();
        if definition.primary_type != CardType::Event {
            return Ok(false);
        }
        let pack = RULE_PACK.get_or_init(|| CardRulePack::builtin().map_err(|error| error.to_string()))
            .as_ref().map_err(|error| EngineError::Unrepresentable(error.clone()))?;
        let text = definition.effective_text_by_ruleset.get(&self.state.manifest.ruleset_id)
            .unwrap_or(&definition.printed_text);
        let normalized = text.split(super::traits::js_whitespace)
            .filter(|chunk| !chunk.is_empty()).collect::<Vec<_>>().join(" ");
        if pack.search_lists().character_ability_increase.contains(&normalized) {
            return Ok(true);
        }
        let behavior = self.definition_behavior(definition)?;
        let Some(event) = behavior.as_ref().and_then(|behavior| behavior.event.as_ref()) else {
            return Ok(false);
        };
        let value = serde_json::to_value(event).map_err(|error| {
            EngineError::Unrepresentable(format!("Natchok Var event ability: {error}"))
        })?;
        Ok(ability_increase_op(&value))
    }

    pub(super) fn natchok_var_recovery(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let stale = || EngineError::Rejected("That recovery service is not available.".to_owned());
        let Some(source) = self.character_action_sources(actor, None)?.into_iter().find(|source| {
            option == format!("recovery-service:{}:{}", source.id, source.entry_generation)
        }) else { return Err(stale()); };
        if !self.natchok_var_source(source)? {
            return Err(EngineError::Unsupported("recovery-service: another source"));
        }
        if !self.natchok_var_ready(actor, source)? {
            return Err(stale());
        }
        let source_id = source.id.clone();
        let source_generation = source.entry_generation;
        let mut selected = None;
        for id in self.deck(actor) {
            let card = self.instance(&id)?;
            if self.natchok_ability_event(card)? {
                if card.owner_seat != actor {
                    return Err(EngineError::Unsupported("Natchok Var: non-owned deck custody"));
                }
                selected = Some(id);
                break;
            }
        }
        self.rotate_for_cost(&source_id, actor)?;
        self.begin_card_action(&source_id, "recovery-service")?;
        if let Some(id) = &selected {
            self.move_zone(id, crate::model::ZoneName::Hand)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(id)?;
            card.face_down = true;
            card.secret_key = format!("search-{serial}");
        }
        self.shuffle_owned_deck(actor, "natchok-var")?;
        if let Some(id) = selected {
            let card = self.instance(&id)?;
            let search = literal(json!({
                "sourceId":source_id,"sourceGeneration":source_generation,
                "actor":actor,"turn":self.state.turn,"sequence":self.state.sequence,
                "cards":[{"id":card.id,"generation":card.entry_generation,"key":card.secret_key}],
            }))?;
            self.state.doomed_searches.get_or_insert_default().push(search);
        }
        self.after_action(actor, true)
    }

    /// The conflict card's printed search outcome.
    fn search_outcome_kind(&self, id: &str) -> EngineResult<Option<ConflictBehaviorSearchOutcome>> {
        use ConflictBehaviorSearchOutcome as Kind;
        for kind in [Kind::Unrest, Kind::Raid, Kind::Friend, Kind::Motives, Kind::Press] {
            if self.printed_conflict_is(id, |conflict| conflict.search_outcome == Some(kind))? {
                return Ok(Some(kind));
            }
        }
        Ok(None)
    }

    // ts: Engine.searchOutcomeCards
    fn search_outcome_cards(&self, id: &str) -> EngineResult<Vec<String>> {
        let friend = self.search_outcome_kind(id)? == Some(ConflictBehaviorSearchOutcome::Friend);
        let actor = self.conflict(id)?.initiator_seat.clone();
        let own_race = &faction(&self.state, &actor)?.race;
        let mut cards = Vec::new();
        for card_id in self.deck(&actor) {
            let card = self.instance(&card_id)?;
            let definition = self.def(card)?;
            if definition.primary_type == CardType::Character
                && (friend
                    || definition.name == "Natchok Var"
                    || (self.race(card)?.is_some_and(|race| !race.is_empty())
                        && !self.loyal_to(card, Some("Neutral"))?
                        && !self.loyal_to(card, Some(own_race))?))
            {
                cards.push(card_id);
            }
        }
        Ok(cards)
    }

    // ts: Engine.beginSearchOutcome, after the caller's source, won and blanking checks
    pub(super) fn begin_search_outcome(&mut self, id: &str) -> EngineResult<bool> {
        use ConflictBehaviorSearchOutcome as Kind;
        let conflict = self.conflict(id)?;
        let Some(kind) = self.search_outcome_kind(id)? else {
            return Ok(false);
        };
        if conflict.status != ConflictStateStatus::Resolved {
            return Ok(false);
        }
        let actor = conflict.initiator_seat.clone();
        let margin = conflict.support - conflict.opposition;
        let source = conflict.card_instance_id.clone()
            .ok_or(EngineError::Invariant("a search outcome without its card source"))?;
        if kind == Kind::Press {
            self.conflict_mut(id)?.search_outcome_done = Some(true);
            let race = faction(&self.state, &actor)?.race.clone();
            return self.with_conflict_benefit(id, |engine| {
                let rule_id = format!("press-{}", engine.state.next_serial);
                engine.state.next_serial += 1;
                let turn = engine.state.turn;
                let rule = literal(json!({
                    "id": rule_id, "kind": "good-press", "sourceId": source, "actorSeat": actor, "race": race,
                    "amount": margin, "startTurn": turn + 1, "endTurn": turn + 1, "passedSeats": [],
                }))?;
                engine.state.turn_rules.get_or_insert_default().push(rule);
                engine.record_benefit(json!({"kind": "turnRule", "seatId": actor, "amount": 1, "ruleEffectId": rule_id}))?;
                Ok(false)
            });
        }
        if kind == Kind::Unrest {
            let location = conflict.target_location_id.clone().unwrap_or_default();
            let generation = conflict.target_location_generation;
            self.conflict_mut(id)?.search_outcome_done = Some(true);
            let live = self.state.instances.get(&location)
                .is_some_and(|card| self.in_play(card) && Some(card.entry_generation) == generation);
            if live {
                self.with_conflict_benefit(id, |engine| engine.planet_wide_unrest(&actor, &source, &location, margin))?;
            }
            return Ok(false);
        }
        let cards = self.search_outcome_cards(id)?;
        let motives = kind == Kind::Motives;
        let mut options = Vec::new();
        let mut entries = Map::new();
        for card_id in &cards {
            let card = self.instance(card_id)?;
            if !motives {
                options.push(json!({"id": card_id, "label": self.def(card)?.name}));
            }
            entries.insert(card_id.clone(), json!(card.entry_generation));
        }
        if motives {
            options = vec![
                json!({"id": "draw", "label": "Draw four cards"}),
                json!({"id": "lose", "label": "Target loses one influence"}),
                json!({"id": "agenda", "label": "Target shuffles their non-Major Agenda"}),
            ];
        }
        if options.is_empty() {
            self.conflict_mut(id)?.search_outcome_done = Some(true);
            self.mark_raid_search("A conflict shuffled a deck (REV01).");
            self.finish_search(&actor, &[])?;
            self.finish_raid_gain(id)?;
            return Ok(false);
        }
        let kind_name = match kind {
            Kind::Raid => "raid",
            Kind::Friend => "friend",
            Kind::Motives => "motives",
            Kind::Press => "press",
            Kind::Unrest => "unrest",
        };
        let partial = json!({
            "questionSourceId": source,
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": if motives { "public" } else { "chooser" },
            "prompt": if motives { "Choose Ulterior Motives' result." } else { "Choose a character from your deck." },
            "publicPrompt": if motives {
                format!("{} is choosing a result.", self.name(&actor))
            } else {
                format!("{} is searching their deck.", self.name(&actor))
            },
            "options": options,
            "min": 1,
            "max": 1,
        });
        let resume = Map::from_iter([
            ("flow".to_owned(), json!("search-outcome")),
            ("conflictId".to_owned(), json!(id)),
            ("turn".to_owned(), json!(self.state.turn)),
            ("kind".to_owned(), json!(kind_name)),
            ("entries".to_owned(), Value::Object(entries)),
        ]);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(true)
    }

    /// Planet-wide Unrest's result on the conflict's target location.
    fn planet_wide_unrest(&mut self, actor: &str, source: &str, location: &str, margin: i64) -> EngineResult<()> {
        let rotate = literal(json!({"op": "rotateTargetIfReady", "record": true}))?;
        let target = [location.to_owned()];
        self.apply_ops(actor, source, &[rotate], &target)?;
        for n in 1..=margin.max(0).div_euclid(5) {
            let skip = format!("ready-skip-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let turn = self.state.turn + n;
            let card = self.instance_mut(location)?;
            let generation = card.entry_generation;
            card.ready_skips.get_or_insert_default().push(crate::model::CardInstanceReadySkips {
                id: skip.clone(), turn, generation,
            });
            let controller = card.controller_seat.clone();
            self.record_benefit(json!({
                "kind": "readySkip", "seatId": controller, "amount": 1, "targetInstanceId": location,
                "targetEntryGeneration": generation, "combatRestrictionId": skip, "effectTurn": turn,
            }))?;
        }
        let card = self.instance_mut(location)?;
        card.chaos = 0;
        card.construction_tokens = Some(0);
        card.sponsorship_investment = Some(0);
        use crate::model::MarkName;
        for mark in [MarkName::Destiny, MarkName::Conspiracy, MarkName::Doom, MarkName::Strife, MarkName::Shadow, MarkName::Vorlon] {
            let amount = self.instance(location)?.marks.get(mark).unwrap_or(0);
            if amount != 0 {
                let op = literal(json!({"op": "removeMark", "mark": mark, "amount": amount}))?;
                self.apply_ops(actor, source, &[op], &target)?;
            }
        }
        Ok(())
    }

    // ts: Engine.finishSearchOutcome, the search-outcome flow
    pub(super) fn finish_raid_outcome(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let kind = pending.resume.get("kind").and_then(Value::as_str).unwrap_or_default().to_owned();
        let id = pending.resume.get("conflictId").and_then(Value::as_str).unwrap_or_default();
        let valid = self.state.conflicts.iter().any(|conflict| {
            conflict.id == id
                && conflict.initiator_seat == actor
                && conflict.status == ConflictStateStatus::Resolved
                && !conflict.search_outcome_done.unwrap_or(false)
        }) && self.state.resolving_conflict_id.as_deref() == Some(id)
            && pending.resume.get("turn").and_then(Value::as_i64) == Some(self.state.turn);
        if !valid {
            return Err(EngineError::Rejected("That result changed.".to_owned()));
        }
        let source = self.conflict(id)?.card_instance_id.clone()
            .ok_or(EngineError::Invariant("a search outcome without its card source"))?;
        if kind == "motives" {
            let target = self.conflict(id)?.target_faction_seat.clone()
                .ok_or(EngineError::Invariant("Ulterior Motives without a target faction"))?;
            self.with_conflict_benefit(id, |engine| engine.ulterior_motives(actor, &source, &target, option))?;
        } else {
            let generation = pending.resume.get("entries")
                .and_then(|entries| entries.get(option))
                .and_then(Value::as_i64);
            if self.state.instances.get(option).map(|card| card.entry_generation) != generation
                || !self.search_outcome_cards(id)?.iter().any(|card| card == option)
            {
                return Err(EngineError::Rejected("That deck entry changed.".to_owned()));
            }
            self.with_conflict_benefit(id, |engine| {
                engine.mark_raid_search("A conflict searched and shuffled a private deck (REV01/REV03).");
                engine.finish_search(actor, &[option])
            })?;
            if kind == "friend" {
                let turn = self.state.turn + 1;
                let card = self.instance_mut(option)?;
                card.retrieved_sponsor_half = Some(Box::new(crate::model::CardInstanceRetrievedSponsorHalf {
                    turn, generation: card.entry_generation, actor: actor.to_owned(),
                }));
            }
        }
        self.conflict_mut(id)?.search_outcome_done = Some(true);
        self.finish_raid_gain(id)?;
        self.continue_resolved_conflict(id)
    }

    /// Ulterior Motives' chosen result.
    fn ulterior_motives(&mut self, actor: &str, source: &str, target: &str, option: &str) -> EngineResult<()> {
        match option {
            "draw" => {
                let op = literal(json!({"op": "drawCards", "amount": 4}))?;
                self.apply_ops(actor, source, &[op], &[])
            }
            "lose" => {
                let op = literal(json!({"op": "loseInfluence", "amount": 1}))?;
                self.apply_ops(actor, source, &[op], &[format!("seat:{target}")])
            }
            "agenda" => {
                let mut agendas = Vec::new();
                for card in super::helpers::controlled(&self.state.instances, target) {
                    if card.zone == crate::model::ZoneName::Agenda
                        && !self.behavior(card)?.is_some_and(|b| b.agenda.as_ref().is_some_and(|a| a.major))
                    {
                        agendas.push((card.id.clone(), card.owner_seat.clone()));
                    }
                }
                for (agenda, owner) in &agendas {
                    self.top_deck_entry(agenda, owner)?;
                }
                if !agendas.is_empty() {
                    self.shuffle_owned_deck(target, "ulterior-motives")?;
                }
                Ok(())
            }
            _ => Err(EngineError::Rejected("Choose an offered result.".to_owned())),
        }
    }

    fn mark_raid_search(&mut self, reason: &str) {
        if self.context.aftermath_play_context_id.is_none()
            && let Some(id) = self.context.conflict_reward_context_id.clone()
        {
            self.mark_conflict_irreversible(&id, reason);
        }
    }

    // ts: Engine.finishRaidGain
    fn finish_raid_gain(&mut self, id: &str) -> EngineResult<()> {
        if !self.printed_conflict_is(id, |conflict| {
            conflict.search_outcome == Some(ConflictBehaviorSearchOutcome::Raid)
        })? {
            return Ok(());
        }
        let conflict = self.conflict(id)?;
        let actor = conflict.initiator_seat.clone();
        if self.state.isa.exists && !self.active_isa_members().contains(&actor) {
            return Ok(());
        }
        let source = conflict.card_instance_id.clone()
            .ok_or(EngineError::Invariant("a Raid reward has no card source"))?;
        let gain = literal(json!({"op": "gainInfluence", "amount": 1}))?;
        self.with_conflict_benefit(id, |engine| engine.apply_ops(&actor, &source, &[gain], &[]))
    }
}
