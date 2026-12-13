//! The effect ops and ability fields an activation adds to `applyOps` and the target checks
//! (gameplay spine, milestone 35).

use super::{
    Engine,
    draw::DrawKind,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal},
    random::random_shuffle,
    sponsor_costs::tension_key,
};
use crate::model::{
    CardInstance, CardType, ConflictStateStatus, DirectedChangeRecordKind, DrawRecordKind,
    ResponseCardPolicy, ZoneName, js,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

// Exact printable-word predicate for an explicit Vorlon requirement.
fn explicit_vorlon_requirement(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    let word = |character: char| character.is_ascii_alphanumeric() || character == '_';
    for (offset, start) in lower.char_indices() {
        if !matches!(start, 'r' | 'm') || lower.get(..offset).and_then(|prefix| prefix.chars().next_back()).is_some_and(word) {
            continue;
        }
        let Some(tail) = lower.get(offset..).and_then(|tail| {
            ["requires", "require", "must have"].iter().find_map(|prefix| {
                tail.strip_prefix(*prefix).filter(|rest| rest.starts_with(char::is_whitespace))
            })
        }) else { continue; };
        let mut tokens = tail.split_whitespace();
        let Some(first) = tokens.next() else { continue; };
        let race = if first.bytes().all(|byte| byte.is_ascii_digit())
            || matches!(first, "a" | "one" | "two" | "three" | "four" | "five" | "six" | "seven" | "eight" | "nine" | "ten")
        {
            tokens.next()
        } else {
            Some(first)
        };
        if race == Some("vorlon") && tokens.next().is_some_and(|token| {
            token.strip_prefix("marks").or_else(|| token.strip_prefix("mark"))
                .is_some_and(|suffix| !suffix.starts_with(word))
        }) {
            return true;
        }
    }
    false
}

impl Engine {
    // ts: Engine.applyOps, the returnTopFleetToHand op
    pub(crate) fn return_top_fleet_to_hand(&mut self, actor: &str, op: &Value) -> EngineResult<()> {
        self.reconcile_discard_ledger()?;
        let race = op.get("race").and_then(Value::as_str);
        let mut fleet = None;
        for id in self.checked_discard_pile(actor, &[])? {
            let card = self.state.instances.get(&id)
                .ok_or(EngineError::Invariant("returnTopFleetToHand: a discarded card"))?;
            if self.def(card)?.primary_type == CardType::Fleet && self.loyal_to(card, race)? {
                fleet = Some(id);
                break;
            }
        }
        let fleet = fleet.ok_or_else(|| EngineError::Rejected("There is no matching fleet in your discard pile.".to_owned()))?;
        self.move_zone(&fleet, ZoneName::Hand)?;
        self.instance_mut(&fleet)?.face_down = true;
        Ok(())
    }

    // ts: Engine.applyOps, the sponsorTargetFromDiscardToSupport op
    pub(crate) fn sponsor_target_from_discard_to_support(&mut self, actor: &str, targets: &[String]) -> EngineResult<()> {
        let location = targets.first().and_then(|id| self.state.instances.get(id))
            .filter(|card| card.zone == ZoneName::Discard
                && self.def(card).is_ok_and(|definition| definition.primary_type == CardType::Location))
            .map(|card| card.id.clone())
            .ok_or_else(|| EngineError::Rejected("Choose a location in a discard pile.".to_owned()))?;
        if !self.identity_allows(&*self.def(self.instance(&location)?)?, None)? {
            return Err(EngineError::Rejected("That location identity cannot enter play.".to_owned()));
        }
        self.enter_play_sponsored(&location, ZoneName::Support, actor, actor, None)?;
        let card = self.instance_mut(&location)?;
        card.suppressed = false;
        card.captured_from_seat = None;
        card.capture_method = None;
        card.suppression_cleared_until_eot = false;
        let name = self.def(self.instance(&location)?)?.name.clone();
        let summary = format!("{} sponsors {} from discard.", self.name(actor), name);
        self.log("public", &summary, None)
    }

    // ts: Engine.applyOps, the clearSuppressionUntilEot op
    pub(crate) fn clear_suppression_until_eot(&mut self, actor: &str, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let location = targets.first().and_then(|id| self.state.instances.get(id))
            .filter(|card| self.def(card).is_ok_and(|definition| definition.primary_type == CardType::Location))
            .map(|card| card.id.clone())
            .ok_or_else(|| EngineError::Rejected("Choose a captured location.".to_owned()))?;
        // ts: grantActionEffect(source, location, "clearSuppression"), amount undefined
        let target = self.instance(&location)?;
        let granted = if !self.effect_source_applies(self.instance(source_id)?, target, None, &[])? {
            true
        } else if let Some(action_id) = self.ongoing_action_id(source_id)? {
            let grant = crate::model::ActionGrant {
                action_id,
                target_id: location.clone(),
                generation: target.entry_generation,
                turn: self.state.turn,
                kind: crate::model::ActionGrantKind::ClearSuppression,
                sustain_action_id: None,
                amount: None,
                ability: None,
                seat_id: None,
            };
            self.state.action_grants.get_or_insert_default().push(grant);
            true
        } else {
            false
        };
        if !granted {
            let card = self.instance_mut(&location)?;
            card.suppressed = false;
            card.suppression_cleared_until_eot = true;
        }
        let name = self.def(self.instance(&location)?)?.name.clone();
        let summary = format!("{} may use {}'s effect text this turn.", self.name(actor), name);
        self.log("public", &summary, None)
    }
    // ts: Engine.finishFilteredSearch, which takes the cards of the actor's deck custody whoever owns them
    fn finish_filtered_search_entries(&mut self, actor: &str, entries: &[crate::model::IdGeneration]) -> EngineResult<()> {
        for entry in entries {
            self.move_zone(&entry.id, ZoneName::Hand)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(&entry.id)?;
            card.face_down = true;
            card.secret_key = format!("hand-{actor}-{serial}");
        }
        let remaining = self.deck(actor);
        let order = random_shuffle(&mut self.state, remaining, &format!("filtered-search:{actor}"))?;
        let order = self.set_deck_order(actor, order)?;
        for (index, id) in order.into_iter().enumerate() {
            self.move_zone(&id, ZoneName::Deck)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(&id)?;
            card.face_down = true;
            card.secret_key = format!("deck-{actor}-{serial}-{index}");
        }
        self.log("public", &format!("{} takes {} card(s) into hand and shuffles their deck.", self.name(actor), entries.len()), None)
    }

    pub(super) fn finish_servants_deck_search(&mut self, actor: &str, source: &str) -> EngineResult<()> {
        let mut selected = Vec::new();
        let source_generation = self.instance(source)?.entry_generation;
        for id in self.deck(actor) {
            let card = self.instance(&id)?;
            let definition = self.def(card)?;
            let text = definition.effective_text_by_ruleset.get(&self.state.manifest.ruleset_id)
                .unwrap_or(&definition.printed_text);
            if definition.printed_marks.vorlon.unwrap_or(0) > 0 || explicit_vorlon_requirement(text) {
                selected.push(crate::model::IdGeneration { id, generation:card.entry_generation });
                break;
            }
        }
        self.finish_filtered_search_entries(actor, &selected)?;
        if self.state.phase == crate::model::PhaseName::Action && let Some(entry) = selected.first() {
            let card = self.instance(&entry.id)?;
            let trace = literal(json!({
                "sourceId":source,"sourceGeneration":source_generation,"actor":actor,"turn":self.state.turn,
                "sequence":self.state.sequence,"cards":[{"id":card.id,"generation":card.entry_generation,"key":card.secret_key}],
            }))?;
            self.state.doomed_searches.get_or_insert_default().push(trace);
        }
        Ok(())
    }

    fn shadow_medallion_match(&self, card: &CardInstance) -> EngineResult<bool> {
        Ok(card.definition_id == "owner:1732"
            || self.definition_played_mark(self.content.definition(&card.definition_id), crate::model::MarkName::Shadow)?)
    }

    pub(super) fn open_shadow_medallion_search(&mut self, actor: &str, source: &str) -> EngineResult<()> {
        let source_card = self.instance(source)?;
        let generation = source_card.entry_generation;
        let mut options = Vec::new();
        let mut ids = Vec::new();
        let mut generations = Map::new();
        for id in self.deck(actor) {
            let card = self.instance(&id)?;
            if self.shadow_medallion_match(card)? {
                options.push(json!({"id":card.id,"label":self.def(card)?.name}));
                generations.insert(card.id.clone(), json!(card.entry_generation));
                ids.push(id);
            }
        }
        if ids.is_empty() {
            return self.finish_filtered_search_entries(actor, &[]);
        }
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("filtered-deck-search"));
        if self.state.phase == crate::model::PhaseName::Action {
            resume.insert("trace".to_owned(), json!({"sourceId":source,"sourceGeneration":generation}));
        }
        resume.insert("filter".to_owned(), json!("shadow-requirement"));
        resume.insert("generations".to_owned(), Value::Object(generations));
        resume.insert("ids".to_owned(), json!(ids));
        let choice = self.choice(json!({
            "questionSourceId":source,"chooserSeat":actor,"kind":"list","optional":false,"visibility":"chooser",
            "prompt":"Choose a matching card from your deck.",
            "publicPrompt":format!("{} is searching their deck.", self.name(actor)),
            "options":options,"min":1,"max":1,
        }),literal(Value::Object(resume))?)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishFilteredSearch, the reveal through Engine.agendaRoundInformationPrefix
    /// Each revealed card pays the agenda round's information fee; the reveal stops at the first unpaid one.
    pub(crate) fn reveal_filtered_search(&mut self, actor: &str, ids: &[String]) -> EngineResult<()> {
        let mut names = Vec::new();
        for id in ids {
            let fee = self.agenda_round_fee(actor)?;
            if fee != 0.0 && !fee.is_nan() && self.pay_influence(actor, fee)?.is_some() {
                break;
            }
            names.push(self.def(self.instance(id)?)?.name.clone());
        }
        if names.is_empty() {
            return Ok(());
        }
        self.log("public", &format!("{} reveals {}.", self.name(actor), names.join(", ")), None)
    }

    pub(super) fn finish_shadow_medallion_search(
        &mut self, actor: &str, option: &str, pending: &crate::model::PendingChoice,
    ) -> EngineResult<()> {
        let card = self.instance(option)?;
        if !pending.resume.get("ids").and_then(Value::as_array).is_some_and(|ids| {
            ids.iter().any(|id| id.as_str() == Some(option))
        }) || !self.deck(actor).iter().any(|id| id == option)
            || !self.matches_deck_search(card, pending.resume.get("filter").and_then(Value::as_str).unwrap_or_default())?
        {
            return rejected("That card is not a legal search selection.");
        }
        let generation = pending.resume.get("generations").and_then(|entries| entries.get(option))
            .and_then(Value::as_i64);
        if generation != Some(card.entry_generation) {
            return rejected("That search entry changed.");
        }
        let entry = crate::model::IdGeneration { id:option.to_owned(), generation:card.entry_generation };
        if pending.resume.get("reveal").and_then(Value::as_bool) == Some(true) {
            self.reveal_filtered_search(actor, &[option.to_owned()])?;
        }
        self.finish_filtered_search_entries(actor, &[entry])?;
        if let Some(Value::Object(trace)) = pending.resume.get("trace") {
            let mut row = trace.clone();
            let card = self.instance(option)?;
            row.insert("actor".to_owned(), json!(actor));
            row.insert("turn".to_owned(), json!(self.state.turn));
            row.insert("sequence".to_owned(), json!(self.state.sequence));
            row.insert("cards".to_owned(), json!([{
                "id":card.id,"generation":card.entry_generation,"key":card.secret_key,
            }]));
            self.state.doomed_searches.get_or_insert_default().push(literal(Value::Object(row))?);
        }
        Ok(())
    }

    // ts: Engine.responseKulanFleets
    pub(super) fn kulan_fleets(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<Vec<&CardInstance>> {
        let mut fleets = Vec::new();
        for card in self.state.instances.values() {
            if card.zone != ZoneName::Discard {
                continue;
            }
            let definition = self.def(card)?;
            if definition.primary_type == CardType::Fleet
                && definition.printed_abilities.military.unwrap_or(0) <= 4
                && self.identity_allows(&definition, Some(actor))?
                && self.flagship_control_allowed(card, actor)?
                && self.play_definition_allowed(&definition, Some(actor))?
                && self.fleet_leader_admission_allowed(source, card)?
            {
                fleets.push(card);
            }
        }
        Ok(fleets)
    }

    // ts: Engine.continuitySheridan
    fn continuity_sheridan(&self, card: &CardInstance) -> EngineResult<bool> {
        let Some(base) = self.content.definition("owner:735") else {
            return Ok(false);
        };
        let definition = self.def(card)?;
        Ok(definition.identity_key == base.identity_key
            || self.other_character_version(&definition, base)?)
    }

    // ts: Engine.otherCharacterVersion
    pub(super) fn other_character_version(
        &self,
        a: &crate::model::CardDefinition,
        b: &crate::model::CardDefinition,
    ) -> EngineResult<bool> {
        if a.primary_type != CardType::Character
            || b.primary_type != CardType::Character
            || a.identity_key == b.identity_key
        {
            return Ok(false);
        }
        if a.personality_key
            .as_deref()
            .is_some_and(|key| !key.is_empty() && b.personality_key.as_deref() == Some(key))
        {
            return Ok(true);
        }
        let first = self.definition_behavior(a)?;
        let second = self.definition_behavior(b)?;
        let first = first.as_ref().and_then(|behavior| behavior.character.as_deref());
        let second = second.as_ref().and_then(|behavior| behavior.character.as_deref());
        let group = first.and_then(|c| c.personality_group.as_deref());
        if group.is_some_and(|group| {
            !group.is_empty() && second.and_then(|c| c.personality_group.as_deref()) == Some(group)
        }) {
            return Ok(true);
        }
        let names = |character: Option<&crate::model::CharacterBehavior>, name: &str| {
            character.is_some_and(|c| {
                [&c.personality_names, &c.can_replace_named, &c.replaceable_by_names]
                    .into_iter()
                    .any(|list| list.iter().flatten().any(|entry| entry == name))
                    || c.named_successor.as_ref().is_some_and(|next| next.name == name)
            })
        };
        Ok(names(first, &b.name) || names(second, &a.name))
    }

    /// The `legend` clause of `activatedTargetLegal`: a card is attached to a Sheridan in play.
    pub(super) fn legend_has_sheridan(&self) -> EngineResult<bool> {
        for card in self.state.instances.values() {
            if !self.in_play(card) {
                continue;
            }
            if let Some(host) = card
                .attached_to
                .as_deref()
                .and_then(|id| self.state.instances.get(id))
                && self.in_play(host)
                && self.continuity_sheridan(host)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.fixedRaceTensionDestinations
    pub(super) fn fixed_race_tension_destinations(&self, race: &str) -> Vec<String> {
        let mut destinations: Vec<String> = Vec::new();
        if self.state.civil_war_races.iter().any(|war| war == race) {
            for seat in active_factions(&self.state).filter(|seat| seat.race == race) {
                let political = self.political_race(seat);
                if !destinations.contains(&political) {
                    destinations.push(political);
                }
            }
        }
        if destinations.is_empty() {
            destinations.push(race.to_owned());
        }
        destinations
    }

    // ts: the raiseTensionRace branch of Engine.finishActivate
    pub(super) fn raise_race_tension(
        &mut self,
        actor: &str,
        race: &str,
        destination: Option<&str>,
        causer: &str,
    ) -> EngineResult<()> {
        let from = self.political_race(faction(&self.state, actor)?);
        let to = match destination {
            Some(destination) => destination.to_owned(),
            None => self.fixed_race_tension_destinations(race).into_iter().next()
                .ok_or(EngineError::Invariant("a tension destination"))?,
        };
        let key = tension_key(&from, &to);
        let before = self.state.tensions.get(&key).copied().unwrap_or(2);
        self.set_tension(&key, before as f64 + 1.0, Some(causer))?;
        let after = self.state.tensions.get(&key).copied().unwrap_or(2);
        self.record_tension_change(&key, (after - before) as f64)
    }

    /// The newest change of this kind since the actor's last substantive action.
    fn reversible_change(
        &self,
        actor: &str,
        kind: DirectedChangeRecordKind,
        race: Option<&str>,
    ) -> EngineResult<Option<usize>> {
        let since = faction(&self.state, actor)?.last_substantive_sequence;
        for (index, change) in self.state.change_log.iter().enumerate().rev() {
            if change.kind != kind || change.reversed || change.sequence <= since {
                continue;
            }
            if kind == DirectedChangeRecordKind::Tension {
                if change.tension_key.as_deref().is_some_and(|key| !key.is_empty()) {
                    return Ok(Some(index));
                }
                continue;
            }
            let Some(seat) = change.unrest_seat_id.as_deref().filter(|seat| !seat.is_empty())
            else {
                continue;
            };
            if let Some(race) = race
                && faction(&self.state, seat)?.race != race
            {
                continue;
            }
            return Ok(Some(index));
        }
        Ok(None)
    }

    // ts: the reverseLastTensionChange op of Engine.applyApplicableOps
    pub(super) fn reverse_last_tension_change(&mut self, actor: &str) -> EngineResult<()> {
        let Some(index) =
            self.reversible_change(actor, DirectedChangeRecordKind::Tension, None)?
        else {
            return rejected("There is no tension change to reverse.");
        };
        let change = self
            .state
            .change_log
            .get(index)
            .ok_or(EngineError::Invariant("a tension change"))?;
        let (key, amount) = (
            change
                .tension_key
                .clone()
                .ok_or(EngineError::Invariant("a tension change key"))?,
            change.amount,
        );
        let before = self.state.tensions.get(&key).copied().unwrap_or(2);
        self.set_tension(&key, (before - amount) as f64, None)?;
        self.mark_change_reversed(index)?;
        let summary = format!("{} reverses a tension change.", self.name(actor));
        self.log("public", &summary, None)
    }

    // ts: the reverseLastUnrestChange op of Engine.applyApplicableOps
    pub(super) fn reverse_last_unrest_change(
        &mut self,
        actor: &str,
        source_id: &str,
        race: Option<&str>,
    ) -> EngineResult<()> {
        let race = race.filter(|race| !race.is_empty());
        let Some(index) =
            self.reversible_change(actor, DirectedChangeRecordKind::Unrest, race)?
        else {
            return rejected("There is no unrest change to reverse.");
        };
        let change = self
            .state
            .change_log
            .get(index)
            .ok_or(EngineError::Invariant("an unrest change"))?;
        let (seat, amount) = (
            change
                .unrest_seat_id
                .clone()
                .ok_or(EngineError::Invariant("an unrest change seat"))?,
            change.amount,
        );
        let proposed = (faction(&self.state, &seat)?.unrest - amount) as f64;
        self.set_unrest(&seat, proposed, source_id, actor)?;
        self.mark_change_reversed(index)?;
        let summary = format!("{} reverses an unrest change.", self.name(actor));
        self.log("public", &summary, None)
    }

    fn mark_change_reversed(&mut self, index: usize) -> EngineResult<()> {
        self.state
            .change_log
            .get_mut(index)
            .ok_or(EngineError::Invariant("a reversed change"))?
            .reversed = true;
        Ok(())
    }

    /// The conflict a conflict op names, or the first initiated one.
    fn op_conflict(&self, targets: &[String]) -> Option<usize> {
        let conflicts = &self.state.conflicts;
        conflicts
            .iter()
            .position(|conflict| Some(&conflict.id) == targets.first())
            .or_else(|| {
                conflicts
                    .iter()
                    .position(|conflict| conflict.status == ConflictStateStatus::Initiated)
            })
    }

    // ts: the grantParticipantHalfDamage op of Engine.applyApplicableOps
    pub(super) fn grant_participant_half_damage(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let Some(index) = self.op_conflict(targets) else {
            return rejected("Choose a conflict.");
        };
        let action_id = self.ongoing_action_id(source_id)?;
        let turn = self.state.turn;
        let conflict = self
            .state
            .conflicts
            .get_mut(index)
            .ok_or(EngineError::Invariant("a conflict"))?;
        if let Some(action_id) = action_id.filter(|id| !id.is_empty()) {
            let grant = literal(json!({
                "actionId": action_id,
                "targetId": conflict.id,
                "generation": 0,
                "turn": turn,
                "kind": "participantHalfDamage",
                "seatId": actor,
            }))?;
            self.state.action_grants.get_or_insert_default().push(grant);
        } else if !conflict.participant_half_damage_seats.iter().any(|seat| seat == actor) {
            conflict.participant_half_damage_seats.push(actor.to_owned());
        }
        Ok(())
    }

    // ts: the cancelConflict op of Engine.applyApplicableOps, with cancelChosenConflict
    pub(super) fn cancel_effect_conflict(&mut self, targets: &[String]) -> EngineResult<()> {
        let Some(index) = self.op_conflict(targets) else {
            return Ok(());
        };
        let id = self
            .state
            .conflicts
            .get(index)
            .ok_or(EngineError::Invariant("a conflict"))?
            .id
            .clone();
        self.cancel_chosen_conflict(&id)
    }

    // ts: the suppressTextUntilEot op of Engine.applyApplicableOps
    pub(super) fn suppress_text(
        &mut self,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let any_card = op.get("anyCard").and_then(Value::as_bool) == Some(true);
        let target = targets.first().and_then(|id| self.state.instances.get(id));
        let Some(target) = target else {
            return rejected("Choose a matching card in play.");
        };
        if !self.in_play(target) || (!any_card && !self.is_effective_enhancement(target)?) {
            return rejected("Choose a matching card in play.");
        }
        let behavior = self.behavior(target)?;
        let protected = self.reader().card_irrevocable(target)?
            || behavior.as_ref().is_some_and(|b| {
                b.enhancement.as_deref().is_some_and(|e| {
                    e.presidential_coup == Some(true) || e.cannot_be_blanked == Some(true)
                }) || b
                    .character
                    .as_ref()
                    .is_some_and(|c| c.cannot_be_blanked == Some(true))
            });
        if protected {
            if !any_card {
                return rejected("That enhancement cannot be negated.");
            }
            let summary = format!("{} cannot be blanked.", self.def(target)?.name);
            return self.log("public", &summary, None);
        }
        let (id, seat, generation, host) = (
            target.id.clone(),
            target.controller_seat.clone(),
            target.entry_generation,
            target.attached_to.clone(),
        );
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let suppression = format!("text-suppression-{serial}");
        let mut entry = json!({
            "id": suppression,
            "sourceId": source_id,
            "turn": self.state.turn,
            "generation": generation,
        });
        if let Some(action_id) = self.ongoing_action_id(source_id)?
            && let Some(fields) = entry.as_object_mut()
        {
            fields.insert("cardActionId".to_owned(), json!(action_id));
        }
        let entry = literal(entry)?;
        self.state
            .instances
            .get_mut(&id)
            .ok_or(EngineError::Invariant("a suppressed card"))?
            .text_suppressions
            .get_or_insert_default()
            .push(entry);
        self.reconcile_attached_mark_purges()?;
        self.record_benefit(json!({
            "kind": "textSuppression",
            "seatId": seat,
            "amount": 1,
            "targetInstanceId": id,
            "targetEntryGeneration": generation,
            "combatRestrictionId": suppression,
        }))?;
        if let Some(host) = host
            && self.state.instances.get(&host).is_some_and(|card| self.in_play(card))
        {
            self.check_neutralization(&host)?;
        }
        Ok(())
    }

    // ts: Engine.crusadeDraw
    /// `answer` is the host and the generation it was offered with.
    pub(crate) fn crusade_draw(&mut self, actor: &str, answer: &str) -> EngineResult<()> {
        let mut parts = answer.split(':');
        let host_id = parts.next().unwrap_or_default();
        let generation = parts.next();
        let Some(host) = self.state.instances.get(host_id) else {
            return rejected("That Crusade enhancement is not available.");
        };
        if host.controller_seat != actor
            || self.state.crusade_host_id.get(actor).and_then(|id| id.as_deref()) != Some(host_id)
            || !self.in_play(host)
            || self.host_text_blanked(host)?
            || generation.is_some_and(|text| text.parse() != Ok(host.entry_generation))
        {
            return rejected("That Crusade enhancement is not available.");
        }
        if host.rotated || host.neutralized {
            return rejected("A Crusade must be ready to draw.");
        }
        let generation = host.entry_generation;
        let mut order = self
            .state
            .crusade_order
            .get(actor)
            .cloned()
            .unwrap_or_default();
        if order.is_empty() {
            let summary = format!("{} finds the Crusade pile empty.", self.name(actor));
            self.log("public", &summary, None)?;
            self.mark_rotated(host_id)?;
        } else {
            let top = order.remove(0);
            if self
                .state
                .instances
                .get(&top)
                .is_none_or(|card| card.zone != ZoneName::Crusade)
            {
                return Err(EngineError::Invariant("Crusade pile is corrupt."));
            }
            self.state.crusade_order.insert(actor.to_owned(), order)?;
            self.move_zone(&top, ZoneName::Hand)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self
                .state
                .instances
                .get_mut(&top)
                .ok_or(EngineError::Invariant("a Crusade card"))?;
            card.face_down = true;
            card.secret_key = format!("hand-{}-{serial}", card.id);
            let kind = DrawKind {
                kind: DrawRecordKind::CardEffect,
                influence_paid: None,
            };
            self.record_draw(actor, &top, kind, Some((host_id.to_owned(), generation)))?;
            self.mark_rotated(host_id)?;
            let summary = format!("{} draws from the Crusade pile.", self.name(actor));
            self.log("public", &summary, None)?;
        }
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: the retrieveTopNamedDiscard and retrieveDiscardToHand ops of Engine.applyApplicableOps
    pub(super) fn retrieve_top_named(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
    ) -> EngineResult<()> {
        let name = op.get("name").and_then(Value::as_str).unwrap_or_default();
        // `orderedDiscard` accepts no unordered tail.
        let pile = self.checked_discard_pile(actor, &[])?;
        let unknown = self.state.discard_unknown.as_ref().and_then(|u| u.get(actor));
        if unknown.is_some_and(|tail| !tail.is_empty()) {
            return rejected("Discard history is unavailable; do not infer order from instance enumeration.");
        }
        let mut found = None;
        for id in &pile {
            let card = self.instance(id)?;
            if card.zone == ZoneName::Discard && self.def(card)?.name == name {
                found = Some((id.clone(), self.def(card)?.name.clone()));
                break;
            }
        }
        let Some((id, card_name)) = found else {
            return rejected("No matching card is in your ordered discard pile.");
        };
        if self.instance(&id)?.owner_seat != actor {
            return rejected("Choose a card in your discard pile.");
        }
        // The nested `applyOps` on the picked card.
        let targets = [id.clone()];
        if self.def(self.instance(source_id)?)?.primary_type == CardType::Group
            && self.card_targets_accept(actor, source_id, &[id.as_str()], &targets)?
        {
            self.note_group_service_targets(source_id, &targets)?;
        }
        let summary = format!("{} reveals {card_name} from discard.", self.name(actor));
        self.log("public", &summary, None)?;
        self.state.pending_discard_retrieval =
            Some(literal(json!({ "cardId": id, "seatId": actor }))?);
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let operation = literal(json!({
            "id": format!("op-{serial}"),
            "kind": "discardRetrieval",
            "seatId": actor,
            "amount": 1,
            "reversible": true,
            "reversed": false,
            "targetInstanceId": id,
            "sourceInstanceId": source_id,
        }))?;
        self.state.operations.push(operation);
        Ok(())
    }

    /// The prompt of `responsePrompt` or `continuityPrompt`, over these cards.
    fn card_effect_prompt(
        &mut self,
        actor: &str,
        source_id: &str,
        flow: &str,
        kind: &str,
        cards: &[(String, String)],
        private: bool,
    ) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let name = self.def(source)?.name.clone();
        let generation = source.entry_generation;
        let mut entries = Map::new();
        let mut options = Vec::with_capacity(cards.len());
        for (id, label) in cards {
            entries.insert(id.clone(), json!(self.instance(id)?.entry_generation));
            options.push(json!({ "id": id, "label": label }));
        }
        let partial = json!({
            "questionSourceId": source_id,
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": if private { "chooser" } else { "public" },
            "prompt": format!("Choose an effect of {name}."),
            "publicPrompt": format!("{} is resolving {name}.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!(flow));
        resume.insert("kind".to_owned(), json!(kind));
        resume.insert("sourceId".to_owned(), json!(source_id));
        resume.insert("generation".to_owned(), json!(generation));
        resume.insert("turn".to_owned(), json!(self.state.turn));
        if flow == "continuity-card"
            && let Some(play) = self.context.aftermath_play_context_id.as_ref()
        {
            resume.insert("aftermathPlayId".to_owned(), json!(play));
        }
        resume.insert("entries".to_owned(), Value::Object(entries));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    /// The deck cards "Why Are You Here?" may take.
    fn why_here_card(&self, card: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(card)?;
        let name = definition.name.as_str();
        // `/First One/i`
        Ok(matches!(name, "Beyond the Rim" | "Force Them Back")
            || name.to_ascii_lowercase().contains("first one"))
    }

    // ts: Engine.applyResponseCard, for `recalled`
    pub(super) fn apply_recalled(&mut self, source_id: &str, target_id: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let (source_generation, fleet_id) =
            (source.entry_generation, source.attached_to.clone().unwrap_or_else(|| target_id.to_owned()));
        let Some(fleet) = self.state.instances.get(&fleet_id).filter(|fleet| self.in_play(fleet)) else {
            return Ok(());
        };
        let tokens = faction(&self.state, &fleet.controller_seat)?.unrest;
        let recalled = crate::model::CardInstanceResponseRecalled {
            source_id: source_id.to_owned(),
            source_generation,
            generation: fleet.entry_generation,
            tokens,
            last_ready_turn: self.state.turn,
        };
        self.instance_mut(&fleet_id)?.response_recalled = Some(Box::new(recalled));
        self.move_zone(&fleet_id, ZoneName::Outside)?;
        self.reconcile_response_recalled()
    }

    // ts: Engine.reconcileResponseRecalled
    pub(crate) fn reconcile_response_recalled(&mut self) -> EngineResult<()> {
        let fleets: Vec<String> = self
            .state
            .instances
            .values()
            .filter(|card| card.response_recalled.is_some())
            .map(|card| card.id.clone())
            .collect();
        let (ready, turn) = (self.state.phase == crate::model::PhaseName::Ready, self.state.turn);
        for id in fleets {
            let fleet = self.instance_mut(&id)?;
            let (generation, zone) = (fleet.entry_generation, fleet.zone);
            let Some(saved) = fleet.response_recalled.as_deref_mut() else {
                continue;
            };
            if generation != saved.generation || zone != ZoneName::Outside {
                fleet.response_recalled = None;
                continue;
            }
            if ready && saved.last_ready_turn < turn {
                saved.tokens = (saved.tokens - 1).max(0);
                saved.last_ready_turn = turn;
            }
            if saved.tokens != 0 {
                continue;
            }
            let (source_id, source_generation) = (saved.source_id.clone(), saved.source_generation);
            fleet.response_recalled = None;
            fleet.controller_seat = fleet.owner_seat.clone();
            self.move_zone(&id, ZoneName::Support)?;
            if self.state.instances.get(&source_id).is_some_and(|source| {
                source.entry_generation == source_generation && source.attached_to.as_deref() == Some(id.as_str())
            }) {
                self.remove_instance(&source_id, ZoneName::Discard)?;
            }
        }
        Ok(())
    }

    /// `responseEntries` of these cards, with their prompt options.
    fn response_options(&self, ids: &[String]) -> EngineResult<(Vec<Value>, Map<String, Value>)> {
        let (mut options, mut entries) = (Vec::new(), Map::new());
        for id in ids {
            let card = self.instance(id)?;
            options.push(json!({"id": id, "label": self.def(card)?.name}));
            entries.insert(id.clone(), json!(card.entry_generation));
        }
        Ok((options, entries))
    }

    // ts: Engine.prepareResponseEvent
    /// True once it has asked for the New Priorities sacrifice or the Round Table character.
    pub(crate) fn prepare_response_event(&mut self, actor: &str, source_id: &str) -> EngineResult<bool> {
        let source = self.instance(source_id)?;
        let kind = match self.response_kind(Some(source))? {
            Some(ResponseCardPolicy::Priorities) => "priorities",
            Some(ResponseCardPolicy::RoundTable) => "round-table",
            _ => return Ok(false),
        };
        if !self.response_event_legal(actor, source)? {
            return rejected("The printed event requirements are not met.");
        }
        if let Some(saved) = source.response_selection.as_deref().cloned() {
            if saved.kind != kind
                || saved.turn != self.state.turn
                || saved.generation != source.entry_generation
                || saved.ids.iter().any(|id| {
                    self.state.instances.get(id).map(|card| card.entry_generation) != saved.entries.get(id).copied()
                })
            {
                return rejected("That event selection changed.");
            }
            if kind == "round-table" {
                let [own, other, ..] = saved.ids.as_slice() else {
                    return rejected("Those Inner Circle targets changed.");
                };
                if !self.response_round_characters(actor, true)?.contains(own)
                    || !self.response_round_characters(actor, false)?.contains(other)
                {
                    return rejected("Those Inner Circle targets changed.");
                }
                let mut targets = Vec::new();
                for id in &saved.ids {
                    let generation = saved.entries.get(id).copied()
                        .ok_or(EngineError::Invariant("Round Table: a saved entry"))?;
                    targets.push(crate::model::IdGeneration { id: id.clone(), generation });
                }
                self.instance_mut(source_id)?.event_treatment_targets = Some(targets);
            } else if !saved.ids.first().is_some_and(|id| {
                self.response_priorities_payers(actor, source).is_ok_and(|payers| payers.contains(id))
            }) {
                return rejected("That sacrifice changed.");
            }
            return Ok(false);
        }
        let (cards, prompt_kind) = if kind == "priorities" {
            (self.response_priorities_payers(actor, source)?, "priorities-cost")
        } else {
            (self.response_round_characters(actor, true)?, "round-own")
        };
        let (options, entries) = self.response_options(&cards)?;
        let mut data = Map::new();
        data.insert("entries".to_owned(), Value::Object(entries));
        self.response_prompt(actor, source_id, prompt_kind, options, data, false, false)?;
        Ok(true)
    }

    // ts: Engine.finishResponseZone, for New Priorities and Round Table
    fn finish_response_zone(
        &mut self,
        actor: &str,
        kind: &str,
        option: &str,
        pending: &crate::model::PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let number = |key: &str| resume.get(key).and_then(Value::as_i64);
        let text = |key: &str| resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let source_id = text("sourceId");
        let source = match self.state.instances.get(&source_id) {
            Some(source) if number("generation") == Some(source.entry_generation)
                && number("turn") == Some(self.state.turn) => source,
            _ => return rejected("The selected card entry changed."),
        };
        let selected = || {
            let entry = resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64);
            match self.state.instances.get(option) {
                Some(card) if Some(card.entry_generation) == entry => Ok(card),
                _ => rejected("That selected entry changed."),
            }
        };
        match kind {
            "priorities-cost" => {
                let card = selected()?;
                if !self.response_priorities_payers(actor, source)?.contains(&card.id) {
                    return rejected("That supporting sacrifice changed.");
                }
                let previous = self.printed_or_converted_type(card)?;
                let options: Vec<Value> = ["character", "fleet", "location", "group"]
                    .into_iter()
                    .filter(|kind| *kind != previous)
                    .map(|kind| json!({"id": kind, "label": kind}))
                    .collect();
                let mut data = Map::new();
                data.insert("payerId".to_owned(), json!(card.id));
                data.insert("payerGeneration".to_owned(), json!(card.entry_generation));
                self.response_prompt(actor, &source_id, "priorities-type", options, data, false, false)
            }
            "priorities-type" => {
                let payer_id = text("payerId");
                let legal = match self.state.instances.get(&payer_id) {
                    Some(cost) if Some(cost.entry_generation) == number("payerGeneration") => {
                        self.response_priorities_payers(actor, source)?.contains(&payer_id)
                            && matches!(option, "character" | "fleet" | "location" | "group")
                            && option != self.printed_or_converted_type(cost)?
                    }
                    _ => false,
                };
                if !legal {
                    return rejected("Choose a different printed type.");
                }
                let generation = source.entry_generation;
                let selection = literal(json!({
                    "kind": "priorities", "generation": generation, "turn": self.state.turn, "ids": [payer_id],
                    "entries": { payer_id.clone(): number("payerGeneration") }, "cardType": option,
                }))?;
                self.instance_mut(&source_id)?.response_selection = Some(Box::new(selection));
                self.finish_play(actor, &source_id, None)
            }
            "round-own" => {
                let own = selected()?;
                if !self.response_round_characters(actor, true)?.contains(&own.id) {
                    return rejected("Choose a non-ambassador Inner Circle character.");
                }
                let (own_id, own_generation) = (own.id.clone(), own.entry_generation);
                let cards = self.response_round_characters(actor, false)?;
                let (options, entries) = self.response_options(&cards)?;
                let mut data = Map::new();
                data.insert("ownId".to_owned(), json!(own_id));
                data.insert("ownGeneration".to_owned(), json!(own_generation));
                data.insert("entries".to_owned(), Value::Object(entries));
                self.response_prompt(actor, &source_id, "round-other", options, data, false, false)
            }
            "round-other" => {
                let other = selected()?;
                let own_id = text("ownId");
                let legal = match self.state.instances.get(&own_id) {
                    Some(own) if Some(own.entry_generation) == number("ownGeneration") => {
                        self.response_round_characters(actor, true)?.contains(&own_id)
                            && self.response_round_characters(actor, false)?.contains(&other.id)
                    }
                    _ => false,
                };
                if !legal {
                    return rejected("Those exchange targets changed.");
                }
                let own_generation = self.instance(&own_id)?.entry_generation;
                let (other_id, other_generation, other_seat) =
                    (other.id.clone(), other.entry_generation, other.controller_seat.clone());
                let selection = literal(json!({
                    "kind": "round-table", "turn": self.state.turn, "generation": source.entry_generation,
                    "ids": [own_id, other_id],
                    "entries": { own_id.clone(): own_generation, other_id.clone(): other_generation },
                }))?;
                self.instance_mut(&source_id)?.response_selection = Some(Box::new(selection));
                let options = vec![
                    json!({"id": "yes", "label": "Agree to exchange"}),
                    json!({"id": "no", "label": "Decline exchange"}),
                ];
                let mut data = Map::new();
                data.insert("eventActor".to_owned(), json!(actor));
                self.response_prompt(&other_seat, &source_id, "round-agree", options, data, false, false)
            }
            _ => {
                let agreed = source.response_selection.as_deref().is_some_and(|saved| {
                    saved.ids.get(1).and_then(|id| self.state.instances.get(id))
                        .is_some_and(|other| other.controller_seat == actor)
                });
                if !agreed || !matches!(option, "yes" | "no") {
                    return rejected("That agreement changed.");
                }
                if let Some(saved) = self.instance_mut(&source_id)?.response_selection.as_deref_mut() {
                    saved.agreed = Some(option == "yes");
                }
                let event_actor = match resume.get("eventActor") {
                    Some(Value::String(seat)) => seat.clone(),
                    Some(other) => other.to_string(),
                    None => "undefined".to_owned(),
                };
                self.finish_play(&event_actor, &source_id, None)
            }
        }
    }

    /// `card.convertedCardType ?? this.def(card).primaryType`, as its wire name.
    fn printed_or_converted_type(&self, card: &CardInstance) -> EngineResult<String> {
        let value = match card.converted_card_type {
            Some(kind) => serde_json::to_value(kind),
            None => serde_json::to_value(self.def(card)?.primary_type),
        };
        value
            .ok()
            .and_then(|value| value.as_str().map(str::to_owned))
            .ok_or(EngineError::Invariant("a card type name"))
    }

    // ts: Engine.responsePrompt
    #[expect(clippy::too_many_arguments, reason = "mirrors the TypeScript signature")]
    pub(super) fn response_prompt(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: &str,
        options: Vec<Value>,
        data: Map<String, Value>,
        optional: bool,
        private: bool,
    ) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let name = self.def(source)?.name.clone();
        let generation = source.entry_generation;
        let partial = json!({
            "questionSourceId": source_id, "chooserSeat": actor, "kind": "list", "optional": optional,
            "visibility": if private { "chooser" } else { "public" },
            "prompt": format!("Choose an effect of {name}."),
            "publicPrompt": format!("{} is resolving {name}.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("response-card"));
        resume.insert("kind".to_owned(), json!(kind));
        resume.insert("sourceId".to_owned(), json!(source_id));
        resume.insert("generation".to_owned(), json!(generation));
        resume.insert("turn".to_owned(), json!(self.state.turn));
        resume.extend(data);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    /// The first conflict in the deck whose printed text names Babylon 4 (`/Babylon\s+4/i`).
    fn first_babylon4_conflict(&self, actor: &str) -> EngineResult<Option<String>> {
        for id in self.deck(actor) {
            let definition = self.def(self.instance(&id)?)?;
            let text = definition.printed_text.to_lowercase();
            let named = text.match_indices("babylon").any(|(at, word)| {
                let rest = text.get(at + word.len()..).unwrap_or_default();
                let trimmed = rest.trim_start();
                trimmed.len() < rest.len() && trimmed.starts_with('4')
            });
            if definition.primary_type == CardType::Conflict && named {
                return Ok(Some(id));
            }
        }
        Ok(None)
    }

    /// The first fleet in the deck General Ivanova may put into play.
    fn ivanova_fleet(&self, actor: &str) -> EngineResult<Option<String>> {
        let seat = faction(&self.state, actor)?;
        for id in self.deck(actor) {
            let card = self.instance(&id)?;
            let definition = self.def(card)?;
            if definition.primary_type == CardType::Fleet
                && (self.loyal_to(card, Some("Human"))? || super::traits::babylon5_fleet(&definition))
            {
                let mut in_hand = card.clone();
                in_hand.zone = ZoneName::Hand;
                if self.can_sponsor(seat, &in_hand, false, true)? {
                    return Ok(Some(id));
                }
            }
        }
        Ok(None)
    }

    // ts: Engine.incomingEntryAffordable, with no ordinary reservation
    pub(crate) fn incoming_entry_affordable(&self, actor: &str, card: &CardInstance, amount: f64) -> EngineResult<bool> {
        let mut seat = faction(&self.state, actor)?.clone();
        seat.reaction_budget_quote = None;
        let ordinary = self.payment_spendable(&seat)?;
        let budget = self.reaction_card_budget(actor, Some(card))?;
        let limit = seat
            .continuity_application
            .as_ref()
            .and_then(|applied| applied.limit.map(|limit| (limit - applied.applied).max(0) as f64))
            .unwrap_or(f64::INFINITY);
        Ok(0.0 <= ordinary && amount <= (ordinary + budget).min(limit))
    }

    // ts: Engine.applyResponseCard, all kinds but `power-supreme` and `toast`
    pub(super) fn apply_response_card(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        match op.get("kind").and_then(Value::as_str) {
            Some("terror") => {
                let generation = self.instance(source_id)?.entry_generation;
                let action_id = self.context.current_source_action_id.clone();
                let conflict = self
                    .state
                    .conflicts
                    .iter_mut()
                    .find(|conflict| targets.first().is_some_and(|id| conflict.id == *id))
                    .filter(|conflict| conflict.status == ConflictStateStatus::Initiated)
                    .ok_or_else(|| EngineError::Rejected("Choose a current conflict.".to_owned()))?;
                conflict.response_terror.get_or_insert_default().push(crate::model::ConflictStateResponseTerror {
                    actor: actor.to_owned(),
                    source_id: source_id.to_owned(),
                    generation,
                    action_id,
                });
                Ok(())
            }
            Some("recalled") => self.apply_recalled(source_id, targets.first().map_or("", String::as_str)),
            Some("prohibited") => {
                let target = self.current_resolving()?.and_then(|conflict| {
                    let id = conflict.target_location_id.as_deref().unwrap_or_default();
                    self.state.instances.get(id).filter(|target| {
                        self.in_play(target) && Some(target.entry_generation) == conflict.target_location_generation
                    })
                });
                if let Some(id) = target.map(|target| target.id.clone()) {
                    self.instance_mut(&id)?.uncontrolled_global = Some(true);
                }
                Ok(())
            }
            Some("priorities") => {
                let choice = self.instance(source_id)?.response_selection.as_deref().cloned()
                    .ok_or(EngineError::Invariant("New Priorities: the selection"))?;
                let cost_id = choice.ids.first().cloned().unwrap_or_default();
                let limit = self.def(self.instance(&cost_id)?)?.printed_cost
                    .ok_or(EngineError::Invariant("New Priorities: the sacrifice's cost"))?;
                self.remove_instance(&cost_id, ZoneName::Discard)?;
                let seat = faction(&self.state, actor)?;
                let mut found = None;
                for id in self.deck(actor) {
                    let card = self.instance(&id)?;
                    let definition = self.def(card)?;
                    let kind = serde_json::to_value(definition.primary_type).ok();
                    if kind.as_ref().and_then(Value::as_str) == choice.card_type.as_deref()
                        && definition.printed_cost.is_some_and(|cost| cost <= limit)
                        && definition.undefined_influence_cost != Some(true)
                    {
                        let mut in_hand = card.clone();
                        in_hand.zone = ZoneName::Hand;
                        if self.can_sponsor(seat, &in_hand, false, true)? {
                            found = Some((id, definition.name.clone()));
                            break;
                        }
                    }
                }
                if let Some((id, name)) = found {
                    self.enter_play_by(&id, ZoneName::Support, actor, actor, super::entry::EntryMethod::PutIntoPlay)?;
                    let summary = format!("{} puts {name} into play.", self.name(actor));
                    self.log("public", &summary, None)?;
                }
                self.shuffle_owned_deck(actor, "new-priorities")?;
                self.instance_mut(source_id)?.response_selection = None;
                Ok(())
            }
            Some("round-table") => {
                let choice = self.instance(source_id)?.response_selection.as_deref().cloned()
                    .ok_or(EngineError::Invariant("Round Table: the selection"))?;
                if choice.agreed == Some(true) {
                    let [own, other, ..] = choice.ids.as_slice() else {
                        return Err(EngineError::Invariant("Round Table: the exchanged pair"));
                    };
                    let other_seat = self.instance(other)?.controller_seat.clone();
                    let take = literal(json!({"op": "takeControl"}))?;
                    self.apply_ops(&other_seat, source_id, std::slice::from_ref(&take), std::slice::from_ref(own))?;
                    self.apply_ops(actor, source_id, &[take], std::slice::from_ref(other))?;
                }
                self.instance_mut(source_id)?.response_selection = None;
                Ok(())
            }
            Some("steal-b4") => {
                let Some(id) = self.first_babylon4_conflict(actor)? else {
                    return self.shuffle_owned_deck(actor, "steal-babylon4");
                };
                let card = self.instance(&id)?;
                let options = vec![json!({"id": id, "label": self.def(card)?.name})];
                let mut data = Map::new();
                data.insert("entries".to_owned(), json!({ id.clone(): card.entry_generation }));
                if let Some(trace) = self.doomed_search_source(actor, source_id)? {
                    data.insert("doomedTrace".to_owned(), trace);
                }
                self.response_prompt(actor, source_id, "steal-search", options, data, false, true)
            }
            Some("ivanova") => {
                let Some(id) = self.ivanova_fleet(actor)? else {
                    return self.shuffle_owned_deck(actor, "general-ivanova");
                };
                let card = self.instance(&id)?;
                let definition = self.def(card)?;
                let mut options = vec![json!({"id": "leave", "label": "Leave the fleet in your deck"})];
                if let Some(cost) = definition.printed_cost
                    && definition.undefined_influence_cost != Some(true)
                    && self.incoming_entry_affordable(actor, card, cost as f64)?
                {
                    options.push(json!({"id": "enter", "label": format!("Apply {cost} influence to put {} into play", definition.name)}));
                }
                let mut data = Map::new();
                data.insert("targetId".to_owned(), json!(id));
                data.insert("targetGeneration".to_owned(), json!(card.entry_generation));
                self.response_prompt(actor, source_id, "ivanova-enter", options, data, true, true)
            }
            Some("kulan") => {
                let mut fleets = Vec::new();
                for card in self.kulan_fleets(actor, self.instance(source_id)?)? {
                    fleets.push((card.id.clone(), self.def(card)?.name.clone()));
                }
                if fleets.is_empty() {
                    return rejected("No legal small fleet is in a discard pile.");
                }
                self.card_effect_prompt(actor, source_id, "response-card", "kulan-fleet", &fleets, false)
            }
            Some("why-here") => {
                let mut cards = Vec::new();
                for id in self.deck(actor) {
                    let card = self.instance(&id)?;
                    if self.why_here_card(card)? {
                        cards.push((id.clone(), self.def(card)?.name.clone()));
                    }
                }
                if cards.is_empty() {
                    return self.shuffle_owned_deck(actor, "why-are-you-here");
                }
                self.card_effect_prompt(actor, source_id, "response-card", "why-search", &cards, true)
            }
            Some("hope") => self.call_last_hope_vote(actor, source_id),
            Some("power-supreme") => {
                let cards = self.response_power_targets(actor)?;
                if cards.is_empty() {
                    return rejected("No controlled card has damage to remove.");
                }
                let mut options = Vec::new();
                let mut entries = Map::new();
                for card in &cards {
                    let name = self.def(card)?.name.clone();
                    if card.normal_damage > 0 {
                        options.push(json!({"id": format!("{}|normal", card.id), "label": format!("Remove normal damage from {name}")}));
                    }
                    if card.severe_damage > 0 {
                        options.push(json!({"id": format!("{}|severe", card.id), "label": format!("Remove severe damage from {name}")}));
                    }
                    entries.insert(card.id.clone(), json!(card.entry_generation));
                }
                let mut data = Map::new();
                data.insert("entries".to_owned(), Value::Object(entries));
                self.response_prompt(actor, source_id, "supreme-target", options, data, false, false)
            }
            Some("toast") => self.apply_response_toast(source_id),
            _ => Err(EngineError::Invariant("applyResponseCard: TypeScript throws `Unimplemented response card` for a kind it has no branch for")),
        }
    }

    // ts: Engine.applyContinuityCard, stops
    fn continuity_stops(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let card_id = self.current_resolving()?
            .and_then(|conflict| conflict.card_instance_id.clone())
            .filter(|id| self.state.instances.contains_key(id))
            .ok_or_else(|| EngineError::Rejected("It Stops Here needs a physical conflict.".to_owned()))?;
        let host_generation = self.instance(source_id)?.entry_generation;
        let card = self.instance(&card_id)?;
        let converted_here = card.converted_card_type.is_none();
        let generation = card.entry_generation;
        self.instance_mut(&card_id)?.continuity_stops = Some(Box::new(crate::model::CardInstanceContinuityStops {
            host_id: source_id.to_owned(), host_generation, generation, converted_here,
        }));
        if converted_here {
            self.move_zone(&card_id, ZoneName::Support)?;
            let card = self.instance_mut(&card_id)?;
            card.converted_card_type = Some(crate::model::EnhancementOrContingencyOrAftermath::Enhancement);
            card.attached_to = Some(source_id.to_owned());
            card.face_down = false;
        }
        let source = self.instance_mut(source_id)?;
        if !source.stored_instance_ids.contains(&card_id) {
            source.stored_instance_ids.push(card_id);
        }
        self.state.continuity_stops_played.get_or_insert_default().push(actor.to_owned());
        Ok(())
    }

    // ts: Engine.fastTransportFleets
    fn fast_transport_fleets(&self, source: &CardInstance) -> EngineResult<Vec<String>> {
        let candidates: Vec<&CardInstance> = match source.valarius_faction.as_ref() {
            Some(valarius) if valarius.generation == source.entry_generation =>
                super::helpers::controlled(&self.state.instances, &valarius.seat_id).collect(),
            _ => source.attached_to.as_deref().and_then(|id| self.state.instances.get(id)).into_iter().collect(),
        };
        let mut fleets = Vec::new();
        for fleet in candidates {
            if self.in_play(fleet)
                && self.def(fleet)?.primary_type == CardType::Fleet
                && !fleet.neutralized
                && !super::blanking::unstuck_placeholder(Some(fleet))
                && super::stat_reads::leaders_for_fleet(&self.state, &fleet.id).is_empty()
                && self.effect_source_applies(source, fleet, None, &[])?
            {
                fleets.push(fleet.id.clone());
            }
        }
        Ok(fleets)
    }

    // ts: Engine.fastTransportTargets
    fn fast_transport_targets(&self, source: &CardInstance, fleet_id: Option<&str>) -> EngineResult<Vec<String>> {
        let mut fleets = Vec::new();
        for id in self.fast_transport_fleets(source)? {
            if fleet_id.is_none_or(|wanted| wanted == id) {
                fleets.push(self.instance(&id)?);
            }
        }
        let mut targets = Vec::new();
        for character in super::helpers::controlled(&self.state.instances, &source.controller_seat) {
            if self.def(character)?.primary_type != CardType::Character
                || !self.in_play(character)
                || !character.rotated
                || character.neutralized
                || character.neutralized_at_turn == Some(self.state.turn)
                || !super::stat_reads::led_fleet_ids(&self.state, character).is_empty()
                || self.host_cannot_lead_fleets(character)?
                || self.action_banned(character, "lead")?
            {
                continue;
            }
            let mut any = false;
            for fleet in &fleets {
                if self.fleet_leader_allowed(character, fleet)? && self.fleet_leader_admission_allowed(character, fleet)? {
                    any = true;
                    break;
                }
            }
            if any {
                targets.push(character.id.clone());
            }
        }
        Ok(targets)
    }

    fn labelled(&self, ids: &[String]) -> EngineResult<Vec<(String, String)>> {
        ids.iter().map(|id| Ok((id.clone(), self.def(self.instance(id)?)?.name.clone()))).collect()
    }

    /// `continuityPrompt(..., "fast-leader", ...)`: the leader choice, with the fleet before the entries.
    fn prompt_fast_leader(&mut self, actor: &str, source_id: &str, fleet_id: &str) -> EngineResult<()> {
        let targets = self.fast_transport_targets(self.instance(source_id)?, Some(fleet_id))?;
        let cards = self.labelled(&targets)?;
        self.card_effect_prompt(actor, source_id, "continuity-card", "fast-leader", &cards, false)?;
        let fleet_generation = self.instance(fleet_id)?.entry_generation;
        if let Some(pending) = self.state.pending.as_mut() {
            let entries = pending.resume.remove("entries");
            pending.resume.insert("fleetId".to_owned(), json!(fleet_id))?;
            pending.resume.insert("fleetGeneration".to_owned(), json!(fleet_generation))?;
            if let Some(entries) = entries {
                pending.resume.insert("entries".to_owned(), entries)?;
            }
        }
        Ok(())
    }

    // ts: Engine.applyContinuityCard, fast-transport
    fn continuity_fast_transport(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let mut fleets = Vec::new();
        for fleet in self.fast_transport_fleets(source)? {
            if !self.fast_transport_targets(source, Some(&fleet))?.is_empty() {
                fleets.push(fleet);
            }
        }
        let Some(first) = fleets.first().cloned() else {
            return rejected("Fast Transport needs a rotated eligible leader and leaderless fleet.");
        };
        if source.valarius_faction.as_ref().is_some_and(|valarius| valarius.generation == source.entry_generation) {
            let cards = self.labelled(&fleets)?;
            return self.card_effect_prompt(actor, source_id, "continuity-card", "fast-fleet", &cards, false);
        }
        self.prompt_fast_leader(actor, source_id, &first)
    }

    // ts: Engine.finishContinuityCard, fast-fleet and fast-leader
    fn answer_fast_transport(
        &mut self, actor: &str, kind: &str, option: &str, pending: &crate::model::PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let source_id = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let source = self.state.instances.get(&source_id)
            .filter(|source| resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
                && resume.get("turn").and_then(Value::as_i64) == Some(self.state.turn))
            .ok_or_else(|| EngineError::Rejected("That effect entry expired.".to_owned()))?;
        let selected = self.state.instances.get(option)
            .filter(|card| resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64)
                == Some(card.entry_generation))
            .ok_or_else(|| EngineError::Rejected("That selected entry changed.".to_owned()))?;
        let source_live = source.rotated && self.in_play(source) && !self.host_text_blanked(source)?;
        if kind == "fast-fleet" {
            if !self.fast_transport_fleets(source)?.iter().any(|id| id == option) || !source_live {
                return rejected("That transport fleet changed.");
            }
            if self.fast_transport_targets(source, Some(option))?.is_empty() {
                return rejected("That fleet has no eligible rotated leader.");
            }
            return self.prompt_fast_leader(actor, &source_id, option);
        }
        let fleet_id = resume.get("fleetId").and_then(Value::as_str).map(str::to_owned)
            .or_else(|| source.attached_to.clone()).unwrap_or_default();
        let fleet = self.state.instances.get(&fleet_id);
        let fleet_generation = resume.get("fleetGeneration").and_then(Value::as_i64);
        let legal = match fleet {
            Some(fleet) => fleet_generation.is_none_or(|generation| generation == fleet.entry_generation)
                && self.fast_transport_targets(source, Some(&fleet.id))?.iter().any(|id| id == &selected.id)
                && source_live,
            None => false,
        };
        let Some(fleet) = fleet.filter(|_| legal) else {
            return rejected("That transport entry changed.");
        };
        let action_id = self.latest_card_action(&source.id, source.entry_generation)
            .map(|action| action.id.clone())
            .ok_or_else(|| EngineError::Rejected("Missing transport action.".to_owned()))?;
        let grant = crate::model::CardInstanceFastTransport {
            fleet_id: fleet.id.clone(), fleet_generation: fleet.entry_generation,
            source_id: source.id.clone(), source_generation: source.entry_generation,
            turn: self.state.turn, action_id, used: None,
        };
        self.instance_mut(option)?.fast_transport = Some(Box::new(grant));
        self.state.pending = None;
        Ok(())
    }

    // ts: Engine.agendaVictoryOperation
    fn agenda_victory_operation(
        &mut self, actor: &str, source_id: &str, kind: &str, targets: &[String],
    ) -> EngineResult<()> {
        if kind == "feast" {
            let pairs = self.agenda_victory_feast_pairs()?;
            let mut choices = Vec::new();
            for (from, to) in &pairs {
                let label = format!("{} declares war on {}",
                    faction(&self.state, from)?.display_name, faction(&self.state, to)?.display_name);
                choices.push(json!({"id": json!({"from": from, "to": to}).to_string(), "label": label}));
            }
            let ids: Vec<String> = choices.iter()
                .filter_map(|choice| choice.get("id").and_then(Value::as_str).map(str::to_owned)).collect();
            let parts = vec![json!(self.state.turn)];
            let Some(answer) = self.continuity_rule_decision(actor, source_id, "feast-war", parts, choices, false)? else {
                return Ok(());
            };
            let pair: Value = serde_json::from_str(&answer)
                .map_err(|error| EngineError::Unrepresentable(format!("a Feast of Strife war: {error}")))?;
            if !ids.contains(&answer) {
                return rejected("The tension-five war changed.");
            }
            let from = pair.get("from").and_then(Value::as_str).unwrap_or_default().to_owned();
            let to = pair.get("to").and_then(Value::as_str).unwrap_or_default().to_owned();
            return self.declare_semantic_war(&from, &to, source_id, actor);
        }
        if kind == "onslaught" {
            return rejected("Onslaught initiates its ordinary conflict during the Conflict round.");
        }
        let target_id = targets.first().cloned().unwrap_or_default();
        let source = self.instance(source_id)?;
        if !self.agenda_victory_home_legal(actor, source, self.state.instances.get(&target_id))? {
            return rejected("Choose a legal Homeworld and pay printed Military from this agenda's Chaos Tokens.");
        }
        let target = self.instance(&target_id)?;
        let definition = self.def(target)?;
        let military = self.reader().effective_printed_ability(target, &definition, crate::model::AbilityName::Military)?;
        let paid = super::helpers::safe_integer(military, "a Search for Home payment")?;
        let source = self.instance_mut(source_id)?;
        source.chaos -= paid;
        let transfer = super::control_transfer::ControlTransfer {
            until_end_of_turn: false,
            capture: Some(crate::model::WarOrEffect::Effect),
            conflict: None,
        };
        self.transfer_control(&target_id, actor, &transfer)?;
        if self.in_play(self.instance(&target_id)?) {
            for mark in [crate::model::MarkName::Shadow, crate::model::MarkName::Vorlon] {
                let total = self.mark_total(self.instance(&target_id)?, mark)?;
                if !self.mark_compatible(faction(&self.state, actor)?, mark)? && total > 0.0 {
                    let amount = super::helpers::safe_integer(total, "a purged mark total")?;
                    let op = literal(json!({"op": "purgeMark", "mark": mark, "amount": amount, "upTo": true}))?;
                    self.apply_ops(actor, source_id, &[op], std::slice::from_ref(&target_id))?;
                }
            }
            let target = self.instance_mut(&target_id)?;
            target.suppressed = true;
            target.agenda_victory_home_capture_revision = target.location_control_revision.map(|revision| js::JsNumber(revision as f64));
            let generation = target.entry_generation;
            target.agenda_victory_home.get_or_insert_default().push(crate::model::CardInstanceAgendaVictoryHome {
                actor: actor.to_owned(),
                generation: js::JsNumber(generation as f64),
                printed_military: js::JsNumber(military),
            });
        }
        self.agenda_victory_home_allowances()
    }

    // ts: Engine.declareWar with the cause "forced" and the semantic {actor, origin: "voluntary"}
    fn declare_semantic_war(&mut self, from: &str, to: &str, source_id: &str, actor: &str) -> EngineResult<()> {
        for (a, b) in self.race_war_pairs(from, to)? {
            self.declare_semantic_war_pair(&a, &b, source_id, actor)?;
        }
        self.declare_semantic_war_pair(from, to, source_id, actor)
    }

    fn declare_semantic_war_pair(&mut self, from: &str, to: &str, source_id: &str, actor: &str) -> EngineResult<()> {
        let ended: Vec<String> = self.state.relations.iter().filter(|relation| {
            relation.kind == "free-trade" && self.reader().diplomatic_state_active(relation)
                && relation.parties.iter().any(|seat| seat == from) && relation.parties.iter().any(|seat| seat == to)
        }).map(|relation| relation.id.clone()).collect();
        self.state.relations.retain(|relation| !ended.contains(&relation.id));
        self.add_attributed_war(from, to, actor, source_id, actor.to_owned(),
            crate::model::VoluntaryOrMandatoryOrReversal::Voluntary)?;
        self.log("public", &format!("{} is at war with {} (forced).", self.name(from), self.name(to)), None)
    }

    // ts: Engine.reactionRetargets
    /// Each option: `{id, label, conflictId, key, targetId, generation?}`.
    pub(crate) fn reaction_retargets(&self) -> EngineResult<Vec<Value>> {
        let mut out = Vec::new();
        for conflict in &self.state.conflicts {
            if conflict.status != ConflictStateStatus::Initiated || conflict.face_down {
                continue;
            }
            let behavior = super::content::get_behavior(Some(&conflict.behavior_id))?;
            let Some(rule) = behavior.as_deref().and_then(|behavior| behavior.conflict.as_deref()) else { continue };
            let name = |id: Option<&str>, kind: &str| -> EngineResult<String> {
                Ok(match id {
                    Some(id) => self.def(self.instance(id)?)?.name.clone(),
                    None => kind.to_owned(),
                })
            };
            let mut targets: Vec<(String, Option<i64>, String)> = Vec::new();
            let (key, current) = if let Some(current) = conflict.target_conflict_id.as_deref() {
                let defuse = rule.continuity_policy == Some(crate::model::ContinuityCardPolicy::Defuse);
                let credit = !defuse && rule.target_conflict_income == Some(true);
                for other in &self.state.conflicts {
                    let listed = if defuse {
                        // ts: Engine.defuseTargets
                        other.status == ConflictStateStatus::Initiated && other.r#type == "military"
                            && !other.multi_side && other.initiator_seat != conflict.initiator_seat
                    } else if credit {
                        // ts: Engine.takingCreditTargets
                        other.status == ConflictStateStatus::Initiated
                            && match other.card_instance_id.as_deref() {
                                Some(id) => self.def(self.instance(id)?)?.name != "The Great Machine",
                                None => true,
                            }
                    } else {
                        other.id != conflict.id && other.status == ConflictStateStatus::Initiated && other.r#type == "military"
                    };
                    if listed {
                        targets.push((other.id.clone(), None, name(other.card_instance_id.as_deref(), &other.r#type)?));
                    }
                }
                ("targetConflictId", current.to_owned())
            } else if let Some(current) = conflict.target_location_id.as_deref() {
                for card in self.state.instances.values() {
                    if self.def(card)?.primary_type == CardType::Location && self.in_play(card)
                        && !self.effect_untargetable(card)?
                        && self.reviewed_conflict_target_legal(&conflict.initiator_seat, rule, &card.id)?
                    {
                        targets.push((card.id.clone(), Some(card.entry_generation), self.def(card)?.name.clone()));
                    }
                }
                ("targetLocationId", current.to_owned())
            } else if let Some(current) = conflict.target_card_id.as_deref() {
                if rule.time_jump == Some(true) {
                    for id in self.time_jump_candidates(&conflict.initiator_seat)? {
                        let card = self.instance(&id)?;
                        targets.push((id.clone(), Some(card.entry_generation), self.def(card)?.name.clone()));
                    }
                } else {
                    for card in self.state.instances.values() {
                        if !self.in_play(card) || card.face_down || self.effect_untargetable(card)? {
                            continue;
                        }
                        let legal = if rule.target_any_in_play == Some(true) {
                            !self.non_permanent_conflict_card(card)?
                                && self.conflict_asset_legal(&conflict.initiator_seat, card, &conflict.behavior_id, Some(rule))?
                        } else {
                            self.reviewed_conflict_target_legal(&conflict.initiator_seat, rule, &card.id)?
                        };
                        if legal {
                            targets.push((card.id.clone(), Some(card.entry_generation), self.def(card)?.name.clone()));
                        }
                    }
                }
                ("targetCardId", current.to_owned())
            } else if let Some(current) = conflict.target_faction_seat.as_deref() {
                if let Some(gate) = rule.target_faction.as_ref() {
                    let kind = super::declare_admission::DeclaredKind {
                        conflict_type: &conflict.r#type, behavior_id: &conflict.behavior_id,
                    };
                    for seat in active_factions(&self.state) {
                        if self.faction_conflict_target_legal(&conflict.initiator_seat, seat, gate, &kind)? {
                            targets.push((seat.seat_id.clone(), None, seat.display_name.clone()));
                        }
                    }
                }
                ("targetFactionSeat", current.to_owned())
            } else if let Some(current) = conflict.target_race.as_deref() {
                let kind = super::declare_admission::DeclaredKind {
                    conflict_type: &conflict.r#type, behavior_id: &conflict.behavior_id,
                };
                for race in self.civic_endpoints() {
                    if race == current {
                        continue;
                    }
                    let allowed = match rule.target_faction.as_ref() {
                        None => true,
                        Some(gate) => {
                            let mut any = false;
                            for seat in active_factions(&self.state) {
                                if self.political_race(seat) == race
                                    && self.faction_conflict_target_legal(&conflict.initiator_seat, seat, gate, &kind)?
                                {
                                    any = true;
                                    break;
                                }
                            }
                            any
                        }
                    };
                    if allowed {
                        targets.push((race.clone(), None, race));
                    }
                }
                ("targetRace", current.to_owned())
            } else {
                continue;
            };
            let conflict_name = name(conflict.card_instance_id.as_deref(), &conflict.r#type)?;
            for (target, generation, label) in targets {
                if target == current {
                    continue;
                }
                let mut option = Map::new();
                option.insert("id".to_owned(), json!(format!("{}|{target}", conflict.id)));
                option.insert("label".to_owned(), json!(format!("{conflict_name}: {label}")));
                option.insert("conflictId".to_owned(), json!(conflict.id));
                option.insert("key".to_owned(), json!(key));
                option.insert("targetId".to_owned(), json!(target));
                if let Some(generation) = generation {
                    option.insert("generation".to_owned(), json!(generation));
                }
                out.push(Value::Object(option));
            }
        }
        Ok(out)
    }

    // ts: Engine.reactionChoice, react-misdirection-cost
    pub(super) fn answer_misdirection_cost(&mut self, actor: &str, options: &[String], pending: &crate::model::PendingChoice) -> EngineResult<()> {
        let source_id = self.continuity_answer_source(pending)?;
        let changed = || EngineError::Rejected("Those rotation costs changed.".to_owned());
        let mut unique = options.to_vec();
        unique.sort();
        unique.dedup();
        if options.len() != 3 || unique.len() != 3 {
            return Err(changed());
        }
        let rotators = self.reaction_rotators(actor, Some("conspiracy"))?;
        for id in options {
            let card = self.state.instances.get(id).ok_or_else(changed)?;
            if pending.resume.get("entries").and_then(|entries| entries.get(id)).and_then(Value::as_i64)
                != Some(card.entry_generation)
                || !rotators.contains(id)
                || card.zone != ZoneName::InnerCircle
            {
                return Err(changed());
            }
        }
        for id in options {
            self.rotate_for_cost(id, actor)?;
            self.begin_card_action(id, "misdirection-cost")?;
        }
        let retargets = self.reaction_retargets()?;
        if retargets.is_empty() {
            return rejected("No conflict has another legal target.");
        }
        self.remove_instance(&source_id, ZoneName::Discard)?;
        let choices: Vec<Value> = retargets.iter()
            .map(|option| json!({"id": option.get("id"), "label": option.get("label")})).collect();
        let mut data = Map::new();
        data.insert("options".to_owned(), Value::Array(retargets));
        self.continuity_prompt_with(actor, &source_id, "react-retarget", choices, data, false)
    }

    // ts: Engine.reactionChoice, react-retarget
    fn answer_retarget(&mut self, actor: &str, option: &str, pending: &crate::model::PendingChoice) -> EngineResult<()> {
        self.continuity_answer_source(pending)?;
        let changed = || EngineError::Rejected("That conflict target changed.".to_owned());
        let chosen = self.reaction_retargets()?.into_iter()
            .find(|candidate| candidate.get("id").and_then(Value::as_str) == Some(option)).ok_or_else(changed)?;
        let old = pending.resume.get("options").and_then(Value::as_array)
            .and_then(|list| list.iter().find(|candidate| candidate.get("id").and_then(Value::as_str) == Some(option)))
            .ok_or_else(changed)?;
        if old.get("key") != chosen.get("key") || old.get("generation") != chosen.get("generation") {
            return Err(changed());
        }
        let text = |field: &str| chosen.get(field).and_then(Value::as_str).unwrap_or_default().to_owned();
        let (conflict_id, key, target) = (text("conflictId"), text("key"), text("targetId"));
        let generation = chosen.get("generation").and_then(Value::as_i64);
        let conflict = self.conflict_mut(&conflict_id)?;
        let revision = conflict.control_revision.unwrap_or(0) + 1;
        conflict.control_revision = Some(revision);
        let (before, before_generation) = match key.as_str() {
            "targetCardId" => {
                let before = conflict.target_card_id.replace(target.clone());
                let before_generation = conflict.target_card_generation;
                conflict.target_card_generation = generation;
                (before, before_generation)
            }
            "targetLocationId" => {
                let before = conflict.target_location_id.replace(target.clone());
                let before_generation = conflict.target_location_generation;
                conflict.target_location_generation = generation;
                (before, before_generation)
            }
            "targetFactionSeat" => (conflict.target_faction_seat.replace(target.clone()), None),
            "targetRace" => (conflict.target_race.replace(target.clone()), None),
            _ => (conflict.target_conflict_id.replace(target.clone()), None),
        };
        let mut retarget = Map::new();
        retarget.insert("id".to_owned(), json!(conflict_id));
        retarget.insert("revision".to_owned(), json!(revision));
        retarget.insert("key".to_owned(), json!(key));
        retarget.insert("before".to_owned(), json!(before));
        retarget.insert("after".to_owned(), json!(target));
        if let Some(before_generation) = before_generation {
            retarget.insert("beforeGeneration".to_owned(), json!(before_generation));
        }
        if let Some(generation) = generation {
            retarget.insert("afterGeneration".to_owned(), json!(generation));
        }
        self.record_benefit(json!({"kind":"reactionChange","seatId":actor,"amount":1,"reactionRetarget":retarget}))?;
        self.state.pending = None;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.beginMindwalkers
    fn begin_mindwalkers(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let mut probe = super::action_options::Collected::default();
        self.reaction_mindwalker_actions(actor, &mut probe)?;
        if !probe.options.iter().any(|o| o.get("id").and_then(Value::as_str) == Some(option)) {
            return rejected("That Mindwalkers action changed.");
        }
        let parts: Vec<&str> = option.split(':').collect();
        let (Some(provider_id), Some(teep_id)) = (parts.get(2), parts.get(4)) else {
            return rejected("That Mindwalkers action changed.");
        };
        let teep = self.instance(teep_id)?;
        let mut options = Vec::new();
        let mut entries = Map::new();
        for card in self.state.instances.values() {
            if self.reaction_mindwalker_target(teep, card)? {
                options.push(json!({"id": card.id, "label": self.def(card)?.name}));
                entries.insert(card.id.clone(), json!(card.entry_generation));
            }
        }
        let mut data = Map::new();
        data.insert("teepId".to_owned(), json!(teep.id));
        data.insert("teepGeneration".to_owned(), json!(teep.entry_generation));
        data.insert("entries".to_owned(), Value::Object(entries));
        let provider_id = (*provider_id).to_owned();
        self.continuity_prompt_with(actor, &provider_id, "react-mindwalkers", options, data, false)
    }

    // ts: Engine.reactionChoice, react-mindwalkers
    fn answer_mindwalkers(&mut self, actor: &str, option: &str, pending: &crate::model::PendingChoice) -> EngineResult<()> {
        let source_id = self.continuity_answer_source(pending)?;
        let resume = &pending.resume;
        let changed = || EngineError::Rejected("That Mindwalkers target changed.".to_owned());
        let teep_id = resume.get("teepId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let teep = self.state.instances.get(&teep_id)
            .filter(|teep| resume.get("teepGeneration").and_then(Value::as_i64) == Some(teep.entry_generation))
            .ok_or_else(changed)?;
        let target = self.state.instances.get(option)
            .filter(|target| resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64)
                == Some(target.entry_generation))
            .ok_or_else(changed)?;
        let source = self.instance(&source_id)?;
        if !self.reaction_rotators(actor, None)?.contains(&teep_id) || !self.is_teep(teep)?
            || self.action_banned(teep, "mindwalkers")? || !self.reaction_mindwalker_target(teep, target)?
            || !self.in_play(source) || self.host_text_blanked(source)?
            || !self.effect_source_applies(source, teep, Some(actor), &[])?
        {
            return Err(changed());
        }
        let (target_id, target_generation) = (target.id.clone(), target.entry_generation);
        let source_generation = source.entry_generation;
        self.rotate_for_cost(&teep_id, actor)?;
        let action_id = self.begin_card_action(&teep_id, "mindwalkers")?;
        let boost_id = format!("mindwalkers-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let generation = self.instance(&teep_id)?.entry_generation;
        let boost: crate::model::CardActionRecordBoost = literal(json!({
            "id": boost_id, "generation": generation,
            "spec": {"kind": "ability", "ability": "psi", "amount": 0, "whileRotated": true, "blankText": true,
                "mindwalkers": true, "permissionSourceId": source_id, "permissionSourceGeneration": source_generation},
            "targets": [{"id": target_id, "generation": target_generation}],
        }))?;
        self.instance_mut(&teep_id)?.sustained_ability = Some(Box::new(boost.clone()));
        if let Some(record) = self.state.source_actions.iter_mut().flatten().find(|record| record.id == action_id) {
            record.boost = Some(boost);
        }
        self.state.pending = None;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.reactionPresidentTargets
    pub(super) fn reaction_president_targets(&self, president: &CardInstance) -> EngineResult<Vec<String>> {
        let identity = &self.def(president)?.identity_key;
        if president.zone == ZoneName::Discard {
            for card in self.state.instances.values() {
                if card.id != president.id && self.in_play(card) && &self.def(card)?.identity_key == identity {
                    return Ok(Vec::new());
                }
            }
        }
        let members = self.active_isa_members();
        let mut out = Vec::new();
        for seat in active_factions(&self.state) {
            if !members.contains(&seat.seat_id) {
                continue;
            }
            let Some(host) = self.ambassador_card(seat) else { continue };
            let mut moved = president.clone();
            moved.controller_seat = host.controller_seat.clone();
            if self.in_play(host) && self.enhancement_attachment_legal(&moved, host)? {
                out.push(host.id.clone());
            }
        }
        Ok(out)
    }

    // ts: Engine.reactionOperation, contest-president
    fn reaction_contest_president(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let Some(conflict) = self.current_resolving()? else {
            return Ok(());
        };
        let conflict_id = conflict.id.clone();
        let president_id = conflict.target_card_id.clone().filter(|id| self.state.instances.contains_key(id));
        let previous = conflict.reaction_president_seat.clone();
        if let Some(previous) = previous.as_deref() {
            let turn = self.state.turn + 1;
            self.faction_mut(previous)?.reaction_ready_skips.get_or_insert_default().push(turn);
            self.record_benefit(json!({"kind":"reactionChange","conflictId":conflict_id,"seatId":previous,"amount":1,
                "reactionFactionReadySkip":{"actor":previous,"turn":turn}}))?;
        }
        let Some(president_id) = president_id else {
            return Ok(());
        };
        let president = self.instance(&president_id)?;
        if !matches!(president.zone, ZoneName::Support | ZoneName::Discard) {
            return Ok(());
        }
        let possible = self.reaction_president_targets(president)?;
        if possible.is_empty() {
            return Ok(());
        }
        let mut options = Vec::new();
        let mut entries = Map::new();
        for id in &possible {
            let card = self.instance(id)?;
            options.push(json!({"id": id, "label": self.def(card)?.name}));
            entries.insert(id.clone(), json!(card.entry_generation));
        }
        let mut data = Map::new();
        data.insert("conflictId".to_owned(), json!(conflict_id));
        data.insert("presidentId".to_owned(), json!(president_id));
        data.insert("presidentGeneration".to_owned(), json!(president.entry_generation));
        data.insert("previousSeat".to_owned(), json!(previous.unwrap_or_else(|| president.controller_seat.clone())));
        data.insert("entries".to_owned(), Value::Object(entries));
        self.continuity_prompt_with(actor, source_id, "react-president", options, data, false)
    }

    // ts: Engine.reactionChoice, react-president
    fn answer_react_president(&mut self, actor: &str, option: &str, pending: &crate::model::PendingChoice) -> EngineResult<()> {
        let source_id = self.continuity_answer_source(pending)?;
        let resume = &pending.resume;
        let changed = || EngineError::Rejected("That Presidency transfer changed.".to_owned());
        let president_id = resume.get("presidentId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let conflict_id = resume.get("conflictId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let president = self.state.instances.get(&president_id)
            .filter(|card| resume.get("presidentGeneration").and_then(Value::as_i64) == Some(card.entry_generation))
            .ok_or_else(changed)?;
        let host = self.state.instances.get(option)
            .filter(|card| resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64)
                == Some(card.entry_generation))
            .ok_or_else(changed)?;
        if !self.reaction_president_targets(president)?.iter().any(|id| id == option)
            || !self.state.conflicts.iter().any(|conflict| conflict.id == conflict_id)
        {
            return Err(changed());
        }
        let host_id = host.id.clone();
        let host_controller = host.controller_seat.clone();
        let mut before = Map::new();
        before.insert("zone".to_owned(), json!(president.zone));
        before.insert("controller".to_owned(), json!(president.controller_seat));
        before.insert("host".to_owned(), json!(president.attached_to));
        if let Some(old) = president.attached_to.as_deref().and_then(|id| self.state.instances.get(id)) {
            before.insert("hostGeneration".to_owned(), json!(old.entry_generation));
        }
        if president.zone == ZoneName::Discard {
            self.enter_play_by(&president_id, ZoneName::Support, &host_controller, actor, super::entry::EntryMethod::PutIntoPlay)?;
        }
        let president = self.instance_mut(&president_id)?;
        president.controller_seat = host_controller.clone();
        president.attached_to = Some(host_id.clone());
        president.face_down = false;
        let generation = president.entry_generation;
        self.record_benefit(json!({"kind":"reactionChange","sourceInstanceId":source_id,"conflictId":conflict_id,
            "seatId":host_controller,"amount":1,"reactionAttachment":{"id":president_id,"generation":generation,
            "before":before,"after":{"controller":host_controller,"host":host_id}}}))?;
        self.state.pending = None;
        let resolved = self.state.conflicts.iter()
            .any(|conflict| conflict.id == conflict_id && conflict.status == ConflictStateStatus::Resolved);
        if self.state.phase == crate::model::PhaseName::Resolution && resolved {
            self.continue_resolved_conflict(&conflict_id)?;
        }
        Ok(())
    }

    // ts: Engine.omenInevitable
    fn omen_inevitable(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let Some(conflict_id) = self.current_resolving()?.map(|conflict| conflict.id.clone()) else {
            return rejected("Inevitable Destiny needs the just-resolved conflict.");
        };
        let source = self.instance(source_id)?;
        let immediate = self.behavior(source)?.as_deref().and_then(|behavior| behavior.aftermath.as_deref())
            .is_some_and(|aftermath| aftermath.immediate);
        let marker = format!("{}:{conflict_id}", source.definition_id);
        let mut selected = None;
        let mut inspected = Vec::new();
        for id in self.deck(actor) {
            let card = self.instance(&id)?;
            inspected.push(self.def(card)?.name.clone());
            if self.def(card)?.primary_type != CardType::Aftermath {
                continue;
            }
            let mut copy = Engine::new(self.state.clone(), self.content.clone());
            if immediate {
                copy.conflict_mut(&conflict_id)?.immediate_aftermaths.push(marker.clone());
            }
            copy.instance_mut(&id)?.zone = ZoneName::Hand;
            if copy.aftermath_legal(actor, &id, &conflict_id)? {
                selected = Some(id);
                break;
            }
        }
        let names = if inspected.is_empty() { "an empty deck".to_owned() } else { inspected.join(", ") };
        self.log("chooser", &format!("Inevitable Destiny inspects, from the top: {names}."), Some(actor))?;
        let Some(selected) = selected else {
            return self.shuffle_owned_deck(actor, "inevitable-destiny");
        };
        self.move_zone(&selected, ZoneName::Hand)?;
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let card = self.instance_mut(&selected)?;
        card.face_down = true;
        card.secret_key = format!("hand-{actor}-{serial}");
        let entry: crate::model::OmenInevitable = literal(json!({
            "actor": actor, "sourceId": source_id, "conflictId": conflict_id, "selectedId": selected, "stage": "waiting",
        }))?;
        self.state.omen_inevitable.get_or_insert_default().push(entry);
        Ok(())
    }

    // ts: Engine.politicsOperation, pacification
    fn politics_pacification(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let Some(conflict) = self.current_resolving()? else {
            return Ok(());
        };
        let amount = (conflict.support - conflict.opposition).div_euclid(5);
        if amount <= 0 {
            return Ok(());
        }
        let conflict_id = conflict.id.clone();
        let before = faction(&self.state, actor)?.unrest;
        let start = self.state.change_log.len();
        self.set_unrest(actor, (before - amount) as f64, source_id, actor)?;
        let after = faction(&self.state, actor)?.unrest;
        self.record_unrest_change(actor, after - before)?;
        let changes: Vec<_> = self.state.change_log.iter().skip(start).map(|change| (change.id.clone(), change.amount)).collect();
        for (id, amount) in changes {
            self.record_benefit(json!({"kind":"politicsUnrest","seatId":actor,"amount":amount,"ruleEffectId":id}))?;
        }
        let conflict = self.conflict(&conflict_id)?;
        let initiator = conflict.initiator_seat.clone();
        let entries: Vec<(String, String, Option<String>, bool)> = self.resolution_participant_entries(conflict).into_iter()
            .map(|entry| (entry.instance_id.clone(), entry.side_seat.clone(), entry.card_action_id.clone(),
                entry.role == crate::model::CommitmentRole::Support))
            .collect();
        for (host_id, side, action_id, support) in entries {
            let side = if side.is_empty() { initiator.as_str() } else { side.as_str() };
            let Some(host) = self.state.instances.get(&host_id) else { continue };
            let action = action_id.as_deref().and_then(|id| self.state.source_actions.iter().flatten().find(|action| action.id == id));
            let Some(action_id) = action.map(|action| action.id.clone()) else { continue };
            if !support || side != initiator || !self.is_teep(host)?
                || !super::helpers::action_active(&self.state, Some(&action_id))
            {
                continue;
            }
            let generation = host.entry_generation;
            let race = self.political_race(faction(&self.state, actor)?);
            let boost_id = format!("pacification-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let boost: crate::model::CardActionRecordBoost = literal(json!({
                "id": boost_id, "generation": generation,
                "spec": {"kind": "pacification", "whileRotated": true,
                    "pacification": {"race": race, "conflictId": conflict_id, "limit": amount}},
                "targets": [{"id": host_id, "generation": generation}],
            }))?;
            if let Some(record) = self.state.source_actions.iter_mut().flatten().find(|record| record.id == action_id) {
                record.boost = Some(boost.clone());
            }
            self.instance_mut(&host_id)?.sustained_ability = Some(Box::new(boost));
            self.record_benefit(json!({"kind":"readyLock","seatId":actor,"amount":1,"targetInstanceId":host_id,
                "targetEntryGeneration":generation,"ruleEffectId":boost_id}))?;
        }
        Ok(())
    }

    // ts: Engine.politicsOperation, subtle
    /// One adjustment per 10 points of margin: a tension of the target's political race or its
    /// unrest, each key at most once.
    fn politics_subtle(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let Some(conflict) = self.current_resolving()? else {
            return Ok(());
        };
        let Some(target_seat) = conflict.target_faction_seat.clone() else {
            return Ok(());
        };
        let conflict_id = conflict.id.clone();
        let limit = (conflict.support - conflict.opposition).div_euclid(10);
        let mut used: Vec<String> = Vec::new();
        let mut n = 0;
        while n < limit {
            let from = self.political_race(faction(&self.state, &target_seat)?);
            let mut choices = Vec::new();
            for endpoint in self.civic_endpoints().into_iter().filter(|race| race != &from) {
                let key = tension_key(&from, &endpoint);
                if !used.contains(&key) {
                    for amount in [-1, 1] {
                        let verb = if amount > 0 { "Raise" } else { "Lower" };
                        choices.push(json!({
                            "id": json!({"key": key, "amount": amount}).to_string(),
                            "label": format!("{verb} {from} tension toward {endpoint}"),
                        }));
                    }
                }
            }
            if !used.iter().any(|key| key == "unrest") {
                for amount in [-1, 1] {
                    let verb = if amount > 0 { "Raise" } else { "Lower" };
                    choices.push(json!({
                        "id": json!({"key": "unrest", "amount": amount}).to_string(),
                        "label": format!("{verb} target unrest"),
                    }));
                }
            }
            if choices.is_empty() {
                break;
            }
            let mut options = vec![json!({"id": "done", "label": "Make no further adjustment"})];
            options.extend(choices);
            let parts = vec![json!(conflict_id), json!(n), json!(used)];
            let answer = self.continuity_rule_decision(actor, source_id, "subtle-adjust", parts, options, false)?;
            let Some(answer) = answer.filter(|answer| answer != "done") else {
                break;
            };
            let parsed: Value = serde_json::from_str(&answer)
                .map_err(|error| EngineError::Unrepresentable(format!("a Subtle adjustment: {error}")))?;
            let key = parsed.get("key").and_then(Value::as_str).unwrap_or_default().to_owned();
            let amount = parsed.get("amount").and_then(Value::as_i64).unwrap_or_default();
            used.push(key.clone());
            if key == "unrest" {
                let op = literal(json!({"op": "adjustUnrest", "who": "target", "amount": amount}))?;
                self.apply_ops(actor, source_id, &[op], &[format!("seat:{target_seat}")])?;
            } else {
                let before = self.state.tensions.get(&key).copied().unwrap_or(2);
                let after = self.set_tension(&key, (before + amount) as f64, Some(actor))?;
                self.record_tension_change(&key, (after - before) as f64)?;
                let sequence = self.state.sequence;
                let last = self.state.change_log.iter().rev()
                    .find(|change| change.tension_key.as_deref() == Some(key.as_str()) && change.sequence == sequence)
                    .map(|change| change.id.clone());
                if let Some(id) = last {
                    self.record_benefit(json!({"kind":"directedChange","seatId":actor,"amount":after - before,"ruleEffectId":id}))?;
                }
            }
            n += 1;
        }
        Ok(())
    }

    // ts: Engine.reactionStrikeTarget
    fn reaction_strike_target(&self, actor: &str, conflict: &crate::model::ConflictState) -> bool {
        conflict.status == ConflictStateStatus::Initiated
            && !conflict.face_down
            && conflict.initiator_seat != actor
            && conflict.initiated_turn == Some(self.state.turn)
            && conflict.initiated_phase == Some(crate::model::PhaseName::Action)
    }

    // ts: Engine.reactionStrikeCharacters
    fn reaction_strike_characters(&self, actor: &str, conflict: &crate::model::ConflictState) -> EngineResult<Vec<String>> {
        let mut cards = Vec::new();
        for card in super::helpers::controlled(&self.state.instances, actor) {
            if self.in_play(card)
                && self.def(card)?.primary_type == CardType::Character
                && card.rotated
                && !card.neutralized
                && !conflict.commitments.iter().any(|entry| {
                    entry.instance_id == card.id
                        && entry.entry_generation.is_none_or(|generation| generation == card.entry_generation)
                })
            {
                cards.push(card.id.clone());
            }
        }
        Ok(cards)
    }

    // ts: Engine.reactionOperation, strike-back
    fn reaction_strike_back(&mut self, actor: &str, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let conflict = targets.first().and_then(|id| self.state.conflicts.iter().find(|conflict| &conflict.id == id));
        let Some(conflict) = conflict.filter(|conflict| self.reaction_strike_target(actor, conflict)) else {
            return rejected("Strike Back requires another player's conflict initiated this Action Round.");
        };
        let candidates = self.reaction_strike_characters(actor, conflict)?;
        let (support, _) = self.conflict_strength(conflict)?;
        let amount = js::min(candidates.len() as f64, (support / 5.0).floor());
        if amount == 0.0 {
            return Ok(());
        }
        let conflict_id = conflict.id.clone();
        let mut options = Vec::new();
        let mut entries = Map::new();
        for id in &candidates {
            let card = self.instance(id)?;
            options.push(json!({"id": id, "label": self.def(card)?.name}));
            entries.insert(id.clone(), json!(card.entry_generation));
        }
        let amount = super::helpers::safe_integer(amount, "Strike Back: an amount")?;
        let mut data = Map::new();
        data.insert("entries".to_owned(), Value::Object(entries));
        data.insert("conflictId".to_owned(), json!(conflict_id));
        data.insert("amount".to_owned(), json!(amount));
        self.continuity_prompt_with(actor, source_id, "react-strike-back", options, data, false)?;
        let pending = self.state.pending.as_mut().ok_or(EngineError::Invariant("Strike Back: no prompt"))?;
        pending.min = amount;
        pending.max = amount;
        Ok(())
    }

    // ts: Engine.reactionLaterChoice, react-strike-back
    pub(super) fn answer_strike_back(&mut self, actor: &str, ids: &[String], pending: &crate::model::PendingChoice) -> EngineResult<()> {
        self.continuity_entry_current(pending)?;
        let resume = &pending.resume;
        let source_id = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let conflict_id = resume.get("conflictId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let unique: std::collections::HashSet<&String> = ids.iter().collect();
        let current = self.state.conflicts.iter().find(|conflict| conflict.id == conflict_id)
            .is_some_and(|conflict| self.reaction_strike_target(actor, conflict));
        if !current || resume.get("amount").and_then(Value::as_u64) != Some(ids.len() as u64) || unique.len() != ids.len() {
            return rejected("That readying opportunity changed.");
        }
        for id in ids {
            let generation = resume.get("entries").and_then(|entries| entries.get(id)).and_then(Value::as_i64);
            let eligible = match self.state.conflicts.iter().find(|conflict| conflict.id == conflict_id) {
                Some(conflict) => self.reaction_strike_characters(actor, conflict)?.contains(id),
                None => false,
            };
            if !self.state.instances.get(id).is_some_and(|card| Some(card.entry_generation) == generation) || !eligible {
                return rejected("Choose eligible nonparticipants.");
            }
            let ready = literal(json!({"op": "readyAction", "spec": {"preserve": true, "own": true}}))?;
            self.apply_ops(actor, &source_id, &[ready], std::slice::from_ref(id))?;
            let grant_id = format!("strike-back-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let turn = self.state.turn;
            let card = self.instance_mut(id)?;
            card.reaction_oppose_only.get_or_insert_default().push(crate::model::CardInstanceReactionOpposeOnly {
                id: grant_id.clone(), turn: crate::model::JsNumber(turn as f64), conflict_id: conflict_id.clone(),
            });
            let generation = card.entry_generation;
            self.record_benefit(json!({"kind":"reactionRestriction","seatId":actor,"amount":1,"targetInstanceId":id,
                "targetEntryGeneration":generation,"ruleEffectId":grant_id}))?;
        }
        self.state.pending = None;
        Ok(())
    }

    // ts: Engine.reactionOperation, nexus-win
    fn reaction_nexus_win(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let target = match self.current_resolving()? {
            Some(conflict) => self.live_conflict_card_target(conflict).map(|card| card.id.clone()),
            None => None,
        };
        let ambassador = self.ambassador_card(faction(&self.state, actor)?).map(|card| card.id.clone());
        let (Some(target), Some(ambassador)) = (target, ambassador) else {
            return Ok(());
        };
        if self.mark_total(self.instance(&target)?, crate::model::MarkName::Destiny)? > 0.0
            && self.mark_gain_allowed(self.instance(&ambassador)?, crate::model::MarkName::Destiny)?
        {
            let remove = literal(json!({"op": "removeMark", "mark": "destiny", "amount": 1}))?;
            self.apply_ops(actor, source_id, &[remove], &[target])?;
            let add = literal(json!({"op": "addMark", "mark": "destiny", "amount": 1}))?;
            self.apply_ops(actor, source_id, &[add], &[ambassador])?;
        }
        Ok(())
    }

    // ts: Engine.reactionOperation, nuclear-bluff
    fn reaction_nuclear_bluff(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let target = match self.current_resolving()? {
            Some(conflict) => self.live_conflict_card_target(conflict).map(|card| card.id.clone()),
            None => None,
        };
        if let Some(target_id) = target {
            let rotate = literal(json!({"op": "rotateTargetIfReady", "record": true}))?;
            self.apply_ops(actor, source_id, &[rotate], std::slice::from_ref(&target_id))?;
            let blank_id = format!("nuclear-blank-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let target = self.instance_mut(&target_id)?;
            let (generation, controller) = (target.entry_generation, target.controller_seat.clone());
            let rotation = target.rotation_sequence.unwrap_or(0);
            target.reaction_nuclear_blanks.get_or_insert_default().push(crate::model::CardInstanceReactionNuclearBlanks {
                id: blank_id.clone(), generation, rotation,
            });
            self.record_benefit(json!({"kind":"reactionNuclearBlank","seatId":controller,"amount":1,
                "targetInstanceId":target_id,"targetEntryGeneration":generation,"sourceInstanceId":source_id,
                "ruleEffectId":blank_id}))?;
        }
        let convert = literal(json!({"op": "convertConflict", "cardType": "aftermath", "target": "faction", "subtypes": ["Won"]}))?;
        self.apply_ops(actor, source_id, &[convert], &[])
    }

    // ts: Engine.applyContinuityCard, destroy-babylon
    fn destroy_babylon(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let count = self.state.babylon_destroyed_count.map_or(0.0, |count| count.0);
        self.state.babylon_destroyed_count = Some(js::JsNumber(count + 1.0));
        let before = self.state.babylon5_influence;
        self.state.babylon5_influence = 0;
        self.record_benefit(json!({"kind":"babylonInfluence","seatId":actor,"amount":-before}))?;
        let raise = literal(json!({"op": "adjustAllTensions", "amount": 1}))?;
        self.apply_ops(actor, source_id, &[raise], &[])?;
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let Some(card) = self.state.instances.get(&id) else { continue };
            if !self.in_play(card) {
                continue;
            }
            let definition = self.def(card)?;
            let kind = match card.converted_card_type {
                Some(crate::model::EnhancementOrContingencyOrAftermath::Aftermath) => CardType::Aftermath,
                Some(crate::model::EnhancementOrContingencyOrAftermath::Enhancement) => CardType::Enhancement,
                Some(crate::model::EnhancementOrContingencyOrAftermath::Contingency) => CardType::Contingency,
                None => definition.primary_type,
            };
            let babylon = definition.printed_race.as_deref() == Some("Babylon 5")
                || definition.subtypes.iter().any(|subtype| {
                    subtype.to_lowercase().strip_prefix("babylon").is_some_and(|rest| rest.trim_start() == "5")
                });
            if matches!(kind, CardType::Aftermath | CardType::Enhancement | CardType::Fleet) && babylon {
                let remove = literal(json!({"op": "removeFromGame"}))?;
                self.apply_ops(actor, source_id, &[remove], std::slice::from_ref(&id))?;
            }
        }
        self.record_benefit(json!({"kind":"babylonDestroyed","seatId":actor,"amount":1}))
    }

    // ts: Engine.politicsOperation, colony
    fn politics_colony(&mut self, actor: &str, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let target = targets.first().and_then(|id| self.state.instances.get(id));
        let legal = match target {
            Some(target) => self.politics_colony_target(actor, self.instance(source_id)?, target)?,
            None => false,
        };
        let Some(target) = target.filter(|_| legal) else {
            return rejected("Choose another player's legal location.");
        };
        let (target_id, target_generation) = (target.id.clone(), target.entry_generation);
        let generated = self.conflict_source(self.instance(source_id)?)?;
        let partial: Map<String, Value> = literal(json!({
            "origin": "agenda", "generatedSource": generated, "initiatorSeat": actor, "type": "diplomacy",
            "cardInstanceId": null, "behaviorId": "conflict.telepath-colony", "status": "initiated", "faceDown": false,
            "resolveFirst": false, "rewardMargin": null, "multiSide": false, "war": false, "automaticOpposition": 0,
        }))?;
        let id = self.add_conflict(&partial)?;
        let conflict = self.conflict_mut(&id)?;
        conflict.target_location_id = Some(target_id);
        conflict.target_location_generation = Some(target_generation);
        Ok(())
    }

    // ts: Engine.joinUsTarget
    pub(crate) fn join_us_target(&self, actor: &str, source: &CardInstance, target: &CardInstance) -> EngineResult<bool> {
        Ok(target.id != source.id
            && target.zone == ZoneName::Agenda
            && !target.face_down
            && !self.effect_untargetable(target)?
            && !self.agenda_conflict_blocked(&source.id)?
            && self.active_turn_rules(crate::model::TurnRuleKind::NoConflicts).is_empty()
            && self.isa_declaration_allowed(actor, "psi", "conflict.come-join-us", Some(&target.controller_seat), Some(&target.id))?)
    }

    // ts: Engine.applyOps, joinUsConflict
    pub(crate) fn apply_join_us_conflict(&mut self, actor: &str, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let target = targets.first().and_then(|id| self.state.instances.get(id));
        let legal = match target {
            Some(target) => self.join_us_target(actor, source, target)?,
            None => false,
        };
        let Some(target) = target.filter(|_| legal) else {
            return rejected("Choose another visible agenda in play.");
        };
        let (target_id, target_generation, target_seat) =
            (target.id.clone(), target.entry_generation, target.controller_seat.clone());
        let generated = self.conflict_source(source)?;
        let partial: Map<String, Value> = literal(json!({
            "origin": "agenda", "generatedSource": generated, "cardInstanceId": null, "initiatorSeat": actor,
            "type": "psi", "alternateOppositionAbilities": ["intrigue"], "behaviorId": "conflict.come-join-us",
            "status": "initiated", "faceDown": false, "resolveFirst": false, "rewardMargin": null, "multiSide": false,
            "war": false, "automaticOpposition": 0,
        }))?;
        let id = self.add_conflict(&partial)?;
        let conflict = self.conflict_mut(&id)?;
        conflict.target_card_id = Some(target_id);
        conflict.target_card_generation = Some(target_generation);
        conflict.target_faction_seat = Some(target_seat);
        Ok(())
    }

    // ts: Engine.applyOps, ignoreFateAwaits
    pub(crate) fn apply_ignore_fate_awaits(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let fate = self.behavior(source)?.is_some_and(|b| b.enhancement.as_deref().is_some_and(|e| e.fate_awaits == Some(true)));
        if !fate || !self.in_play(source) || self.host_text_blanked(source)? {
            return rejected("Fate Awaits is no longer active.");
        }
        let ignore = crate::model::FateIgnores {
            source_id: source.id.clone(),
            generation: source.entry_generation,
            actor: actor.to_owned(),
            turn: self.state.turn,
            action_id: self.ongoing_action_id(source_id)?,
        };
        self.state.fate_ignores.get_or_insert_with(Vec::new).push(ignore);
        Ok(())
    }

    // ts: Engine.racePsiPak
    /// Another player may not initiate a race-psi conflict against the actor next turn.
    fn race_psi_pak(&mut self, actor: &str, targets: &[String]) -> EngineResult<()> {
        let borrowed: Vec<&str> = targets.iter().map(String::as_str).collect();
        let target = self.target_seat(&borrowed, actor);
        if targets.len() != 1 || target == actor || !active_factions(&self.state).any(|f| f.seat_id == target) {
            return rejected("Choose another player for this conflict restriction.");
        }
        let id = format!("pak-ward-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let turn = self.state.turn + 1;
        self.state.race_psi_conflict_wards.get_or_insert_with(Vec::new).push(crate::model::RacePsiConflictWards {
            id: id.clone(), actor: target, target: actor.to_owned(), turn: crate::model::JsNumber(turn as f64),
        });
        self.record_benefit_with(
            json!({"kind": "racePsiWard", "seatId": actor, "amount": 1, "ruleEffectId": id, "effectTurn": turn}),
            true,
        )
    }

    // ts: Engine.reactionOperation, nexus
    fn continuity_nexus(&mut self, actor: &str, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let target = targets.first().and_then(|id| self.state.instances.get(id));
        let ambassador = self.ambassador_card(faction(&self.state, actor)?);
        let legal = match (target, ambassador) {
            (Some(target), Some(ambassador)) => self.in_play(target)
                && self.mark_total(target, crate::model::MarkName::Destiny)? >= 1.0
                && self.mark_gain_allowed(ambassador, crate::model::MarkName::Destiny)?,
            _ => false,
        };
        let Some(target) = target.filter(|_| legal) else {
            return rejected("A Destiny-marked character and an eligible ambassador are required.");
        };
        let (target_id, target_generation) = (target.id.clone(), target.entry_generation);
        let generated = self.conflict_source(self.instance(source_id)?)?;
        let partial: Map<String, Value> = literal(json!({
            "generatedSource": generated, "origin": "agenda", "initiatorSeat": actor, "type": "intrigue",
            "cardInstanceId": null, "behaviorId": "conflict.subvert-nexus", "faceDown": false, "status": "initiated",
            "resolveFirst": false, "rewardMargin": null, "multiSide": false, "war": false, "automaticOpposition": 0,
        }))?;
        let id = self.add_conflict(&partial)?;
        let conflict = self.conflict_mut(&id)?;
        conflict.target_card_id = Some(target_id);
        conflict.target_card_generation = Some(target_generation);
        Ok(())
    }

    // ts: Engine.reactionOperation, under-protection
    fn continuity_under_protection(&mut self, actor: &str, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let host = targets.first().and_then(|id| self.state.instances.get(id));
        let Some(context) = self.state.attack_context.as_ref() else {
            return rejected("That fleet protection opportunity changed.");
        };
        let legal = match host {
            Some(host) => self.reaction_protection_host(host, actor)?,
            None => false,
        };
        let Some(host) = host.filter(|_| legal) else {
            return rejected("That fleet protection opportunity changed.");
        };
        let attacker = self.instance(&context.attacker_id)?.controller_seat.clone();
        let defender = self.instance(&context.target_id)?.controller_seat.clone();
        let definition = self.def(host)?;
        let amount = self.reader().current_ability(host, &definition, crate::model::AbilityName::Military)?;
        let host_id = host.id.clone();
        self.rotate_for_cost(&host_id, actor)?;
        self.begin_card_action(&host_id, "under-protection")?;
        let context = self.state.attack_context.as_mut()
            .ok_or(EngineError::Invariant("an attack context for Under Our Protection"))?;
        context.reaction_protection = Some(context.reaction_protection.unwrap_or(0)
            + super::helpers::safe_integer(amount, "reactionProtection")?);
        let raise = literal(json!({"op": "adjustTension", "amount": 1, "mutual": true}))?;
        self.apply_ops(actor, source_id, &[raise], &[format!("seat:{attacker}")])?;
        let lower = literal(json!({"op": "adjustTension", "amount": -1, "mutual": true}))?;
        self.apply_ops(actor, source_id, &[lower], &[format!("seat:{defender}")])
    }

    /// `continuityPrompt` with non-card options and extra resume data after the standard fields.
    pub(super) fn continuity_prompt_with(
        &mut self, actor: &str, source_id: &str, kind: &str, options: Vec<Value>, data: Map<String, Value>,
        private: bool,
    ) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let name = self.def(source)?.name.clone();
        let generation = source.entry_generation;
        let partial = json!({
            "questionSourceId": source_id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": if private { "chooser" } else { "public" }, "prompt": format!("Choose an effect of {name}."),
            "publicPrompt": format!("{} is resolving {name}.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("continuity-card"));
        resume.insert("kind".to_owned(), json!(kind));
        resume.insert("sourceId".to_owned(), json!(source_id));
        resume.insert("generation".to_owned(), json!(generation));
        resume.insert("turn".to_owned(), json!(self.state.turn));
        if let Some(play) = self.context.aftermath_play_context_id.as_ref() {
            resume.insert("aftermathPlayId".to_owned(), json!(play));
        }
        resume.extend(data);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.beginReactionAction (Unity, surprising and master-plan)
    pub(crate) fn begin_reaction_action(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        if option.starts_with("reaction-action:unity:") {
            let mut probe = super::action_options::Collected::default();
            self.reaction_actions(actor, false, &mut probe)?;
            if !probe.options.iter().any(|o| o.get("id").and_then(Value::as_str) == Some(option)) {
                return rejected("That Unity retrieval changed.");
            }
            let id = option.split(':').nth(2).unwrap_or_default().to_owned();
            if let Some(error) = self.pay_influence(actor, 11.0)? {
                return rejected(&error);
            }
            let op = literal(json!({"op": "retrieveDiscardToHand"}))?;
            self.apply_ops(actor, &id, &[op], std::slice::from_ref(&id))?;
            self.state.pending_discard_retrieval.as_mut()
                .ok_or(EngineError::Invariant("Unity: the discard retrieval"))?
                .reaction_action = Some(actor.to_owned());
            return self.open_discard_retrieve_responses();
        }
        if option.starts_with("reaction-action:mindwalkers:") {
            return self.begin_mindwalkers(actor, option);
        }
        let mut probe = super::action_options::Collected::default();
        self.reaction_actions(actor, false, &mut probe)?;
        if !probe.options.iter().any(|o| o.get("id").and_then(Value::as_str) == Some(option)) {
            return rejected("That reaction action changed.");
        }
        let parts: Vec<String> = option.split(':').map(str::to_owned).collect();
        let kind = parts.get(1).cloned().unwrap_or_default();
        let source_id = parts.get(2).cloned().unwrap_or_default();
        if kind == "surprising" {
            let card_id = parts.get(4).cloned().unwrap_or_default();
            self.rotate_for_cost(&card_id, actor)?;
            self.begin_card_action(&card_id, "surprising")?;
            let counters = self.instance_mut(&source_id)?.effect_counters.get_or_insert_default();
            let covert = counters.get("covert").copied().unwrap_or(0) + 1;
            counters.insert("covert".to_owned(), covert)?;
            let source = self.instance(&source_id)?;
            let target_id = source.attached_to.clone()
                .ok_or(EngineError::Invariant("a Surprising source without a host"))?;
            let beneficiary = source.sponsored_by_seat.clone().unwrap_or_else(|| source.controller_seat.clone());
            let target = self.instance(&target_id)?;
            let definition = self.def(target)?;
            if let Some(cost) = definition.printed_cost.filter(|_| definition.undefined_influence_cost != Some(true)) {
                let single = self.loyal_to(target, Some("Neutral"))? || self.race(target)?.is_none();
                if covert as f64 > cost as f64 * if single { 1.0 } else { 2.0 } {
                    let take = literal(json!({"op": "takeSupportingControl"}))?;
                    self.apply_ops(&beneficiary, &source_id, &[take], &[target_id])?;
                    self.remove_instance(&source_id, ZoneName::Discard)?;
                }
            }
            self.note_chance(actor, true)?;
            return self.after_action(actor, true);
        }
        if kind == "misdirection" {
            let mut cards = Vec::new();
            for id in self.reaction_rotators(actor, Some("conspiracy"))? {
                let card = self.instance(&id)?;
                if card.zone == ZoneName::InnerCircle {
                    cards.push((id.clone(), self.def(card)?.name.clone()));
                }
            }
            self.card_effect_prompt(actor, &source_id, "continuity-card", "react-misdirection-cost", &cards, false)?;
            if let Some(pending) = self.state.pending.as_mut() {
                pending.min = 3;
                pending.max = 3;
            }
            return Ok(());
        }
        // master-plan: pay a ready Teep
        let mut cards = Vec::new();
        for id in self.reaction_rotators(actor, None)? {
            let card = self.instance(&id)?;
            if self.is_teep(card)? && !self.action_banned(card, "master-plan")? {
                cards.push((id.clone(), self.def(card)?.name.clone()));
            }
        }
        self.card_effect_prompt(actor, &source_id, "continuity-card", "react-master-plan-cost", &cards, false)
    }

    /// `finishContinuityCard`'s check that the source entry and turn still match.
    fn continuity_answer_source(&self, pending: &crate::model::PendingChoice) -> EngineResult<String> {
        let resume = &pending.resume;
        resume.get("sourceId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id))
            .filter(|source| resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
                && resume.get("turn").and_then(Value::as_i64) == Some(self.state.turn))
            .map(|source| source.id.clone())
            .ok_or_else(|| EngineError::Rejected("That effect entry expired.".to_owned()))
    }

    // ts: Engine.reactionChoice, react-master-plan-cost
    fn answer_master_plan_cost(&mut self, actor: &str, option: &str, pending: &crate::model::PendingChoice) -> EngineResult<()> {
        let source_id = self.continuity_answer_source(pending)?;
        let changed = || EngineError::Rejected("Those rotation costs changed.".to_owned());
        let card = self.state.instances.get(option).ok_or_else(changed)?;
        if pending.resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64)
            != Some(card.entry_generation)
            || !self.reaction_rotators(actor, None)?.iter().any(|id| id == option)
            || !self.is_teep(card)?
        {
            return Err(changed());
        }
        self.rotate_for_cost(option, actor)?;
        self.begin_card_action(option, "master-plan")?;
        let conflicts: Vec<String> = self.state.conflicts.iter()
            .filter(|c| c.status == ConflictStateStatus::Initiated && !c.multi_side)
            .map(|c| c.id.clone())
            .collect();
        self.reaction_prediction_prompt(actor, &source_id, conflicts, Vec::new())
    }

    // ts: Engine.reactionPredictionPrompt
    fn reaction_prediction_prompt(
        &mut self, actor: &str, source_id: &str, conflicts: Vec<String>, answers: Vec<Value>,
    ) -> EngineResult<()> {
        if answers.len() == conflicts.len() {
            let source_generation = self.instance(source_id)?.entry_generation;
            let mut recorded = Vec::new();
            for answer in &answers {
                recorded.push(crate::model::ReactionPredictionsAnswers {
                    id: answer.get("id").and_then(Value::as_str).unwrap_or_default().to_owned(),
                    success: answer.get("success").and_then(Value::as_bool) == Some(true),
                });
            }
            let turn = self.state.turn;
            self.state.reaction_predictions.get_or_insert_default().push(crate::model::ReactionPredictions {
                actor: actor.to_owned(), source_id: source_id.to_owned(),
                source_generation: crate::model::JsNumber(source_generation as f64), turn: crate::model::JsNumber(turn as f64),
                answers: recorded, settled: None,
            });
            self.state.pending = None;
            self.note_chance(actor, true)?;
            return self.after_action(actor, true);
        }
        let conflict = conflicts.get(answers.len()).and_then(|id| self.state.conflicts.iter().find(|c| &c.id == id));
        let conflict_id = conflict.map(|c| c.id.clone());
        let name = match conflict {
            Some(c) => match c.card_instance_id.as_deref() {
                Some(card) => self.def(self.instance(card)?)?.name.clone(),
                None => c.r#type.clone(),
            },
            None => "conflict".to_owned(),
        };
        let mut data = Map::new();
        data.insert("conflicts".to_owned(), json!(conflicts));
        data.insert("answers".to_owned(), json!(answers));
        if let Some(id) = conflict_id {
            data.insert("conflictId".to_owned(), json!(id));
        }
        self.continuity_prompt_with(actor, source_id, "react-prediction",
            vec![json!({"id": "success", "label": "Predict success"}), json!({"id": "failure", "label": "Predict failure"})], data, false)?;
        if let Some(pending) = self.state.pending.as_mut() {
            pending.prompt = format!("Predict {name}");
        }
        Ok(())
    }

    // ts: Engine.reactionChoice, react-prediction
    fn answer_prediction(&mut self, actor: &str, option: &str, pending: &crate::model::PendingChoice) -> EngineResult<()> {
        let source_id = self.continuity_answer_source(pending)?;
        let conflicts: Vec<String> = pending.resume.get("conflicts").and_then(Value::as_array)
            .map(|list| list.iter().filter_map(Value::as_str).map(str::to_owned).collect())
            .unwrap_or_default();
        let mut answers: Vec<Value> = pending.resume.get("answers").and_then(Value::as_array).cloned().unwrap_or_default();
        if option != "success" && option != "failure" {
            return rejected("Predict success or failure.");
        }
        let id = conflicts.get(answers.len()).cloned();
        answers.push(json!({"id": id, "success": option == "success"}));
        self.reaction_prediction_prompt(actor, &source_id, conflicts, answers)
    }

    // ts: Engine.agendaConflictBlocked
    pub(super) fn agenda_conflict_blocked(&self, source_id: &str) -> EngineResult<bool> {
        for aftermath in self.state.instances.values() {
            if aftermath.attached_to.as_deref() != Some(source_id)
                || !self.in_play(aftermath)
                || self.host_text_blanked(aftermath)?
                || !self.behavior(aftermath)?.is_some_and(|behavior| {
                    behavior.aftermath.as_deref().is_some_and(|effect| effect.led_astray == Some(true))
                })
            {
                continue;
            }
            let Some(start) = aftermath.effect_counters.as_ref().and_then(|counters| counters.get("ledAstrayStart")).copied()
            else {
                continue;
            };
            if self.state.turn >= start
                && self.state.turn <= aftermath.discard_at_end_of_turn_number.flatten().unwrap_or(-1)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.applyContinuityCard, syria
    /// Syria Planum opposes a Military conflict against its faction with its current Military.
    fn continuity_syria(&mut self, actor: &str, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let index = targets.first().and_then(|id| self.state.conflicts.iter().position(|c| &c.id == id));
        let legal = match index {
            Some(index) => {
                let conflict = super::helpers::at(&self.state.conflicts, index, "conflicts")?;
                conflict.status == ConflictStateStatus::Initiated
                    && conflict.r#type == "military"
                    && self.conflict_targets_controller(conflict, actor)?
            }
            None => false,
        };
        let Some(index) = index.filter(|_| legal) else {
            return rejected("Syria Planum needs a Military conflict targeting its faction or a card there.");
        };
        let card_action_id = match self.context.current_source_action_id.clone() {
            Some(id) => Some(id),
            None => self.latest_card_action(&source.id, source.entry_generation).map(|action| action.id.clone()),
        };
        let source_generation = source.entry_generation;
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        super::helpers::at_mut(&mut self.state.conflicts, index, "conflicts")?
            .strength_adjustments
            .get_or_insert_with(Vec::new)
            .push(crate::model::ConflictStateStrengthAdjustments {
                contests: None,
                actor_seat: None,
                source_generation: Some(source_generation),
                card_action_id,
                turn: None,
                id: format!("syria-{serial}"),
                source_instance_id: source_id.to_owned(),
                amount: 0,
                amount_from_ability: Some(crate::model::AbilityName::Military),
                role: crate::model::SupportOrOppose::Oppose,
                side_seat: None,
            });
        Ok(())
    }

    // ts: Engine.applyContinuityCard, maintain-create
    fn maintain_peace_create(&mut self, actor: &str, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let target = targets.first().and_then(|id| self.state.conflicts.iter().find(|c| &c.id == id));
        let legal = match target {
            Some(conflict) => conflict.status == ConflictStateStatus::Initiated
                && conflict.r#type == "military"
                && !self.agenda_conflict_blocked(source_id)?
                && !self.no_conflicts_rule()
                && self.isa_declaration_allowed(actor, "military", "conflict.maintain-peace", None, None)?,
            None => false,
        };
        let Some(target_id) = target.filter(|_| legal).map(|conflict| conflict.id.clone()) else {
            return rejected("Choose an available Military conflict.");
        };
        let op = literal(json!({"op": "generateConflict", "conflictType": "military",
            "behaviorId": "conflict.maintain-peace", "multiSide": false, "automaticOpposition": 0}))?;
        self.apply_ops(actor, source_id, &[op], &[])?;
        let last = self.state.conflicts.last_mut()
            .ok_or(EngineError::Invariant("a generated Maintain the Peace conflict"))?;
        last.target_conflict_id = Some(target_id);
        Ok(())
    }

    // ts: Engine.applyContinuityCard, for `legend`
    pub(super) fn apply_continuity_card(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let kind = op.get("kind").and_then(Value::as_str);
        if matches!(kind, Some("feast" | "onslaught" | "search-home")) {
            return self.agenda_victory_operation(actor, source_id, kind.unwrap_or_default(), targets);
        }
        if kind == Some("colony") {
            return self.politics_colony(actor, source_id, targets);
        }
        if kind == Some("colony-conflict") {
            return self.politics_colony_conflict(actor);
        }
        if kind == Some("master-rotate") {
            // ts: Engine.applyContinuityCard, master-rotate
            let target = targets.first().and_then(|id| self.state.instances.get(id));
            let Some(target) = target else {
                return rejected("Choose an unrotated character with a Lost aftermath.");
            };
            if !self.master_lost_host(target)? {
                return rejected("Choose an unrotated character with a Lost aftermath.");
            }
            if !self.can_rotate_card(target, actor, super::sponsor_sources::RotationPurpose::Effect)? {
                return rejected("That character cannot rotate.");
            }
            let id = target.id.clone();
            self.rotate_by_controller(&id, actor, super::sponsor_sources::RotationPurpose::Effect)?;
            let card = self.instance(&id)?;
            return self.record_benefit(json!({
                "kind": "forcedRotation", "seatId": card.controller_seat, "amount": 1,
                "targetInstanceId": id, "targetEntryGeneration": card.entry_generation,
                "effectSequence": card.rotation_sequence, "effectTurn": self.state.turn,
            }));
        }
        if kind == Some("contest-president") {
            return self.reaction_contest_president(actor, source_id);
        }
        if kind == Some("inevitable") {
            return self.omen_inevitable(actor, source_id);
        }
        if kind == Some("overwhelmed") {
            return self.continuity_overwhelmed(actor, source_id);
        }
        if kind == Some("pacification") {
            return self.politics_pacification(actor, source_id);
        }
        if kind == Some("meddle-win") {
            return self.meddle_win(actor, source_id);
        }
        if kind == Some("cyborg") {
            return self.begin_cyborg_reconstruction(actor, source_id);
        }
        if kind == Some("mistaken") {
            // ts: Engine.applyContinuityCard, mistaken
            let host_id = targets.first().cloned().unwrap_or_default();
            let (host_generation, targets) = match self.state.instances.get(&host_id) {
                Some(host) => (host.entry_generation, self.mistaken_identity_targets(host)?),
                None => (0, Vec::new()),
            };
            if targets.is_empty() {
                return rejected("No eligible mundane replacement target.");
            }
            let mut options = Vec::new();
            let mut entries = Map::new();
            for (conflict, target, generation, label) in targets {
                options.push(json!({"id": format!("{conflict}|{target}"), "label": format!("Redirect the conflict to {label}")}));
                entries.insert(target, json!(generation));
            }
            let mut data = Map::new();
            data.insert("hostId".to_owned(), json!(host_id));
            data.insert("hostGeneration".to_owned(), json!(host_generation));
            data.insert("entries".to_owned(), Value::Object(entries));
            return self.continuity_prompt_with(actor, source_id, "mistaken-target", options, data, false);
        }
        if kind == Some("strike-back") {
            return self.reaction_strike_back(actor, source_id, targets);
        }
        if kind == Some("nexus-win") {
            return self.reaction_nexus_win(actor, source_id);
        }
        if kind == Some("subtle") {
            return self.politics_subtle(actor, source_id);
        }
        if kind == Some("nuclear-bluff") {
            return self.reaction_nuclear_bluff(actor, source_id);
        }
        if kind == Some("destroy-babylon") {
            return self.destroy_babylon(actor, source_id);
        }
        if kind == Some("within") {
            let key = self.context.current_source_action_id.as_ref().and_then(|current| {
                self.state.source_actions.iter().flatten().find(|record| &record.id == current).map(|record| record.key.clone())
            });
            let behavior = self.behavior(self.instance(source_id)?)?;
            let ability_one = behavior.as_deref().and_then(|behavior| behavior.aftermath.as_deref())
                .and_then(|aftermath| aftermath.activated_choices.as_ref())
                .and_then(|choices| choices.iter().find(|choice| {
                    key.as_deref() == Some(format!("activate:{}", choice.choice_id.as_deref().unwrap_or("undefined")).as_str())
                }))
                .is_some_and(|choice| choice.choice_id.as_deref() == Some("ability-one"));
            let mode = if ability_one { "ability-one" } else { "accident" };
            return self.continuity_ordered_search(actor, source_id, mode, false);
        }
        if kind == Some("pak") {
            return self.race_psi_pak(actor, targets);
        }
        if kind == Some("nexus") {
            return self.continuity_nexus(actor, source_id, targets);
        }
        if kind == Some("under-protection") {
            return self.continuity_under_protection(actor, source_id, targets);
        }
        if kind == Some("fast-transport") {
            return self.continuity_fast_transport(actor, source_id);
        }
        if kind == Some("stops") {
            return self.continuity_stops(actor, source_id);
        }
        if kind == Some("incarnate-entry") {
            let rating = self.reader().effective_influence_rating(faction(&self.state, actor)?)?;
            if rating < 10.0 {
                let gain = literal(json!({"op": "gainInfluence", "amount": 1}))?;
                self.apply_ops(actor, source_id, &[gain], &[])?;
            }
            return Ok(());
        }
        if kind == Some("taking-sides") {
            let options = self.politics_side_options(actor)?;
            if options.is_empty() {
                return rejected("Choose a peaceful low-tension race that is at war.");
            }
            let options = options.into_iter().map(|race| json!({"id": race, "label": race})).collect();
            let turn = json!(self.state.turn);
            if let Some(race) = self.continuity_rule_decision(actor, source_id, "taking-sides-race", vec![turn], options, false)? {
                self.instance_mut(source_id)?.politics_side_race = Some(race);
            }
            return Ok(());
        }
        if kind == Some("maintain-create") {
            return self.maintain_peace_create(actor, source_id, targets);
        }
        if kind == Some("shady") {
            return self.continuity_shady(actor, source_id);
        }
        if kind == Some("syria") {
            return self.continuity_syria(actor, source_id, targets);
        }
        if kind == Some("martial") {
            let before = faction(&self.state, actor)?.unrest;
            self.set_unrest(actor, 5.0, source_id, actor)?;
            let after = faction(&self.state, actor)?.unrest;
            return self.record_unrest_change(actor, after - before);
        }
        if kind == Some("carnage") {
            return self.continue_mass_carnage(source_id, 0);
        }
        if kind == Some("mindwipe") {
            return self.continuity_mindwipe(actor);
        }
        if kind == Some("compensation") {
            return self.call_compensation_vote(source_id);
        }
        if kind == Some("heavy") {
            return self.open_named_council_vote(actor, source_id,
                &json!({"pass":[{"kind":"activateHeavyResistance"}],"fail":[]}), &[]);
        }
        if kind == Some("balance") {
            let rule = literal(json!({ "op": "turnRule", "kind": "balance" }))?;
            self.apply_ops(actor, source_id, &[rule], &[])?;
            return self.refresh_continuity_applications();
        }
        if matches!(kind, Some("incarnate" | "quadrant")) {
            let kind = kind.unwrap_or_default();
            return self.continuity_ordered_search(actor, source_id, kind, kind == "quadrant");
        }
        if kind == Some("legacy") {
            if let Some(target) = targets.first().filter(|target| !target.is_empty()) {
                let op = literal(json!({"op": "conflictStrength", "role": "support", "amount": 0}))?;
                return self.apply_ops(actor, source_id, &[op], std::slice::from_ref(target));
            }
            return self.continuity_ordered_search(actor, source_id, "legacy", true);
        }
        if kind == Some("not-one") {
            return self.begin_not_one(actor, source_id);
        }
        if kind != Some("legend") {
            return Err(EngineError::Invariant("applyContinuityCard: TypeScript throws `Unimplemented continuity operation` for a kind it has no branch for"));
        }
        let mut cards = Vec::new();
        for card in self.state.instances.values() {
            if self.in_play(card)
                && let Some(host) = card
                    .attached_to
                    .as_deref()
                    .and_then(|id| self.state.instances.get(id))
                && self.continuity_sheridan(host)?
            {
                cards.push((card.id.clone(), format!("Remove {}", self.def(card)?.name)));
            }
        }
        if cards.is_empty() {
            return rejected("No card is attached to John Sheridan.");
        }
        self.card_effect_prompt(actor, source_id, "continuity-card", "legend-remove", &cards, false)
    }

    // ts: Engine.continuityCarnage
    pub(super) fn continue_mass_carnage(&mut self, source: &str, index: usize) -> EngineResult<()> {
        let mut targets = Map::new();
        let mut entries = Map::new();
        let mut options = Vec::new();
        for card in self.state.instances.values() {
            if !self.in_play(card)
                || !matches!(self.def(card)?.primary_type, CardType::Character | CardType::Fleet)
                || !self.state.attack_history.iter().flatten().any(|entry| {
                    entry.turn == self.state.turn && entry.attacker_id == card.id
                        && entry.attacker_generation == card.entry_generation
                })
            {
                continue;
            }
            targets.insert(card.id.clone(), json!(card.entry_generation));
            if !card.neutralized && self.mark_total(card, crate::model::MarkName::Strife)? > 0.0 {
                entries.insert(card.id.clone(), json!(card.entry_generation));
                options.push(json!({"id":card.id,"label":format!("Neutralize {}",self.def(card)?.name)}));
            }
        }
        let order = self.turn_order();
        if let Some(chooser) = order.get(index).filter(|_| !options.is_empty()) {
            let card = self.instance(source)?;
            let name = self.def(card)?.name.clone();
            let mut resume = Map::new();
            resume.insert("flow".to_owned(), json!("continuity-card"));
            resume.insert("kind".to_owned(), json!("carnage"));
            resume.insert("sourceId".to_owned(), json!(source));
            resume.insert("generation".to_owned(), json!(card.entry_generation));
            resume.insert("turn".to_owned(), json!(self.state.turn));
            if let Some(play) = self.context.aftermath_play_context_id.as_ref() {
                resume.insert("aftermathPlayId".to_owned(), json!(play));
            }
            resume.insert("entries".to_owned(), json!(entries));
            resume.insert("index".to_owned(), json!(index));
            resume.insert("targets".to_owned(), json!(targets));
            let choice = self.choice(json!({
                "questionSourceId":source,"chooserSeat":chooser,"kind":"list","optional":false,
                "visibility":"public","prompt":format!("Choose an effect of {name}."),
                "publicPrompt":format!("{} is resolving {name}.",self.name(chooser)),
                "options":options,"min":1,"max":1,
            }), resume)?;
            self.prompt(choice);
            return Ok(());
        }
        for (id, _) in targets {
            let target = self.instance(&id)?;
            if target.neutralized && self.effect_application_allows(&id)?
                && self.effect_source_applies(self.instance(source)?, target, None, &[])?
            {
                self.add_scoped_severe_damage(source, &id, 1.0)?;
            }
        }
        Ok(())
    }

    fn answer_mass_carnage(
        &mut self, actor: &str, option: &str, pending: &crate::model::PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let expired = || EngineError::Rejected("That effect entry expired.".to_owned());
        let source = resume.get("sourceId").and_then(Value::as_str).ok_or_else(expired)?;
        let card = self.instance(source)?;
        if resume.get("generation").and_then(Value::as_i64) != Some(card.entry_generation)
            || resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
        {
            return Err(expired());
        }
        let index = resume.get("index").and_then(Value::as_u64).and_then(|n| usize::try_from(n).ok())
            .ok_or_else(expired)?;
        let target = self.state.instances.get(option)
            .filter(|card| resume.get("entries").and_then(|entries| entries.get(option))
                .and_then(Value::as_i64) == Some(card.entry_generation))
            .ok_or_else(|| EngineError::Rejected("That selected entry changed.".to_owned()))?;
        if target.neutralized || !self.in_play(target)
            || self.mark_total(target, crate::model::MarkName::Strife)? <= 0.0
        {
            return rejected("Choose an unneutralized Strife-marked attacker.");
        }
        let previous = self.context.aftermath_play_context_id.clone();
        let resumed = resume.get("aftermathPlayId").and_then(Value::as_str).map(str::to_owned);
        let play_id = resumed.or_else(|| previous.clone());
        self.context.aftermath_play_context_id = play_id.clone();
        let start = self.state.operations.len();
        let result = self.set_direct_neutralization(actor, source, option, true)
            .and_then(|()| self.continue_mass_carnage(source, index + 1));
        self.context.aftermath_play_context_id = previous.clone();
        result?;
        if previous.is_none()
            && let Some(record) = self.state.aftermath_plays.iter_mut().find(|play| Some(&play.id) == play_id.as_ref())
        {
            for op in self.state.operations.iter().skip(start) {
                if !record.operation_ids.contains(&op.id) {
                    record.operation_ids.push(op.id.clone());
                }
            }
            if self.state.pending.is_none() {
                self.advance_aftermath_round()?;
            }
        }
        Ok(())
    }

    // ts: Engine.finishContinuityCard, for `within-discount`
    fn answer_within_discount(
        &mut self, actor: &str, option: &str, pending: &crate::model::PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let expired = || EngineError::Rejected("That effect entry expired.".to_owned());
        let source_id = resume.get("sourceId").and_then(Value::as_str).ok_or_else(expired)?;
        let source = self.state.instances.get(source_id).ok_or_else(expired)?;
        if resume.get("generation").and_then(Value::as_i64) != Some(source.entry_generation)
            || resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
        {
            return Err(expired());
        }
        if option != "yes" && option != "no" {
            return rejected("Choose whether to rotate the host.");
        }
        let host_key = match resume.get("hostId") {
            Some(Value::String(id)) => id.clone(),
            Some(other) => other.to_string(),
            None => "undefined".to_owned(),
        };
        let host = self.state.instances.get(&host_key);
        if option == "yes"
            && !match host {
                Some(host) => resume.get("hostGeneration").and_then(Value::as_i64) == Some(host.entry_generation)
                    && self.character_service_ready(actor, host, "within-search")?,
                None => false,
            }
        {
            return rejected("The host payment changed.");
        }
        let (host_id, host_generation) = (host.map(|h| h.id.clone()), host.map(|h| js::JsNumber(h.entry_generation as f64)));
        let (turn, generation) = (self.state.turn, source.entry_generation);
        let source_id = source_id.to_owned();
        self.instance_mut(&source_id)?.continuity_within_payment =
            Some(Box::new(crate::model::CardInstanceContinuityWithinPayment {
                turn: js::JsNumber(turn as f64),
                generation: js::JsNumber(generation as f64),
                use_host: option == "yes",
                host_id,
                host_generation,
            }));
        // The arguments finishActivate stored in its prompt (see Engine::finish_activate_with_destination).
        let args = resume.get("activationArgs").and_then(Value::as_array).cloned().unwrap_or_default();
        let arg = |index: usize| args.get(index).filter(|value| !value.is_null());
        let text = |index: usize| arg(index).and_then(Value::as_str).map(str::to_owned);
        let first = text(0).ok_or(EngineError::Invariant("within-discount: the stored actor"))?;
        let instance_id = text(1).ok_or(EngineError::Invariant("within-discount: the stored source"))?;
        let target_id = text(2);
        let destination = text(4);
        let activated: crate::model::ActivatedBehavior = match arg(5) {
            Some(value) => serde_json::from_value(value.clone())
                .map_err(|_| EngineError::Invariant("within-discount: the stored ability"))?,
            // activatedOf of an aftermath with only activated choices is undefined.
            None => return rejected("That ability is not available."),
        };
        let variable_amount = arg(7).and_then(Value::as_f64);
        self.finish_activate_with_destination(
            &first, &instance_id, target_id.as_deref(), &activated, variable_amount, None, None, destination.as_deref(),
        )
    }

    // ts: Engine.finishContinuityCard and Engine.finishResponseCard
    /// The `legend-remove` and `why-search` answers.
    pub(crate) fn finish_card_effect_choice(
        &mut self,
        actor: &str,
        option: &str,
        pending: &crate::model::PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let text = |key: &str| resume.get(key).and_then(Value::as_str).unwrap_or_default();
        let kind = text("kind");
        if matches!(kind, "observer-target" | "observer-agree") {
            return self.answer_observer_consent(actor, kind, option, pending);
        }
        if kind == "observer-pay" {
            return self.answer_observer_pay(actor, option, pending);
        }
        if kind == "react-master-plan-cost" {
            return self.answer_master_plan_cost(actor, option, pending);
        }
        if kind == "react-prediction" {
            return self.answer_prediction(actor, option, pending);
        }
        if kind == "react-retarget" {
            return self.answer_retarget(actor, option, pending);
        }
        if kind == "react-mindwalkers" {
            return self.answer_mindwalkers(actor, option, pending);
        }
        if kind == "react-president" {
            return self.answer_react_president(actor, option, pending);
        }
        if matches!(kind, "overwhelmed-target" | "overwhelmed-negate") {
            return self.answer_overwhelmed(actor, kind, option, pending);
        }
        if matches!(kind, "fast-fleet" | "fast-leader") {
            return self.answer_fast_transport(actor, kind, option, pending);
        }
        if kind == "meddle-type" {
            return self.finish_meddle_type(actor, option, pending);
        }
        if kind == "shady-promote" {
            return self.finish_shady_promotion(actor, option, pending);
        }
        if kind == "cyborg-adjust" {
            return self.finish_cyborg_reconstruction(option, pending);
        }
        if kind == "carnage" {
            return self.answer_mass_carnage(actor, option, pending);
        }
        if kind == "within-discount" {
            return self.answer_within_discount(actor, option, pending);
        }
        if kind == "search" {
            return self.finish_continuity_search(actor, option, pending);
        }
        if matches!(kind, "zathras" | "zathras-target") {
            return self.finish_zathras(actor, kind, option, pending);
        }
        if matches!(kind, "search-meddle-target" | "search-meddle-draw") {
            return self.finish_search_meddle(actor, kind, option, pending);
        }
        if matches!(kind, "search-rock-pile" | "search-rock-card" | "search-rock-initiate") {
            return self.finish_magic_rock(actor, kind, option, pending);
        }
        if matches!(kind, "priorities-cost" | "priorities-type" | "round-own" | "round-other" | "round-agree") {
            return self.finish_response_zone(actor, kind, option, pending);
        }
        if matches!(kind, "toast-seats" | "toast-character") {
            return self.finish_response_toast(actor, kind, option, pending);
        }
        if matches!(kind, "getaway-ready" | "getaway-heal" | "getaway-amount") {
            return self.finish_getaway(actor, kind, option, pending);
        }
        if matches!(kind, "steal-search" | "ivanova-enter") {
            return self.finish_response_deck_entry(actor, kind, option, pending);
        }
        if matches!(kind, "supreme-target" | "supreme-amount" | "supreme-chaos") {
            return self.finish_power_supreme(actor, kind, option, pending);
        }
        if matches!(kind, "lorien-promotion" | "kulan-fleet") {
            return self.finish_response_character(actor, kind, option, pending);
        }
        if !matches!(kind, "legend-remove" | "why-search") {
            return Err(EngineError::Invariant("finishContinuityCard: TypeScript throws `Unimplemented continuity choice` for a kind it has no branch for"));
        }
        let legend = kind == "legend-remove";
        let expired = if legend {
            "That effect entry expired."
        } else {
            "That character effect changed."
        };
        let number = |value: Option<&Value>| value.and_then(Value::as_i64);
        let source_id = text("sourceId").to_owned();
        let Some(source) = self.state.instances.get(&source_id) else {
            return rejected(expired);
        };
        if number(resume.get("generation")) != Some(source.entry_generation)
            || number(resume.get("turn")) != Some(self.state.turn)
        {
            return rejected(expired);
        }
        let entry = number(resume.get("entries").and_then(|entries| entries.get(option)));
        let card = self
            .state
            .instances
            .get(option)
            .filter(|card| entry == Some(card.entry_generation));
        if legend {
            let Some(card) = card else {
                return rejected("That selected entry changed.");
            };
            let host = card
                .attached_to
                .as_deref()
                .and_then(|id| self.state.instances.get(id));
            let legal = match host {
                Some(host) => {
                    self.in_play(card)
                        && self.in_play(host)
                        && self.continuity_sheridan(host)?
                        && source.controller_seat == actor
                        && self.in_play(source)
                }
                None => false,
            };
            if !legal {
                return rejected("That Sheridan attachment changed.");
            }
            let remove = literal(json!({ "op": "removeFromGame" }))?;
            return self.apply_ops(actor, &source_id, &[remove], &[option.to_owned()]);
        }
        if source.controller_seat != actor
            || !self.in_play(source)
            || self.host_text_blanked(source)?
        {
            return rejected(expired);
        }
        let legal = match card {
            Some(card) => {
                card.zone == ZoneName::Deck
                    && self.zone_seat(card) == actor
                    && self.why_here_card(card)?
            }
            None => false,
        };
        if !legal {
            return rejected("Choose a matching deck entry.");
        }
        self.finish_search(actor, &[option])
    }

    // ts: Engine.responsePowerTargets
    pub(crate) fn response_power_targets(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut cards = Vec::new();
        for card in super::helpers::controlled(&self.state.instances, actor) {
            if card.uncontrolled_global != Some(true)
                && self.in_play(card)
                && (self.response_damage_available(card, false)? > 0.0
                    || self.response_damage_available(card, true)? > 0.0)
            {
                cards.push(card);
            }
        }
        Ok(cards)
    }

    // ts: Engine.responseDamageAvailable
    pub(super) fn response_damage_available(&self, card: &CardInstance, severe: bool) -> EngineResult<f64> {
        if self.fleet_damage_removal_blocked(card)? {
            return Ok(0.0);
        }
        let damage = if severe {
            card.severe_damage as f64
        } else {
            js::max(0.0, card.normal_damage as f64 - self.normal_damage_floor(card)?)
        };
        Ok(js::min(damage, self.healing_point_budget(card, &card.controller_seat, 0.0)?))
    }

    // ts: Engine.responseChaos
    pub(super) fn response_chaos(&self, actor: &str) -> Vec<&CardInstance> {
        super::helpers::controlled(&self.state.instances, actor)
            .filter(|card| self.in_play(card) && card.uncontrolled_global != Some(true) && card.chaos > 0)
            .collect()
    }

    // ts: Engine.finishResponseAgenda, the supreme-target, supreme-amount and supreme-chaos answers
    fn finish_power_supreme(
        &mut self,
        actor: &str,
        kind: &str,
        option: &str,
        pending: &crate::model::PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let number = |key: &str| resume.get(key).and_then(Value::as_i64);
        let entry = |id: &str| resume.get("entries").and_then(|entries| entries.get(id)).and_then(Value::as_i64);
        let source_id = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let current = match self.state.instances.get(&source_id) {
            Some(source) => {
                number("generation") == Some(source.entry_generation)
                    && source.controller_seat == actor
                    && self.in_play(source)
                    && !self.host_text_blanked(source)?
                    && number("turn") == Some(self.state.turn)
            }
            None => false,
        };
        if !current {
            return rejected("That agenda entry changed.");
        }
        if kind == "supreme-target" {
            let mut parts = option.split('|');
            let target_id = parts.next().unwrap_or_default();
            let damage_kind = parts.next();
            let legal = match self.state.instances.get(target_id) {
                Some(target) => {
                    Some(target.entry_generation) == entry(target_id)
                        && self.response_power_targets(actor)?.iter().any(|card| card.id == target.id)
                        && matches!(damage_kind, Some("normal" | "severe"))
                }
                None => false,
            };
            let Some(damage_kind) = damage_kind.filter(|_| legal) else {
                return rejected("Choose a current damaged card.");
            };
            let target = self.instance(target_id)?;
            let chaos: i64 = self.response_chaos(actor).iter().map(|card| card.chaos).sum();
            let maximum = js::min(self.response_damage_available(target, damage_kind == "severe")?, chaos as f64);
            let mut options = Vec::new();
            let mut n = 0.0;
            while n <= maximum {
                let shown = js::number_to_string(n);
                options.push(json!({"id": shown, "label": format!("Discard {shown} Chaos Tokens to remove {shown} {damage_kind} damage")}));
                n += 1.0;
            }
            let mut data = Map::new();
            data.insert("targetId".to_owned(), json!(target_id));
            data.insert("targetGeneration".to_owned(), json!(target.entry_generation));
            data.insert("damageKind".to_owned(), json!(damage_kind));
            return self.response_prompt(actor, &source_id, "supreme-amount", options, data, false, false);
        }
        let target_id = resume.get("targetId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let damage_kind = match resume.get("damageKind") {
            Some(Value::String(kind)) => kind.clone(),
            _ => return Err(EngineError::Invariant("a Power Supreme damage kind")),
        };
        let legal = match self.state.instances.get(&target_id) {
            Some(target) => {
                Some(target.entry_generation) == number("targetGeneration")
                    && self.response_power_targets(actor)?.iter().any(|card| card.id == target.id)
            }
            None => false,
        };
        if !legal {
            return rejected("The damaged entry changed.");
        }
        let answered = option.parse::<f64>().unwrap_or(f64::NAN);
        let stored = |key: &str| resume.get(key).and_then(Value::as_f64).unwrap_or(f64::NAN);
        let (mut remaining, amount) = if kind == "supreme-amount" {
            (answered, answered)
        } else {
            (stored("remaining"), stored("amount"))
        };
        let target = self.instance(&target_id)?;
        if amount.fract() != 0.0 || !amount.is_finite() || amount < 0.0
            || amount > self.response_damage_available(target, damage_kind != "normal")?
        {
            return rejected("Choose an available damage amount.");
        }
        if kind == "supreme-chaos" {
            let holder_legal = self.state.instances.get(option).is_some_and(|holder| Some(holder.entry_generation) == entry(option))
                && self.response_chaos(actor).iter().any(|card| card.id == option);
            if !holder_legal {
                return rejected("Choose current Chaos Tokens.");
            }
            self.instance_mut(option)?.chaos -= 1;
            remaining -= 1.0;
        }
        let amount = super::helpers::safe_integer(amount, "a Power Supreme amount")?;
        if js::truthy_number(remaining) {
            let holders = self.response_chaos(actor);
            let chaos: i64 = holders.iter().map(|card| card.chaos).sum();
            if (chaos as f64) < remaining {
                return rejected("There are not enough Chaos Tokens.");
            }
            let mut options = Vec::new();
            let mut entries = Map::new();
            for holder in &holders {
                options.push(json!({"id": holder.id, "label": format!("Discard a Chaos Token from {}", self.def(holder)?.name)}));
                entries.insert(holder.id.clone(), json!(holder.entry_generation));
            }
            let target = self.instance(&target_id)?;
            let mut data = Map::new();
            data.insert("targetId".to_owned(), json!(target_id));
            data.insert("targetGeneration".to_owned(), json!(target.entry_generation));
            data.insert("damageKind".to_owned(), json!(damage_kind));
            data.insert("amount".to_owned(), json!(amount));
            data.insert("remaining".to_owned(), json!(super::helpers::safe_integer(remaining, "Power Supreme tokens")?));
            data.insert("entries".to_owned(), Value::Object(entries));
            return self.response_prompt(actor, &source_id, "supreme-chaos", options, data, false, false);
        }
        let remove = literal(json!({"op": "removeDamage", "kind": damage_kind, "amount": amount}))?;
        self.apply_ops(actor, &source_id, &[remove], &[target_id])
    }

    // ts: Engine.finishResponseAgenda (steal-search) and Engine.finishResponseCharacter (ivanova-enter)
    fn finish_response_deck_entry(
        &mut self,
        actor: &str,
        kind: &str,
        option: &str,
        pending: &crate::model::PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let number = |key: &str| resume.get(key).and_then(Value::as_i64);
        let source_id = match resume.get("sourceId") {
            Some(Value::String(id)) => id.clone(),
            _ => String::new(),
        };
        let current = match self.state.instances.get(&source_id) {
            Some(source) => {
                number("generation") == Some(source.entry_generation)
                    && source.controller_seat == actor
                    && self.in_play(source)
                    && !self.host_text_blanked(source)?
                    && number("turn") == Some(self.state.turn)
            }
            None => false,
        };
        if kind == "steal-search" {
            if !current {
                return rejected("That agenda entry changed.");
            }
            let entry = resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64);
            let legal = self.state.instances.get(option).is_some_and(|card| {
                card.zone == ZoneName::Deck && self.zone_seat(card) == actor && Some(card.entry_generation) == entry
            }) && self.first_babylon4_conflict(actor)?.as_deref() == Some(option);
            if !legal {
                return rejected("That first Babylon 4 conflict changed.");
            }
            self.finish_search(actor, &[option])?;
            // ts: Engine.recordDoomedSearch
            if let Some(Value::Object(trace)) = resume.get("doomedTrace") {
                let card = self.instance(option)?;
                let mut row = trace.clone();
                row.insert("actor".to_owned(), json!(actor));
                row.insert("turn".to_owned(), json!(self.state.turn));
                row.insert("sequence".to_owned(), json!(self.state.sequence));
                row.insert(
                    "cards".to_owned(),
                    json!([{ "id": option, "generation": card.entry_generation, "key": card.secret_key }]),
                );
                let row = literal(Value::Object(row))?;
                self.state.doomed_searches.get_or_insert_default().push(row);
            }
            return Ok(());
        }
        if !current {
            return rejected("That character effect changed.");
        }
        let target_id = resume.get("targetId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let legal = match self.state.instances.get(&target_id) {
            Some(card) if Some(card.entry_generation) == number("targetGeneration")
                && card.zone == ZoneName::Deck
                && self.zone_seat(card) == actor =>
            {
                let mut in_hand = card.clone();
                in_hand.zone = ZoneName::Hand;
                self.can_sponsor(faction(&self.state, actor)?, &in_hand, false, true)?
            }
            _ => false,
        };
        if !legal {
            return rejected("That first fleet entry changed.");
        }
        if option == "enter" {
            let definition = self.def(self.instance(&target_id)?)?;
            let cost = match definition.printed_cost {
                Some(cost) if definition.undefined_influence_cost != Some(true) => cost,
                _ => return rejected("That printed cost is undefined."),
            };
            if let Some(error) = self.reaction_card_payment(actor, &target_id, cost as f64)? {
                return rejected(&error);
            }
            self.enter_play_by(&target_id, ZoneName::Support, actor, actor, super::entry::EntryMethod::PutIntoPlay)?;
        } else if option != "leave" {
            return rejected("Choose whether to pay for the fleet.");
        }
        self.shuffle_owned_deck(actor, "general-ivanova")
    }

    // ts: Engine.finishFilteredSearch, unrevealed; the caller records a traced search
    pub(crate) fn finish_search(&mut self, actor: &str, ids: &[&str]) -> EngineResult<()> {
        for &id in ids {
            self.move_zone(id, ZoneName::Hand)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self
                .state
                .instances
                .get_mut(id)
                .ok_or(EngineError::Invariant("a searched card"))?;
            card.face_down = true;
            card.secret_key = format!("hand-{actor}-{serial}");
        }
        let rest: Vec<String> = self
            .deck(actor)
            .into_iter()
            .filter(|other| !ids.contains(&other.as_str()))
            .collect();
        let shuffled = random_shuffle(&mut self.state, rest, &format!("filtered-search:{actor}"))?;
        let shuffled = self.set_deck_order(actor, shuffled)?;
        for (index, next) in shuffled.iter().enumerate() {
            self.move_zone(next, ZoneName::Deck)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self
                .state
                .instances
                .get_mut(next)
                .ok_or(EngineError::Invariant("a deck card"))?;
            card.face_down = true;
            card.secret_key = format!("deck-{actor}-{serial}-{index}");
        }
        let summary = format!(
            "{} takes {} card(s) into hand and shuffles their deck.",
            self.name(actor),
            ids.len()
        );
        self.log("public", &summary, None)
    }

    // ts: Engine.participantWeapons
    pub(super) fn participant_weapons(&self, conflict_id: &str) -> EngineResult<Vec<String>> {
        let conflict = self
            .state
            .conflicts
            .iter()
            .find(|conflict| conflict.id == conflict_id)
            .ok_or(EngineError::Invariant("a weapons conflict"))?;
        let mut hosts = Vec::new();
        for entry in &conflict.commitments {
            if let Some(host) = self.state.instances.get(&entry.instance_id)
                && self.in_play(host)
                && self.def(host)?.primary_type == CardType::Character
                && entry
                    .entry_generation
                    .is_none_or(|generation| generation == host.entry_generation)
                && super::helpers::action_active(&self.state, entry.card_action_id.as_deref())
            {
                hosts.push(entry.instance_id.as_str());
            }
        }
        let mut weapons = Vec::new();
        for card in self.state.instances.values() {
            if card
                .attached_to
                .as_deref()
                .is_some_and(|host| hosts.contains(&host))
                && self.in_play(card)
            {
                let definition = self.def(card)?;
                // `/\bweapon\b/i`
                if definition.primary_type == CardType::Enhancement
                    && definition.bold_traits.iter().any(|name| {
                        name.to_lowercase()
                            .split(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
                            .any(|word| word == "weapon")
                    })
                {
                    weapons.push(card.id.clone());
                }
            }
        }
        Ok(weapons)
    }
}

impl Engine {
    // ts: Engine.namedRotationCandidates, for Jacob Redway's Senator
    pub(super) fn jacob_senators(&self, actor: &str, source: &CardInstance) -> EngineResult<Vec<&CardInstance>> {
        let mut out = Vec::new();
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        for card in super::helpers::controlled(&self.state.instances, actor) {
            if card.id == source.id
                || !self.in_play(card)
                || card.rotated
                || card.neutralized
                || card.neutralized_at_turn == Some(self.state.turn)
                || self.def(card)?.primary_type != CardType::Character
                || !self.effective_bold_traits(card)?.iter().any(|t| t.to_lowercase().contains("senator"))
                || self.action_banned(card, "activate-cost")?
                || !self.can_rotate_card_for_cost(card)?
                || spendable < self.host_rotate_influence_cost(card)? + self.host_rotate_influence_cost(source)?
            {
                continue;
            }
            out.push(card);
        }
        Ok(out)
    }

    // ts: Engine.applySpecialistAction, "jacob"
    pub(super) fn begin_jacob_search(&mut self, actor: &str, source_id: &str, target_id: &str) -> EngineResult<()> {
        let target_definition = self.def(self.instance(target_id)?)?;
        let mut cards = Vec::new();
        for id in self.deck(actor) {
            if self.other_character_version(&target_definition, &*self.def(self.instance(&id)?)?)? {
                cards.push(id);
            }
        }
        if cards.is_empty() {
            return self.finish_recovery_deck_search(actor, &[]);
        }
        let mut options = Vec::new();
        let mut entries = Map::new();
        for id in &cards {
            let card = self.instance(id)?;
            options.push(json!({"id": card.id, "label": self.def(card)?.name}));
            entries.insert(id.clone(), json!(card.entry_generation));
        }
        let source = self.instance(source_id)?;
        let target = self.instance(target_id)?;
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("jacob-version"));
        if let Some(trace) = self.doomed_search_source(actor, source_id)? {
            resume.insert("trace".to_owned(), trace);
        }
        resume.insert("sourceId".to_owned(), json!(source.id));
        resume.insert("generation".to_owned(), json!(source.entry_generation));
        resume.insert("targetId".to_owned(), json!(target.id));
        resume.insert("targetGeneration".to_owned(), json!(target.entry_generation));
        resume.insert("actionId".to_owned(), json!(self.context.current_source_action_id));
        resume.insert("turn".to_owned(), json!(self.state.turn));
        resume.insert("entries".to_owned(), Value::Object(entries));
        let choice = self.choice(json!({
            "questionSourceId": source_id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": "chooser", "prompt": "Choose another version of the targeted Human character.",
            "publicPrompt": format!("{} is searching their deck.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishPermissionAction, the jacob-version answer
    pub(super) fn finish_jacob_search(&mut self, actor: &str, pending: &crate::model::PendingChoice, option: &str) -> EngineResult<()> {
        let resume = &pending.resume;
        let text = |key: &str| resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let (source_id, target_id) = (text("sourceId"), text("targetId"));
        let live = |id: &str, key: &str| self.state.instances.get(id).is_some_and(|card| {
            self.in_play(card) && Some(card.entry_generation) == resume.get(key).and_then(Value::as_i64)
        });
        if !live(&source_id, "generation")
            || !live(&target_id, "targetGeneration")
            || self.instance(&source_id)?.controller_seat != actor
            || resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
            || !super::helpers::action_active(&self.state, resume.get("actionId").and_then(Value::as_str))
        {
            return Err(EngineError::Rejected("That character action changed.".to_owned()));
        }
        let generation = resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64);
        let chosen = self.deck(actor).into_iter().find(|id| id == option
            && self.state.instances.get(id).map(|card| card.entry_generation) == generation);
        let target_definition = self.def(self.instance(&target_id)?)?;
        let Some(chosen) = chosen else {
            return Err(EngineError::Rejected("That other version changed.".to_owned()));
        };
        if !self.other_character_version(&target_definition, &*self.def(self.instance(&chosen)?)?)? {
            return Err(EngineError::Rejected("That other version changed.".to_owned()));
        }
        let entry = crate::model::IdGeneration { id: chosen.clone(), generation: self.instance(&chosen)?.entry_generation };
        self.finish_recovery_deck_search(actor, &[entry])?;
        self.record_doomed_search(actor, &chosen, pending)?;
        self.after_action(actor, true)
    }

    // ts: Engine.applyOps, the discardHalfTargetHand op (Far-Reaching Schemes)
    pub(crate) fn discard_half_target_hand(&mut self, actor: &str, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let borrowed: Vec<&str> = targets.iter().map(String::as_str).collect();
        let target = self.target_seat(&borrowed, actor);
        let hand = self.hand(&target)?;
        let amount = hand.len().div_ceil(2);
        if amount == 0 {
            return Ok(());
        }
        let mut options = Vec::new();
        let mut entries = Map::new();
        for card in hand {
            options.push(json!({"id": card.id, "label": self.def(card)?.name}));
            entries.insert(card.id.clone(), json!({"generation": card.entry_generation, "key": card.secret_key}));
        }
        let choice = self.choice(json!({
            "chooserSeat": target, "kind": "hand-discard", "optional": false, "visibility": "chooser",
            "prompt": format!("Choose {amount} cards to discard."),
            "publicPrompt": format!("{} must discard half their hand.", self.name(&target)),
            "options": options, "min": amount, "max": amount,
        }), literal(json!({"flow": "half-hand-discard", "sourceId": source_id, "amount": amount, "entries": entries}))?)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, flow "half-hand-discard"
    pub(crate) fn finish_half_hand_discard(
        &mut self,
        actor: &str,
        pending: &crate::model::PendingChoice,
        options: &[String],
    ) -> EngineResult<()> {
        let entries = pending.resume.get("entries");
        let amount = pending.resume.get("amount").and_then(Value::as_u64);
        if amount != Some(options.len() as u64)
            || options.iter().any(|id| {
                let entry = entries.and_then(|entries| entries.get(id));
                self.state.instances.get(id).is_none_or(|card| {
                    card.zone != ZoneName::Hand
                        || self.zone_seat(card) != actor
                        || entry.and_then(|entry| entry.get("generation")).and_then(Value::as_i64) != Some(card.entry_generation)
                        || entry.and_then(|entry| entry.get("key")).and_then(Value::as_str) != Some(card.secret_key.as_str())
                })
            })
        {
            return rejected("Those hand entries changed.");
        }
        self.with_discard_batch(|engine| {
            for id in options {
                engine.remove_instance(id, ZoneName::Discard)?;
            }
            Ok(())
        })
    }

    // ts: Engine.applyOps, the readyWithdrawHost op (Master of Deception)
    // ts: Engine.applyOps, grantSpecialAttack
    /// The target character may make this special attack this turn.
    pub(crate) fn grant_special_attack(&mut self, op: &Value, targets: &[String]) -> EngineResult<()> {
        let target = targets
            .first()
            .and_then(|id| self.state.instances.get(id))
            .filter(|target| self.in_play(target))
            .ok_or_else(|| EngineError::Rejected("Choose an in-play character.".to_owned()))?;
        if self.def(target)?.primary_type != CardType::Character {
            return Err(EngineError::Rejected("Choose an in-play character.".to_owned()));
        }
        let spec = literal(op.get("spec").cloned().unwrap_or(Value::Null))?;
        let grant = crate::model::CardInstanceGrantedSpecialAttack {
            generation: target.entry_generation,
            until_turn: self.state.turn,
            spec,
        };
        let id = target.id.clone();
        self.instance_mut(&id)?.granted_special_attack = Some(Box::new(grant));
        Ok(())
    }

    pub(crate) fn ready_withdraw_host(&mut self, actor: &str, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let host = self.instance(source_id)?.attached_to.clone()
            .filter(|id| self.state.instances.contains_key(id))
            .ok_or_else(|| EngineError::Rejected("Missing withdrawal host.".to_owned()))?;
        let mut spec = Map::new();
        spec.insert("preserve".to_owned(), json!(false));
        spec.insert("own".to_owned(), json!(true));
        if let Some(conflict) = targets.first() {
            spec.insert("withdrawOnlyConflict".to_owned(), json!(conflict));
            spec.insert("noRepeatOnlyConflict".to_owned(), json!(conflict));
        }
        let op = literal(json!({"op": "readyAction", "spec": spec}))?;
        self.apply_ops(actor, source_id, &[op], &[host])
    }
}
