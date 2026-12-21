//! The Draw Round (gameplay spine, milestone 8): the discard prompt and its answers, the required
//! draw, the buy offer and its answers, and the next seat. The end of the discard round (victory
//! check, end of turn and the Ready round) is in `victory.rs`, `turn_end.rs` and `ready.rs`. Card mechanisms are guarded as
//! elsewhere in the spine: each is refused whenever a card or a queued entry that could make
//! TypeScript act is present.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, length_i64, literal},
};
use crate::model::MarkName;
use crate::model::{
    CardInstance, CardType, DrawRecord, DrawRecordKind, DrawRecordPile, EnhancementBehaviorPaidDrawCost, JsNumber,
    JsRecord, PendingChoice, PhaseName, TurnRuleKind, ZoneName, js,
};
use serde_json::{Map, Value, json};

pub(super) fn whole(value: f64) -> EngineResult<i64> {
    JsNumber(value)
        .to_safe_integer()
        .ok_or_else(|| EngineError::Unrepresentable(format!("a draw number {value}")))
}

pub(super) fn first_free_draw_type(name: &str) -> Option<CardType> {
    match name {
        "character" => Some(CardType::Character),
        "fleet" => Some(CardType::Fleet),
        "location" => Some(CardType::Location),
        "group" => Some(CardType::Group),
        "enhancement" => Some(CardType::Enhancement),
        "event" => Some(CardType::Event),
        "conflict" => Some(CardType::Conflict),
        "aftermath" => Some(CardType::Aftermath),
        "agenda" => Some(CardType::Agenda),
        "contingency" => Some(CardType::Contingency),
        _ => None,
    }
}

fn card_type_name(card_type: CardType) -> &'static str {
    match card_type {
        CardType::Character => "character",
        CardType::Fleet => "fleet",
        CardType::Location => "location",
        CardType::Group => "group",
        CardType::Enhancement => "enhancement",
        CardType::Event => "event",
        CardType::Conflict => "conflict",
        CardType::Aftermath => "aftermath",
        CardType::Agenda => "agenda",
        CardType::Contingency => "contingency",
    }
}

/// ts: the data of `DrawContext` that the translated draws set.
#[derive(Clone, Copy)]
pub(crate) struct DrawKind {
    pub(crate) kind: DrawRecordKind,
    pub(crate) influence_paid: Option<i64>,
}

impl Engine {
    // ts: Engine.apocalypseDrawPurges
    fn apocalypse_draw_purges(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        let count = self.state.apocalypse_purges.as_ref().map_or(0, Vec::len);
        for index in 0..count {
            let Some(obligation) = self
                .state
                .apocalypse_purges
                .as_mut()
                .and_then(|purges| purges.get_mut(index))
                .filter(|obligation| obligation.done != Some(true) && obligation.turn == turn)
            else {
                continue;
            };
            obligation.done = Some(true);
            let obligation = obligation.clone();
            let Some(host) = self
                .state
                .instances
                .get(&obligation.host_id)
                .filter(|host| host.entry_generation == obligation.generation && self.in_play(host))
            else {
                continue;
            };
            if self.def(host)?.primary_type != CardType::Character {
                continue;
            }
            let controller = host.controller_seat.clone();
            let source = if self.state.instances.contains_key(&obligation.source_id) {
                obligation.source_id.clone()
            } else {
                obligation.host_id.clone()
            };
            for (mark, recorded) in [
                (MarkName::Destiny, obligation.amounts.destiny),
                (MarkName::Conspiracy, obligation.amounts.conspiracy),
                (MarkName::Strife, obligation.amounts.strife),
            ] {
                let host = self.instance(&obligation.host_id)?;
                let amount = (recorded.unwrap_or(0) as f64).min(self.simple_purgeable_total(host, mark)?);
                if amount != 0.0 && !self.purge_mark_blocked(mark)? {
                    let op = literal(json!({ "op": "purgeMark", "mark": mark, "amount": amount, "upTo": true }))?;
                    self.apply_ops(&controller, &source, &[op], std::slice::from_ref(&obligation.host_id))?;
                }
            }
        }
        Ok(())
    }

    // ts: Engine.promptDiscard
    /// The Draw Round runs each step for every player before the next step (R1 pp. 10, 14): discard
    /// (substep "cleanup"), then the free draw ("free-draw"), then purchases ("buy"). This prompts the seat at
    /// the cursor for the current step.
    pub(crate) fn prompt_discard(&mut self) -> EngineResult<()> {
        self.apocalypse_draw_purges()?;
        let seats = self.turn_order();
        let cursor = usize::try_from(self.state.cursor)
            .map_err(|_| EngineError::Invariant("cursor is negative"))?;
        let step = self.state.substep.clone();
        let Some(seat_id) = seats.get(cursor).cloned() else {
            if step == "buy" {
                return self.end_discard_round();
            }
            self.state.substep = if step == "free-draw" { "buy" } else { "free-draw" }.to_owned();
            self.state.cursor = 0;
            return self.prompt_discard();
        };
        match step.as_str() {
            "free-draw" => return self.required_draw(&seat_id, None),
            "buy" => return self.offer_buy(&seat_id),
            _ => {}
        }
        let mut options = vec![json!({ "id": "none", "label": "Done discarding" })];
        for card in self.hand(&seat_id)? {
            options.push(json!({
                "id": format!("discard:{}", card.id),
                "label": format!("Discard {}", self.def(card)?.name),
            }));
        }
        options.extend(self.surrender_options(&seat_id));
        options.extend(self.neutrality_cancel_options(&seat_id)?);
        options.extend(self.draw_service_options(&seat_id)?);
        let partial = json!({
            "chooserSeat": seat_id,
            "kind": "discard",
            "optional": true,
            "visibility": "chooser",
            "prompt": if self.at_war(&seat_id) {
                "Discard cards from hand, then choose Done discarding to continue to the draw step. You may also surrender unconditionally."
            } else {
                "Discard cards from hand, then choose Done discarding to continue to the draw step."
            },
            "publicPrompt": format!("{} is choosing discards.", self.name(&seat_id)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("discard"));
        // See `step_discards`: a list, even when empty, says nothing needs inferring.
        resume.insert("discarded".to_owned(), json!([]));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.surrenderOptions
    fn surrender_options(&self, seat_id: &str) -> Vec<Value> {
        let enemies = self.war_enemy_seats(seat_id);
        self.turn_order()
            .into_iter()
            .filter(|other| other != seat_id && enemies.contains(&other.as_str()))
            .map(|other| json!({"id": format!("surrender:{other}"), "label": format!("Surrender to {}", self.name(&other))}))
            .collect()
    }

    // ts: Engine.neutralityCancelOptions
    fn neutrality_cancel_options(&self, seat_id: &str) -> EngineResult<Vec<Value>> {
        let race = &faction(&self.state, seat_id)?.race;
        let mut seen: Vec<&str> = Vec::new();
        let mut options = Vec::new();
        for relation in self.state.relations.iter().filter(|relation| relation.kind == "neutrality") {
            let Some(treaty) = relation.treaty.as_ref().filter(|treaty| !seen.contains(&treaty.id.as_str())) else {
                continue;
            };
            if !self.relation_has_race(relation, race)? {
                continue;
            }
            seen.push(&treaty.id);
            let other = treaty.races.iter().find(|entry| *entry != race).or_else(|| treaty.races.first())
                .map_or("undefined", String::as_str);
            options.push(json!({
                "id": format!("cancel-neutrality:{}", treaty.id),
                "label": format!("Cancel Neutrality with {other}"),
            }));
        }
        Ok(options)
    }

    fn relation_has_race(&self, relation: &crate::model::Relations, race: &str) -> EngineResult<bool> {
        for party in &relation.parties {
            if faction(&self.state, party)?.race == race {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// `promptDiscard` after the last seat: a rotation offer or upkeep payment, then the victory
    /// check that ends the turn.
    fn end_discard_round(&mut self) -> EngineResult<()> {
        if self.prompt_draw_rotation_offer()? {
            return Ok(());
        }
        if self.prompt_enhancement_upkeep()? {
            return Ok(());
        }
        self.check_victory()
    }

    // ts: Engine.promptDrawRotationOffer
    /// Whether a queued offer of this turn now prompts.
    pub(super) fn prompt_draw_rotation_offer(&mut self) -> EngineResult<bool> {
        if self.state.phase != PhaseName::Draw
            || self.state.draw_rotation_resume.is_some()
            || self.state.pending.as_ref().is_some_and(|pending| !matches!(pending.flow(), Some("discard" | "buy")))
        {
            return Ok(false);
        }
        let turn = self.state.turn;
        let Some(offers) = self.state.draw_rotation_offers.as_mut() else { return Ok(false) };
        offers.retain(|offer| offer.turn == turn);
        if offers.is_empty() {
            return Ok(false);
        }
        self.prompt_draw_rotation()?;
        Ok(true)
    }

    // ts: Engine.enhancementUpkeepCost
    pub(super) fn translated_upkeep_cost(&self, source: &CardInstance, actor: &str) -> EngineResult<Option<i64>> {
        let Some(behavior) = self.behavior(source)? else { return Ok(None); };
        let Some(effect) = behavior.enhancement.as_ref() else { return Ok(None); };
        // The host's printed cost (Temptations)
        if effect.host_printed_cost_upkeep == Some(true) {
            let host = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id));
            return match host.filter(|host| self.in_play(host)) {
                Some(host) => Ok(Some(self.def(host)?.printed_cost.unwrap_or(-1))),
                None => Ok(None),
            };
        }
        if effect.isolationism == Some(true) && effect.host_printed_cost_upkeep != Some(true) {
            let seat = faction(&self.state, actor)?;
            let political = format!("{}->", self.political_race(seat));
            let own = format!("{}->", seat.faction_id);
            let cost = self.state.tensions.iter()
                .filter(|(key, _)| key.starts_with(&political) || key.starts_with(&own))
                .map(|(_, amount)| *amount)
                .fold(5, i64::min);
            return Ok(Some(cost));
        }
        let Some(cost) = effect.draw_upkeep_cost else { return Ok(None); };
        Ok(Some(whole(cost.0)?))
    }

    /// The host whose printed cost an enhancement's upkeep is (Temptations).
    fn upkeep_host(&self, source: &CardInstance) -> EngineResult<Option<&CardInstance>> {
        let printed = self.behavior(source)?.is_some_and(|behavior| {
            behavior.enhancement.as_ref().is_some_and(|effect| effect.host_printed_cost_upkeep == Some(true))
        });
        Ok(if printed {
            source.attached_to.as_deref().and_then(|id| self.state.instances.get(id))
        } else {
            None
        })
    }

    // ts: Engine.enhancementUpkeepActor
    fn enhancement_upkeep_actor(&self, source: &CardInstance) -> EngineResult<String> {
        if let Some(host) = self.upkeep_host(source)? {
            return Ok(host.owner_seat.clone());
        }
        Ok(self.faction_enhancement_targets(source)?.first().cloned()
            .unwrap_or_else(|| source.controller_seat.clone()))
    }

    /// `promptEnhancementUpkeep` for Vital Interests, Isolationism and Temptations.
    pub(crate) fn prompt_enhancement_upkeep(&mut self) -> EngineResult<bool> {
        let turn = self.state.turn;
        let source_ids: Vec<String> = self.state.instances.values().map(|source| source.id.clone()).collect();
        for source_id in source_ids {
            let (generation, actor, name, cost, host) = {
                let source = self.instance(&source_id)?;
                if !self.in_play(source)
                    || source.neutralized
                    || self.host_text_blanked(source)?
                    || source.draw_upkeep_turn.map(|due| due.0) == Some(turn as f64)
                {
                    continue;
                }
                let upkeep = self.behavior(source)?.is_some_and(|behavior| {
                    behavior.enhancement.as_ref().is_some_and(|effect| {
                        effect.isolationism == Some(true) || effect.draw_upkeep_cost.is_some()
                            || effect.host_printed_cost_upkeep == Some(true)
                    })
                });
                if !upkeep {
                    continue;
                }
                let host = self.upkeep_host(source)?;
                let actor = self.enhancement_upkeep_actor(source)?;
                let Some(cost) = self.translated_upkeep_cost(source, &actor)? else { continue; };
                let name = self.def(source)?.name.clone();
                let host = match host {
                    Some(host) => Some((host.id.clone(), host.entry_generation, self.def(host)?.name.clone())),
                    None => None,
                };
                (source.entry_generation, actor, name, cost, host)
            };
            let can_pay = cost >= 0
                && self.payment_spendable(faction(&self.state, &actor)?)? >= cost as f64;
            let mut options = Vec::new();
            if can_pay {
                options.push(json!({"id":"pay","label":format!("Apply {cost} influence")}));
            }
            let discard = match &host {
                Some((_, _, host_name)) => format!("Discard {host_name}"),
                None => "Discard enhancement".to_owned(),
            };
            options.push(json!({"id":"discard","label":discard}));
            let prompt = match &host {
                Some((_, _, host_name)) if cost < 0 => format!("The character has no defined cost; discard {host_name}."),
                _ => format!("Apply {cost} influence to maintain {name}, or discard it."),
            };
            let partial = json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": prompt,
                "publicPrompt": format!("{} is maintaining {name}.", self.name(&actor)),
                "options": options, "min": 1, "max": 1,
            });
            let mut resume = json!({
                "flow":"enhancement-draw-upkeep", "sourceId":source_id, "generation":generation,
                "actor":actor, "turn":turn, "cost":cost,
            });
            if let (Some((host_id, host_generation, _)), Some(fields)) = (&host, resume.as_object_mut()) {
                fields.insert("hostId".to_owned(), json!(host_id));
                fields.insert("hostGeneration".to_owned(), json!(host_generation));
            }
            let resume = literal(resume)?;
            let choice = self.choice(partial, resume)?;
            self.prompt(choice);
            return Ok(true);
        }
        Ok(false)
    }

    pub(crate) fn finish_enhancement_upkeep(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That upkeep source changed.".to_owned());
        let resume = &pending.resume;
        let source_id = resume.get("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let turn = resume.get("turn").and_then(Value::as_i64).ok_or_else(changed)?;
        let generation = resume.get("generation").and_then(Value::as_i64).ok_or_else(changed)?;
        let quoted = resume.get("cost").and_then(Value::as_i64).ok_or_else(changed)?;
        let source = self.state.instances.get(source_id).ok_or_else(changed)?;
        if source.entry_generation != generation
            || !self.in_play(source)
            || source.neutralized
            || self.state.turn != turn
            || self.state.phase != PhaseName::Draw
            || self.host_text_blanked(source)?
        {
            return Err(changed());
        }
        let cost = self.translated_upkeep_cost(source, actor)?.ok_or_else(changed)?;
        if actor != self.enhancement_upkeep_actor(source)? {
            return Err(changed());
        }
        let host = self.upkeep_host(source)?.map(|host| (host.id.clone(), host.entry_generation));
        if let Some((host_id, host_generation)) = &host
            && (resume.get("hostId").and_then(Value::as_str) != Some(host_id.as_str())
                || resume.get("hostGeneration").and_then(Value::as_i64) != Some(*host_generation)
                || cost != quoted)
        {
            return Err(EngineError::Rejected("That upkeep host or cost changed.".to_owned()));
        }
        let isolationism = self.behavior(source)?.is_some_and(|behavior| {
            behavior.enhancement.as_ref().is_some_and(|effect| effect.isolationism == Some(true))
        });
        if host.is_none() && !isolationism && cost != quoted {
            return Err(changed());
        }
        match option {
            "pay" => {
                if cost < 0 {
                    return Err(EngineError::Rejected("An undefined cost cannot be paid.".to_owned()));
                }
                if !isolationism && self.payment_spendable(faction(&self.state, actor)?)? < cost as f64 {
                    return Err(EngineError::Rejected(
                        "There is not enough influence to pay that upkeep.".to_owned(),
                    ));
                }
                if let Some(error) = self.pay_influence(actor, cost as f64)? {
                    return Err(EngineError::Rejected(error));
                }
            }
            "discard" => {
                let discarded = host.map_or_else(|| source_id.to_owned(), |(host_id, _)| host_id);
                self.remove_instance(&discarded, ZoneName::Discard)?;
            }
            _ => {
                return Err(EngineError::Rejected("Choose a current upkeep option.".to_owned()));
            }
        }
        self.instance_mut(source_id)?.draw_upkeep_turn = Some(JsNumber(turn as f64));
        self.prompt_discard()
    }

    // ts: Engine.drawServiceOptions
    pub(super) fn draw_service_options(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut options = Vec::new();
        if self.state.phase != PhaseName::Draw {
            return Ok(options);
        }
        let mut cycles = false;
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !source.neutralized
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|rule| {
                    rule.enhancement.as_ref().is_some_and(|e| e.draw_rotation_cycle == Some(true))
                })
                && self.faction_enhancement_targets(source)?.iter().any(|seat| seat == actor)
            {
                cycles = true;
                break;
            }
        }
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        if cycles && !self.hand(actor)?.is_empty() && !self.deck(actor).is_empty() {
            for host in self.state.instances.values() {
                if host.controller_seat == actor
                    && host.zone == ZoneName::InnerCircle
                    && self.def(host)?.primary_type == CardType::Character
                    && !host.rotated
                    && !host.neutralized
                    && host.neutralized_at_turn != Some(self.state.turn)
                    && self.can_rotate_for_activation(host, actor)?
                    && spendable >= self.host_rotate_influence_cost(host)?
                {
                    options.push(json!({
                        "id": format!("draw-cycle:{}:{}", host.id, host.entry_generation),
                        "label": format!("Rotate {} for an optional discard and draw", self.def(host)?.name),
                    }));
                }
            }
        }
        for source in self.state.instances.values() {
            if source.controller_seat != actor {
                continue;
            }
            let behavior = self.behavior(source)?;
            let Some(rule) = behavior.as_deref() else { continue };
            let Some(cost) = rule.character.as_ref().and_then(|c| c.draw_crusade_service_cost) else {
                continue;
            };
            let cost = cost.0;
            let key = format!("{actor}:{}", rule.id);
            let piled = self.state.crusade_order.get(actor).is_some_and(|order| {
                order.iter().any(|id| {
                    self.state.instances.get(id).is_some_and(|card| card.zone == ZoneName::Crusade)
                })
            });
            if cost > 0.0
                && self.in_play(source)
                && !source.neutralized
                && source.neutralized_at_turn != Some(self.state.turn)
                && !self.host_text_blanked(source)?
                && spendable >= cost
                && piled
                && self.state.draw_service_uses.as_ref().and_then(|uses| uses.get(&key)) != Some(&self.state.turn)
            {
                options.push(json!({
                    "id": format!("draw-crusade:{}:{}", source.id, source.entry_generation),
                    "label": format!("Apply {cost} influence to draw the top Crusade card with {}", self.def(source)?.name),
                }));
            }
        }
        Ok(options)
    }

    // ts: Engine.markRotated, the draw-cycle offers of a rotated Inner Circle character
    pub(super) fn queue_draw_rotation_offers(&mut self, id: &str, character: bool, rotation: i64) -> EngineResult<()> {
        let host = self.instance(id)?;
        if self.state.phase != PhaseName::Draw || host.neutralized || host.zone != ZoneName::InnerCircle || !character {
            return Ok(());
        }
        let (actor, host_generation) = (host.controller_seat.clone(), host.entry_generation);
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !source.neutralized
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|rule| {
                    rule.enhancement.as_ref().is_some_and(|e| e.draw_rotation_cycle == Some(true))
                })
                && self.faction_enhancement_targets(source)?.contains(&actor)
            {
                sources.push((source.id.clone(), source.entry_generation));
            }
        }
        for (source_id, source_generation) in sources {
            let offer = literal(json!({
                "id": format!("draw-rotation-{}", self.state.next_serial),
                "sourceId": source_id, "sourceGeneration": source_generation, "hostId": id,
                "hostGeneration": host_generation, "rotation": rotation, "actor": actor, "turn": self.state.turn,
            }))?;
            self.state.next_serial += 1;
            self.state.draw_rotation_offers.get_or_insert_default().push(offer);
        }
        Ok(())
    }

    // ts: Engine.promptDrawRotationOffer, for the first queued offer
    pub(super) fn prompt_draw_rotation(&mut self) -> EngineResult<()> {
        let Some(offer) = self.state.draw_rotation_offers.as_ref().and_then(|offers| offers.first()).cloned() else {
            return Ok(());
        };
        let mut options = vec![json!({"id": "decline", "label": "Decline"})];
        let mut entries = Vec::new();
        let can_draw = !self.deck(&offer.actor).is_empty();
        for card in self.hand(&offer.actor)? {
            entries.push(json!({"id": card.id, "generation": card.entry_generation, "key": card.secret_key}));
            if can_draw {
                options.push(json!({"id": card.id, "label": format!("Discard {} and draw one", self.def(card)?.name)}));
            }
        }
        self.state.draw_rotation_resume = Some(crate::model::Pending { pending: self.state.pending.clone() });
        let choice = self.choice(json!({
            "questionSourceId": offer.source_id, "chooserSeat": offer.actor, "kind": "list", "optional": true,
            "visibility": "chooser", "prompt": "Discard one card and draw one for Efficiency, or decline.",
            "publicPrompt": format!("{} may discard and draw for Efficiency.", self.name(&offer.actor)),
            "options": options, "min": 1, "max": 1,
        }), literal(json!({"flow": "draw-rotation-cycle", "offerId": offer.id, "entries": entries}))?)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: the draw-rotation-cycle answer of Engine.resolveOptionNative
    pub(super) fn finish_draw_rotation(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let offered = pending.resume.get("offerId").and_then(Value::as_str);
        let Some(offer) = self.state.draw_rotation_offers.as_ref().and_then(|offers| offers.first())
            .filter(|offer| {
                Some(offer.id.as_str()) == offered && offer.actor == actor && offer.turn == self.state.turn
                    && self.state.phase == PhaseName::Draw
            }).cloned()
        else {
            return Err(EngineError::Rejected("That Draw rotation opportunity changed.".to_owned()));
        };
        if option != "decline" {
            let entry = pending.resume.get("entries").and_then(Value::as_array).and_then(|entries| {
                entries.iter().find(|entry| entry.get("id").and_then(Value::as_str) == Some(option))
            });
            let legal = entry.is_some_and(|entry| {
                self.state.instances.get(option).is_some_and(|card| {
                    card.zone == ZoneName::Hand
                        && card.controller_seat == actor
                        && entry.get("generation").and_then(Value::as_i64) == Some(card.entry_generation)
                        && entry.get("key").and_then(Value::as_str) == Some(card.secret_key.as_str())
                })
            });
            if !legal || self.deck(actor).is_empty() {
                return Err(EngineError::Rejected("That discard or draw pile changed.".to_owned()));
            }
            self.with_discard_batch(|engine| {
                engine.move_zone(option, ZoneName::Discard)?;
                engine.instance_mut(option)?.face_down = false;
                let deck = engine.deck(actor);
                let context = DrawKind { kind: DrawRecordKind::CardEffect, influence_paid: None };
                if engine.draw_one(actor, &deck, context)?
                    && let Some(record) = engine.state.draw_history.as_mut().and_then(|history| history.last_mut())
                {
                    record.source_id = Some(offer.source_id.clone());
                    record.source_generation = Some(offer.source_generation);
                }
                Ok(())
            })?;
        }
        if let Some(offers) = self.state.draw_rotation_offers.as_mut()
            && !offers.is_empty()
        {
            offers.remove(0);
        }
        let saved = self.state.draw_rotation_resume.take().and_then(|saved| saved.pending);
        self.state.pending = None;
        match saved {
            Some(saved) if saved.flow() == Some("buy") => self.offer_buy(&saved.chooser_seat),
            _ => self.prompt_discard(),
        }
    }

    // ts: Engine.resolveDrawService
    /// `false` when the option is not a Draw service.
    fn resolve_draw_service(&mut self, actor: &str, option: &str, discarding: bool) -> EngineResult<bool> {
        if !option.starts_with("draw-cycle:") && !option.starts_with("draw-crusade:") {
            return Ok(false);
        }
        if !self.draw_service_options(actor)?.iter().any(|entry| entry.get("id").and_then(Value::as_str) == Some(option)) {
            return Err(EngineError::Rejected("That Draw service changed.".to_owned()));
        }
        let source_id = option.split(':').nth(1).unwrap_or_default().to_owned();
        if option.starts_with("draw-cycle:") {
            self.rotate_location_for_effect(&source_id, actor)?;
        } else {
            let source = self.instance(&source_id)?;
            let generation = source.entry_generation;
            let behavior = self.behavior(source)?;
            let rule = behavior.as_deref().ok_or(EngineError::Invariant("a Crusade draw service"))?;
            let key = format!("{actor}:{}", rule.id);
            let cost = rule.character.as_ref().and_then(|c| c.draw_crusade_service_cost)
                .ok_or(EngineError::Invariant("a Crusade draw cost"))?.0;
            let order = self.state.crusade_order.get(actor).cloned().unwrap_or_default();
            let Some(top) = order.first().cloned().filter(|id| {
                self.state.instances.get(id).is_some_and(|card| card.zone == ZoneName::Crusade && card.owner_seat == actor)
            }) else {
                return Err(EngineError::Rejected("That Crusade pile changed.".to_owned()));
            };
            if let Some(error) = self.pay_influence(actor, cost)? {
                return Err(EngineError::Rejected(error));
            }
            let turn = self.state.turn;
            self.state.draw_service_uses.get_or_insert_default().insert(key, turn)?;
            self.state.crusade_order.insert(actor.to_owned(), order.get(1..).unwrap_or_default().to_vec())?;
            self.move_zone(&top, ZoneName::Hand)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(&top)?;
            card.face_down = true;
            card.secret_key = format!("hand-{top}-{serial}");
            let context = DrawKind {
                kind: DrawRecordKind::CardEffect,
                influence_paid: Some(super::helpers::safe_integer(cost, "a Crusade draw cost")?),
            };
            self.record_draw(actor, &top, context, Some((source_id, generation)))?;
        }
        if discarding {
            self.prompt_discard()?;
        } else {
            self.offer_buy(actor)?;
        }
        Ok(true)
    }

    // ts: Engine.finishDiscard
    /// A discard answer: put the card in the discard pile and offer another, or go on to the
    /// required draw.
    pub(crate) fn finish_discard(
        &mut self,
        actor: &str,
        option_ids: &[String],
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let option = option_ids.first().map_or("none", String::as_str);
        if self.resolve_draw_service(actor, option, true)? {
            return Ok(());
        }
        let mut made = self.step_discards(actor, pending)?;
        if let Some(treaty_id) = option.strip_prefix("cancel-neutrality:") {
            let race = &faction(&self.state, actor)?.race;
            let named = |relation: &crate::model::Relations| {
                relation.treaty.as_ref().is_some_and(|treaty| treaty.id == treaty_id)
            };
            let mut found = false;
            for relation in &self.state.relations {
                if relation.kind == "neutrality" && named(relation) && self.relation_has_race(relation, race)? {
                    found = true;
                    break;
                }
            }
            if !found {
                return Err(EngineError::Rejected("That Neutrality state cannot be cancelled.".to_owned()));
            }
            self.state.relations.retain(|relation| !named(relation));
            self.log("public", &format!("{} cancels the state of Neutrality.", self.name(actor)), None)?;
            return self.prompt_more_discards(actor, &made);
        }
        if let Some(recipient) = option.strip_prefix("surrender:") {
            return self.apply_unconditional_surrender(actor, recipient, true);
        }
        self.with_discard_batch(|engine| {
            for entry in option_ids {
                let Some(id) = entry.strip_prefix("discard:") else {
                    continue;
                };
                let legal = engine.state.instances.get(id).is_some_and(|card| {
                    engine.zone_seat(card) == actor && card.zone == ZoneName::Hand
                });
                if !legal {
                    return Err(EngineError::Rejected(
                        "Choose a card currently in your hand.".to_owned(),
                    ));
                }
                engine.move_zone(id, ZoneName::Discard)?;
            }
            Ok(())
        })?;
        // R1 Draw Round steps 2-3: finish all voluntary discards before the free draw.
        if option.starts_with("discard:") {
            made.extend(option_ids.iter().filter_map(|entry| entry.strip_prefix("discard:")).map(str::to_owned));
            self.prompt_more_discards(actor, &made)
        } else {
            self.next_draw_seat(actor)
        }
    }

    /// The hand cards `actor` gave up in the discard step still open before it, oldest first. The
    /// question carries them (`discarded` in its `resume`), so nothing else that empties a hand counts.
    fn step_discards(&self, actor: &str, pending: &PendingChoice) -> EngineResult<Vec<String>> {
        match pending.resume.get("discarded").and_then(Value::as_array) {
            Some(made) => Ok(made.iter().filter_map(Value::as_str).map(str::to_owned).collect()),
            None => self.inferred_step_discards(actor),
        }
    }

    /// The same for a question saved before 21 December 2026, which carries no list: the newest cards of
    /// the discard pile, as many as the hand lost since the round began. Empty whenever anything
    /// but these discards could explain them.
    fn inferred_step_discards(&self, actor: &str) -> EngineResult<Vec<String>> {
        let turn = self.state.turn;
        let Some(start) = self.state.draw_round_start.as_ref().filter(|start| start.turn == turn)
            .and_then(|start| start.hand_sizes.get(actor).copied())
        else {
            return Ok(Vec::new());
        };
        let lost = usize::try_from(start - length_i64(self.hand(actor)?.len(), "a hand size")?).unwrap_or(0);
        // Death of Culture takes fifteen hand cards at once.
        if lost == 0 || lost >= 15 || self.state.draw_history.iter().flatten().any(|draw| {
            draw.seat_id == actor && draw.turn == turn && draw.phase == PhaseName::Draw
        }) {
            return Ok(Vec::new());
        }
        for card in self.state.instances.values().filter(|card| {
            card.controller_seat == actor && !matches!(card.zone, ZoneName::Deck | ZoneName::Hand)
        }) {
            // Elizabeth Trent's random discard; free sponsorships by Emperor Mollari II and The Corps is Father.
            if self.behavior(card)?.is_some_and(|behavior| {
                behavior.character.as_ref().is_some_and(|c| {
                    c.random_discard_at_draw_unless_inner_circle == Some(true) || c.free_sponsor_promote_trait.is_some()
                }) || behavior.enhancement.as_ref().is_some_and(|e| e.free_sponsor_without_rotation == Some(true))
            }) {
                return Ok(Vec::new());
            }
        }
        let made: Vec<String> = self.state.discard_order.as_ref().and_then(|order| order.get(actor))
            .map(|pile| pile.iter().take(lost).rev().cloned().collect())
            .unwrap_or_default();
        let from_hand = made.len() == lost && made.iter().all(|id| {
            self.state.instances.get(id.as_str()).is_some_and(|card| card.discarded_from_play == Some(false))
                && !self.state.event_plays.iter().any(|play| play.source_instance_id.as_ref() == Some(id))
        });
        Ok(if from_hand { made } else { Vec::new() })
    }

    /// `prompt_discard` for the same seat, keeping the list of what it discarded so far.
    fn prompt_more_discards(&mut self, actor: &str, made: &[String]) -> EngineResult<()> {
        self.prompt_discard()?;
        if let Some(pending) = self.state.pending.as_mut()
            && pending.flow() == Some("discard")
            && pending.chooser_seat == actor
        {
            pending.resume.insert("discarded".to_owned(), json!(made))?;
        }
        Ok(())
    }

    /// The card `actor` may still take back: the last of `step_discards`, if it is still in the pile.
    pub(crate) fn undoable_discard(&self, actor: &str) -> EngineResult<Option<String>> {
        let Some(pending) = self.state.pending.as_ref()
            .filter(|pending| pending.flow() == Some("discard") && pending.chooser_seat == actor)
        else {
            return Ok(None);
        };
        Ok(self.step_discards(actor, pending)?.pop().filter(|id| {
            self.state.instances.get(id.as_str())
                .is_some_and(|card| card.zone == ZoneName::Discard && card.owner_seat == actor)
        }))
    }

    /// The `undoDiscard` command: return that card to the hand and ask again. A command of its own,
    /// so answering the discard question can never undo one.
    pub(super) fn undo_discard(&mut self, actor: &str) -> EngineResult<()> {
        let (Some(id), Some(pending)) = (self.undoable_discard(actor)?, self.state.pending.take()) else {
            return Err(EngineError::Rejected("There is no discard to undo.".to_owned()));
        };
        let mut made = self.step_discards(actor, &pending)?;
        made.pop();
        self.move_zone(&id, ZoneName::Hand)?;
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let card = self.instance_mut(&id)?;
        card.face_down = true;
        card.secret_key = format!("hand-{id}-{serial}");
        self.log("public", &format!("{} took back a discard.", self.name(actor)), None)?;
        self.prompt_more_discards(actor, &made)
    }

    // ts: Engine.drawsForbidden
    /// A draw ban from a conflict this seat initiated, or a `no-draws` rule, during the Draw
    /// round.
    pub(crate) fn draws_forbidden(&self, actor: &str) -> EngineResult<bool> {
        if self.state.phase != PhaseName::Draw {
            return Ok(false);
        }
        let turn = self.state.turn;
        for conflict in self.state.conflicts.iter().filter(|conflict| conflict.initiator_seat == actor) {
            for modifier in conflict.modifiers.iter().flatten() {
                if modifier.canceled != Some(true) && modifier.turn == turn && modifier.draw_ban == Some(true) {
                    return Ok(true);
                }
            }
        }
        Ok(self
            .active_turn_rules(TurnRuleKind::NoDraws)
            .iter()
            .any(|rule| rule.target_seat.as_deref() == Some(actor)))
    }

    // ts: Engine.forfeitsFreeDraw
    pub(crate) fn forfeits_free_draw(&self, actor: &str) -> EngineResult<bool> {
        let turn = self.state.turn;
        if self
            .state
            .free_draw_forfeits
            .as_ref()
            .is_some_and(|forfeits| {
                forfeits.turn == turn && forfeits.seats.iter().any(|seat| seat == actor)
            })
        {
            return Ok(true);
        }
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|behavior| {
                    behavior
                        .aftermath
                        .as_ref()
                        .is_some_and(|a| a.host_faction_discards_free_draws == Some(true))
                })
                && source
                    .attached_to
                    .as_deref()
                    .filter(|id| !id.is_empty())
                    .and_then(|id| self.state.instances.get(id))
                    .is_some_and(|host| host.controller_seat == actor)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.freeDrawCounts
    /// The fewest and most free cards the seat draws.
    pub(crate) fn free_draw_counts(&self, actor: &str) -> EngineResult<(f64, f64)> {
        let mut sources = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card) && !self.host_text_blanked(card)? {
                sources.push(card);
            }
        }
        let mut minimum = 1.0;
        for card in &sources {
            let mandatory = self
                .behavior(card)?
                .and_then(|behavior| behavior.character.as_ref()?.mandatory_free_draw_count)
                .map_or(1.0, |count| count.0);
            minimum = js::max(minimum, mandatory);
        }
        let mut maximum = minimum;
        for card in &sources {
            let hosted = card
                .attached_to
                .as_deref()
                .filter(|id| !id.is_empty())
                .and_then(|id| self.state.instances.get(id))
                .is_some_and(|host| host.controller_seat == actor && self.in_play(host));
            if hosted {
                let optional = self
                    .behavior(card)?
                    .and_then(|behavior| behavior.aftermath.as_ref()?.optional_free_draw_count)
                    .map_or(1.0, |count| count.0);
                maximum = js::max(maximum, optional);
            }
        }
        let turn = self.state.turn;
        let mut additional = 0.0;
        for card in &sources {
            if !card.neutralized
                && self.behavior(card)?.is_some_and(|behavior| {
                    behavior
                        .character
                        .as_ref()
                        .is_some_and(|c| c.optional_draw_if_supported == Some(true))
                })
                && self
                    .state
                    .participation_history
                    .iter()
                    .flatten()
                    .any(|entry| {
                        entry.source_id == card.id
                            && entry.generation == card.entry_generation
                            && entry.turn == turn
                            && entry.supported == Some(true)
                    })
            {
                additional += 1.0;
            }
        }
        Ok((minimum, maximum + additional))
    }

    // ts: Engine.requiredDraw
    /// The free draws of the Draw round, then the buy offer.
    pub(crate) fn required_draw(
        &mut self,
        actor: &str,
        remaining: Option<f64>,
    ) -> EngineResult<()> {
        // Every free draw belongs to the free-draw step (R1 p. 14), however it was reached.
        "free-draw".clone_into(&mut self.state.substep);
        if self.draws_forbidden(actor)? {
            return self.next_draw_seat(actor);
        }
        if self.context.discard_batch.is_none() && self.forfeits_free_draw(actor)? {
            return self.with_discard_batch(|engine| engine.required_draw(actor, remaining));
        }
        if self
            .active_turn_rules(TurnRuleKind::NoFreeDraws)
            .iter()
            .any(|rule| rule.target_seat.as_deref() == Some(actor))
        {
            return self.next_draw_seat(actor);
        }
        let (minimum, maximum) = self.free_draw_counts(actor)?;
        if remaining.is_none() && maximum > minimum {
            let mut question = None;
            for card in controlled(&self.state.instances, actor) {
                let hosted = card
                    .attached_to
                    .as_deref()
                    .filter(|id| !id.is_empty())
                    .and_then(|id| self.state.instances.get(id))
                    .is_some_and(|host| self.in_play(host) && host.controller_seat == actor);
                if self.in_play(card)
                    && !self.host_text_blanked(card)?
                    && hosted
                    && self.behavior(card)?.is_some_and(|behavior| {
                        behavior
                            .aftermath
                            .as_ref()
                            .and_then(|aftermath| aftermath.optional_free_draw_count)
                            .is_some_and(|count| count.0 == maximum)
                    })
                {
                    question = Some(card.id.clone());
                    break;
                }
            }
            let options: Vec<Value> = [minimum, maximum]
                .iter()
                .map(|&n| {
                    let plural = if n == 1.0 { "" } else { "s" };
                    json!({"id": format!("free-draw:{}", super::projection::num(n)), "label": format!("Draw {} free card{plural}", super::projection::num(n))})
                })
                .collect();
            let mut partial = Map::new();
            if let Some(question) = question {
                partial.insert("questionSourceId".to_owned(), Value::from(question));
            }
            for (key, value) in [
                ("chooserSeat", Value::from(actor)),
                ("kind", Value::from("list")),
                ("optional", Value::from(false)),
                ("visibility", Value::from("public")),
                ("prompt", Value::from("Choose the number of free cards to draw.")),
                ("publicPrompt", Value::from(format!("{} is choosing free draws.", self.name(actor)))),
                ("options", Value::from(options)),
                ("min", Value::from(1)),
                ("max", Value::from(1)),
            ] {
                partial.insert(key.to_owned(), value);
            }
            let mut resume = Map::new();
            resume.insert("flow".to_owned(), Value::from("free-draw-count"));
            resume.insert("minimum".to_owned(), super::projection::num(minimum));
            resume.insert("maximum".to_owned(), super::projection::num(maximum));
            let choice = self.choice(Value::Object(partial), resume)?;
            self.prompt(choice);
            return Ok(());
        }
        let count = remaining.unwrap_or(minimum);
        if count <= 0.0 {
            return self.next_draw_seat(actor);
        }
        let turn = self.state.turn;
        let first = !self.state.draw_history.iter().flatten().any(|draw| {
            draw.seat_id == actor
                && draw.turn == turn
                && draw.phase == PhaseName::Draw
                && draw.kind == DrawRecordKind::Free
        });
        let guessed_now = faction(&self.state, actor)?
            .first_free_draw_declaration
            .as_ref()
            .is_some_and(|guess| guess.turn == turn);
        if first && !guessed_now {
            let mut source = None;
            for card in controlled(&self.state.instances, actor) {
                if self.in_play(card)
                    && !self.host_text_blanked(card)?
                    && self.behavior(card)?.is_some_and(|behavior| {
                        behavior
                            .group
                            .as_ref()
                            .is_some_and(|group| group.first_free_draw_type_guess == Some(true))
                    })
                {
                    source = Some(card);
                    break;
                }
            }
            if let Some(source) = source {
                let mut options = vec![json!({"id":"decline","label":"Do not name a type"})];
                for name in [
                    "character", "fleet", "location", "group", "enhancement", "event",
                    "conflict", "aftermath", "agenda", "contingency",
                ] {
                    options.push(json!({"id":name,"label":name}));
                }
                let partial = json!({
                    "chooserSeat":actor,"kind":"list","optional":true,"visibility":"public",
                    "prompt":"Before drawing your first free card, name a card type or decline.",
                    "publicPrompt":format!("{} may name a card type.",self.name(actor)),
                    "options":options,"min":1,"max":1
                });
                let mut resume = Map::new();
                resume.insert("flow".to_owned(), Value::from("first-free-type"));
                resume.insert("sourceId".to_owned(), Value::from(source.id.as_str()));
                resume.insert("generation".to_owned(), Value::from(source.entry_generation));
                resume.insert("remaining".to_owned(), json!(count));
                let choice = self.choice(partial, resume)?;
                self.prompt(choice);
                return Ok(());
            }
        }
        let guess = if first && guessed_now {
            faction(&self.state, actor)?
                .first_free_draw_declaration
                .as_ref()
                .filter(|guess| guess.r#type != "decline")
                // An unknown type is revealed for but never matches `primaryType`.
                .map(|guess| (guess.r#type.clone(), first_free_draw_type(&guess.r#type)))
        } else {
            None
        };
        let deck = self.deck(actor);
        if deck.is_empty() {
            return self.fail_draw(actor, count);
        }
        let drawn_id = deck.first().cloned()
            .ok_or(EngineError::Invariant("The top card of a nonempty deck is missing."))?;
        let drawn = self.draw_one(
            actor,
            &deck,
            DrawKind {
                kind: DrawRecordKind::Free,
                influence_paid: None,
            },
        )?;
        if !drawn {
            return self.next_draw_seat(actor);
        }
        let mut bonus = 0.0;
        if let Some((guess_name, guess_type)) = guess {
            let fee = self.agenda_round_fee(actor)?;
            if fee == 0.0 || self.pay_influence(actor, fee)?.is_none() {
                let (drawn_name, drawn_type) = {
                    let card = self.instance(&drawn_id)?;
                    (self.def(card)?.name.clone(), self.def(card)?.primary_type)
                };
                let card = self.instance_mut(&drawn_id)?;
                card.revealed_hand_key = Some(card.secret_key.clone());
                self.log(
                    "public",
                    &format!(
                        "{} reveals {drawn_name} ({}) for {guess_name}.",
                        self.name(actor),
                        card_type_name(drawn_type)
                    ),
                    None,
                )?;
                if Some(drawn_type) == guess_type {
                    bonus = 1.0;
                }
            }
        }
        self.required_draw(actor, Some(count - 1.0 + bonus))
    }

    // ts: Engine.resolveOptionNative, flow "free-draw-count"
    pub(super) fn finish_free_draw_count(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let count = option.strip_prefix("free-draw:").unwrap_or(option).parse::<f64>().unwrap_or(f64::NAN);
        let (minimum, maximum) = self.free_draw_counts(actor)?;
        if count != minimum && count != maximum {
            return Err(EngineError::Rejected("That free draw count changed.".to_owned()));
        }
        self.required_draw(actor, Some(count))
    }

    /// `requiredDraw` with an empty deck: forfeit with no Inner Circle character to give up, or
    /// choose the character to discard.
    fn fail_draw(&mut self, actor: &str, remaining: f64) -> EngineResult<()> {
        let ambassador = faction(&self.state, actor)?.ambassador_instance_id.clone();
        let sacrifices: Vec<(String, String)> = controlled(&self.state.instances, actor)
            .filter(|card| {
                card.zone == ZoneName::InnerCircle && Some(&card.id) != ambassador.as_ref()
            })
            .map(|card| Ok((card.id.clone(), self.def(card)?.name.clone())))
            .collect::<EngineResult<_>>()?;
        if sacrifices.is_empty() {
            let seat = self.faction_mut(actor)?;
            seat.eliminated = true;
            seat.forfeit_cause = Some("deck-exhaustion".to_owned());
            let message = format!(
                "{} cannot draw and has no Inner Circle character to discard. The ambassador stays. This forfeit is not a surrender.",
                self.name(actor)
            );
            self.log("public", &message, None)?;
            // D05: do not award last-survivor Major Victory for deck-exhaustion.
            return self.next_draw_seat(actor);
        }
        let options: Vec<Value> = sacrifices
            .iter()
            .map(|(id, name)| json!({ "id": id, "label": name }))
            .collect();
        let partial = json!({
            "chooserSeat": actor,
            "kind": "forfeit-pick",
            "optional": false,
            "visibility": "public",
            "prompt": "Your deck is empty, so you could not draw. Discard an Inner Circle character other than your ambassador.",
            "publicPrompt": format!("{} could not draw because their deck is empty and must discard an Inner Circle character other than their ambassador.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("forfeit-pick"));
        resume.insert("remaining".to_owned(), Value::from(whole(remaining)?));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.revealSponsorTopCharacter, the printed Ranger Operations effect.
    pub(super) fn ranger_reveal_sponsorship(&mut self, actor: &str, target: &str) -> EngineResult<()> {
        let Some(top_id) = self.deck(target).into_iter().next() else {
            return Ok(());
        };
        let disclosure_fee = self.agenda_round_fee(actor)?;
        if disclosure_fee != 0.0 && self.pay_influence(actor, disclosure_fee)?.is_some() {
            return Ok(());
        }
        let definition = self.def(self.instance(&top_id)?)?.into_owned();
        self.log("public", &format!("{} reveals {} from the top of the deck.",
            self.name(target), definition.name), None)?;
        let observers: Vec<_> = super::helpers::active_factions(&self.state)
            .map(|seat| seat.seat_id.clone()).collect();
        for observer in observers {
            self.remember_deck_positions(&observer, target, &[(0, definition.id.clone())])?;
        }
        self.note_chance(actor, true)?;

        let drakh = definition.printed_race.as_deref() == Some("Drakh")
            || definition.subtypes.iter().any(|subtype| subtype == "Drakh");
        let seat = faction(&self.state, target)?;
        let mut candidate = self.instance(&top_id)?.clone();
        candidate.zone = ZoneName::Hand;
        candidate.controller_seat = target.to_owned();
        let fee = self.agenda_round_fee(target)?;
        let legal = if definition.primary_type == CardType::Character && (!drakh || seat.drakh)
            && self.can_sponsor(seat, &candidate, false, true)?
        {
            self.incoming_entry_affordable(target, self.instance(&top_id)?, fee)?
        } else {
            false
        };
        if legal && drakh {
            return Ok(());
        }
        if !legal {
            self.remove_instance(&top_id, ZoneName::Discard)?;
            self.instance_mut(&top_id)?.face_down = false;
            return Ok(());
        }
        if let Some(error) = self.reaction_card_payment(target, &top_id, fee)? {
            return Err(EngineError::Rejected(error));
        }
        self.enter_play_sponsored(&top_id, ZoneName::Support, target, target, None)?;
        if definition.marks_granted.shadow.unwrap_or(0) != 0 || definition.marks_granted.vorlon.unwrap_or(0) != 0 {
            self.give_marks(target, &definition.marks_granted, &top_id, true)?;
        }
        Ok(())
    }

    // ts: Engine.drawThenBottomHand
    pub(super) fn draw_then_bottom_hand(
        &mut self,
        actor: &str,
        source: &str,
        draw: f64,
        bottom: f64,
    ) -> EngineResult<()> {
        if self.context.planning_actor.as_deref() == Some(actor)
            && self.context.imperial_filtering_source.as_deref() == Some(source)
        {
            self.context.imperial_filtering_amounts = Some((draw, bottom));
            return Ok(());
        }
        let original: Vec<_> = self.hand(actor)?.iter().map(|card| card.id.clone()).collect();
        let (draw, bottom) = (whole(draw)?, whole(bottom)?);
        let available = length_i64(self.deck(actor).len(), "a deck size")?.min(draw);
        for _ in 0..available {
            let deck = self.deck(actor);
            self.draw_one(actor, &deck, DrawKind {
                kind: DrawRecordKind::CardEffect,
                influence_paid: None,
            })?;
        }
        if available == draw {
            return self.prompt_bottom_hand(actor, source, bottom, 0, &original);
        }
        let mut generations = Map::new();
        let mut options = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if self.bottom_draw_sacrifice(actor, card)? {
                generations.insert(card.id.clone(), json!(card.entry_generation));
                options.push(json!({"id": card.id, "label": self.def(card)?.name}));
            }
        }
        if options.is_empty() {
            let seat = self.faction_mut(actor)?;
            seat.eliminated = true;
            seat.forfeit_cause = Some("deck-exhaustion".to_owned());
            return self.log("public", &format!("{} forfeits after failing to draw.", self.name(actor)), None);
        }
        let resume = Map::from_iter([
            ("flow".to_owned(), json!("draw-bottom-exhaustion")),
            ("sourceId".to_owned(), json!(source)),
            ("bottom".to_owned(), json!(bottom)),
            ("filteringOriginalHandRefs".to_owned(), json!(original)),
            ("generations".to_owned(), Value::Object(generations)),
        ]);
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "forfeit-pick", "optional": false,
            "visibility": "public", "options": options, "min": 1, "max": 1,
            "prompt": "Your deck is empty, so you could not draw. Discard an Inner Circle character other than your ambassador.",
            "publicPrompt": format!("{} could not draw because their deck is empty and must discard an Inner Circle character other than their ambassador.", self.name(actor)),
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    fn bottom_draw_sacrifice(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        Ok(card.zone == ZoneName::InnerCircle
            && card.controller_seat == actor
            && card.uncontrolled_global != Some(true)
            && faction(&self.state, actor)?.ambassador_instance_id.as_deref() != Some(card.id.as_str())
            && self.def(card)?.primary_type == CardType::Character)
    }

    fn prompt_bottom_hand(
        &mut self, actor: &str, source: &str, remaining: i64, placed: i64, original: &[String],
    ) -> EngineResult<()> {
        let cards = self.hand(actor)?;
        let count = remaining.min(length_i64(cards.len(), "bottom hand count")?);
        if count <= 0 || faction(&self.state, actor)?.eliminated {
            return Ok(());
        }
        let mut options = Vec::new();
        let mut entries = Vec::new();
        for card in cards {
            options.push(json!({"id": card.id, "label": self.def(card)?.name}));
            entries.push(json!({"id": card.id, "key": card.secret_key, "generation": card.entry_generation}));
        }
        let resume = Map::from_iter([
            ("flow".to_owned(), json!("bottom-hand-card")),
            ("sourceId".to_owned(), json!(source)),
            ("remaining".to_owned(), json!(count)),
            ("placed".to_owned(), json!(placed)),
            ("filteringOriginalHandRefs".to_owned(), json!(original)),
            ("entries".to_owned(), json!(entries)),
        ]);
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": "chooser", "options": options, "min": 1, "max": 1,
            "prompt": format!("Choose card {} of {} for the bottom of your deck. Earlier choices will be drawn first.", placed + 1, placed + count),
            "publicPrompt": format!("{} is choosing a hand card to place on the bottom of their deck.", self.name(actor)),
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn answer_bottom_hand(
        &mut self, actor: &str, pending: &PendingChoice, selected: &str,
    ) -> EngineResult<()> {
        let malformed = || EngineError::Invariant("a draw-bottom choice is missing its resume data");
        let resume = &pending.resume;
        let source = resume.get("sourceId").and_then(Value::as_str).ok_or_else(malformed)?;
        let original: Vec<String> = literal(
            resume.get("filteringOriginalHandRefs").cloned().ok_or_else(malformed)?,
        )?;
        let exhaustion = pending.flow() == Some("draw-bottom-exhaustion");
        let invalid = || EngineError::Rejected(if exhaustion {
            "That failed-draw discard changed."
        } else {
            "That hand card changed."
        }.to_owned());
        let card = self.state.instances.get(selected).ok_or_else(invalid)?;
        if exhaustion {
            let generation = resume.get("generations").and_then(|entries| entries.get(selected))
                .and_then(Value::as_i64);
            if generation != Some(card.entry_generation) || !self.bottom_draw_sacrifice(actor, card)? {
                return Err(invalid());
            }
            let bottom = resume.get("bottom").and_then(Value::as_i64).ok_or_else(malformed)?;
            self.remove_instance(selected, ZoneName::Discard)?;
            return self.prompt_bottom_hand(actor, source, bottom, 0, &original);
        }
        let valid = card.zone == ZoneName::Hand && self.zone_seat(card) == actor
            && resume.get("entries").and_then(Value::as_array).is_some_and(|entries| {
                entries.iter().any(|entry| {
                    entry.get("id").and_then(Value::as_str) == Some(selected)
                        && entry.get("key").and_then(Value::as_str) == Some(card.secret_key.as_str())
                        && entry.get("generation").and_then(Value::as_i64) == Some(card.entry_generation)
                })
            });
        if !valid {
            return Err(invalid());
        }
        let remaining = resume.get("remaining").and_then(Value::as_i64).ok_or_else(malformed)?;
        let placed = resume.get("placed").and_then(Value::as_i64).ok_or_else(malformed)?;
        let definition = card.definition_id.clone();
        let mut order = self.state.deck_order.get(actor).cloned().unwrap_or_default();
        order.retain(|id| id != selected);
        let position = length_i64(order.len(), "bottom hand position")?;
        order.push(selected.to_owned());
        let mut known: Vec<_> = self.state.deck_observations.as_ref()
            .and_then(|observers| observers.get(actor))
            .and_then(|decks| decks.get(actor))
            .into_iter().flatten()
            .map(|entry| (entry.position, entry.definition_id.clone()))
            .collect();
        self.move_zone(selected, ZoneName::Deck)?;
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let card = self.instance_mut(selected)?;
        card.face_down = true;
        card.controller_seat = card.owner_seat.clone();
        card.secret_key = format!("deck-{actor}-{serial}");
        self.set_deck_order(actor, order)?;
        known.push((position, definition));
        self.remember_deck_positions(actor, actor, &known)?;
        self.log("public", &format!("{} places a hand card on the bottom of their deck.", self.name(actor)), None)?;
        self.prompt_bottom_hand(actor, source, remaining - 1, placed + 1, &original)
    }

    // ts: Engine.applyApplicableOps, drawThenDiscardDrawn
    pub(super) fn draw_then_discard_drawn(
        &mut self, actor: &str, source: &str, draw: f64, discard: f64,
    ) -> EngineResult<()> {
        let (draw, discard) = (whole(draw)?, whole(discard)?);
        let mut ids = self.deck(actor);
        ids.truncate(usize::try_from(draw).unwrap_or(0));
        for _ in &ids {
            let deck = self.deck(actor);
            self.draw_one(actor, &deck, DrawKind {
                kind: DrawRecordKind::CardEffect,
                influence_paid: None,
            })?;
        }
        let mut entries = Vec::new();
        for id in &ids {
            let card = self.instance(id)?;
            entries.push(crate::model::IdGenerationKey {
                id: card.id.clone(),
                key: card.secret_key.clone(),
                generation: card.entry_generation,
            });
        }
        if length_i64(ids.len(), "drawn cards")? >= draw {
            return self.prompt_drawn_discard(actor, source, &ids, &entries, discard);
        }
        let mut options = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if self.bottom_draw_sacrifice(actor, card)? {
                options.push(json!({"id": card.id, "label": self.def(card)?.name}));
            }
        }
        if options.is_empty() {
            let seat = self.faction_mut(actor)?;
            seat.eliminated = true;
            seat.forfeit_cause = Some("deck-exhaustion".to_owned());
            return self.log("public", &format!("{} forfeits after failing to draw.", self.name(actor)), None);
        }
        let resume = literal(json!({
            "flow": "event-draw-exhaustion", "sourceId": source, "ids": ids, "entries": entries, "remaining": discard,
        }))?;
        let choice = self.choice(json!({
            "questionSourceId": source,
            "chooserSeat": actor, "kind": "forfeit-pick", "optional": false,
            "visibility": "public", "options": options, "min": 1, "max": 1,
            "prompt": "Your deck is empty, so you could not draw. Discard an Inner Circle character other than your ambassador.",
            "publicPrompt": format!("{} could not draw because their deck is empty and must discard an Inner Circle character other than their ambassador.", self.name(actor)),
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    fn drawn_entry_live(&self, actor: &str, card: &CardInstance, entries: &[crate::model::IdGenerationKey]) -> bool {
        card.zone == ZoneName::Hand
            && self.zone_seat(card) == actor
            && entries.iter().any(|entry| {
                entry.id == card.id && entry.key == card.secret_key && entry.generation == card.entry_generation
            })
    }

    fn prompt_drawn_discard(
        &mut self,
        actor: &str,
        source: &str,
        ids: &[String],
        entries: &[crate::model::IdGenerationKey],
        remaining: i64,
    ) -> EngineResult<()> {
        if remaining <= 0 {
            return Ok(());
        }
        let mut options = Vec::new();
        for id in ids {
            if let Some(card) = self.state.instances.get(id).filter(|card| self.drawn_entry_live(actor, card, entries)) {
                options.push(json!({"id": card.id, "label": self.def(card)?.name}));
            }
        }
        if options.is_empty() {
            return Ok(());
        }
        let resume = literal(json!({
            "flow": "drawn-discard", "sourceId": source, "ids": ids, "entries": entries, "remaining": remaining,
        }))?;
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "hand-discard", "optional": false,
            "visibility": "chooser", "options": options, "min": 1, "max": 1,
            "prompt": format!("Discard a card just drawn ({remaining} remaining)."),
            "publicPrompt": format!("{} is choosing from drawn cards.", self.name(actor)),
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn answer_drawn_discard(
        &mut self, actor: &str, pending: &PendingChoice, selected: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let malformed = || EngineError::Invariant("a drawn-discard resume is incomplete");
        let source = resume.get("sourceId").and_then(Value::as_str).ok_or_else(malformed)?;
        let mut ids: Vec<String> = literal(resume.get("ids").cloned().ok_or_else(malformed)?)?;
        let entries: Vec<crate::model::IdGenerationKey> = literal(
            resume.get("entries").cloned().ok_or_else(malformed)?,
        )?;
        let remaining = resume.get("remaining").and_then(Value::as_i64).ok_or_else(malformed)?;
        if pending.flow() == Some("event-draw-exhaustion") {
            if !self.state.instances.get(selected).is_some_and(|card| {
                card.controller_seat == actor && card.zone == ZoneName::InnerCircle
            }) || faction(&self.state, actor)?.ambassador_instance_id.as_deref() == Some(selected)
            {
                return Err(EngineError::Rejected("Choose an Inner Circle character other than your ambassador.".to_owned()));
            }
            self.remove_instance(selected, ZoneName::Discard)?;
            return self.prompt_drawn_discard(actor, source, &ids, &entries, remaining);
        }
        let Some(card) = self.state.instances.get(selected).filter(|card| {
            ids.iter().any(|id| id == selected) && self.drawn_entry_live(actor, card, &entries)
        }) else {
            return Err(EngineError::Rejected("Choose one of the cards just drawn.".to_owned()));
        };
        let name = self.def(card)?.name.clone();
        self.move_zone(selected, ZoneName::Discard)?;
        self.instance_mut(selected)?.face_down = false;
        self.log("public", &format!("{} discards {name}.", self.name(actor)), None)?;
        ids.retain(|id| id != selected);
        self.prompt_drawn_discard(actor, source, &ids, &entries, remaining - 1)
    }

    // ts: Engine.deck
    /// The seat's deck, top first. `replacementPlanningActor` is set only inside planning reads.
    pub(crate) fn deck(&self, seat_id: &str) -> Vec<String> {
        if self.context.planning_actor.is_some() {
            self.context.crossed_deck.set(true);
        }
        self.state
            .deck_order
            .get(seat_id)
            .into_iter()
            .flatten()
            .filter(|id| {
                self.state
                    .instances
                    .get(*id)
                    .is_some_and(|card| card.zone == ZoneName::Deck)
            })
            .cloned()
            .collect()
    }

    // ts: Engine.drawOne
    /// Draw the top card of `deck` into the seat's hand. `false` means draws are forbidden.
    pub(crate) fn draw_one(
        &mut self,
        actor: &str,
        deck: &[String],
        context: DrawKind,
    ) -> EngineResult<bool> {
        if self.draws_forbidden(actor)? {
            return Ok(false);
        }
        // ts: Engine.markConflictIrreversible, the conflict whose rewards are applying, if any.
        if let Some(id) = self.context.conflict_reward_context_id.clone()
            && self.context.aftermath_play_context_id.is_none()
        {
            self.mark_conflict_irreversible(&id, "A printed conflict effect drew private information (REV03).");
        }
        let next = deck
            .first()
            .filter(|id| {
                self.state.instances.get(*id).is_some_and(|card| {
                    card.zone == ZoneName::Deck && self.zone_seat(card) == actor
                })
            })
            .ok_or_else(|| {
                EngineError::Rejected("There is no card to draw from that deck.".to_owned())
            })?
            .clone();
        let observations = self.shifted_deck_observations(actor);
        self.move_zone(&next, ZoneName::Hand)?;
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let card = self
            .state
            .instances
            .get_mut(&next)
            .ok_or(EngineError::Invariant("the drawn card is missing"))?;
        card.face_down = true;
        card.secret_key = format!("hand-{next}-{serial}");
        let rest: Vec<String> = deck.iter().skip(1).cloned().collect();
        self.set_deck_order(actor, rest.clone())?;
        for (index, id) in rest.iter().enumerate() {
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            self.state
                .instances
                .get_mut(id)
                .ok_or(EngineError::Invariant("a deck card is missing"))?
                .secret_key = format!("deck-{actor}-{index}-{serial}");
        }
        for (observer, positions) in observations {
            self.remember_deck_positions(&observer, actor, &positions)?;
        }
        self.record_draw(actor, &next, context, None)?;
        if context.kind == DrawRecordKind::Free
            && self.state.phase == PhaseName::Draw
            && self.forfeits_free_draw(actor)?
        {
            self.move_zone(&next, ZoneName::Discard)?;
            self.state
                .instances
                .get_mut(&next)
                .ok_or(EngineError::Invariant("the drawn card is missing"))?
                .face_down = false;
            let message = format!("{} discards the forfeited free draw.", self.name(actor));
            self.log("public", &message, None)?;
        }
        Ok(true)
    }

    /// What each observer knows of `deck_seat`'s deck after its top card leaves.
    fn shifted_deck_observations(&self, deck_seat: &str) -> Vec<(String, Vec<(i64, String)>)> {
        self.state
            .deck_observations
            .iter()
            .flat_map(|record| record.iter())
            .map(|(observer, decks)| {
                let positions = decks
                    .get(deck_seat)
                    .into_iter()
                    .flatten()
                    .filter(|known| known.position > 0)
                    .map(|known| (known.position - 1, known.definition_id.clone()))
                    .collect();
                (observer.to_owned(), positions)
            })
            .collect()
    }

    // ts: Engine.rememberDeckPositions
    pub(crate) fn remember_deck_positions(
        &mut self,
        actor: &str,
        deck_seat: &str,
        positions: &[(i64, String)],
    ) -> EngineResult<()> {
        if positions.is_empty() {
            return Ok(());
        }
        let observers = self
            .state
            .deck_observations
            .get_or_insert_with(JsRecord::new);
        if !observers.contains_key(actor) {
            observers.insert(actor.to_owned(), JsRecord::new())?;
        }
        let observed = observers
            .get_mut(actor)
            .ok_or(EngineError::Invariant("a deck observer is missing"))?;
        let mut known: std::collections::BTreeMap<i64, String> = observed
            .get(deck_seat)
            .into_iter()
            .flatten()
            .map(|entry| (entry.position, entry.definition_id.clone()))
            .collect();
        known.extend(positions.iter().cloned());
        let entries = known
            .into_iter()
            .map(|(position, definition_id)| {
                literal(json!({
                    "position": position,
                    "definitionId": definition_id,
                }))
            })
            .collect::<EngineResult<Vec<_>>>()?;
        observed.insert(deck_seat.to_owned(), entries)?;
        Ok(())
    }

    // ts: Engine.recordDraw
    /// `crusade` is the source of a draw from the Crusade pile.
    pub(crate) fn record_draw(
        &mut self,
        actor: &str,
        id: &str,
        context: DrawKind,
        crusade: Option<(String, i64)>,
    ) -> EngineResult<()> {
        let pile = if crusade.is_some() { DrawRecordPile::Crusade } else { DrawRecordPile::Deck };
        self.record_draw_with_pile(actor, id, context, pile, crusade)
    }

    // ts: Engine.roundDraw
    fn round_draw(&mut self, actor: &str, card_id: &str) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        let definition = self.def(card)?.into_owned();
        let marks: Vec<MarkName> = [MarkName::Destiny, MarkName::Doom, MarkName::Conspiracy, MarkName::Strife]
            .into_iter()
            .filter(|mark| definition.printed_marks.get(*mark).unwrap_or(0) > 0)
            .collect();
        let Some(index) = self.state.factions.iter().position(|seat| seat.seat_id == actor) else {
            return Ok(());
        };
        let seat = super::helpers::at_mut(&mut self.state.factions, index, "factions")?;
        let Some(opening) = seat.round_gambler.as_mut() else {
            return Ok(());
        };
        opening.cards_drawn += 1;
        let first_marks = !opening.marks_seen && !marks.is_empty();
        if !marks.is_empty() {
            opening.marks_seen = true;
        }
        let (source_id, generation, drawn) =
            (opening.id.clone(), opening.generation, opening.cards_drawn);
        let Some(source) = self.state.instances.get(&source_id) else {
            return Ok(());
        };
        if source.entry_generation != generation
            || !self.in_play(source)
            || self.host_text_blanked(source)?
        {
            return Ok(());
        }
        // ts: Engine.agendaRoundSecondary
        let start = self.state.operations.len();
        // `/^Won\b/i`
        let won = definition.subtypes.iter().any(|name| {
            let lower = name.to_lowercase();
            lower.strip_prefix("won")
                .is_some_and(|rest| !rest.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_'))
        });
        if drawn <= 3 && won {
            self.gain_from_source(&source_id, actor, 1.0)?;
        }
        if first_marks {
            for mark in marks {
                let op = literal(serde_json::json!({"op":"addMark","mark":mark,"amount":1}))?;
                self.apply_ops(actor, &source_id, &[op], std::slice::from_ref(&source_id))?;
            }
        }
        for operation in self.state.operations.iter_mut().skip(start) {
            operation.source_instance_id.get_or_insert_with(|| source_id.clone());
            operation.reversible = false;
            operation.conflict_id = None;
            operation.aftermath_play_id = None;
        }
        Ok(())
    }

    pub(crate) fn record_draw_with_pile(
        &mut self,
        actor: &str,
        id: &str,
        context: DrawKind,
        pile: DrawRecordPile,
        crusade: Option<(String, i64)>,
    ) -> EngineResult<()> {
        let generation = self
            .state
            .instances
            .get(id)
            .ok_or(EngineError::Invariant("the drawn card is missing"))?
            .entry_generation;
        let record = DrawRecord {
            kind: context.kind,
            influence_paid: context.influence_paid,
            source_id: crusade.as_ref().map(|(id, _)| id.clone()),
            source_generation: crusade.as_ref().map(|(_, generation)| *generation),
            seat_id: actor.to_owned(),
            instance_id: id.to_owned(),
            generation,
            turn: self.state.turn,
            phase: self.state.phase,
            sequence: self.state.sequence,
            pile,
        };
        self.state
            .draw_history
            .get_or_insert_with(Vec::new)
            .push(record);
        self.round_draw(actor, id)?;
        // Information Overload discards each draw by a seat tied for the largest hand at the
        // start of this Draw round. Its receipt follows the draw, so purchases still pay first.
        let turn = self.state.turn;
        if self.state.phase == PhaseName::Draw
            && let Some(start) = self.state.draw_round_start.as_ref().filter(|start| start.turn == turn)
            && let Some(actor_size) = start.hand_sizes.get(actor).copied()
            && start.hand_sizes.values().copied().max() == Some(actor_size)
        {
            let mut active = false;
            for source in self.state.instances.values() {
                if !self.in_play(source)
                    || !self.behavior(source)?.as_ref().is_some_and(|behavior| {
                        behavior.enhancement.as_ref()
                            .is_some_and(|enhancement| enhancement.information_overload == Some(true))
                    })
                {
                    continue;
                }
                if !self.host_text_blanked(source)? {
                    active = true;
                    break;
                }
            }
            if active {
                self.move_zone(id, ZoneName::Discard)?;
                self.instance_mut(id)?.face_down = false;
                let name = self.def(self.instance(id)?)?.name.clone();
                self.log(
                    "public",
                    &format!("{} discards {name} for Information Overload.", self.name(actor)),
                    None,
                )?;
            }
        }
        Ok(())
    }

    // ts: Engine.paidDrawCostUncached
    /// What buying a card costs this seat.
    pub(crate) fn paid_draw_cost(&self, actor: &str) -> EngineResult<f64> {
        let unrest = faction(&self.state, actor)?.unrest;
        let mut cost = 3.0;
        for source in self.state.instances.values() {
            if !self.in_play(source) {
                continue;
            }
            let Some(effect) = self
                .behavior(source)?
                .and_then(|behavior| behavior.enhancement.as_ref()?.paid_draw_cost)
            else {
                continue;
            };
            if self.host_text_blanked(source)? {
                continue;
            }
            match effect {
                EnhancementBehaviorPaidDrawCost::UnrestMinusOne => cost += (unrest - 1) as f64,
                EnhancementBehaviorPaidDrawCost::HandGroupsOfFour => {
                    if self
                        .faction_enhancement_targets(source)?
                        .iter()
                        .any(|seat| seat == actor)
                    {
                        let held = length_i64(self.hand(actor)?.len(), "paidDrawCost: hand")?;
                        cost += js::floor(held as f64 / 4.0);
                    }
                }
            }
        }
        let held = self.hand(actor)?.len();
        let mut discounts = 0.0;
        for rule in self.active_turn_rules(TurnRuleKind::CatchupDraw) {
            if rule.actor_seat.as_deref() != Some(actor)
                || rule.passed_seats.iter().any(|seat| seat == actor)
            {
                continue;
            }
            let target = rule.target_seat.as_deref().ok_or(EngineError::Invariant(
                // The economy op always writes targetSeat.
                "paidDrawCost: a catch-up without a target",
            ))?;
            if held < self.hand(target)?.len() {
                discounts += 1.0;
            }
        }
        cost -= discounts;
        Ok(js::max(0.0, cost))
    }

    /// `offerBuy`'s closing of finished catch-up draws.
    fn close_catchup_draws(&mut self, actor: &str) -> EngineResult<()> {
        let held = self.hand(actor)?.len();
        let mut finished = Vec::new();
        for (index, rule) in self.state.turn_rules.iter().flatten().enumerate() {
            if rule.kind != TurnRuleKind::CatchupDraw
                || rule.actor_seat.as_deref() != Some(actor)
                || rule.passed_seats.iter().any(|seat| seat == actor)
                || !super::helpers::action_active(&self.state, rule.card_action_id.as_deref())
                || rule.start_turn > self.state.turn
                || rule.end_turn < self.state.turn
            {
                continue;
            }
            let target = rule.target_seat.as_deref().ok_or(EngineError::Invariant(
                // The economy op always writes targetSeat.
                "offerBuy: a catch-up without a target",
            ))?;
            if held >= self.hand(target)?.len() {
                finished.push(index);
            }
        }
        for (index, rule) in self.state.turn_rules.iter_mut().flatten().enumerate() {
            if finished.contains(&index) {
                rule.passed_seats.push(actor.to_owned());
            }
        }
        Ok(())
    }

    // ts: Engine.offerBuy
    pub(crate) fn offer_buy(&mut self, actor: &str) -> EngineResult<()> {
        // Every purchase belongs to the buy step (R1 p. 14), however it was reached.
        "buy".clone_into(&mut self.state.substep);
        self.close_catchup_draws(actor)?;
        let services = self.draw_service_options(actor)?;
        let forbidden = self.draws_forbidden(actor)?;
        let can_buy = !forbidden
            && !self.deck(actor).is_empty()
            && self.payment_spendable(faction(&self.state, actor)?)?
                >= self.paid_draw_cost(actor)?;
        if !can_buy && services.is_empty() {
            return self.next_draw_seat(actor);
        }
        let cost = js::number_to_string(self.paid_draw_cost(actor)?);
        let mut options = vec![json!({ "id": "decline", "label": "Decline" })];
        if can_buy {
            options.push(json!({ "id": "buy", "label": format!("Apply {cost} influence and draw") }));
        }
        options.extend(services);
        let partial = json!({
            "chooserSeat": actor,
            "kind": "buy",
            "optional": true,
            "visibility": "public",
            "prompt": format!("Buy another card for {cost} influence, or decline."),
            "publicPrompt": format!("{} may buy a card.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("buy"));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishBuy
    pub(crate) fn finish_buy(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        if self.resolve_draw_service(actor, option, false)? {
            return Ok(());
        }
        if option != "buy" {
            return self.next_draw_seat(actor);
        }
        let cost = self.paid_draw_cost(actor)?;
        if let Some(error) = self.pay_influence(actor, cost)? {
            return Err(EngineError::Rejected(error));
        }
        let deck = self.deck(actor);
        if deck.is_empty() {
            return Err(EngineError::Rejected("There is no card to buy.".to_owned()));
        }
        let paid = whole(cost)?;
        self.draw_one(
            actor,
            &deck,
            DrawKind {
                kind: DrawRecordKind::Purchase,
                influence_paid: Some(paid),
            },
        )?;
        if cost > 0.0 && self.begin_relaxation_awards(actor)? {
            return self.continue_draw_awards();
        }
        self.offer_buy(actor)
    }

    fn begin_relaxation_awards(&mut self, buyer: &str) -> EngineResult<bool> {
        use crate::model::{DrawAwards, DrawAwardsAfter, EnhancementDrawQueue};
        let rules: Vec<_> = self.active_turn_rules(TurnRuleKind::Relaxation).into_iter()
            .filter_map(|rule| {
                let seat = rule.actor_seat.as_ref()?;
                if rule.target_seat.as_deref() != Some(buyer) || seat.is_empty()
                    || rule.passed_seats.contains(seat)
                {
                    return None;
                }
                let generation = self.state.instances.get(&rule.source_id)
                    .map_or(0, |source| source.entry_generation);
                Some((rule.id.clone(), EnhancementDrawQueue {
                    seat_id: seat.clone(), count: JsNumber(3.0),
                    source_id: rule.source_id.clone(), generation: JsNumber(generation as f64),
                }))
            }).collect();
        if rules.is_empty() {
            return Ok(false);
        }
        let mut queue = Vec::new();
        for (id, award) in rules {
            let rule = self.state.turn_rules.iter_mut().flatten().find(|rule| rule.id == id)
                .ok_or(EngineError::Invariant("a Relaxation rule disappeared"))?;
            rule.passed_seats.push(award.seat_id.clone());
            queue.push(award);
        }
        self.state.draw_awards = Some(DrawAwards {
            queue, return_seat: buyer.to_owned(), after: DrawAwardsAfter::Buy,
            conflict_id: None, discard_count: None,
        });
        Ok(true)
    }

    // ts: Engine.continueDrawAwards
    pub(crate) fn continue_draw_awards(&mut self) -> EngineResult<()> {
        use crate::model::DrawAwardsAfter;
        let Some(mut frame) = self.state.draw_awards.take() else { return Ok(()); };
        while !frame.queue.is_empty() {
            let award = frame.queue.remove(0);
            let actor = award.seat_id.as_str();
            let seat = faction(&self.state, actor)?;
            if seat.eliminated || self.draws_forbidden(actor)? {
                continue;
            }
            let mut remaining = whole(award.count.0)?;
            while remaining > 0 {
                let deck = self.deck(actor);
                if deck.is_empty() {
                    break;
                }
                let previous = self.state.draw_history.as_ref().map_or(0, Vec::len);
                self.draw_one(actor, &deck, DrawKind {
                    kind: DrawRecordKind::CardEffect, influence_paid: None,
                })?;
                let record = self.state.draw_history.as_mut().and_then(|records| records.get_mut(previous))
                    .ok_or(EngineError::Invariant("a Relaxation draw was not recorded"))?;
                record.source_id = Some(award.source_id.clone());
                record.source_generation = Some(whole(award.generation.0)?);
                if let Some(play) = self.state.event_plays.iter_mut().rev().find(|play| {
                    play.source_instance_id.as_deref() == Some(award.source_id.as_str())
                        && play.turn == Some(self.state.turn)
                }) {
                    play.irreversible_reason = Some("Drawn information cannot be unrevealed (REV03).".to_owned());
                }
                remaining -= 1;
            }
            if remaining == 0 {
                continue;
            }
            let mut options = Vec::new();
            for card in controlled(&self.state.instances, actor) {
                if card.zone == ZoneName::InnerCircle
                    && faction(&self.state, actor)?.ambassador_instance_id.as_deref() != Some(card.id.as_str())
                {
                    options.push(json!({"id":card.id,"label":self.def(card)?.name}));
                }
            }
            if options.is_empty() {
                // The buyer moves up when a seat before them leaves `turn_order`.
                let order = self.turn_order();
                let place = |seat: &str| order.iter().position(|id| id == seat);
                if frame.after == DrawAwardsAfter::Buy && place(actor) < place(&frame.return_seat) {
                    self.state.cursor -= 1;
                }
                let seat = self.faction_mut(actor)?;
                seat.eliminated = true;
                seat.forfeit_cause = Some("deck-exhaustion".to_owned());
                continue;
            }
            let choice = self.choice(json!({
                "questionSourceId":award.source_id,"chooserSeat":actor,"kind":"forfeit-pick",
                "optional":false,"visibility":"public",
                "prompt":"Your deck is empty, so you could not draw. Discard an Inner Circle character other than your ambassador.",
                "publicPrompt":format!("{} could not draw because their deck is empty and must discard an Inner Circle character other than their ambassador.",self.name(actor)),
                "options":options,"min":1,"max":1,
            }), literal(json!({"flow":"draw-award-exhaustion"}))?)?;
            self.state.draw_awards = Some(frame);
            self.prompt(choice);
            return Ok(());
        }
        match frame.after {
            DrawAwardsAfter::Action => self.after_action(&frame.return_seat, true),
            DrawAwardsAfter::Buy => self.offer_buy(&frame.return_seat),
            DrawAwardsAfter::Event => Ok(()),
            DrawAwardsAfter::Knowledge => {
                let conflict = frame.conflict_id.filter(|id| self.state.conflicts.iter().any(|conflict| conflict.id == *id));
                match conflict {
                    Some(id) => self.begin_knowledge_discard(&id, whole(frame.discard_count.map_or(0.0, |count| count.0))?),
                    None => Ok(()),
                }
            }
        }
    }

    // ts: Engine.beginKnowledgeDiscard
    pub(crate) fn begin_knowledge_discard(&mut self, conflict_id: &str, count: i64) -> EngineResult<()> {
        let conflict = self.conflict(conflict_id)?;
        let actor = conflict.initiator_seat.clone();
        let source = conflict.card_instance_id.clone()
            .or_else(|| conflict.printed_source.as_ref().map(|printed| printed.id.clone()));
        let cards = self.hand(&actor)?;
        let amount = count.min(i64::try_from(cards.len()).unwrap_or(i64::MAX));
        if amount == 0 {
            return self.continue_resolved_conflict(conflict_id);
        }
        let mut options = Vec::new();
        let mut entries = Map::new();
        for card in cards {
            options.push(json!({"id": card.id, "label": self.def(card)?.name}));
            entries.insert(card.id.clone(), json!({"generation": card.entry_generation, "key": card.secret_key}));
        }
        let mut partial = json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "chooser",
            "prompt": format!("Choose {amount} hand cards to discard."),
            "publicPrompt": format!("{} is discarding after Seeking Knowledge.", self.name(&actor)),
            "options": options, "min": amount, "max": amount,
        });
        if let (Some(source), Some(fields)) = (source, partial.as_object_mut()) {
            fields.insert("questionSourceId".to_owned(), json!(source));
        }
        let choice = self.choice(partial, literal(json!({
            "flow": "knowledge-discard", "conflictId": conflict_id, "count": amount, "entries": entries,
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishKnowledgeDiscard
    pub(super) fn finish_knowledge_discard(
        &mut self, actor: &str, pending: &PendingChoice, ids: &[String],
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let conflict_id = resume.get("conflictId").and_then(Value::as_str).unwrap_or_default();
        let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == conflict_id && conflict.initiator_seat == actor);
        let current = |id: &String| {
            let entry = resume.get("entries").and_then(|entries| entries.get(id));
            self.state.instances.get(id).zip(entry).is_some_and(|(card, entry)| {
                card.zone == ZoneName::Hand
                    && self.zone_seat(card) == actor
                    && entry.get("generation").and_then(Value::as_i64) == Some(card.entry_generation)
                    && entry.get("key") == Some(&json!(card.secret_key))
            })
        };
        let required = resume.get("count").and_then(Value::as_u64) == Some(ids.len() as u64)
            && ids.iter().enumerate().all(|(index, id)| !ids.iter().take(index).any(|other| other == id) && current(id));
        let Some(conflict) = conflict.filter(|_| required) else {
            return Err(EngineError::Rejected("Choose the required current hand cards.".to_owned()));
        };
        let source = conflict.printed_source.as_ref().map(|printed| printed.id.clone());
        self.with_conflict_benefit(conflict_id, |engine| engine.with_discard_batch(|engine| {
            for id in ids {
                let mut record = json!({
                    "kind": "handDiscard", "seatId": actor, "amount": 1, "targetInstanceId": id,
                    "targetEntryGeneration": engine.instance(id)?.entry_generation,
                });
                if let (Some(source), Some(fields)) = (&source, record.as_object_mut()) {
                    fields.insert("sourceInstanceId".to_owned(), json!(source));
                }
                engine.record_benefit(record)?;
                engine.move_zone(id, ZoneName::Discard)?;
                engine.instance_mut(id)?.face_down = false;
            }
            Ok(())
        }))?;
        self.continue_resolved_conflict(conflict_id)
    }

    // ts: Engine.beginGlobalDraw
    pub(crate) fn begin_global_draw(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        let Some(source) = self.state.instances.get(id) else {
            return Err(EngineError::Rejected("That global draw action is unavailable.".to_owned()));
        };
        if self.global_draw_cost(actor, source)?.is_none() {
            return Err(EngineError::Rejected("That global draw action is unavailable.".to_owned()));
        }
        let generation = source.entry_generation;
        let options: Vec<Value> = super::helpers::active_factions(&self.state)
            .map(|seat| json!({ "id": seat.seat_id, "label": seat.display_name }))
            .collect();
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": "Choose any player to draw a card.",
            "publicPrompt": format!("{} is choosing a player to draw.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), literal(json!({ "flow": "global-paid-draw", "sourceId": id, "generation": generation }))?)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, flow global-paid-draw
    pub(crate) fn finish_global_draw(
        &mut self,
        actor: &str,
        target: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source_id = pending.resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let changed = || EngineError::Rejected("That draw action changed.".to_owned());
        let source = self.state.instances.get(&source_id).ok_or_else(changed)?;
        let cost = self.global_draw_cost(actor, source)?;
        let generation = source.entry_generation;
        let Some(cost) = cost.filter(|_| {
            Some(generation) == pending.resume.get("generation").and_then(Value::as_i64)
                && super::helpers::active_factions(&self.state).any(|seat| seat.seat_id == target)
        }) else {
            return Err(changed());
        };
        if let Some(error) = self.pay_influence(actor, cost)? {
            return Err(EngineError::Rejected(error));
        }
        let turn = self.state.turn;
        let name = self.def(self.instance(&source_id)?)?.name.clone();
        self.instance_mut(&source_id)?.global_draw_uses.get_or_insert_default().push(
            crate::model::CardInstanceGlobalDrawUses { turn, seat_id: actor.to_owned() },
        );
        let summary = format!(
            "{} applies {} influence using {name}; {} must draw a card.",
            self.name(actor),
            js::number_to_string(cost),
            self.name(target),
        );
        self.log("public", &summary, None)?;
        self.note_chance(actor, true)?;
        self.state.draw_awards = Some(crate::model::DrawAwards {
            queue: vec![crate::model::EnhancementDrawQueue {
                seat_id: target.to_owned(),
                count: JsNumber(1.0),
                source_id: source_id.clone(),
                generation: JsNumber(generation as f64),
            }],
            return_seat: actor.to_owned(),
            after: crate::model::DrawAwardsAfter::Action,
            conflict_id: None,
            discard_count: None,
        });
        self.continue_draw_awards()
    }

    pub(super) fn finish_relaxation_award_exhaustion(&mut self, actor: &str, target: &str) -> EngineResult<()> {
        let seat = faction(&self.state, actor)?;
        if !self.state.instances.get(target).is_some_and(|card| {
            card.controller_seat == actor && card.zone == ZoneName::InnerCircle
                && seat.ambassador_instance_id.as_deref() != Some(target)
        }) {
            return Err(EngineError::Rejected("Choose a current non-ambassador Inner Circle character.".to_owned()));
        }
        self.remove_instance(target, ZoneName::Discard)?;
        self.continue_draw_awards()
    }

    // ts: Engine.nextDrawSeat
    pub(crate) fn next_draw_seat(&mut self, finished: &str) -> EngineResult<()> {
        if self.state.pending.is_some() {
            return Ok(());
        }
        // An eliminated seat has left `turn_order`, so the cursor already points at the next one.
        if self.turn_order().iter().any(|seat| seat == finished) {
            self.state.cursor += 1;
        }
        self.prompt_discard()
    }

    // ts: Engine.finishForfeitPick
    pub(crate) fn finish_forfeit_pick(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let ambassador = faction(&self.state, actor)?.ambassador_instance_id.clone();
        let name = {
            let card = self.state.instances.get(option).filter(|card| {
                card.controller_seat == actor
                    && card.zone == ZoneName::InnerCircle
                    && Some(&card.id) != ambassador.as_ref()
            });
            let Some(card) = card else {
                return Err(EngineError::Rejected(
                    "Choose a current Inner Circle character other than the ambassador.".to_owned(),
                ));
            };
            self.def(card)?.name.clone()
        };
        self.move_zone(option, ZoneName::Discard)?;
        let message = format!("{} discards {name} for a failed draw.", self.name(actor));
        self.log("public", &message, None)?;
        self.next_draw_seat(actor)
    }
}
