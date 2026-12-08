//! Small reward ops of `applyOps` that read or change one seat, conflict or agenda.

use super::{
    Engine,
    entry::EntryMethod,
    replacement::ReplaceOptions,
    control_transfer::ControlTransfer,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, safe_integer},
    stat_reads::led_fleet_ids,
};
use super::random::random_shuffle;
use crate::model::{
    AbilityName, Babylon4Rebuild, Babylon4RebuildStep, CardInstanceLastEntryMethod, CardType, ConflictState, ConflictStateSelectedFilter, ConflictStateStatus, Isa, PendingChoice, ZoneName,
};
use serde_json::{Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    /// Applies one of this file's ops; false when `kind` is not one of them.
    pub(super) fn apply_simple_reward_op(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<bool> {
        let amount = || {
            op.get("amount")
                .and_then(Value::as_f64)
                .ok_or(EngineError::Invariant("applyOps: an op without an amount"))
        };
        match kind {
            "powerBonusExceptActorAndTarget" => {
                self.power_bonus_except_actor_and_target(actor, source_id, amount()?, targets)?
            }
            "grantControlledFleetsAttackOutgoingBonus" => {
                self.grant_controlled_fleets_attack_bonus(actor, amount()?)?
            }
            "grantParticipantsAttackDamageResist" => {
                let until = op.get("until").and_then(Value::as_str);
                self.grant_participants_attack_damage_resist(amount()?, until, targets)?
            }
            "neutralizeAmbassador" => self.neutralize_own_ambassador(actor)?,
            "removeAgenda" => {
                // ts: controlled(this.state, actor, "agenda")[0]
                let agenda = controlled(&self.state.instances, actor)
                    .find(|card| card.zone == ZoneName::Agenda)
                    .map(|card| card.id.clone());
                if let Some(id) = agenda {
                    self.remove_instance(&id, ZoneName::Removed)?;
                }
            }
            "removeConflictTargetFromGame" => self.remove_conflict_target_from_game()?,
            "removeNamedFromTargetDiscard" => {
                self.remove_named_from_target_discard(actor, op, targets)?
            }
            "foundIsa" => {
                self.state.isa = Isa {
                    exists: true,
                    founder_seat: Some(actor.to_owned()),
                    members: vec![actor.to_owned()],
                    source_id: None,
                    generation: None,
                };
                let name = self.name(actor);
                self.log("public", &format!("{name} founds the ISA."), None)?;
            }
            "discardTargetAgenda" => {
                let require_non_major = op.get("requireNonMajor").and_then(Value::as_bool) == Some(true);
                self.discard_target_agenda(actor, require_non_major, targets)?
            }
            "revealHiddenAgendasExceptActor" => self.reveal_hidden_agendas_except(actor)?,
            "captureTargetFleetIfMarginExceedsMilitary" => {
                self.capture_target_fleet_if_margin_exceeds(actor, source_id)?
            }
            "endCivilWar" => {
                let race = faction(&self.state, actor)?.race.clone();
                self.end_civil_war(&race)?
            }
            "denshaWin" => self.resolve_densha_win(actor)?,
            "denshaLose" => self.resolve_densha_lose(actor)?,
            "adjustMutualTensionWithRace" => self.adjust_mutual_tension_with_race(actor, op)?,
            "freeTrade" => {
                let refs: Vec<&str> = targets.iter().map(String::as_str).collect();
                let target = self.target_seat(&refs, actor);
                self.add_relation("free-trade", [actor, &target], None)?
            }
            "replaceLimited" => self.replace_limited(actor, targets.first().map(String::as_str))?,
            "takeConflictTargetFromDiscardToSupportIfMarginGeCost" => {
                self.take_discarded_target_if_margin_covers_cost(actor, targets)?
            }
            "selectAftermathFilter" => self.prompt_destined_filter(actor, source_id, targets)?,
            "takeNamedOutsideIntoSupport" => self.take_named_outside_into_support(actor, op)?,
            _ => return Ok(false),
        }
        Ok(true)
    }

    // ts: Engine.applyOps, the takeNamedOutsideIntoSupport op (Honored Position)
    fn take_named_outside_into_support(&mut self, actor: &str, op: &Value) -> EngineResult<()> {
        let name = op.get("name").and_then(Value::as_str)
            .ok_or(EngineError::InvalidContent("takeNamedOutsideIntoSupport without a name".to_owned()))?;
        let needle = name.to_lowercase();
        let mut picked = None;
        for card in self.state.instances.values() {
            if card.owner_seat == actor && card.zone == ZoneName::Outside && card.stored_on_instance_id.is_none()
                && self.def(card)?.name.to_lowercase() == needle
            {
                picked = Some(card.id.clone());
                break;
            }
        }
        let picked = match picked {
            Some(id) => id,
            None => {
                let ruleset = &self.state.manifest.ruleset_id;
                let definition = self.content.definitions()
                    .find(|entry| entry.name.to_lowercase() == needle && entry.coverage_by_ruleset.contains_key(ruleset))
                    .map(|entry| entry.id.clone());
                let Some(definition) = definition else {
                    return rejected(&format!("{name} is not available outside the game."));
                };
                self.make_instance(actor, &definition, ZoneName::Outside)?
            }
        };
        self.enter_play_by(&picked, ZoneName::Support, actor, actor, EntryMethod::PutNamedIntoPlay)?;
        if let Some(grant) = op.get("grantFreeReplaceWith").and_then(Value::as_str) {
            self.instance_mut(&picked)?.free_replace_with_name = Some(grant.to_owned());
        }
        let text = format!("{} puts {} into support from outside the game.", self.name(actor), self.def(self.instance(&picked)?)?.name);
        self.log("public", &text, None)
    }

    // ts: Engine.beginBabylon4RebuildOffers
    pub(super) fn begin_babylon4_rebuild_offers(&mut self) -> EngineResult<()> {
        let Some(conflict) = self.resolving_or_resolved()? else {
            return rejected("There is no resolving conflict.");
        };
        let opposed: std::collections::BTreeSet<&str> = conflict.commitments.iter()
            .filter(|entry| entry.role == crate::model::CommitmentRole::Oppose)
            .map(|entry| entry.seat_id.as_str()).collect();
        let seats: Vec<String> = active_factions(&self.state)
            .map(|entry| entry.seat_id.clone())
            .filter(|seat| !opposed.contains(seat.as_str()))
            .collect();
        let conflict_id = conflict.id.clone();
        if seats.is_empty() {
            return self.log("public", "No faction is eligible for the Babylon 4 rebuild.", None);
        }
        self.state.babylon4_rebuild = Some(Babylon4Rebuild {
            conflict_id, seats, index: 0, step: Babylon4RebuildStep::Offer,
        });
        self.prompt_babylon4_step()
    }

    // ts: Engine.promptBabylon4Step
    fn prompt_babylon4_step(&mut self) -> EngineResult<()> {
        let Some(rebuild) = self.state.babylon4_rebuild.clone() else {
            return Ok(());
        };
        let index = usize::try_from(rebuild.index).map_err(|_| EngineError::Invariant("Babylon 4 rebuild index"))?;
        let Some(seat) = rebuild.seats.get(index).cloned() else {
            self.state.babylon4_rebuild = None;
            return self.open_current_aftermath();
        };
        let question = self.state.conflicts.iter().find(|conflict| conflict.id == rebuild.conflict_id)
            .and_then(|conflict| conflict.card_instance_id.clone());
        let name = self.name(&seat);
        let card_options = |engine: &Self, ids: Vec<String>| -> EngineResult<Vec<Value>> {
            ids.iter().map(|id| Ok(json!({"id":id,"label":engine.def(engine.instance(id)?)?.name}))).collect()
        };
        let (partial, flow) = match rebuild.step {
            Babylon4RebuildStep::Offer => (json!({
                "chooserSeat":seat,"kind":"babylon4-offer","optional":true,"visibility":"public",
                "prompt":"Accept the Babylon 4 deck rebuild?","publicPrompt":format!("{name} may rebuild their deck."),
                "options":[{"id":"accept","label":"Rebuild hand and deck"},{"id":"decline","label":"Decline"}],
                "min":1,"max":1,
            }), "babylon4-offer"),
            Babylon4RebuildStep::RemoveDeck => {
                let mut options = vec![json!({"id":"none","label":"Remove no cards"})];
                options.extend(card_options(self, self.deck(&seat))?);
                let max = options.len().min(11);
                (json!({
                    "chooserSeat":seat,"kind":"babylon4-remove","optional":true,"visibility":"chooser",
                    "prompt":"Remove up to 10 cards from your deck (from the game).",
                    "publicPrompt":format!("{name} is removing cards from their deck."),
                    "options":options,"min":1,"max":max,
                }), "babylon4-remove")
            }
            Babylon4RebuildStep::AddOutside => {
                let outside: Vec<String> = self.state.instances.values()
                    .filter(|card| card.owner_seat == seat && card.zone == ZoneName::Outside && card.stored_on_instance_id.is_none())
                    .map(|card| card.id.clone()).collect();
                let mut options = vec![json!({"id":"none","label":"Add no cards"})];
                options.extend(card_options(self, outside)?);
                let max = options.len().min(11);
                (json!({
                    "chooserSeat":seat,"kind":"babylon4-add","optional":true,"visibility":"chooser",
                    "prompt":"Add up to 10 cards from outside the game into your deck.",
                    "publicPrompt":format!("{name} is adding outside cards."),
                    "options":options,"min":1,"max":max,
                }), "babylon4-add")
            }
            Babylon4RebuildStep::PickHand => {
                let deck = self.deck(&seat);
                let need = deck.len().min(5);
                if need == 0 {
                    return self.finish_babylon4_seat(&seat);
                }
                (json!({
                    "chooserSeat":seat,"kind":"babylon4-hand","optional":false,"visibility":"chooser",
                    "prompt":format!("Choose {need} card(s) for your new hand."),
                    "publicPrompt":format!("{name} is selecting a new hand."),
                    "options":card_options(self, deck)?,"min":need,"max":need,
                }), "babylon4-hand")
            }
        };
        let mut partial = partial;
        if let (Some(question), Some(fields)) = (question, partial.as_object_mut()) {
            fields.insert("questionSourceId".to_owned(), json!(question));
        }
        let mut resume = serde_json::Map::new();
        resume.insert("flow".to_owned(), json!(flow));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    /// The rebuild in progress, when `actor` is its current seat.
    fn babylon4_rebuild_for(&mut self, actor: &str, mismatch: &str) -> EngineResult<&mut Babylon4Rebuild> {
        let current = self.state.babylon4_rebuild.as_ref().is_some_and(|rebuild| {
            usize::try_from(rebuild.index).ok().and_then(|index| rebuild.seats.get(index)).map(String::as_str) == Some(actor)
        });
        match self.state.babylon4_rebuild.as_mut() {
            Some(rebuild) if current => Ok(rebuild),
            _ => rejected(mismatch),
        }
    }

    /// Appends `id` to the bottom of `seat`'s deck face down, as the rebuild's moves do.
    fn babylon4_to_deck_bottom(&mut self, seat: &str, id: &str) -> EngineResult<()> {
        self.move_zone(id, ZoneName::Deck)?;
        self.instance_mut(id)?.face_down = true;
        let mut order = self.state.deck_order.get(seat).cloned().unwrap_or_default();
        order.push(id.to_owned());
        self.set_deck_order(seat, order)?;
        Ok(())
    }

    fn babylon4_without(&mut self, seat: &str, id: &str) -> EngineResult<()> {
        let mut order = self.state.deck_order.get(seat).cloned().unwrap_or_default();
        order.retain(|entry| entry != id);
        self.set_deck_order(seat, order)?;
        Ok(())
    }

    // ts: Engine.finishBabylon4Offer, finishBabylon4Remove, finishBabylon4Add and finishBabylon4Hand
    pub(super) fn answer_babylon4_rebuild(&mut self, actor: &str, flow: &str, option_ids: &[String]) -> EngineResult<()> {
        let option = option_ids.first().map_or("", String::as_str);
        let picks = || option_ids.iter().filter(|id| id.as_str() != "none").take(10).cloned().collect::<Vec<_>>();
        match flow {
            "babylon4-offer" => {
                let rebuild = self.babylon4_rebuild_for(actor, "Babylon 4 offer mismatch.")?;
                if option == "decline" {
                    rebuild.index += 1;
                    rebuild.step = Babylon4RebuildStep::Offer;
                    return self.prompt_babylon4_step();
                }
                let hand: Vec<String> = self.hand(actor)?.into_iter().map(|card| card.id.clone()).collect();
                for id in hand {
                    self.babylon4_to_deck_bottom(actor, &id)?;
                }
                self.babylon4_rebuild_for(actor, "Babylon 4 offer mismatch.")?.step = Babylon4RebuildStep::RemoveDeck;
                self.prompt_babylon4_step()
            }
            "babylon4-remove" => {
                self.babylon4_rebuild_for(actor, "Babylon 4 remove mismatch.")?;
                for id in picks() {
                    let Some(card) = self.state.instances.get(&id) else { continue };
                    if self.zone_seat(card) != actor || card.zone != ZoneName::Deck {
                        continue;
                    }
                    self.remove_instance(&id, ZoneName::Removed)?;
                    self.babylon4_without(actor, &id)?;
                }
                self.babylon4_rebuild_for(actor, "Babylon 4 remove mismatch.")?.step = Babylon4RebuildStep::AddOutside;
                self.prompt_babylon4_step()
            }
            "babylon4-add" => {
                self.babylon4_rebuild_for(actor, "Babylon 4 add mismatch.")?;
                for id in picks() {
                    let Some(card) = self.state.instances.get(&id) else { continue };
                    if card.owner_seat != actor || card.zone != ZoneName::Outside {
                        continue;
                    }
                    self.babylon4_to_deck_bottom(actor, &id)?;
                }
                self.babylon4_rebuild_for(actor, "Babylon 4 add mismatch.")?.step = Babylon4RebuildStep::PickHand;
                self.prompt_babylon4_step()
            }
            _ => {
                self.babylon4_rebuild_for(actor, "Babylon 4 hand mismatch.")?;
                for id in option_ids {
                    let Some(card) = self.state.instances.get(id) else { continue };
                    if self.zone_seat(card) != actor || card.zone != ZoneName::Deck {
                        continue;
                    }
                    self.move_zone(id, ZoneName::Hand)?;
                    let serial = self.state.next_serial;
                    self.state.next_serial += 1;
                    let card = self.instance_mut(id)?;
                    card.face_down = true;
                    card.secret_key = format!("hand-{id}-{serial}");
                    self.babylon4_without(actor, id)?;
                }
                self.finish_babylon4_seat(actor)
            }
        }
    }

    // ts: Engine.finishBabylon4Seat
    fn finish_babylon4_seat(&mut self, actor: &str) -> EngineResult<()> {
        let order = self.state.deck_order.get(actor).cloned().unwrap_or_default();
        let shuffled = random_shuffle(&mut self.state, order, &format!("babylon4:{actor}"))?;
        self.set_deck_order(actor, shuffled.clone())?;
        for (index, id) in shuffled.iter().enumerate() {
            if !self.state.instances.contains_key(id) {
                continue;
            }
            self.move_zone(id, ZoneName::Deck)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(id)?;
            card.face_down = true;
            card.secret_key = format!("deck-{actor}-{serial}-{index}");
        }
        let text = format!("{} finishes the Babylon 4 rebuild and shuffles.", self.name(actor));
        self.log("public", &text, None)?;
        let Some(rebuild) = self.state.babylon4_rebuild.as_mut() else {
            return Ok(());
        };
        rebuild.index += 1;
        rebuild.step = Babylon4RebuildStep::Offer;
        self.prompt_babylon4_step()
    }

    /// `this.currentResolving() ?? this.state.conflicts.find((entry) => entry.status === "resolved")`
    pub(super) fn resolving_or_resolved(&self) -> EngineResult<Option<&ConflictState>> {
        if let Some(conflict) = self.current_resolving()? {
            return Ok(Some(conflict));
        }
        Ok(self.state.conflicts.iter().find(|entry| entry.status == ConflictStateStatus::Resolved))
    }

    // ts: Engine.applyOps, the powerBonusExceptActorAndTarget op
    fn power_bonus_except_actor_and_target(
        &mut self,
        actor: &str,
        source_id: &str,
        amount: f64,
        targets: &[String],
    ) -> EngineResult<()> {
        let refs: Vec<&str> = targets.iter().map(String::as_str).collect();
        let target = self.target_seat(&refs, actor);
        let amount = safe_integer(amount, "powerBonusExceptActorAndTarget")?;
        let seats: Vec<String> = active_factions(&self.state)
            .filter(|seat| seat.seat_id != actor && seat.seat_id != target)
            .map(|seat| seat.seat_id.clone())
            .collect();
        for seat_id in seats {
            self.faction_mut(&seat_id)?.power_bonus += amount;
            self.record_benefit(json!({
                "kind": "powerBonus",
                "seatId": seat_id,
                "amount": amount,
                "sourceInstanceId": source_id,
            }))?;
        }
        Ok(())
    }

    // ts: Engine.applyOps, the grantControlledFleetsAttackOutgoingBonus op
    fn grant_controlled_fleets_attack_bonus(&mut self, actor: &str, amount: f64) -> EngineResult<()> {
        let amount = safe_integer(amount, "grantControlledFleetsAttackOutgoingBonus")?;
        let mut fleets = Vec::new();
        for card in self.state.instances.values() {
            if card.controller_seat != actor
                || !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                || self.def(card)?.primary_type != CardType::Fleet
            {
                continue;
            }
            fleets.push(card.id.clone());
        }
        for id in fleets {
            let card = self.instance_mut(&id)?;
            card.attack_outgoing_bonus_until_eot = Some(card.attack_outgoing_bonus_until_eot.unwrap_or(0) + amount);
        }
        Ok(())
    }

    // ts: Engine.applyOps, the grantParticipantsAttackDamageResist op
    fn grant_participants_attack_damage_resist(
        &mut self,
        amount: f64,
        until: Option<&str>,
        targets: &[String],
    ) -> EngineResult<()> {
        let target = targets.first();
        let conflict = self
            .state
            .conflicts
            .iter()
            .find(|entry| Some(&entry.id) == target)
            .or_else(|| self.state.conflicts.iter().find(|entry| entry.status == ConflictStateStatus::Initiated));
        let Some(conflict) = conflict else {
            return rejected("Choose a conflict.");
        };
        let mut seen: Vec<String> = Vec::new();
        for commitment in &conflict.commitments {
            if !seen.contains(&commitment.instance_id) {
                seen.push(commitment.instance_id.clone());
            }
        }
        let amount = safe_integer(amount, "grantParticipantsAttackDamageResist")?;
        for id in seen {
            if !self.state.instances.contains_key(&id) || !self.effect_application_allows(&id)? {
                continue;
            }
            if until == Some("endOfTurn") {
                let card = self.instance_mut(&id)?;
                card.attack_damage_resist_until_eot = Some(card.attack_damage_resist_until_eot.unwrap_or(0) + amount);
            }
        }
        Ok(())
    }

    // ts: Engine.applyOps, the neutralizeAmbassador op
    fn neutralize_own_ambassador(&mut self, actor: &str) -> EngineResult<()> {
        let Some(id) = self.ambassador_card(faction(&self.state, actor)?).map(|card| card.id.clone()) else {
            return rejected("You have no ambassador.");
        };
        self.mark_neutralized(&id)?;
        let turn = self.state.turn;
        self.instance_mut(&id)?.neutralized_at_turn = Some(turn);
        Ok(())
    }

    // ts: Engine.applyOps, the removeConflictTargetFromGame op
    fn remove_conflict_target_from_game(&mut self) -> EngineResult<()> {
        let Some(location_id) = self
            .resolving_or_resolved()?
            .and_then(|conflict| conflict.target_location_id.clone())
            .filter(|id| !id.is_empty())
        else {
            return rejected("That conflict has no location target.");
        };
        if !self.state.instances.contains_key(&location_id) {
            return rejected("The location target is missing.");
        }
        self.remove_instance(&location_id, ZoneName::Removed)?;
        let name = self.def(self.instance(&location_id)?)?.name.clone();
        self.log("public", &format!("{name} is removed from the game."), None)
    }

    // ts: Engine.applyOps, the removeNamedFromTargetDiscard op
    fn remove_named_from_target_discard(&mut self, actor: &str, op: &Value, targets: &[String]) -> EngineResult<()> {
        let refs: Vec<&str> = targets.iter().map(String::as_str).collect();
        let target = self.target_seat(&refs, actor);
        let names: Vec<String> = op
            .get("names")
            .and_then(Value::as_array)
            .ok_or(EngineError::Invariant("removeNamedFromTargetDiscard: names"))?
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_lowercase)
            .collect();
        let mut candidate = None;
        for card in self.state.instances.values() {
            if card.zone == ZoneName::Discard
                && card.owner_seat == target
                && names.contains(&self.def(card)?.name.to_lowercase())
            {
                candidate = Some(card.id.clone());
                break;
            }
        }
        let Some(id) = candidate else {
            return rejected("That discard pile has no matching card.");
        };
        self.remove_instance(&id, ZoneName::Removed)?;
        let lose = op
            .get("loseInfluence")
            .and_then(Value::as_f64)
            .ok_or(EngineError::Invariant("removeNamedFromTargetDiscard: loseInfluence"))?;
        self.lose_rating(&target, lose, 3.0)?;
        let name = self.def(self.instance(&id)?)?.name.clone();
        self.log("public", &format!("{name} is removed from the game."), None)
    }

    // ts: Engine.applyOps, the discardTargetAgenda op
    fn discard_target_agenda(&mut self, actor: &str, require_non_major: bool, targets: &[String]) -> EngineResult<()> {
        let refs: Vec<&str> = targets.iter().map(String::as_str).collect();
        let target = self.target_seat(&refs, actor);
        let Some(id) = controlled(&self.state.instances, &target)
            .find(|card| card.zone == ZoneName::Agenda)
            .map(|card| card.id.clone())
        else {
            return rejected("That faction has no agenda.");
        };
        let agenda = self.instance(&id)?;
        if self.agenda_discard_protected(agenda)? {
            return Ok(());
        }
        if require_non_major && self.behavior(agenda)?.is_some_and(|b| b.agenda.as_ref().is_some_and(|a| a.major)) {
            return rejected("That agenda is major.");
        }
        self.remove_instance(&id, ZoneName::Discard)?;
        let name = self.name(&target);
        self.log("public", &format!("{name}'s agenda is discarded."), None)
    }

    // ts: Engine.applyOps, the revealHiddenAgendasExceptActor op
    fn reveal_hidden_agendas_except(&mut self, actor: &str) -> EngineResult<()> {
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let Some(card) = self.state.instances.get(&id) else {
                continue;
            };
            if card.zone != ZoneName::Agenda || !card.face_down || card.controller_seat == actor {
                continue;
            }
            let Some(agenda) = self.behavior(card)?.and_then(|b| b.agenda.clone()) else {
                continue;
            };
            let controller = card.controller_seat.clone();
            // ts: Engine.agendaRoundInformationReveal
            let fee = self.agenda_round_fee(actor)?;
            if fee != 0.0 && !fee.is_nan() && self.pay_influence(actor, fee)?.is_some() {
                continue;
            }
            self.instance_mut(&id)?.face_down = false;
            self.agenda_round_enter(&id)?;
            self.agenda_victory_entry(&id)?;
            if let Some(ops) = agenda.on_reveal {
                self.apply_ops(&controller, &id, &ops, &[])?;
            }
            let name = self.def(self.instance(&id)?)?.name.clone();
            self.log("public", &format!("{name} is revealed."), None)?;
        }
        Ok(())
    }

    // ts: Engine.applyOps, the captureTargetFleetIfMarginExceedsMilitary op
    fn capture_target_fleet_if_margin_exceeds(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let Some(conflict) = self.resolving_or_resolved()? else {
            return rejected("That conflict has no fleet target.");
        };
        let Some(fleet_id) = conflict.target_card_id.clone().filter(|id| !id.is_empty()) else {
            return rejected("That conflict has no fleet target.");
        };
        let margin = conflict.support - conflict.opposition;
        let Some(fleet) = self.state.instances.get(&fleet_id) else {
            return rejected("The fleet target is missing.");
        };
        let definition = self.def(fleet)?;
        if definition.primary_type != CardType::Fleet {
            return rejected("The fleet target is missing.");
        }
        let military = self.reader().current_ability(fleet, &definition, AbilityName::Military)?;
        let name = definition.name.clone();
        if margin as f64 <= military {
            let military = crate::model::js::number_to_string(military);
            return self.log("public", &format!("{name} is not captured (margin {margin} \u{2264} Military {military})."), None);
        }
        self.transfer_control(&fleet_id, actor, &ControlTransfer::default())?;
        let mut lead_damage = 0.0;
        for card in self.state.instances.values() {
            if led_fleet_ids(&self.state, card).contains(&fleet_id.as_str()) {
                let definition = self.def(card)?;
                lead_damage = self.reader().current_ability(card, &definition, AbilityName::Leadership)?;
                break;
            }
        }
        if lead_damage > 0.0 {
            self.add_damage_from(Some(source_id), &fleet_id, lead_damage)?;
            self.check_neutralization(&fleet_id)?;
        }
        let seat = self.name(actor);
        self.log("public", &format!("{seat} gains control of {name}."), None)
    }

    // ts: Engine.resolveDenshaLose
    fn resolve_densha_lose(&mut self, actor: &str) -> EngineResult<()> {
        let Some(revealed_id) = self.resolving_or_resolved()?
            .and_then(|conflict| conflict.revealed_card_id.clone())
            .filter(|id| !id.is_empty())
        else {
            return Ok(());
        };
        let Some(revealed) = self.state.instances.get(&revealed_id) else {
            return Ok(());
        };
        if revealed.zone == ZoneName::Hand && self.zone_seat(revealed) == actor {
            self.remove_instance(&revealed_id, ZoneName::Discard)?;
            self.instance_mut(&revealed_id)?.face_down = false;
            let name = self.def(self.instance(&revealed_id)?)?.name.clone();
            self.log("public", &format!("{name} is discarded (Den'sha failed)."), None)?;
        }
        Ok(())
    }

    // ts: Engine.applyOps, the adjustMutualTensionWithRace op
    fn adjust_mutual_tension_with_race(&mut self, actor: &str, op: &Value) -> EngineResult<()> {
        let from_race = faction(&self.state, actor)?.race.clone();
        let to_race = op.get("race").and_then(Value::as_str)
            .ok_or(EngineError::Invariant("adjustMutualTensionWithRace without a race"))?.to_owned();
        let amount = op.get("amount").and_then(Value::as_f64)
            .ok_or(EngineError::Invariant("adjustMutualTensionWithRace without an amount"))?;
        if from_race == to_race {
            return self.log("public", "Mutual tension with the same race does nothing.", None);
        }
        for (from, to) in [(&from_race, &to_race), (&to_race, &from_race)] {
            let key = super::sponsor_costs::tension_key(from, to);
            if self.state.tensions.get(&key).is_none() {
                self.state.tensions.insert(key.clone(), 2)?;
            }
            let before = self.state.tensions.get(&key).copied().unwrap_or(2) as f64;
            self.set_tension(&key, before + amount, None)?;
            let after = self.state.tensions.get(&key).copied().unwrap_or(2) as f64;
            self.record_tension_change(&key, after - before)?;
        }
        Ok(())
    }

    // ts: Engine.resolveDenshaWin
    fn resolve_densha_win(&mut self, actor: &str) -> EngineResult<()> {
        let Some(conflict) = self.resolving_or_resolved()? else {
            return rejected("There is no resolving conflict.");
        };
        let revealed_id = conflict.revealed_card_id.clone().filter(|id| !id.is_empty());
        let needle = "ranger one";
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let card = self.instance(&id)?;
            if !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle) {
                continue;
            }
            for t in self.effective_bold_traits(card)? {
                let card = self.instance(&id)?;
                if t.to_lowercase().contains(needle) && !card.suppressed_bold_traits.contains(&t) {
                    self.instance_mut(&id)?.suppressed_bold_traits.push(t);
                    let name = self.def(self.instance(&id)?)?.name.clone();
                    self.log("public", &format!("{name} loses Ranger One text."), None)?;
                }
            }
        }
        let Some(revealed_id) = revealed_id else {
            return Ok(());
        };
        let Some(revealed) = self.state.instances.get(&revealed_id) else {
            return Ok(());
        };
        if revealed.zone == ZoneName::Hand && self.zone_seat(revealed) == actor {
            self.enter_play_by(&revealed_id, ZoneName::Support, actor, actor, EntryMethod::PutIntoPlay)?;
            let seat = self.name(actor);
            let name = self.def(self.instance(&revealed_id)?)?.name.clone();
            self.log("public", &format!("{seat} plays {name} for free."), None)?;
        }
        Ok(())
    }

    // ts: Engine.applyOps, the selectAftermathFilter op
    fn prompt_destined_filter(&mut self, actor: &str, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let target = targets.first();
        let conflict = self
            .state
            .conflicts
            .iter()
            .find(|entry| Some(&entry.id) == target)
            .or_else(|| self.state.conflicts.iter().find(|entry| entry.status == ConflictStateStatus::Initiated));
        let Some(conflict_id) = conflict.map(|conflict| conflict.id.clone()) else {
            return rejected("Choose a conflict.");
        };
        let mut resume = serde_json::Map::new();
        resume.insert("flow".to_owned(), json!("destined-filter"));
        resume.insert("conflictId".to_owned(), json!(conflict_id));
        let choice = self.choice(json!({
            "questionSourceId": source_id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": "public", "prompt": "Choose conflict type and result for Destined to Be.",
            "publicPrompt": format!("{} is selecting aftermath conditions.", self.name(actor)),
            "options": [
                { "id": "diplomacy:won", "label": "Diplomacy / won" },
                { "id": "diplomacy:lost", "label": "Diplomacy / lost" },
                { "id": "military:won", "label": "Military / won" },
                { "id": "military:lost", "label": "Military / lost" },
                { "id": "intrigue:won", "label": "Intrigue / won" },
                { "id": "intrigue:lost", "label": "Intrigue / lost" },
            ],
            "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, kind "destined-filter"
    pub(super) fn answer_destined_filter(&mut self, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let conflict_id = pending.resume.get("conflictId").and_then(Value::as_str).unwrap_or_default();
        let Some(conflict) = self.state.conflicts.iter_mut().find(|entry| entry.id == conflict_id) else {
            return Ok(());
        };
        let mut parts = option.split(':');
        let kind = parts.next().unwrap_or_default().to_owned();
        let result = parts.next().unwrap_or("undefined").to_owned();
        conflict.selected_filter = Some(ConflictStateSelectedFilter { r#type: kind.clone(), won: result == "won" });
        self.log("public", &format!("Destined to Be selects {kind}/{result}."), None)
    }

    // ts: Engine.replaceLimited
    fn replace_limited(&mut self, actor: &str, target_id: Option<&str>) -> EngineResult<()> {
        let Some(target) = target_id.and_then(|id| self.state.instances.get(id)).filter(|t| t.controller_seat == actor) else {
            return rejected("Choose a character to replace.");
        };
        let target_id = target.id.clone();
        let allowed: Vec<String> = self
            .behavior(target)?
            .and_then(|b| b.character.as_ref().and_then(|c| c.replaceable_by_names.clone()))
            .unwrap_or_default();
        let mut replacement = None;
        for card in self.hand(actor)? {
            let definition = self.def(card)?;
            if definition.primary_type != CardType::Character || card.id == target.id {
                continue;
            }
            // TypeScript also returns false for a listed name: only free or named replacements qualify then.
            let fits = self.can_free_replace(target, card)? || self.can_named_replace(target, card)? || allowed.is_empty();
            if fits {
                replacement = Some(card.id.clone());
                break;
            }
        }
        if !allowed.is_empty() && replacement.is_none() {
            return rejected(&format!("That character may only be replaced by {}.", allowed.join(" or ")));
        }
        if let Some(replacement_id) = replacement {
            let free = self.can_free_replace(target, self.instance(&replacement_id)?)?;
            let transfer_marks = target.free_replace_with_name.as_deref().is_some_and(|name| !name.is_empty());
            let opts = ReplaceOptions { free, transfer_marks, ..ReplaceOptions::default() };
            return self.finish_replace(actor, &target_id, &replacement_id, &opts);
        }
        let definition = self.def(target)?;
        let personality = definition.personality_key.clone().filter(|key| !key.is_empty() && !self.is_zathras(&definition));
        self.move_zone(&target_id, ZoneName::Removed)?;
        if let Some(personality) = personality {
            self.state.removed_personalities.push(personality);
        }
        let attached: Vec<String> = self
            .state
            .instances
            .values()
            .filter(|card| card.attached_to.as_deref() == Some(target_id.as_str()))
            .map(|card| card.id.clone())
            .collect();
        self.with_discard_batch(|engine| {
            for id in &attached {
                for child in engine.attached_descendants(id)? {
                    engine.move_zone(&child, ZoneName::Discard)?;
                }
                engine.move_zone(id, ZoneName::Discard)?;
                engine.instance_mut(id)?.attached_to = None;
            }
            Ok(())
        })
    }

    // ts: Engine.applyOps, the takeConflictTargetFromDiscardToSupportIfMarginGeCost op
    fn take_discarded_target_if_margin_covers_cost(&mut self, actor: &str, targets: &[String]) -> EngineResult<()> {
        let Some(target) = targets.first().and_then(|id| self.state.instances.get(id)).filter(|t| t.zone == ZoneName::Discard) else {
            return rejected("Choose a character in discard.");
        };
        let target_id = target.id.clone();
        let reward = self.context.conflict_reward_context_id.as_deref();
        let conflict = match self.state.conflicts.iter().find(|entry| Some(entry.id.as_str()) == reward) {
            Some(conflict) => Some(conflict),
            None => self.resolving_or_resolved()?,
        };
        let margin = conflict.map_or(0, |conflict| conflict.support - conflict.opposition).max(0);
        let definition = self.def(target)?;
        let cost = definition.printed_cost.unwrap_or(0);
        let name = definition.name.clone();
        if margin < cost {
            return self.log("public", &format!("{name} stays in discard (margin {margin} < cost {cost})."), None);
        }
        self.move_zone(&target_id, ZoneName::Support)?;
        let card = self.instance_mut(&target_id)?;
        card.face_down = false;
        card.controller_seat = actor.to_owned();
        card.rotated = false;
        card.neutralized = false;
        card.neutralized_at_turn = None;
        card.normal_damage = 0;
        card.severe_damage = 0;
        card.last_entry_method = Some(CardInstanceLastEntryMethod::PutIntoPlay);
        let seat = self.name(actor);
        self.log("public", &format!("{seat} brings {name} into support."), None)
    }

    // ts: Engine.applyRecoveryService, kind "starfire"
    pub(super) fn apply_starfire(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let reward = self.context.conflict_reward_context_id.as_deref();
        let conflict = match self.state.conflicts.iter().find(|entry| Some(entry.id.as_str()) == reward) {
            Some(conflict) => Some(conflict),
            None => self.current_resolving()?,
        };
        let Some(conflict) = conflict else {
            return Ok(());
        };
        let won = conflict.won == Some(true);
        let Some(target) = self.live_conflict_card_target(conflict) else {
            return Ok(());
        };
        let target_id = target.id.clone();
        if !won {
            return self.remove_instance(&target_id, ZoneName::Removed);
        }
        let definition = self.def(target)?;
        let printed = &definition.printed_abilities;
        let highest = [printed.diplomacy, printed.intrigue, printed.military, printed.psi, printed.leadership]
            .into_iter()
            .map(|value| value.unwrap_or(0))
            .fold(0, i64::max) as f64;
        for ability in [AbilityName::Diplomacy, AbilityName::Intrigue, AbilityName::Psi, AbilityName::Leadership] {
            let target = self.instance(&target_id)?;
            let definition = self.def(target)?;
            let amount = (highest - self.reader().pre_damage_ability(target, &definition, ability, &[])?).max(0.0);
            if amount != 0.0 && !amount.is_nan() {
                let amount = safe_integer(amount, "a Starfire ability raise")?;
                let op = super::helpers::literal(json!({
                    "op": "continuousAbility", "ability": ability, "amount": amount,
                    "until": "permanent", "createsPsi": ability == AbilityName::Psi,
                }))?;
                self.apply_ops(actor, source_id, &[op], std::slice::from_ref(&target_id))?;
            }
        }
        Ok(())
    }
}
