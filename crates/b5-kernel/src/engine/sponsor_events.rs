//! The sponsorship action events (gameplay spine, milestone 29): Affirm Alliance, Seductive
//! Arguments, Crawling Chaos and Hindsight, their prompts and answers, and the completion that
//! records the event once its character is sponsored or promoted. Their reversal is in
//! `reversal.rs`; negation windows are not translated.

use super::{
    Engine,
    draw::DrawKind,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal},
    sponsor_costs::Price,
    sponsor_sources::AftermathFlag,
};
use crate::model::{
    AbilityName, CardInstance, CardInstanceSponsorActionMode, CardType, DrawRecordKind,
    EventBehaviorSponsorAction, FactionState, IdGenerationAmount, JsNumber, SponsorOrPromote,
    ZoneName, js,
};
use serde_json::{Map, Value, json};

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition {
        Err(EngineError::Unsupported(path))
    } else {
        Ok(())
    }
}

fn rejected<T>(message: impl Into<String>) -> EngineResult<T> {
    Err(EngineError::Rejected(message.into()))
}

fn whole(value: f64) -> EngineResult<i64> {
    JsNumber(value)
        .to_safe_integer()
        .ok_or_else(|| EngineError::Unrepresentable(format!("a sponsorship action number {value}")))
}

fn mode_name(mode: CardInstanceSponsorActionMode) -> &'static str {
    match mode {
        CardInstanceSponsorActionMode::AffirmAlliance => "affirm-alliance",
        CardInstanceSponsorActionMode::Seductive => "seductive",
        CardInstanceSponsorActionMode::LeadersBurn => "leaders-burn",
    }
}

pub(super) fn action_name(action: SponsorOrPromote) -> &'static str {
    match action {
        SponsorOrPromote::Sponsor => "sponsor",
        SponsorOrPromote::Promote => "promote",
    }
}

/// A character a sponsorship action event may sponsor or promote.
#[derive(serde::Serialize)]
pub(crate) struct SponsorTarget {
    pub(crate) id: String,
    pub(crate) action: SponsorOrPromote,
}

/// What a completed sponsor or promote hands `completeSponsorActionEvent`.
pub(crate) struct SponsorReceipt {
    pub(crate) character_generation: i64,
    pub(crate) from_zone: &'static str,
    pub(crate) to_zone: &'static str,
    pub(crate) ordinary_applied: i64,
    pub(crate) temporary_applied: i64,
    pub(crate) rotations: Vec<Value>,
    pub(crate) discards: Vec<Value>,
}

impl Engine {
    // ts: Engine.ambassadorDiplomacyDiscount
    pub(crate) fn ambassador_diplomacy_discount(&self, seat: &FactionState) -> EngineResult<f64> {
        let Some(ambassador) = self.ambassador_card(seat).filter(|card| self.in_play(card)) else {
            return Ok(0.0);
        };
        let definition = self.def(ambassador)?;
        let ability = self.reader().current_ability(
            ambassador,
            definition.as_ref(),
            AbilityName::Diplomacy,
        )?;
        Ok(js::ceil(ability / 2.0))
    }

    // ts: Engine.seductiveCharacterLegal
    pub(crate) fn seductive_character_legal(
        &self,
        seat: &FactionState,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        let definition = self.def(card)?;
        Ok(definition.primary_type == CardType::Character
            && js::truthy_str(definition.printed_race.as_deref())
            && !self.loyal_to(card, Some(&seat.race))?
            && !definition.subtypes.iter().any(|kind| kind == "Drakh"))
    }

    /// `characterActionCost` of an event's own target: seductive waives all but the race's
    /// loyalty price, and Affirm Alliance takes its Diplomacy and Black Market discounts.
    pub(crate) fn event_action_discount(
        &self,
        seat: &FactionState,
        card: &CardInstance,
        action: SponsorOrPromote,
    ) -> EngineResult<f64> {
        if card.sponsor_action_mode != Some(CardInstanceSponsorActionMode::AffirmAlliance) {
            return Ok(0.0);
        }
        let mut discount = self.ambassador_diplomacy_discount(seat)?;
        if action == SponsorOrPromote::Sponsor {
            for source in self.sponsorship_discount_sources(&seat.seat_id)? {
                discount += self
                    .behavior(source)?
                    .and_then(|b| {
                        b.enhancement
                            .as_ref()
                            .and_then(|e| e.sponsorship_discount.as_ref())
                            .and_then(|d| d.per_rotated_inner_circle)
                    })
                    .map_or(0.0, |amount| amount.0);
            }
        }
        Ok(discount)
    }

    // ts: Engine.sponsorActionTargets
    pub(crate) fn sponsor_action_targets(
        &self,
        actor: &str,
        mode: CardInstanceSponsorActionMode,
        event: Option<&CardInstance>,
    ) -> EngineResult<Vec<SponsorTarget>> {
        let seat = faction(&self.state, actor)?;
        if mode == CardInstanceSponsorActionMode::AffirmAlliance
            && !self.ambassador_card(seat).is_some_and(|card| {
                self.in_play(card)
                    && !card.rotated
                    && !card.neutralized
                    && card.neutralized_at_turn != Some(self.state.turn)
            })
        {
            return Ok(Vec::new());
        }
        let seductive = mode == CardInstanceSponsorActionMode::Seductive;
        let mut targets = Vec::new();
        for card in self.hand(actor)? {
            if self.def(card)?.primary_type != CardType::Character {
                continue;
            }
            if self.can_sponsor(seat, card, false, true)?
                && (!seductive || self.seductive_character_legal(seat, card)?)
                && self.sponsor_target_priced(actor, card, mode, SponsorOrPromote::Sponsor, event)?
            {
                targets.push(SponsorTarget {
                    id: card.id.clone(),
                    action: SponsorOrPromote::Sponsor,
                });
            }
        }
        for card in controlled(&self.state.instances, actor) {
            if card.zone != ZoneName::Support
                || self.def(card)?.primary_type != CardType::Character
                || card.rotated
                || card.neutralized
            {
                continue;
            }
            let cannot = !self.host_text_blanked(card)?
                && self.behavior(card)?.is_some_and(|b| {
                    b.character
                        .as_ref()
                        .is_some_and(|c| c.cannot_promote == Some(true))
                });
            if cannot || self.host_has_aftermath_flag(card, AftermathFlag::HostCannotPromote)? {
                continue;
            }
            if (!seductive || self.seductive_character_legal(seat, card)?)
                && self.sponsor_target_priced(actor, card, mode, SponsorOrPromote::Promote, event)?
            {
                targets.push(SponsorTarget {
                    id: card.id.clone(),
                    action: SponsorOrPromote::Promote,
                });
            }
        }
        Ok(targets)
    }

    /// `sponsorActionTargets`' `priced`, which quotes the card under the event's mode. TypeScript
    /// marks the state's card for the quote; here a copy is marked.
    fn sponsor_target_priced(
        &self,
        actor: &str,
        card: &CardInstance,
        mode: CardInstanceSponsorActionMode,
        action: SponsorOrPromote,
        event: Option<&CardInstance>,
    ) -> EngineResult<bool> {
        let mut trial = self.clone();
        trial.state.acolyte_uses = None;
        trial.instance_mut(&card.id)?.sponsor_action_mode = Some(mode);
        let card = trial.instance(&card.id)?;
        let seat = faction(&trial.state, actor)?;
        let quoted = match action {
            SponsorOrPromote::Sponsor => {
                trial.sponsor_action_cost(actor, card, None)?
            }
            SponsorOrPromote::Promote => {
                Price::Cost(trial.promotion_action_cost(actor, card, None)?)
            }
        };
        let optional = if mode == CardInstanceSponsorActionMode::AffirmAlliance {
            trial.vorlon_dream_potential(seat, card, action)?
        } else {
            0.0
        };
        let Price::Cost(cost) = quoted else {
            return Ok(false);
        };
        // The quoted costs are the state's cards without a mode.
        let card = self.instance(&card.id)?;
        let seat = faction(&self.state, actor)?;
        let source = match event {
            Some(event) => Some(event),
            None => self.hand(actor)?.into_iter().find(|source| {
                self.behavior(source).is_ok_and(|b| {
                    b.and_then(|b| b.event.as_ref().and_then(|e| e.sponsor_action))
                        .is_some_and(|kind| matches_mode(kind, mode))
                })
            }),
        };
        let event_cost = match source {
            Some(source) => self.event_influence_cost(actor, source, None)?,
            None => self.agenda_round_fee(actor)?,
        };
        let net = js::max(0.0, cost - optional);
        let seductive = mode == CardInstanceSponsorActionMode::Seductive;
        let entry = if action == SponsorOrPromote::Promote || seductive {
            net
        } else {
            self.sponsor_payable(seat, self.def(card)?.as_ref(), net)?
        };
        let entry_cost = js::max(self.agenda_round_fee(actor)?, entry);
        let event_budget = self.reaction_card_budget(actor, source)?;
        let entry_budget = if action == SponsorOrPromote::Sponsor {
            self.reaction_card_budget(actor, Some(card))?
        } else {
            0.0
        };
        // A copied event pays its application from the copy, and only the premium and the entry
        // fees from the seat.
        if let Some(source) = source
            && let Some(copy) = source.copied_application.as_ref()
                .filter(|copy| copy.generation == source.entry_generation)
        {
            let event_entry = self.card_entry_application(actor, source, None)?;
            let target_entry = if action == SponsorOrPromote::Sponsor {
                self.card_entry_application(actor, card, card.sponsorship_host_id.as_deref())?
            } else {
                0.0
            };
            let application = js::max(0.0, event_cost - event_entry) + js::max(0.0, entry_cost - target_entry);
            if application > copy.remaining.unwrap_or(copy.amount) as f64 {
                return Ok(false);
            }
            let premium = if copy.premium_paid.unwrap_or(false) {
                0.0
            } else if copy.kind == crate::model::CoincidenceOrPremonition::Coincidence {
                (copy.amount + 3) as f64
            } else {
                0.0
            };
            if copy.funding.as_ref().is_some_and(|funding| premium > funding.remaining.0) {
                return Ok(false);
            }
            let actual_premium = if copy.funding.is_some() { 0.0 } else { premium };
            let hooks = self.final_payment_hooks();
            let reserved = self.context.payment_reservations.as_ref()
                .and_then(|reservations| reservations.get(actor)).copied().unwrap_or(0.0);
            let capacity = self.payment_capacity(seat, &hooks, self.context.character_payment_context.as_ref(), false)?
                - reserved;
            return Ok(capacity >= actual_premium + event_entry + target_entry);
        }
        let mut ordinary_seat = seat.clone();
        ordinary_seat.reaction_budget_quote = None;
        let ordinary = self.payment_spendable(&ordinary_seat)?;
        ordinary_seat.reaction_budget_quote = Some(crate::model::FactionStateReactionBudgetQuote {
            card_id: card.id.clone(),
            amount: JsNumber(js::max(event_budget, entry_budget)),
            active: true,
        });
        let total = self.payment_spendable(&ordinary_seat)?;
        let ordinary_required = (if event_budget != 0.0 { 0.0 } else { event_cost })
            + (if entry_budget != 0.0 { 0.0 } else { entry_cost });
        Ok(ordinary >= ordinary_required && total >= event_cost + entry_cost)
    }

    // ts: Engine.beginSponsorActionEvent
    pub(crate) fn begin_sponsor_action_event(
        &mut self,
        actor: &str,
        card_id: &str,
        action: EventBehaviorSponsorAction,
    ) -> EngineResult<()> {
        let mode = match action {
            EventBehaviorSponsorAction::CrawlingChaos => {
                return self.prompt_chaos_count(actor, card_id);
            }
            EventBehaviorSponsorAction::Hindsight => return self.commit_hindsight(actor, card_id),
            EventBehaviorSponsorAction::AffirmAlliance => {
                CardInstanceSponsorActionMode::AffirmAlliance
            }
            EventBehaviorSponsorAction::Seductive => CardInstanceSponsorActionMode::Seductive,
        };
        let card = self.instance(card_id)?;
        let targets = self.sponsor_action_targets(actor, mode, Some(card))?;
        if targets.is_empty() {
            return rejected("There is no legal character for that action.");
        }
        let generation = card.entry_generation;
        let mut options = Vec::new();
        for target in &targets {
            let verb = match target.action {
                SponsorOrPromote::Sponsor => "Sponsor",
                SponsorOrPromote::Promote => "Promote",
            };
            options.push(json!({
                "id": format!("{}:{}", action_name(target.action), target.id),
                "label": format!("{verb} {}", self.def(self.instance(&target.id)?)?.name),
            }));
        }
        let prompt = if mode == CardInstanceSponsorActionMode::AffirmAlliance {
            "Rotate your ambassador to sponsor or promote a character."
        } else {
            "Sponsor or promote a character of another race without rotating an Inner Circle character."
        };
        let public = format!("{} is choosing a character.", self.name(actor));
        let resume = json!({
            "flow": "sponsor-action-target",
            "instanceId": card_id,
            "sourceGeneration": generation,
            "mode": mode_name(mode),
        });
        self.prompt_list(actor, prompt, &public, options, resume)
    }

    fn prompt_list(
        &mut self,
        actor: &str,
        prompt: &str,
        public: &str,
        options: Vec<Value>,
        resume: Value,
    ) -> EngineResult<()> {
        let partial = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": prompt,
            "publicPrompt": public,
            "options": options,
            "min": 1,
            "max": 1,
        });
        let Value::Object(resume) = resume else {
            return Err(EngineError::Invariant("a resume record"));
        };
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.chaosHolders
    fn chaos_holders(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut holders: Vec<&CardInstance> = controlled(&self.state.instances, actor)
            .filter(|card| self.in_play(card) && card.chaos > 0)
            .collect();
        super::sponsor_acolyte::by_id(&mut holders)?;
        Ok(holders)
    }

    // ts: Engine.promptChaosCount
    fn prompt_chaos_count(&mut self, actor: &str, event_id: &str) -> EngineResult<()> {
        let total: i64 = self.chaos_holders(actor)?.iter().map(|card| card.chaos).sum();
        if total == 0 {
            return self.prompt_chaos_draw(actor, event_id, Vec::new());
        }
        let options: Vec<Value> = (0..=total)
            .map(|count| {
                let label = match count {
                    0 => "Discard no Chaos Tokens".to_owned(),
                    1 => "Discard 1 Chaos Token".to_owned(),
                    _ => format!("Discard {count} Chaos Tokens"),
                };
                json!({ "id": count.to_string(), "label": label })
            })
            .collect();
        let public = format!("{} is discarding Chaos Tokens.", self.name(actor));
        let resume = json!({
            "flow": "chaos-count",
            "instanceId": event_id,
            "sourceGeneration": self.instance(event_id)?.entry_generation,
        });
        self.prompt_list(actor, "Choose how many Chaos Tokens to discard.", &public, options, resume)
    }

    // ts: Engine.promptChaosSources
    fn prompt_chaos_sources(
        &mut self,
        actor: &str,
        event_id: &str,
        remaining: i64,
        mut spent: Vec<IdGenerationAmount>,
    ) -> EngineResult<()> {
        if remaining <= 0 {
            return self.prompt_chaos_draw(actor, event_id, spent);
        }
        let used = |spent: &[IdGenerationAmount], id: &str| -> i64 {
            spent
                .iter()
                .filter(|entry| entry.id == id)
                .map(|entry| entry.amount)
                .sum()
        };
        let sources: Vec<(String, i64, i64)> = self
            .chaos_holders(actor)?
            .into_iter()
            .map(|card| {
                let left = card.chaos - used(&spent, &card.id);
                (card.id.clone(), card.entry_generation, left)
            })
            .filter(|(_, _, left)| *left > 0)
            .collect();
        if let [(id, generation, _)] = sources.as_slice() {
            match spent.iter_mut().find(|entry| entry.id == *id) {
                Some(existing) => existing.amount += remaining,
                None => spent.push(IdGenerationAmount {
                    id: id.clone(),
                    generation: *generation,
                    amount: remaining,
                }),
            }
            return self.prompt_chaos_draw(actor, event_id, spent);
        }
        let mut options = Vec::new();
        for (id, _, left) in &sources {
            let name = self.def(self.instance(id)?)?.name.clone();
            options.push(json!({ "id": id, "label": format!("{name} ({left} remaining)") }));
        }
        let public = format!("{} is choosing a Chaos Token.", self.name(actor));
        let resume = json!({
            "flow": "chaos-source",
            "instanceId": event_id,
            "sourceGeneration": self.instance(event_id)?.entry_generation,
            "remaining": remaining,
            "spent": spent,
        });
        let prompt = format!("Choose a card to lose 1 of the remaining {remaining} Chaos Tokens.");
        self.prompt_list(actor, &prompt, &public, options, resume)
    }

    // ts: Engine.promptChaosDraw
    fn prompt_chaos_draw(
        &mut self,
        actor: &str,
        event_id: &str,
        spent: Vec<IdGenerationAmount>,
    ) -> EngineResult<()> {
        let seat = faction(&self.state, actor)?;
        if self.payment_spendable(seat)? < 3.0 || self.deck(actor).is_empty() {
            return self.commit_chaos(actor, event_id, spent, false);
        }
        let options = vec![
            json!({ "id": "draw", "label": "Apply 3 influence and draw a card" }),
            json!({ "id": "decline", "label": "Do not draw" }),
        ];
        let public = format!("{} may draw a card.", self.name(actor));
        let resume = json!({
            "flow": "chaos-draw",
            "instanceId": event_id,
            "sourceGeneration": self.instance(event_id)?.entry_generation,
            "spent": spent,
        });
        self.prompt_list(actor, "You may apply 3 influence to draw a card.", &public, options, resume)
    }

    // ts: Engine.commitChaos
    pub(super) fn commit_chaos(
        &mut self,
        actor: &str,
        event_id: &str,
        spent: Vec<IdGenerationAmount>,
        draw: bool,
    ) -> EngineResult<()> {
        let event = self.instance(event_id)?;
        if self.zone_seat(event) != actor
            || event.zone != ZoneName::Hand
            || !faction(&self.state, actor)?.drakh
        {
            return rejected("That event changed.");
        }
        let args = vec![json!(actor), json!(event_id), json!(spent), json!(draw)];
        let influence = if draw { 3.0 } else { 0.0 };
        if self.offer_entry_negation(actor, event_id, crate::model::CardPlayWindowEntry::Chaos, args, influence, &[])? {
            return Ok(());
        }
        for entry in &spent {
            let held = self.state.instances.get(&entry.id).is_some_and(|card| {
                card.entry_generation == entry.generation
                    && self.in_play(card)
                    && card.controller_seat == actor
                    && card.chaos >= entry.amount
            });
            if !held {
                return rejected("Those Chaos Tokens changed.");
            }
            self.instance_mut(&entry.id)?.chaos -= entry.amount;
        }
        let count: i64 = spent.iter().map(|entry| entry.amount).sum();
        let grant_id = format!("sponsor-grant-{}", self.state.next_serial);
        self.state.next_serial += 1;
        if count > 0 {
            self.add_sponsor_grant(actor, &grant_id, "next-discount", count * 2)?;
        }
        let (mut ordinary, mut temporary) = (0, 0);
        let mut drawn = None;
        if draw {
            let deck = self.deck(actor);
            let Some(top) = deck.first() else {
                return rejected("There is no card to draw.");
            };
            let top = top.clone();
            let seat = faction(&self.state, actor)?;
            let (applied, held) = (seat.applied_influence, seat.temporary_influence);
            if let Some(error) = self.pay_influence(actor, 3.0)? {
                return rejected(error);
            }
            let seat = faction(&self.state, actor)?;
            ordinary = seat.applied_influence - applied;
            temporary = held - seat.temporary_influence;
            self.draw_one(
                actor,
                &deck,
                DrawKind {
                    kind: DrawRecordKind::CardEffect,
                    influence_paid: None,
                },
            )?;
            // TypeScript holds the card itself, so the key is the one it has after the draw.
            let top = self.instance(&top)?;
            drawn = Some(json!({
                "id": top.id,
                "key": top.secret_key,
                "generation": top.entry_generation,
            }));
        }
        let start = self.state.operations.len();
        let mut receipt = json!({
            "mode": "crawling-chaos",
            "ordinaryApplied": ordinary,
            "temporaryApplied": temporary,
            "chaos": spent,
        });
        if let Some(receipt) = receipt.as_object_mut() {
            if let Some(drawn) = drawn {
                receipt.insert("drawn".to_owned(), drawn);
            }
            if count > 0 {
                receipt.insert("grantId".to_owned(), Value::from(grant_id));
            }
        }
        self.record_sponsor_action(json!({
            "kind": "sponsorAction",
            "seatId": actor,
            "amount": count * 2,
            "ordinaryApplied": ordinary,
            "temporaryApplied": temporary,
            "sponsorActionReceipt": receipt,
        }))?;
        self.finish_sponsor_action_commit(actor, event_id, if draw { 3 } else { 0 }, start)
    }

    // ts: Engine.commitHindsight
    pub(super) fn commit_hindsight(&mut self, actor: &str, event_id: &str) -> EngineResult<()> {
        let event = self.instance(event_id)?;
        if self.zone_seat(event) != actor || event.zone != ZoneName::Hand {
            return rejected("That event changed.");
        }
        let args = vec![json!(actor), json!(event_id)];
        if self.offer_entry_negation(actor, event_id, crate::model::CardPlayWindowEntry::Hindsight, args, 0.0, &[])? {
            return Ok(());
        }
        let turn = self.state.turn;
        let mut readied = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if card.zone != ZoneName::InnerCircle
                || self.host_readying_blocked(card)?
                || !card.rotated
                || !card.rotation_purpose.as_ref().is_some_and(|purpose| {
                    purpose.turn == turn
                        && matches!(
                            super::sponsor_costs::js_name(&purpose.action).as_deref(),
                            Some("sponsor" | "promote")
                        )
                })
            {
                continue;
            }
            readied.push((
                card.id.clone(),
                card.entry_generation,
                card.rotation_sequence.unwrap_or(0),
            ));
        }
        for (id, _, _) in &readied {
            self.instance_mut(id)?.rotated = false;
        }
        let grant_id = format!("sponsor-grant-{}", self.state.next_serial);
        self.state.next_serial += 1;
        self.add_sponsor_grant(actor, &grant_id, "supporting-sponsors", 0)?;
        let start = self.state.operations.len();
        let amount = readied.len();
        let readied: Vec<Value> = readied
            .into_iter()
            .map(|(id, generation, sequence)| {
                json!({ "id": id, "generation": generation, "sequence": sequence })
            })
            .collect();
        self.record_sponsor_action(json!({
            "kind": "sponsorAction",
            "seatId": actor,
            "amount": amount,
            "sponsorActionReceipt": {
                "mode": "hindsight",
                "readied": readied,
                "grantId": grant_id,
            },
        }))?;
        self.finish_sponsor_action_commit(actor, event_id, 0, start)
    }

    fn add_sponsor_grant(
        &mut self,
        actor: &str,
        id: &str,
        kind: &str,
        amount: i64,
    ) -> EngineResult<()> {
        let grant = literal(json!({
            "id": id,
            "kind": kind,
            "amount": amount,
            "turn": self.state.turn,
        }))?;
        self.faction_mut(actor)?
            .sponsor_action_grants
            .get_or_insert_default()
            .push(grant);
        Ok(())
    }

    /// `recordBenefit` inside `recordingEventEffects`.
    fn record_sponsor_action(&mut self, partial: Value) -> EngineResult<()> {
        let previous = std::mem::replace(&mut self.context.recording_event_effects, true);
        let recorded = self.record_benefit(partial);
        self.context.recording_event_effects = previous;
        recorded
    }

    /// The discard, event play record and log that end a sponsorship action event.
    fn record_sponsor_event_play(
        &mut self,
        actor: &str,
        event_id: &str,
        influence_paid: i64,
        start: usize,
    ) -> EngineResult<()> {
        self.move_zone(event_id, ZoneName::Discard)?;
        self.instance_mut(event_id)?.face_down = false;
        let operation_ids: Vec<&str> = self
            .state
            .operations
            .iter()
            .skip(start)
            .map(|op| op.id.as_str())
            .collect();
        let card = self.instance(event_id)?;
        let definition = self.def(card)?.name.clone();
        let play = literal(json!({
            "id": format!("event-play-{}", self.state.next_serial),
            "sourceInstanceId": event_id,
            "definitionId": card.definition_id,
            "playerSeat": actor,
            "sequence": self.state.sequence,
            "turn": self.state.turn,
            "influencePaid": influence_paid,
            "marksRequired": 0,
            "operationIds": operation_ids,
            "reversed": false,
        }))?;
        self.state.next_serial += 1;
        self.state.event_plays.push(play);
        let summary = format!("{} plays {definition}.", self.name(actor));
        self.log("public", &summary, None)?;
        self.note_chance(actor, true)
    }

    fn finish_sponsor_action_commit(
        &mut self,
        actor: &str,
        event_id: &str,
        influence_paid: i64,
        start: usize,
    ) -> EngineResult<()> {
        self.record_sponsor_event_play(actor, event_id, influence_paid, start)?;
        self.defer(actor, true, crate::model::PremonitionReplaysResumeStackType::AfterAction)
    }

    // ts: Engine.paySponsorActionEvent
    pub(crate) fn pay_sponsor_action_event(
        &mut self,
        actor: &str,
        card_id: &str,
    ) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        let Some(event_id) = card
            .sponsor_action_event_id
            .clone()
            .filter(|id| self.state.instances.get(id).is_some())
        else {
            return Ok(());
        };
        if card.sponsor_action_event_influence_paid.is_some() {
            return Ok(());
        }
        let amount = self.event_influence_cost(actor, self.instance(&event_id)?, None)?;
        // The event pays as itself: `reactionCardPayment` of an event card.
        if let Some(error) = self.reaction_card_payment(actor, &event_id, amount)? {
            return rejected(error);
        }
        self.instance_mut(card_id)?.sponsor_action_event_influence_paid = Some(JsNumber(amount));
        Ok(())
    }

    // ts: Engine.rotateAmbassadorForAction
    pub(crate) fn rotate_ambassador_for_action(
        &mut self,
        actor: &str,
        action: SponsorOrPromote,
    ) -> EngineResult<Value> {
        let seat = faction(&self.state, actor)?;
        let key = action_name(action);
        let ambassador = match self.ambassador_card(seat) {
            Some(card)
                if self.in_play(card)
                    && !card.rotated
                    && !card.neutralized
                    && card.neutralized_at_turn != Some(self.state.turn)
                    && !self.action_banned(card, key)? =>
            {
                card
            }
            _ => return rejected("Your ambassador must be ready to rotate."),
        };
        let (id, generation, controller) = (
            ambassador.id.clone(),
            ambassador.entry_generation,
            ambassador.controller_seat.clone(),
        );
        self.begin_card_action(&id, key)?;
        // ts: Engine.rotateForSponsorship
        let sequence = if self
            .agenda_round_sources(
                crate::model::AgendaBehaviorAgendaRoundPolicy::Mobilization,
                Some(&controller),
            )?
            .is_empty()
        {
            guard(
                !self.foreign_character_frames().is_empty(),
                "rotateForSponsorship: a foreign action",
            )?;
            self.rotate_for_cost(&id, &controller)?;
            let turn = self.state.turn;
            self.instance_mut(&id)?.rotation_purpose =
                Some(literal(json!({ "turn": turn, "action": key }))?);
            self.instance(&id)?.rotation_sequence
        } else {
            self.instance(&id)?.rotation_sequence
        };
        Ok(json!({ "id": id, "generation": generation, "sequence": sequence.unwrap_or(0) }))
    }

    // ts: Engine.completeSponsorActionEvent
    pub(crate) fn complete_sponsor_action_event(
        &mut self,
        actor: &str,
        card_id: &str,
        receipt: SponsorReceipt,
    ) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        let mode = card.sponsor_action_mode;
        let event_id = card.sponsor_action_event_id.clone();
        let event = event_id.as_deref().and_then(|id| self.state.instances.get(id));
        let (Some(event), Some(mode)) = (event, mode) else {
            return rejected("That event changed.");
        };
        if mode == CardInstanceSponsorActionMode::LeadersBurn
            || self.zone_seat(event) != actor
            || event.zone != ZoneName::Hand
        {
            return rejected("That event changed.");
        }
        let event_id = event.id.clone();
        let purse = self.incoming_entry_purse(card);
        let card = self.instance_mut(card_id)?;
        let paid = card
            .sponsor_action_event_influence_paid
            .take()
            .map_or(0.0, |paid| paid.0);
        card.sponsor_action_mode = None;
        card.sponsor_action_event_id = None;
        let start = self.state.operations.len();
        let mut record = json!({
            "kind": "sponsorAction",
            "seatId": actor,
            "amount": receipt.ordinary_applied,
            "ordinaryApplied": receipt.ordinary_applied,
            "temporaryApplied": receipt.temporary_applied,
            "sponsorActionReceipt": {
                "mode": mode_name(mode),
                "characterId": card_id,
                "characterGeneration": receipt.character_generation,
                "fromZone": receipt.from_zone,
                "toZone": receipt.to_zone,
                "ordinaryApplied": receipt.ordinary_applied,
                "temporaryApplied": receipt.temporary_applied,
                "rotations": receipt.rotations,
                "discards": receipt.discards,
            },
        });
        if let (Some(purse), Some(fields)) = (purse, record.as_object_mut()) {
            fields.insert("reactionPurse".to_owned(), serde_json::to_value(purse).map_err(|error| {
                EngineError::Unrepresentable(format!("a sponsorship action reaction purse: {error}"))
            })?);
        }
        self.record_sponsor_action(record)?;
        self.record_sponsor_event_play(actor, &event_id, whole(paid)?, start)
    }

    // ts: Engine.resolveOptionNative, the `sponsor-action-target` and `chaos-*` flows
    pub(crate) fn finish_sponsor_event_choice(
        &mut self,
        actor: &str,
        resume: &Map<String, Value>,
        option: &str,
    ) -> EngineResult<()> {
        let flow = resume.get("flow").and_then(Value::as_str);
        let instance_id = resume
            .get("instanceId")
            .and_then(Value::as_str)
            .ok_or(EngineError::Unsupported("a sponsorship event: a resume field"))?;
        let event = self.must_control_hand(actor, instance_id)?;
        if resume.get("sourceGeneration").and_then(Value::as_i64) != Some(event.entry_generation) {
            return rejected("That event changed.");
        }
        let event_id = event.id.clone();
        let spent = || -> EngineResult<Vec<IdGenerationAmount>> {
            match resume.get("spent") {
                None | Some(Value::Null) => Ok(Vec::new()),
                Some(value) => literal(value.clone()),
            }
        };
        match flow {
            Some("sponsor-action-target") => {
                let mut parts = option.split(':');
                let action = parts.next().unwrap_or_default();
                let character = parts.next().unwrap_or_default();
                let mode = if resume.get("mode").and_then(Value::as_str) == Some("seductive") {
                    CardInstanceSponsorActionMode::Seductive
                } else {
                    CardInstanceSponsorActionMode::AffirmAlliance
                };
                let target = self
                    .sponsor_action_targets(actor, mode, Some(self.instance(&event_id)?))?
                    .into_iter()
                    .find(|target| {
                        action_name(target.action) == action && target.id == character
                    });
                let Some(target) = target else {
                    return rejected("That character is no longer legal.");
                };
                self.resume_sponsor_target(actor, &event_id, &target, mode)
            }
            Some("chaos-count") => {
                // `Number(option)`; the options are decimal integers.
                let total: i64 = self.chaos_holders(actor)?.iter().map(|card| card.chaos).sum();
                match option.parse::<i64>() {
                    Ok(count) if (0..=total).contains(&count) => {
                        self.prompt_chaos_sources(actor, &event_id, count, Vec::new())
                    }
                    _ => rejected("Choose a legal number of Chaos Tokens."),
                }
            }
            Some("chaos-source") => {
                let mut next = spent()?;
                let used: i64 = next
                    .iter()
                    .filter(|entry| entry.id == option)
                    .map(|entry| entry.amount)
                    .sum();
                let source = match self.state.instances.get(option) {
                    Some(card)
                        if self.in_play(card)
                            && card.controller_seat == actor
                            && card.chaos - used >= 1 =>
                    {
                        (card.id.clone(), card.entry_generation)
                    }
                    _ => return rejected("That Chaos Token changed."),
                };
                match next.iter_mut().find(|entry| entry.id == source.0) {
                    Some(existing) => existing.amount += 1,
                    None => next.push(IdGenerationAmount {
                        id: source.0,
                        generation: source.1,
                        amount: 1,
                    }),
                }
                let remaining = resume
                    .get("remaining")
                    .and_then(Value::as_i64)
                    .ok_or(EngineError::Unsupported("chaos-source: the remaining count"))?;
                self.prompt_chaos_sources(actor, &event_id, remaining - 1, next)
            }
            _ => {
                if option != "draw" && option != "decline" {
                    return rejected("Choose whether to draw.");
                }
                self.commit_chaos(actor, &event_id, spent()?, option == "draw")
            }
        }
    }

    /// The `sponsorEventAnswer` probe: a hand card made the event and played on a readied copy,
    /// its prompts answered at `pick`, then the reversal preview and the reversal of the play by
    /// another seat.
    pub(crate) fn probe_sponsor_event(
        &mut self,
        actor: &str,
        instance_id: &str,
        definition: &str,
        reversal: &str,
        pick: usize,
        steps: usize,
    ) -> EngineResult<Vec<Value>> {
        self.state.pending = None;
        self.probe_ready_board();
        self.faction_mut(actor)?.drakh = true;
        // Not `controlled`: the TypeScript probe keeps uncontrolled globals.
        let held: Vec<String> = self
            .state
            .instances
            .values()
            .filter(|card| card.controller_seat == actor)
            .filter(|card| matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle))
            .take(2)
            .map(|card| card.id.clone())
            .collect();
        let turn = self.state.turn;
        for (index, id) in held.iter().enumerate() {
            let card = self.instance_mut(id)?;
            card.chaos = 2;
            if index == 0 {
                card.rotated = true;
                card.rotation_purpose = Some(literal(json!({ "turn": turn, "action": "sponsor" }))?);
            }
        }
        self.instance_mut(instance_id)?.definition_id = definition.to_owned();
        let before = self.state.event_plays.len();
        self.begin_play(actor, instance_id)?;
        let mut answered = Vec::new();
        for _ in 0..steps {
            let Some(pending) = self.state.pending.as_ref() else {
                break;
            };
            let Some(flow) = pending.flow().filter(|flow| {
                matches!(
                    *flow,
                    "sponsor-action-target"
                        | "chaos-count"
                        | "chaos-source"
                        | "chaos-draw"
                        | "acolyte-use"
                        | "acolyte-discard"
                )
            }) else {
                break;
            };
            let flow = flow.to_owned();
            if pending.options.is_empty() {
                break;
            }
            let option = pending
                .options
                .get(pick % pending.options.len())
                .ok_or(EngineError::Invariant("a probed event: an option"))?;
            let chooser = pending.chooser_seat.clone();
            let mut args = crate::model::JsRecord::new();
            args.insert(
                "decisionId".to_owned(),
                Value::from(pending.decision_id.as_str()),
            )?;
            args.insert("optionIds".to_owned(), json!([option.id]))?;
            if let Some(error) = self.submit_choice(&chooser, &args)? {
                answered.push(Value::from(error.message));
                break;
            }
            answered.push(Value::from(flow));
        }
        if let Some(flow) = self.state.pending.as_ref().and_then(|p| p.flow()) {
            answered.push(Value::from(format!("open:{flow}")));
        }
        let Some(play) = self.state.event_plays.get(before) else {
            return Ok(answered);
        };
        let (play_id, source) = (play.id.clone(), play.source_instance_id.clone());
        let Some(reverser) = self
            .state
            .factions
            .iter()
            .map(|seat| seat.seat_id.clone())
            .find(|seat| seat != actor)
        else {
            return Ok(answered);
        };
        let held = self.hand(&reverser)?.first().map(|card| card.id.clone());
        if let Some(held) = held {
            self.instance_mut(&held)?.definition_id = reversal.to_owned();
            answered.push(json!(self.reversal_previews(&reverser, self.instance(&held)?)?));
        }
        let source = source.ok_or(EngineError::Invariant("a probed event: its source"))?;
        self.reverse_event_play(&reverser, Some(&play_id), Some(&source))?;
        Ok(answered)
    }

    // ts: Engine.resumeSponsorTarget
    pub(super) fn resume_sponsor_target(
        &mut self,
        actor: &str,
        event_id: &str,
        target: &SponsorTarget,
        mode: CardInstanceSponsorActionMode,
    ) -> EngineResult<()> {
        let mode_name = if mode == CardInstanceSponsorActionMode::Seductive { "seductive" } else { "affirm-alliance" };
        let args = vec![json!(actor), json!(event_id), json!(target.id), json!(action_name(target.action)), json!(mode_name)];
        let influence = self.event_influence_cost(actor, self.instance(event_id)?, None)?;
        if self.offer_entry_negation(actor, event_id, crate::model::CardPlayWindowEntry::SponsorTarget, args, influence, &[])? {
            return Ok(());
        }
        let card = self.instance_mut(&target.id)?;
        card.sponsor_action_mode = Some(mode);
        card.sponsor_action_event_id = Some(event_id.to_owned());
        self.state.acolyte_uses = Some(Vec::new());
        match target.action {
            SponsorOrPromote::Sponsor => {
                self.finish_sponsor_phased(actor, &target.id, "faction", actor, true)
            }
            SponsorOrPromote::Promote => self.finish_promote(actor, &target.id, "faction"),
        }
    }
}

fn matches_mode(kind: EventBehaviorSponsorAction, mode: CardInstanceSponsorActionMode) -> bool {
    matches!(
        (kind, mode),
        (
            EventBehaviorSponsorAction::AffirmAlliance,
            CardInstanceSponsorActionMode::AffirmAlliance
        ) | (
            EventBehaviorSponsorAction::Seductive,
            CardInstanceSponsorActionMode::Seductive
        )
    )
}
