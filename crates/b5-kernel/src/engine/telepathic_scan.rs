//! Telepathic Scan: inspect a privately sampled hand, then discard a single shown card.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{action_active, active_factions, faction, literal, safe_integer},
    random::random_shuffle,
};
use crate::model::{
    AbilityName, CardInstance, CardType, CommitmentRole, DeckOrHand, IdGenerationKey, PendingChoice, PhaseName, ZoneName,
};
use serde::Deserialize;
use serde_json::{Map, Value, json};

const REWARD_KIND: &str = "first-psi-hand-discard";
const PRECISION_REWARD: &str = "margin-hand-discard";
const UNDERUTILIZED_REWARD: &str = "matching-inplay-hand-discard";
const DECK_REWARD: &str = "supporter-deck-discard";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScanDiscard {
    kind: String,
    conflict_id: String,
    seat_id: String,
    source_id: String,
    zone: ZoneName,
    entries: Vec<IdGenerationKey>,
    remaining: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RetainedDeckTop {
    id: String,
    generation: i64,
    key: String,
    seat_id: String,
}

fn entry_refs(entries: &[IdGenerationKey]) -> Vec<Value> {
    entries
        .iter()
        .map(|entry| json!({"id":entry.id,"key":entry.key,"generation":entry.generation}))
        .collect()
}

fn inspection_page(option: &str) -> EngineResult<usize> {
    option.strip_prefix("page:")
        .ok_or_else(|| EngineError::Rejected("Finish reviewing the hand.".to_owned()))?
        .parse()
        .map_err(|_| EngineError::Rejected("Choose a hand page.".to_owned()))
}

fn is_card_type(kind: CardType, name: &str) -> EngineResult<bool> {
    let value = serde_json::to_value(kind)
        .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
    Ok(value.as_str() == Some(name))
}

fn object(value: Value) -> EngineResult<Map<String, Value>> {
    match value {
        Value::Object(fields) => Ok(fields),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => Err(EngineError::Invariant("Telepathic Scan resume should be an object")),
    }
}

impl Engine {
    // ts: Engine.beginFollowInspection and Engine.startFollowReview, first-psi-hand-discard
    pub(super) fn begin_telepathic_scan(&mut self, id: &str) -> EngineResult<()> {
        self.conflict_mut(id)?.inspection_reward_done = Some(true);
        let conflict = self.conflict(id)?;
        let Some(seat) = conflict.target_faction_seat.clone().filter(|seat| !seat.is_empty()) else {
            return Ok(());
        };
        let Some(first) = conflict.first_rotated_supporter.as_ref() else {
            return Ok(());
        };
        let psi = match self.state.instances.get(&first.id) {
            Some(card) if card.entry_generation == first.generation && self.in_play(card) => {
                safe_integer(self.resting_ability(card, AbilityName::Psi)?, "Telepathic Scan base Psi")?
            }
            _ => first.base_psi,
        };
        let source = conflict.card_instance_id.clone().or_else(|| conflict.inspection_source_id.clone());
        let actor = conflict.initiator_seat.clone();
        let first = self.conflict_mut(id)?.first_rotated_supporter.as_mut()
            .ok_or(EngineError::Invariant("Telepathic Scan lost its first supporter"))?;
        first.base_psi = psi;
        if psi <= 0 {
            return Ok(());
        }

        let hand: Vec<_> = self.hand(&seat)?.into_iter().map(|card| card.id.clone()).collect();
        let amount = usize::try_from(psi).map_err(|_| EngineError::Unsupported("Telepathic Scan: a prefix length"))?;
        let picked = random_shuffle(&mut self.state, hand, &format!("scan:{id}"))?;
        let mut entries = Vec::new();
        let mut titles = Vec::new();
        for card_id in picked.into_iter().take(amount) {
            let card = self.instance(&card_id)?;
            titles.push(self.def(card)?.name.clone());
            entries.push(IdGenerationKey {
                id: card_id,
                key: card.secret_key.clone(),
                generation: card.entry_generation,
            });
        }
        if entries.is_empty() {
            return Ok(());
        }
        let source = source.ok_or(EngineError::Unsupported("Telepathic Scan: no inspection source"))?;
        let titles = titles.join(", ");
        self.log("chooser", &format!("You show {}: {titles}.", self.name(&actor)), Some(&seat))?;
        if let Some(play) = self
            .state
            .event_plays
            .iter_mut()
            .rev()
            .find(|play| play.source_instance_id.as_deref() == Some(source.as_str()))
        {
            play.irreversible_reason = Some("Private information cannot be unrevealed (REV03).".to_owned());
        }
        self.log("chooser", &format!("Shown cards: {titles}."), Some(&actor))?;
        let next = json!({
            "kind":"follow-reward","rewardKind":REWARD_KIND,"conflictId":id,"seatId":seat,
            "sourceId":source,"zone":"hand","entries":entry_refs(&entries),"remaining":1
        });
        self.prompt_inspection_review(&actor, &source, &entries, 0, DeckOrHand::Hand, Some(next))
    }

    // ts: Engine.beginCardInspection, the two compulsory printed event reviews.
    pub(super) fn begin_event_inspection(
        &mut self,
        actor: &str,
        source: &str,
        target_seat: &str,
        zone: DeckOrHand,
    ) -> EngineResult<()> {
        let inspected = match zone {
            DeckOrHand::Hand => self.hand(target_seat)?.into_iter().filter(|card| card.id != source).collect(),
            DeckOrHand::Deck => self.state.deck_order.get(actor).into_iter().flatten()
                .filter_map(|id| self.state.instances.get(id))
                .filter(|card| card.zone == ZoneName::Deck && card.owner_seat == actor)
                .take(10)
                .collect::<Vec<_>>(),
        };
        let mut cards = Vec::new();
        let mut names = Vec::new();
        for card in inspected {
            cards.push(IdGenerationKey {
                id: card.id.clone(),
                key: card.secret_key.clone(),
                generation: card.entry_generation,
            });
            names.push(self.def(card)?.name.clone());
        }
        self.begin_inspection_review(actor, source, &cards, &names, zone)
    }

    pub(super) fn begin_abbut_deck_review(
        &mut self, actor: &str, source: &str, deck_seat: &str,
    ) -> EngineResult<()> {
        let deck = self.state.deck_order.get(deck_seat).into_iter().flatten()
            .filter_map(|id| self.state.instances.get(id))
            .filter(|card| card.zone == ZoneName::Deck && card.owner_seat == deck_seat)
            .collect::<Vec<_>>();
        let mut entries = Vec::new();
        let mut names = Vec::new();
        for card in deck.iter().skip(deck.len().saturating_sub(10)) {
            entries.push(IdGenerationKey { id: card.id.clone(), key: card.secret_key.clone(),
                generation: card.entry_generation });
            names.push(self.def(card)?.name.clone());
        }
        self.begin_inspection_review(actor, source, &entries, &names, DeckOrHand::Deck)
    }

    // ts: Engine.beginTypedHandDiscard
    pub(super) fn prompt_typed_hand_discard(
        &mut self, actor: &str, source: &str, target: &str, card_type: &str, remaining: i64,
    ) -> EngineResult<()> {
        if remaining <= 0 {
            return Ok(());
        }
        let mut options = Vec::new();
        let mut entries = Vec::new();
        let mut names = Vec::new();
        for card in self.hand(target)?.into_iter().filter(|card| card.id != source) {
            let definition = self.def(card)?;
            if is_card_type(definition.primary_type, card_type)? {
                options.push(json!({"id":card.id,"label":definition.name}));
            }
            entries.push(IdGenerationKey { id: card.id.clone(), key: card.secret_key.clone(),
                generation: card.entry_generation });
            names.push(definition.name.clone());
        }
        if !options.is_empty() {
            let choice = self.choice(json!({
                "chooserSeat":target,"kind":"hand-discard","optional":false,"visibility":"chooser",
                "prompt":format!("Choose a {card_type} to discard ({remaining} remaining)."),
                "publicPrompt":format!("{} is choosing cards to discard.", self.name(target)),
                "options":options,"min":1,"max":1
            }),object(json!({"flow":"typed-hand-discard","sourceId":source,"effectActor":actor,
                "cardType":card_type,"remaining":remaining}))?)?;
            self.prompt(choice);
            return Ok(());
        }
        if entries.is_empty() || actor == target {
            return Ok(());
        }
        if let Some(play) = self.state.event_plays.iter_mut().rev()
            .find(|play| play.source_instance_id.as_deref() == Some(source))
        {
            play.irreversible_reason = Some("Private hand information cannot be unrevealed (REV03).".to_owned());
        }
        self.log("chooser", &format!("{} shows: {}.", self.name(target), names.join(", ")), Some(actor))?;
        self.prompt_inspection_review(actor, source, &entries, 0, DeckOrHand::Hand, None)
    }

    pub(super) fn finish_typed_hand_discard(
        &mut self, actor: &str, selected: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let source = resume.get("sourceId").and_then(Value::as_str)
            .ok_or(EngineError::Invariant("a typed discard source is missing"))?;
        let owner = resume.get("effectActor").and_then(Value::as_str)
            .ok_or(EngineError::Invariant("a typed discard effect actor is missing"))?;
        let card_type = resume.get("cardType").and_then(Value::as_str)
            .ok_or(EngineError::Invariant("a typed discard card type is missing"))?;
        let rejected = || EngineError::Rejected("Choose a matching card from your hand.".to_owned());
        let card = self.state.instances.get(selected).filter(|card|
            selected != source && card.zone == ZoneName::Hand && self.zone_seat(card) == actor
        ).ok_or_else(rejected)?;
        let definition = self.def(card)?.into_owned();
        if !is_card_type(definition.primary_type, card_type)? {
            return Err(rejected());
        }
        let play = self.state.event_plays.iter().rposition(|play|
            play.source_instance_id.as_deref() == Some(source) && !play.reversed && play.player_seat == owner
        ).ok_or_else(|| EngineError::Rejected("That event play is unavailable.".to_owned()))?;
        let remaining = resume.get("remaining").and_then(Value::as_i64)
            .filter(|remaining| *remaining > 0).ok_or(EngineError::Invariant("a typed discard amount is missing"))?;
        self.move_zone(selected, ZoneName::Discard)?;
        let card = self.instance_mut(selected)?;
        card.face_down = false;
        card.controller_seat = card.owner_seat.clone();
        let generation = card.entry_generation;
        let before = self.state.operations.len();
        let prior = std::mem::replace(&mut self.context.recording_event_effects, true);
        let receipt = self.record_benefit(json!({
            "kind":"handDiscard","seatId":actor,"targetInstanceId":selected,
            "targetEntryGeneration":generation,"amount":1,"sourceInstanceId":source
        }));
        self.context.recording_event_effects = prior;
        receipt?;
        let ids: Vec<_> = self.state.operations.iter().skip(before).map(|op| op.id.clone()).collect();
        self.state.event_plays.get_mut(play).ok_or(EngineError::Invariant("a typed discard event play is missing"))?
            .operation_ids.extend(ids);
        self.log("public", &format!("{} discards {}.", self.name(actor), definition.name), None)?;
        self.prompt_typed_hand_discard(owner, source, actor, card_type, remaining - 1)
    }

    // ts: Engine.beginFollowInspection and Engine.startFollowReview: Underutilized Resources looks
    // at the hand, Visions in Time at the top of the deck
    pub(super) fn begin_follow_review(&mut self, id: &str, zone: DeckOrHand) -> EngineResult<()> {
        self.conflict_mut(id)?.inspection_reward_done = Some(true);
        let conflict = self.conflict(id)?;
        let Some(seat) = conflict.target_faction_seat.clone().filter(|seat| !seat.is_empty()) else {
            return Ok(());
        };
        let actor = conflict.initiator_seat.clone();
        let source = conflict.card_instance_id.clone().or_else(|| conflict.inspection_source_id.clone());
        if let Some(first) = conflict.first_rotated_supporter.as_ref()
            && let Some(card) = self.state.instances.get(&first.id)
            && card.entry_generation == first.generation && self.in_play(card)
        {
            let psi = safe_integer(self.resting_ability(card, AbilityName::Psi)?, "inspection first supporter Psi")?;
            self.conflict_mut(id)?.first_rotated_supporter.as_mut()
                .ok_or(EngineError::Invariant("inspection lost its first supporter"))?.base_psi = psi;
        }
        let (reward, cards) = match zone {
            DeckOrHand::Hand => {
                (UNDERUTILIZED_REWARD, self.hand(&seat)?.into_iter().map(|card| card.id.clone()).collect())
            }
            DeckOrHand::Deck => (DECK_REWARD, self.deck(&seat).into_iter().take(10).collect::<Vec<_>>()),
        };
        let mut supporters = std::collections::BTreeSet::new();
        if zone == DeckOrHand::Deck {
            let conflict = self.conflict(id)?;
            for entry in &conflict.commitments {
                if entry.role == CommitmentRole::Support
                    && action_active(&self.state, entry.card_action_id.as_deref())
                    && let Some(card) = self.state.instances.get(&entry.instance_id)
                    && entry.entry_generation.is_none_or(|generation| generation == card.entry_generation)
                    && self.highest_trait_participant(card, conflict)?
                {
                    supporters.insert(entry.instance_id.clone());
                }
            }
        }
        let mut entries = Vec::new();
        let mut names = Vec::new();
        for card_id in &cards {
            let card = self.instance(card_id)?;
            names.push(self.def(card)?.name.clone());
            entries.push(IdGenerationKey {
                id: card.id.clone(),
                key: card.secret_key.clone(),
                generation: card.entry_generation,
            });
        }
        if entries.is_empty() {
            return Ok(());
        }
        let source = source.ok_or(EngineError::Unsupported("startFollowReview: missing inspection source"))?;
        if let Some(play) = self.state.event_plays.iter_mut().rev()
            .find(|play| play.source_instance_id.as_deref() == Some(source.as_str()))
        {
            play.irreversible_reason = Some("Private information cannot be unrevealed (REV03).".to_owned());
        }
        self.log("chooser", &format!("Shown cards: {}.", names.join(", ")), Some(&actor))?;
        let next = json!({
            "kind":"follow-reward","rewardKind":reward,"conflictId":id,"seatId":seat,
            "sourceId":source,"zone":zone,"entries":entry_refs(&entries),"remaining":supporters.len()
        });
        self.prompt_inspection_review(&actor, &source, &entries, 0, zone, Some(next))
    }

    fn finish_underutilized_review(&mut self, review: &ScanDiscard) -> EngineResult<()> {
        let mut identities = std::collections::BTreeSet::new();
        for card in self.state.instances.values() {
            if self.in_play(card) && !card.face_down && card.controller_seat == review.seat_id {
                identities.insert(self.def(card)?.identity_key.clone());
            }
        }
        let mut discards = Vec::new();
        for card in self.hand(&review.seat_id)? {
            if identities.contains(&self.def(card)?.identity_key) {
                discards.push(card.id.clone());
            }
        }
        self.with_discard_batch(|engine| {
            for id in discards {
                engine.remove_instance(&id, ZoneName::Discard)?;
                engine.instance_mut(&id)?.face_down = false;
                let generation = engine.instance(&id)?.entry_generation;
                engine.with_conflict_benefit(&review.conflict_id, |engine| {
                    engine.record_benefit(json!({
                        "kind":"handDiscard","seatId":review.seat_id,"amount":1,"targetInstanceId":id,
                        "targetEntryGeneration":generation,"sourceInstanceId":review.source_id,
                    }))
                })?;
            }
            Ok(())
        })?;
        self.finish_telepathic_inspection(&review.conflict_id)
    }

    pub(super) fn begin_centauri_hand_top(
        &mut self, actor: &str, source: &str, seat: &str,
    ) -> EngineResult<()> {
        if !active_factions(&self.state).any(|faction| faction.seat_id == seat) {
            return Err(EngineError::Rejected("Choose an active faction.".to_owned()));
        }
        let hand: Vec<_> = self.hand(seat)?.into_iter().map(|card| card.id.clone()).collect();
        let shuffled = random_shuffle(&mut self.state, hand, &format!("inspect-hand:{source}"))?;
        let mut entries = Vec::new();
        let mut names = Vec::new();
        for id in shuffled.into_iter().take(3) {
            let card = self.instance(&id)?;
            names.push(self.def(card)?.name.clone());
            entries.push(IdGenerationKey { id, key: card.secret_key.clone(), generation: card.entry_generation });
        }
        if entries.is_empty() {
            return Ok(());
        }
        self.log("chooser", &format!("Shown cards: {}.", names.join(", ")), Some(actor))?;
        let next = json!({"kind":"hand-top","deckSeat":seat,"entries":entry_refs(&entries)});
        self.prompt_inspection_review(actor, source, &entries, 0, DeckOrHand::Hand, Some(next))
    }

    fn prompt_centauri_hand_top(
        &mut self, actor: &str, source: &str, seat: &str, entries: &[IdGenerationKey],
    ) -> EngineResult<()> {
        self.prompt_inspected_hand_top(actor, source, seat, entries, false)
    }

    // ts: Engine.promptInspectedHandTop
    fn prompt_inspected_hand_top(
        &mut self, actor: &str, source: &str, seat: &str, entries: &[IdGenerationKey], paid_event_only: bool,
    ) -> EngineResult<()> {
        let mut live = Vec::new();
        let mut options = vec![json!({"id":"decline","label":"Leave all cards in hand"})];
        let spendable = self.payment_spendable(faction(&self.state, actor)?)? >= 1.0;
        for entry in entries.iter().filter(|entry| self.scan_entry_live(seat, entry)) {
            let card = self.instance(&entry.id)?;
            if paid_event_only && (!spendable || !self.truth_event_allowed(card)?) {
                continue;
            }
            live.push(entry.clone());
            options.push(json!({"id":entry.id,"label":self.def(card)?.name}));
        }
        let prompt = if paid_event_only {
            "You may apply 1 influence to put one eligible inspected Event on top of its owner’s deck."
        } else {
            "You may put one inspected card on top of its owner’s deck."
        };
        let choice = self.choice(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"chooser",
            "prompt":prompt,
            "publicPrompt":format!("{} is finishing a hand inspection.",self.name(actor)),
            "options":options,"min":1,"max":1,
        }),object(json!({
            "flow":"inspection-hand-top","sourceId":source,"deckSeat":seat,"entries":entry_refs(&live),"paidEventOnly":paid_event_only,
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.truthEventAllowed
    fn truth_event_allowed(&self, card: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(card)?;
        let text = definition.effective_text_by_ruleset.get(&self.state.manifest.ruleset_id)
            .map_or("", String::as_str);
        Ok(definition.primary_type == CardType::Event && !definition.race_restricted
            && !text.to_lowercase().contains("irrevocable"))
    }

    // ts: Engine.finishAbilityAction, inspect-hand-event-top: the target controller's hand
    pub(crate) fn begin_truth_inspection(&mut self, actor: &str, source: &str, target_id: &str) -> EngineResult<()> {
        let seat = self.instance(target_id)?.controller_seat.clone();
        let mut entries = Vec::new();
        let mut names = Vec::new();
        for card in self.hand(&seat)? {
            names.push(self.def(card)?.name.clone());
            entries.push(IdGenerationKey { id: card.id.clone(), key: card.secret_key.clone(), generation: card.entry_generation });
        }
        if entries.is_empty() {
            return Ok(());
        }
        self.begin_inspection_review(actor, source, &entries, &names, DeckOrHand::Hand)?;
        if let Some(pending) = self.state.pending.as_mut() {
            pending.resume.insert("inspectionNext".to_owned(), json!({
                "kind": "truth-top", "deckSeat": seat, "entries": entry_refs(&entries),
            }))?;
        }
        Ok(())
    }

    pub(super) fn answer_centauri_hand_top(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let resume = &pending.resume;
        let field = |key| resume.get(key).and_then(Value::as_str)
            .ok_or(EngineError::Invariant("an inspected hand-top choice is incomplete"));
        let source = field("sourceId")?;
        let paid = resume.get("paidEventOnly").and_then(Value::as_bool) == Some(true);
        if !paid
            && !self.definition_behavior(self.def(self.instance(source)?)?.as_ref())?
                .is_some_and(|behavior| behavior.id == "character.centauri-telepath")
        {
            return Err(EngineError::Unsupported("inspection-hand-top: a different source"));
        }
        if option == "decline" {
            return Ok(());
        }
        let seat = field("deckSeat")?;
        let entries: Vec<IdGenerationKey> = literal(resume.get("entries").cloned().unwrap_or(Value::Null))?;
        let card = self.instance(option)?;
        if card.zone != ZoneName::Hand || self.zone_seat(card) != seat
            || !entries.iter().any(|entry| entry.id == option && entry.key == card.secret_key
                && entry.generation == card.entry_generation)
        {
            return Err(EngineError::Rejected("That inspected hand card changed.".to_owned()));
        }
        if paid {
            if !self.truth_event_allowed(card)? {
                return Err(EngineError::Rejected("That Event is excluded from this ability.".to_owned()));
            }
            if let Some(error) = self.pay_influence(actor, 1.0)? {
                return Err(EngineError::Rejected(error));
            }
        }
        let card = self.instance(option)?;
        let definition = card.definition_id.clone();
        self.move_zone(option, ZoneName::Deck)?;
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let card = self.instance_mut(option)?;
        card.face_down = true;
        card.secret_key = format!("deck-{option}-{serial}");
        let mut order = vec![option.to_owned()];
        order.extend(self.state.deck_order.get(seat).into_iter().flatten().filter(|id| id.as_str() != option).cloned());
        self.set_deck_order(seat, order)?;
        self.remember_deck_positions(actor, seat, &[(0, definition.clone())])?;
        if actor != seat {
            self.remember_deck_positions(seat, seat, &[(0, definition)])?;
        }
        Ok(())
    }

    pub(super) fn lethke_has_current_tops(&self) -> EngineResult<bool> {
        let mut found = false;
        for seat in active_factions(&self.state) {
            let Some(id) = self.deck(&seat.seat_id).into_iter().next() else { continue; };
            let card = self.instance(&id)?;
            if card.owner_seat != seat.seat_id || self.zone_seat(card) != seat.seat_id
                || self.state.deck_order.get(&seat.seat_id).and_then(|order| order.first()) != Some(&id)
            {
                return Err(EngineError::Unsupported("Lethke: an inconsistent inspected deck top"));
            }
            found = true;
        }
        Ok(found)
    }

    pub(super) fn begin_lethke_retention(&mut self, actor: &str, source: &str) -> EngineResult<()> {
        let generation = self.instance(source)?.entry_generation;
        let mut cards = Vec::new();
        let mut names = Vec::new();
        let mut entries = Vec::new();
        let seats: Vec<_> = active_factions(&self.state).map(|seat| seat.seat_id.clone()).collect();
        for seat in seats {
            let Some(id) = self.deck(&seat).into_iter().next() else { continue; };
            let card = self.instance(&id)?;
            if card.owner_seat != seat || self.zone_seat(card) != seat {
                return Err(EngineError::Unsupported("Lethke: an inspected deck with foreign custody"));
            }
            let definition = card.definition_id.clone();
            names.push(self.def(card)?.name.clone());
            entries.push(json!({"id":id,"generation":card.entry_generation,"key":card.secret_key,"seatId":seat}));
            cards.push(IdGenerationKey { id, generation:card.entry_generation, key:card.secret_key.clone() });
            self.remember_deck_positions(actor, &seat, &[(0, definition)])?;
        }
        self.begin_inspection_review(actor, source, &cards, &names, DeckOrHand::Deck)?;
        let pending = self.state.pending.as_mut().ok_or(EngineError::Invariant("Lethke: inspection review"))?;
        pending.resume.insert("inspectionNext".to_owned(), json!({
            "kind":"retain-top","sourceId":source,"sourceGeneration":generation,"entries":entries,
        }))?;
        Ok(())
    }

    fn retained_top_current(&self, entry: &RetainedDeckTop) -> bool {
        self.state.instances.get(&entry.id).is_some_and(|card| {
            card.zone == ZoneName::Deck && card.entry_generation == entry.generation
                && card.secret_key == entry.key && self.zone_seat(card) == entry.seat_id
                && self.state.deck_order.get(&entry.seat_id).and_then(|order| order.first()) == Some(&entry.id)
        })
    }

    fn prompt_lethke_retention(&mut self, actor: &str, next: Value) -> EngineResult<()> {
        let mut resume = object(next)?;
        let entries: Vec<RetainedDeckTop> = literal(resume.get("entries").cloned().unwrap_or(Value::Null))?;
        let mut options = Vec::new();
        for entry in entries {
            let card = self.instance(&entry.id)?;
            if card.secret_key != entry.key || card.entry_generation != entry.generation {
                return Err(EngineError::Rejected("An inspected deck top changed.".to_owned()));
            }
            options.push(json!({
                "id":entry.id,"label":format!("{} ({})", self.def(card)?.name, self.name(&entry.seat_id)),
            }));
        }
        resume.insert("flow".to_owned(), json!("retain-top-entry"));
        let choice = self.choice(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"chooser",
            "prompt":"Place exactly one inspected top card under the character.",
            "publicPrompt":format!("{} is choosing a retained deck card.", self.name(actor)),
            "options":options,"min":1,"max":1,
        }),resume)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn finish_lethke_retention(
        &mut self, pending: &PendingChoice, selected: &str,
    ) -> EngineResult<()> {
        let source = pending.resume.get("sourceId").and_then(Value::as_str)
            .ok_or(EngineError::Invariant("Lethke: source"))?;
        let card = self.instance(source)?;
        if card.definition_id != "owner:796"
            || pending.resume.get("sourceGeneration").and_then(Value::as_i64) != Some(card.entry_generation)
            || !self.in_play(card) || card.neutralized || card.retained_deck_entry.is_some()
        {
            return Err(EngineError::Rejected("That retained-card source changed.".to_owned()));
        }
        let entries: Vec<RetainedDeckTop> = literal(pending.resume.get("entries").cloned().unwrap_or(Value::Null))?;
        if entries.iter().any(|entry| !self.retained_top_current(entry)) {
            return Err(EngineError::Rejected("An inspected deck top changed.".to_owned()));
        }
        let entry = entries.iter().find(|entry| entry.id == selected)
            .ok_or_else(|| EngineError::Rejected("Choose an inspected deck top.".to_owned()))?;
        let order = self.state.deck_order.get(&entry.seat_id).into_iter().flatten()
            .filter(|id| id.as_str() != selected).cloned().collect();
        self.set_deck_order(&entry.seat_id, order)?;
        self.move_zone(selected, ZoneName::Outside)?;
        let card = self.instance_mut(selected)?;
        card.face_down = true;
        card.stored_on_instance_id = Some(source.to_owned());
        let generation = card.entry_generation;
        self.instance_mut(source)?.retained_deck_entry = Some(Box::new(crate::model::IdGeneration {
            id:selected.to_owned(), generation,
        }));
        Ok(())
    }

    pub(super) fn begin_inspection_review(
        &mut self,
        actor: &str,
        source: &str,
        cards: &[IdGenerationKey],
        names: &[String],
        zone: DeckOrHand,
    ) -> EngineResult<()> {
        if cards.is_empty() {
            return Ok(());
        }
        if let Some(play) = self.state.event_plays.iter_mut().rev()
            .find(|play| play.source_instance_id.as_deref() == Some(source))
        {
            play.irreversible_reason = Some("Private information cannot be unrevealed (REV03).".to_owned());
        }
        self.log("chooser", &format!("Shown cards: {}.", names.join(", ")), Some(actor))?;
        self.prompt_inspection_review(actor, source, cards, 0, zone, None)
    }

    // ts: Engine.applyApplicableOps, the optional inspection of inspectCards (Conspiracy).
    pub(super) fn prompt_conspiracy_inspection(&mut self, actor: &str, source: &str, amount: f64) -> EngineResult<()> {
        let mut options = vec![json!({"id": "decline", "label": "Decline inspection"})];
        for seat in active_factions(&self.state).filter(|seat| seat.seat_id != actor) {
            options.push(json!({"id": seat.seat_id, "label": self.name(&seat.seat_id)}));
        }
        let choice = self.choice(json!({
            "questionSourceId": source, "chooserSeat": actor, "kind": "list",
            "optional": true, "visibility": "chooser", "options": options, "min": 1, "max": 1,
            "prompt": "You may inspect a random card in another player's hand.",
            "publicPrompt": format!("{} may inspect a hand.", self.name(actor)),
        }), object(json!({
            "flow": "optional-hand-inspection", "sourceId": source, "amount": crate::model::JsNumber(amount),
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn answer_conspiracy_inspection(
        &mut self, actor: &str, pending: &PendingChoice, option: &str,
    ) -> EngineResult<()> {
        let source = pending.resume.get("sourceId").and_then(Value::as_str)
            .ok_or(EngineError::Unsupported("optional-hand-inspection: missing source"))?;
        let amount = pending.resume.get("amount").and_then(Value::as_f64).unwrap_or(f64::NAN);
        if option == "decline" {
            return Ok(());
        }
        if option == actor || !active_factions(&self.state).any(|seat| seat.seat_id == option) {
            return Err(EngineError::Rejected("Choose another active player.".to_owned()));
        }
        let ids: Vec<_> = self.hand(option)?.iter().map(|card| card.id.clone()).collect();
        let label = format!("inspect-random:{}", self.state.sequence);
        let picked = random_shuffle(&mut self.state, ids, &label)?;
        // slice(0, Number(amount)): NaN takes none, a negative end counts from the back
        let length = picked.len() as f64;
        let end = if amount.is_nan() { 0.0 } else if amount < 0.0 { (length + amount.trunc()).max(0.0) } else { amount.trunc().min(length) };
        let mut entries = Vec::new();
        let mut names = Vec::new();
        let end = usize::try_from(safe_integer(end, "optional-hand-inspection amount")?)
            .map_err(|_| EngineError::Invariant("optional-hand-inspection: a slice end"))?;
        for id in picked.iter().take(end) {
            let card = self.instance(id)?;
            entries.push(IdGenerationKey { id: card.id.clone(), key: card.secret_key.clone(), generation: card.entry_generation });
            names.push(self.def(card)?.name.clone());
        }
        self.begin_inspection_review(actor, source, &entries, &names, DeckOrHand::Hand)
    }

    // ts: Engine.beginDuplicateEventInspection
    pub(super) fn begin_duplicate_event_inspection(
        &mut self, actor: &str, source: &str, seat: &str,
    ) -> EngineResult<()> {
        let entries: Vec<_> = self.hand(seat)?.into_iter().map(|card| IdGenerationKey {
            id: card.id.clone(), key: card.secret_key.clone(), generation: card.entry_generation,
        }).collect();
        if entries.is_empty() {
            return Ok(());
        }
        let next = json!({"kind": "reduce-events", "seatId": seat, "entries": entry_refs(&entries)});
        self.prompt_inspection_review(actor, source, &entries, 0, DeckOrHand::Hand, Some(next))
    }

    fn prompt_duplicate_event_keep(
        &mut self, actor: &str, source: &str, seat: &str, entries: &[IdGenerationKey],
    ) -> EngineResult<()> {
        let mut live = Vec::new();
        let mut groups: Vec<(String, Vec<&CardInstance>)> = Vec::new();
        for entry in entries.iter().filter(|entry| self.scan_entry_live(seat, entry)) {
            let card = self.instance(&entry.id)?;
            let definition = self.def(card)?;
            if definition.primary_type != CardType::Event {
                continue;
            }
            live.push(entry.clone());
            if let Some((_, cards)) = groups.iter_mut().find(|(key, _)| *key == definition.identity_key) {
                cards.push(card);
            } else {
                groups.push((definition.identity_key.clone(), vec![card]));
            }
        }
        let Some((identity, group)) = groups.into_iter().find(|(_, cards)| cards.len() > 1) else {
            return Ok(());
        };
        let mut options = Vec::new();
        for (index, card) in group.into_iter().enumerate() {
            options.push(json!({"id": card.id, "label": format!("{} (copy {})", self.def(card)?.name, index + 1)}));
        }
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "chooser",
            "options": options, "min": 1, "max": 1,
            "prompt": "Choose the one copy of this Event to retain.",
            "publicPrompt": format!("{} is resolving duplicate events.", self.name(actor)),
        }), object(json!({
            "flow": "inspection-keep-event", "sourceId": source, "seatId": seat,
            "identity": identity, "entries": entry_refs(&live),
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn answer_duplicate_event_keep(
        &mut self, actor: &str, pending: &PendingChoice, selected: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let field = |key| resume.get(key).and_then(Value::as_str)
            .ok_or(EngineError::Invariant("a duplicate event choice is incomplete"));
        let source = field("sourceId")?;
        let seat = field("seatId")?;
        let identity = field("identity")?;
        let entries: Vec<IdGenerationKey> = literal(resume.get("entries").cloned().unwrap_or(Value::Null))?;
        let live: Vec<_> = entries.into_iter().filter(|entry| self.scan_entry_live(seat, entry)).collect();
        if !live.iter().any(|entry| entry.id == selected)
            || self.def(self.instance(selected)?)?.identity_key != identity
        {
            return Err(EngineError::Rejected("That retained event changed.".to_owned()));
        }
        let play = self.state.event_plays.iter().rposition(|play| {
            play.source_instance_id.as_deref() == Some(source) && !play.reversed
                && play.hand_reduction_seat.as_deref() == Some(seat) && play.player_seat == actor
        }).ok_or_else(|| EngineError::Rejected("That hand reduction changed.".to_owned()))?;
        let before = self.state.operations.len();
        let prior = self.context.recording_event_effects;
        self.context.recording_event_effects = true;
        let result = (|| {
            let mut remaining = Vec::new();
            for entry in live {
                let def = self.def(self.instance(&entry.id)?)?;
                if def.identity_key != identity {
                    remaining.push(entry);
                } else if entry.id != selected && def.primary_type == CardType::Event {
                    self.remove_instance(&entry.id, ZoneName::Discard)?;
                    self.instance_mut(&entry.id)?.face_down = false;
                    self.record_benefit(json!({
                        "kind": "handDiscard", "seatId": seat, "amount": 1,
                        "targetInstanceId": entry.id, "targetEntryGeneration": self.instance(&entry.id)?.entry_generation,
                        "sourceInstanceId": source,
                    }))?;
                }
            }
            Ok::<_, EngineError>(remaining)
        })();
        self.context.recording_event_effects = prior;
        let remaining = result?;
        let ids: Vec<_> = self.state.operations.iter().skip(before).map(|op| op.id.clone()).collect();
        self.state.event_plays.get_mut(play).ok_or(EngineError::Invariant("a hand reduction play"))?
            .operation_ids.extend(ids);
        self.prompt_duplicate_event_keep(actor, source, seat, &remaining)
    }

    // ts: Engine.promptHandInspection, hand and deck review
    fn prompt_inspection_review(
        &mut self,
        actor: &str,
        source: &str,
        cards: &[IdGenerationKey],
        page: usize,
        zone: DeckOrHand,
        next: Option<Value>,
    ) -> EngineResult<()> {
        if let Some(conflict) = self.current_resolving()?
            && conflict.card_instance_id.as_deref() == Some(source)
            && !cards.is_empty()
        {
            let id = conflict.id.clone();
            self.conflict_mut(&id)?.irreversible_effect_reason =
                Some("A printed conflict effect revealed private information (REV03).".to_owned());
        }
        let pages = cards.len().div_ceil(3);
        if page >= pages {
            return Err(EngineError::Rejected("Choose a hand page.".to_owned()));
        }
        let mut options = Vec::new();
        if page > 0 {
            options.push(json!({"id":format!("page:{}", page-1),"label":"Previous cards"}));
        }
        if page + 1 < pages {
            options.push(json!({"id":format!("page:{}", page+1),"label":"Next cards"}));
        }
        options.push(json!({"id":"done","label":"Finished reviewing"}));
        let zone_name = match zone { DeckOrHand::Hand => "hand", DeckOrHand::Deck => "deck" };
        let mut choice = self.choice(
            json!({
                "chooserSeat":actor,"kind":"hand-inspection","optional":false,"visibility":"chooser",
                "prompt":format!("Review the shown {zone_name} (page {} of {pages}). Tap a card to inspect it.", page+1),
                "publicPrompt":format!("{} is reviewing shown cards.", self.name(actor)),
                "options":options,"min":1,"max":1
            }),
            object(json!({"flow":"hand-inspection","sourceId":source,"cards":entry_refs(cards),"page":page,"zone":zone}))?,
        )?;
        if let Some(next) = next {
            choice.resume.insert("inspectionNext".to_owned(), next)?;
        }
        self.prompt(choice);
        Ok(())
    }

    fn scan_entry_live(&self, seat: &str, entry: &IdGenerationKey) -> bool {
        self.state.instances.get(&entry.id).is_some_and(|card| {
            card.zone == ZoneName::Hand && card.owner_seat == seat
                && card.secret_key == entry.key && card.entry_generation == entry.generation
        })
    }

    pub(super) fn prompt_precision_strike_hand(&mut self, id: &str) -> EngineResult<()> {
        self.conflict_mut(id)?.inspection_reward_done = Some(true);
        let conflict = self.conflict(id)?;
        let actor = &conflict.initiator_seat;
        let options: Vec<_> = active_factions(&self.state).map(|seat| {
            json!({"id":seat.seat_id,"label":self.name(&seat.seat_id)})
        }).collect();
        let mut partial = object(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"chooser",
            "prompt":"Choose the player's hand to inspect.","publicPrompt":format!("{} is choosing a hand.",self.name(actor)),
            "options":options,"min":1,"max":1,
        }))?;
        if let Some(source) = &conflict.card_instance_id {
            partial.insert("questionSourceId".to_owned(),json!(source));
        }
        let choice = self.choice(Value::Object(partial), object(json!({
            "flow":"follow-hand-player","conflictId":id,
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn answer_precision_strike_hand(
        &mut self, actor: &str, pending: &PendingChoice, seat: &str,
    ) -> EngineResult<()> {
        let id = pending.resume.get("conflictId").and_then(Value::as_str)
            .ok_or(EngineError::Invariant("a Precision Strike conflict is missing"))?;
        let conflict = self.conflict(id)?;
        if conflict.behavior_id != "conflict.precision-strike" || conflict.initiator_seat != actor
            || conflict.inspection_reward_done != Some(true)
            || !active_factions(&self.state).any(|faction| faction.seat_id == seat)
        {
            return Err(EngineError::Rejected("That inspection target changed.".to_owned()));
        }
        let source = conflict.card_instance_id.clone()
            .ok_or(EngineError::Unsupported("Precision Strike: missing inspection source"))?;
        let amount = safe_integer(((conflict.support as f64 - conflict.opposition as f64) / 5.0).floor(), "Precision Strike margin")?;
        let mut entries = Vec::new();
        let mut names = Vec::new();
        for card in self.hand(seat)? {
            names.push(self.def(card)?.name.clone());
            entries.push(IdGenerationKey { id: card.id.clone(), key: card.secret_key.clone(), generation: card.entry_generation });
        }
        if entries.is_empty() {
            return self.finish_telepathic_inspection(id);
        }
        self.log("chooser", &format!("Shown cards: {}.",names.join(", ")),Some(actor))?;
        let next = json!({
            "kind":"follow-reward","rewardKind":PRECISION_REWARD,"conflictId":id,"seatId":seat,
            "sourceId":source,"zone":"hand","entries":entry_refs(&entries),"remaining":amount,
        });
        self.prompt_inspection_review(actor, &source, &entries, 0, DeckOrHand::Hand, Some(next))
    }

    fn prompt_precision_strike_discard(
        &mut self, actor: &str, scan: &ScanDiscard, context: Value,
    ) -> EngineResult<()> {
        let entries: Vec<_> = scan.entries.iter().filter(|entry| self.scan_entry_live(&scan.seat_id, entry)).cloned().collect();
        if scan.remaining <= 0 || entries.is_empty() {
            return self.finish_telepathic_inspection(&scan.conflict_id);
        }
        let options = entries.iter().map(|entry| {
            Ok(json!({"id":entry.id,"label":self.def(self.instance(&entry.id)?)?.name}))
        }).collect::<EngineResult<Vec<_>>>()?;
        let mut context = object(context)?;
        context.insert("flow".to_owned(),json!("follow-discard"));
        context.insert("entries".to_owned(),json!(entry_refs(&entries)));
        context.insert("remaining".to_owned(),json!(scan.remaining));
        let choice = self.choice(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"chooser",
            "prompt":format!("Choose an inspected card to discard ({} remaining).",scan.remaining),
            "publicPrompt":format!("{} is resolving inspected cards.",self.name(actor)),
            "options":options,"min":1,"max":1,
        }),context)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn finish_telepathic_inspection(&mut self, id: &str) -> EngineResult<()> {
        if self.state.phase == PhaseName::Resolution
            && self.state.resolving_conflict_id.as_deref() == Some(id)
            && self.state.conflicts.iter().any(|conflict| conflict.id == id)
        {
            self.continue_resolved_conflict(id)?;
        }
        Ok(())
    }

    pub(super) fn is_psi_intelligence_inspection(&self, source: &str) -> EngineResult<bool> {
        Ok(self.state.instances.get(source)
            .map(|card| self.behavior(card))
            .transpose()?
            .flatten()
            .is_some_and(|behavior| matches!(behavior.id.as_str(),
                "group.psi-corps-intelligence" | "group.psi-corps-intelligence-original")))
    }

    pub(super) fn begin_psi_intelligence_inspection(
        &mut self, actor: &str, source: &str,
    ) -> EngineResult<()> {
        self.begin_pci_deck_inspection(actor, source, actor, 2, None)
    }

    pub(super) fn begin_pci_conflict_inspection(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        if conflict.behavior_id != "conflict.psi-corps-inspection"
            || conflict.status == crate::model::ConflictStateStatus::Canceled
            || conflict.won != Some(true)
        {
            return Ok(());
        }
        let Some(reward) = conflict.deck_inspection_reward.as_ref().filter(|reward| reward.applied != Some(true)) else {
            return Ok(());
        };
        if conflict.inspection_source_id.as_deref() != Some(reward.source_id.as_str())
            || conflict.target_faction_seat.as_deref() != Some(reward.deck_seat.as_str())
            || reward.amount != 4
        {
            return Err(EngineError::Unsupported("applyConflictCardRewards: a different deck inspection"));
        }
        let actor = conflict.initiator_seat.clone();
        let source = reward.source_id.clone();
        let deck = reward.deck_seat.clone();
        let after = (self.state.phase == PhaseName::Resolution
            && self.state.resolving_conflict_id.as_deref() == Some(id)).then_some(id);
        self.conflict_mut(id)?.deck_inspection_reward.as_mut()
            .ok_or(EngineError::Invariant("a PCI deck inspection reward is missing"))?.applied = Some(true);
        self.begin_pci_deck_inspection(&actor, &source, &deck, 4, after)
    }

    pub(super) fn begin_looking_ahead_inspection(&mut self, actor: &str, source: &str) -> EngineResult<()> {
        self.begin_pci_deck_inspection(actor, source, actor, 1, None)
    }

    fn begin_pci_deck_inspection(
        &mut self, actor: &str, source: &str, deck_seat: &str, amount: usize, after: Option<&str>,
    ) -> EngineResult<()> {
        let mut entries = Vec::new();
        let mut names = Vec::new();
        let mut known = Vec::new();
        for (position, id) in self.deck(deck_seat).into_iter().take(amount).enumerate() {
            let card = self.instance(&id)?;
            known.push((i64::try_from(position).map_err(|_| EngineError::Invariant("invalid deck position"))?,
                card.definition_id.clone()));
            names.push(self.def(card)?.name.clone());
            entries.push(IdGenerationKey { id, key: card.secret_key.clone(), generation: card.entry_generation });
        }
        if entries.is_empty() {
            return Ok(());
        }
        self.remember_deck_positions(actor, deck_seat, &known)?;
        self.begin_inspection_review(actor, source, &entries, &names, DeckOrHand::Deck)?;
        let pending = self.state.pending.as_mut().ok_or(EngineError::Invariant("inspection review is missing"))?;
        let mut next = object(json!({
            "kind":"bottom","deckSeat":deck_seat,"entries":entry_refs(&entries)
        }))?;
        if let Some(after) = after {
            next.insert("afterConflictId".to_owned(), json!(after));
        }
        pending.resume.insert("inspectionNext".to_owned(), Value::Object(next))?;
        Ok(())
    }

    fn deck_inspection_entry_live(&self, actor: &str, entry: &IdGenerationKey) -> bool {
        self.state.instances.get(&entry.id).is_some_and(|card| {
            card.zone == ZoneName::Deck && self.zone_seat(card) == actor
                && card.secret_key == entry.key && card.entry_generation == entry.generation
                && self.state.deck_order.get(actor).is_some_and(|order| order.contains(&entry.id))
        })
    }

    fn pci_inspection_supported(
        &self, actor: &str, source: &str, deck_seat: &str, after: Option<&str>,
    ) -> EngineResult<bool> {
        if actor == deck_seat && after.is_none() {
            return Ok(self.is_psi_intelligence_inspection(source)?
                || self.state.instances.get(source).map(|card| self.behavior(card)).transpose()?.flatten()
                    .is_some_and(|behavior| behavior.id == "conflict.looking-ahead"));
        }
        Ok(self.state.conflicts.iter().any(|conflict| {
            conflict.behavior_id == "conflict.psi-corps-inspection"
                && conflict.initiator_seat == actor && conflict.won == Some(true)
                && conflict.status != crate::model::ConflictStateStatus::Canceled
                && after.is_none_or(|id| id == conflict.id.as_str())
                && conflict.deck_inspection_reward.as_ref().is_some_and(|reward|
                    reward.applied == Some(true) && reward.amount == 4
                        && reward.source_id == source && reward.deck_seat == deck_seat)
        }))
    }

    fn prompt_psi_inspected_bottom(
        &mut self, actor: &str, source: &str, deck_seat: &str, after: Option<&str>,
        entries: &[IdGenerationKey],
    ) -> EngineResult<()> {
        let live: Vec<_> = entries.iter()
            .filter(|entry| self.deck_inspection_entry_live(deck_seat, entry)).cloned().collect();
        if live.is_empty() {
            return after.map_or(Ok(()), |id| self.finish_telepathic_inspection(id));
        }
        let mut options = vec![json!({"id":"decline","label":"Leave the deck in its original order"})];
        for entry in &live {
            options.push(json!({"id":entry.id,"label":self.def(self.instance(&entry.id)?)?.name}));
        }
        let mut resume = object(json!({"flow":"inspection-bottom","sourceId":source,"deckSeat":deck_seat,
            "entries":entry_refs(&live)}))?;
        if let Some(after) = after {
            resume.insert("afterConflictId".to_owned(), json!(after));
        }
        let choice = self.choice(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"chooser",
            "prompt":"You may place one inspected card at the bottom of that deck.",
            "publicPrompt":format!("{} is finishing a deck inspection.",self.name(actor)),
            "options":options,"min":1,"max":1
        }),resume)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn finish_psi_inspected_bottom(
        &mut self, actor: &str, pending: &PendingChoice, selected: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let source = resume.get("sourceId").and_then(Value::as_str)
            .ok_or(EngineError::Unsupported("inspection-bottom: missing source"))?;
        let deck_seat = resume.get("deckSeat").and_then(Value::as_str)
            .ok_or(EngineError::Unsupported("inspection-bottom: missing deck seat"))?;
        let after = resume.get("afterConflictId").and_then(Value::as_str);
        if !self.pci_inspection_supported(actor, source, deck_seat, after)? {
            return Err(EngineError::Unsupported("inspection-bottom: a different deck inspection"));
        }
        if selected == "decline" {
            return after.map_or(Ok(()), |id| self.finish_telepathic_inspection(id));
        }
        let entries: Vec<IdGenerationKey> = literal(resume.get("entries").cloned().unwrap_or(Value::Null))?;
        if !entries.iter().any(|entry| entry.id == selected && self.deck_inspection_entry_live(deck_seat, entry)) {
            return Err(EngineError::Rejected("That inspected card changed.".to_owned()));
        }
        let mut order = self.state.deck_order.get(deck_seat).cloned().unwrap_or_default();
        order.retain(|id| id != selected);
        order.push(selected.to_owned());
        let mut known = Vec::new();
        for (position, entry) in entries.iter().filter(|entry| entry.id != selected).enumerate() {
            known.push((i64::try_from(position).map_err(|_| EngineError::Invariant("invalid deck position"))?,
                self.instance(&entry.id)?.definition_id.clone()));
        }
        let last = i64::try_from(order.len()).map_err(|_| EngineError::Invariant("invalid deck position"))? - 1;
        known.push((last, self.instance(selected)?.definition_id.clone()));
        self.set_deck_order(deck_seat, order)?;
        self.remember_deck_positions(actor, deck_seat, &known)?;
        after.map_or(Ok(()), |id| self.finish_telepathic_inspection(id))
    }

    pub(super) fn prompt_portents_hand(
        &mut self, actor: &str, source: &str, remaining: usize,
    ) -> EngineResult<()> {
        if remaining == 0 {
            return Ok(());
        }
        let mut options = vec![json!({"id":"decline","label":"Decline remaining inspections"})];
        for seat in active_factions(&self.state) {
            options.push(json!({
                "id":format!("seat:{}",seat.seat_id),"label":self.name(&seat.seat_id)
            }));
        }
        let choice = self.choice(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"chooser",
            "prompt":format!("Choose a hand to inspect ({remaining} opportunities remain), or decline."),
            "publicPrompt":format!("{} may inspect a hand.",self.name(actor)),
            "options":options,"min":1,"max":1
        }),object(json!({
            "flow":"inspection-hand-target","sourceId":source,"remaining":remaining
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn answer_portents_hand(
        &mut self, actor: &str, pending: &PendingChoice, option: &str,
    ) -> EngineResult<()> {
        let source = pending.resume.get("sourceId").and_then(Value::as_str)
            .ok_or(EngineError::Unsupported("inspection-hand-target: missing source"))?;
        if !self.behavior(self.instance(source)?)?.is_some_and(|behavior| behavior.id == "event.portents") {
            return Err(EngineError::Unsupported("inspection-hand-target: a different effect"));
        }
        if option == "decline" {
            return Ok(());
        }
        let target = option.strip_prefix("seat:").filter(|target|
            active_factions(&self.state).any(|seat| seat.seat_id == *target)
        ).ok_or_else(|| EngineError::Rejected("Choose an active player.".to_owned()))?;
        let remaining = pending.resume.get("remaining").and_then(Value::as_u64)
            .and_then(|amount| usize::try_from(amount).ok()).and_then(|amount| amount.checked_sub(1))
            .ok_or(EngineError::Invariant("Portents inspections are missing"))?;
        let mut entries = Vec::new();
        let mut names = Vec::new();
        for card in self.hand(target)? {
            entries.push(IdGenerationKey {
                id: card.id.clone(), key: card.secret_key.clone(), generation: card.entry_generation,
            });
            names.push(self.def(card)?.name.clone());
        }
        if entries.is_empty() {
            return self.prompt_portents_hand(actor, source, remaining);
        }
        self.begin_inspection_review(actor, source, &entries, &names, DeckOrHand::Hand)?;
        let pending = self.state.pending.as_mut().ok_or(EngineError::Invariant("inspection review is missing"))?;
        pending.resume.insert("inspectionNext".to_owned(), json!({
            "kind":"hands","remaining":remaining,"sourceId":source
        }))?;
        Ok(())
    }

    pub(super) fn answer_telepathic_scan(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let review = pending.flow() == Some("hand-inspection");
        let zone = match resume.get("zone").and_then(Value::as_str) {
            Some("hand") => Some(DeckOrHand::Hand),
            Some("deck") => Some(DeckOrHand::Deck),
            _ => None,
        };
        if review
            && resume.get("inspectionNext").is_none()
            && let Some(zone) = zone
            && let Some(source) = resume.get("sourceId").and_then(Value::as_str)
            && let Some(card) = self.state.instances.get(source)
            && self.definition_behavior(self.def(card)?.as_ref())?
                .is_some_and(|behavior| matches!(
                    (behavior.id.as_str(), zone),
                    ("event.minds-eye" | "event.conspiracy", DeckOrHand::Hand) | ("event.things-to-come" | "character.abbut", DeckOrHand::Deck)
                ) || (zone == DeckOrHand::Hand && behavior.event.as_ref().is_some_and(|event| {
                    event.ops.iter().any(|op| op.op() == "discardHandTypeOrShow")
                        || matches!(event.variable_influence, Some(crate::model::VariableInfluenceSpec::DiscardHand(_)))
                })))
        {
            if option == "done" {
                return Ok(());
            }
            let page = inspection_page(option)?;
            let cards: Vec<IdGenerationKey> = literal(resume.get("cards").cloned().unwrap_or(Value::Null))?;
            return self.prompt_inspection_review(actor, source, &cards, page, zone, None);
        }
        // A shown face-down contingency without a follow-up (Psi Spies, Snoop).
        if review
            && resume.get("inspectionNext").is_none()
            && resume.get("zone").and_then(Value::as_str) == Some("support")
            && let Some(source) = resume.get("sourceId").and_then(Value::as_str)
        {
            if option == "done" {
                return Ok(());
            }
            let cards: Vec<Value> = literal(resume.get("cards").cloned().unwrap_or(Value::Null))?;
            return self.prompt_support_inspection_review(actor, source, &cards, inspection_page(option)?, None);
        }
        // Trakis: the guessed contingency's result once it has been looked at.
        if review
            && resume.get("zone").and_then(Value::as_str) == Some("support")
            && let Some(next) = resume.get("inspectionNext").filter(|next| next.get("kind").and_then(Value::as_str) == Some("guess-result"))
            && let Some(source) = resume.get("sourceId").and_then(Value::as_str)
        {
            let next = next.clone();
            if option == "done" {
                return self.finish_guessed_contingency(&next);
            }
            let cards: Vec<Value> = literal(resume.get("cards").cloned().unwrap_or(Value::Null))?;
            return self.prompt_support_inspection_review(actor, source, &cards, inspection_page(option)?, Some(next));
        }
        if review
            && resume.get("inspectionNext").and_then(|next| next.get("kind")).and_then(Value::as_str) == Some("hidden-agent")
            && let Some(source) = resume.get("sourceId").and_then(Value::as_str)
        {
            if option == "done" {
                return self.prompt_conflict();
            }
            let cards: Vec<Value> = literal(resume.get("cards").cloned().unwrap_or(Value::Null))?;
            return self.prompt_hidden_agent_review(actor, source, &cards, inspection_page(option)?);
        }
        let context = if review {
            resume.get("inspectionNext").cloned().unwrap_or(Value::Null)
        } else {
            serde_json::to_value(resume).map_err(|error| EngineError::Unrepresentable(error.to_string()))?
        };
        if review
            && context.get("kind").and_then(Value::as_str) == Some("order")
            && let Some(source) = resume.get("sourceId").and_then(Value::as_str)
        {
            let entries = context.get("entries").cloned().unwrap_or(Value::Null);
            if option == "done" {
                let seat: String = literal(context.get("deckSeat").cloned().unwrap_or(Value::Null))?;
                return self.prompt_inspected_deck_order(actor, source, &seat, &entries, &[], None);
            }
            let cards: Vec<IdGenerationKey> = literal(entries)?;
            return self.prompt_inspection_review(actor, source, &cards, inspection_page(option)?, DeckOrHand::Deck, Some(context));
        }
        if review
            && context.get("kind").and_then(Value::as_str) == Some("verdict-review")
            && let Some(source) = resume.get("sourceId").and_then(Value::as_str)
        {
            if option == "done" {
                return self.prompt_inspection_verdict(actor, &context);
            }
            if resume.get("zone").and_then(Value::as_str) == Some("support") {
                let cards: Vec<Value> = literal(resume.get("cards").cloned().unwrap_or(Value::Null))?;
                return self.prompt_support_inspection_review(actor, source, &cards, inspection_page(option)?, Some(context));
            }
            let entries: Vec<IdGenerationKey> = literal(context.get("entries").cloned().unwrap_or(Value::Null))?;
            return self.prompt_inspection_review(actor, source, &entries, inspection_page(option)?, DeckOrHand::Hand, Some(context));
        }
        if review
            && context.get("kind").and_then(Value::as_str) == Some("race-hands")
            && let Some(source) = resume.get("sourceId").and_then(Value::as_str)
        {
            if option == "done" {
                let id = context.get("conflictId").and_then(Value::as_str).unwrap_or_default().to_owned();
                if self.state.conflicts.iter().any(|conflict| conflict.id == id) {
                    let remaining: Vec<String> = literal(context.get("remaining").cloned().unwrap_or(Value::Null))?;
                    return self.prompt_race_hand_inspections(&id, remaining, true);
                }
                return Ok(());
            }
            let cards: Vec<IdGenerationKey> = literal(resume.get("cards").cloned().unwrap_or(Value::Null))?;
            return self.prompt_inspection_review(actor, source, &cards, inspection_page(option)?, DeckOrHand::Hand, Some(context));
        }
        if review
            && context.get("kind").and_then(Value::as_str) == Some("hand-entry")
            && let Some(source) = resume.get("sourceId").and_then(Value::as_str)
        {
            if option == "done" {
                return self.prompt_inspected_hand_entry(actor, &context);
            }
            let entries: Vec<IdGenerationKey> = literal(context.get("entries").cloned().unwrap_or(Value::Null))?;
            return self.prompt_inspection_review(actor, source, &entries, inspection_page(option)?, DeckOrHand::Hand, Some(context));
        }
        if review && context.get("kind").and_then(Value::as_str) == Some("hand-top")
            && zone == Some(DeckOrHand::Hand)
            && let Some(source) = resume.get("sourceId").and_then(Value::as_str)
            && let Some(seat) = context.get("deckSeat").and_then(Value::as_str)
            && self.definition_behavior(self.def(self.instance(source)?)?.as_ref())?
                .is_some_and(|behavior| behavior.id == "character.centauri-telepath")
        {
            let entries: Vec<IdGenerationKey> = literal(context.get("entries").cloned().unwrap_or(Value::Null))?;
            if option == "done" {
                return self.prompt_centauri_hand_top(actor, source, seat, &entries);
            }
            return self.prompt_inspection_review(actor, source, &entries, inspection_page(option)?, DeckOrHand::Hand, Some(context));
        }
        if review && context.get("kind").and_then(Value::as_str) == Some("truth-top")
            && zone == Some(DeckOrHand::Hand)
            && let Some(source) = resume.get("sourceId").and_then(Value::as_str)
            && let Some(seat) = context.get("deckSeat").and_then(Value::as_str)
        {
            let entries: Vec<IdGenerationKey> = literal(context.get("entries").cloned().unwrap_or(Value::Null))?;
            if option == "done" {
                return self.prompt_inspected_hand_top(actor, source, seat, &entries, true);
            }
            return self.prompt_inspection_review(actor, source, &entries, inspection_page(option)?, DeckOrHand::Hand, Some(context));
        }
        if review && zone == Some(DeckOrHand::Deck)
            && context.get("kind").and_then(Value::as_str) == Some("retain-top")
            && let Some(source) = resume.get("sourceId").and_then(Value::as_str)
            && context.get("sourceId").and_then(Value::as_str) == Some(source)
            && self.state.instances.get(source).is_some_and(|card| card.definition_id == "owner:796")
        {
            if option == "done" {
                return self.prompt_lethke_retention(actor, context);
            }
            let page = inspection_page(option)?;
            let cards: Vec<IdGenerationKey> = literal(resume.get("cards").cloned().unwrap_or(Value::Null))?;
            return self.prompt_inspection_review(actor, source, &cards, page, DeckOrHand::Deck, Some(context));
        }
        if review && context.get("kind").and_then(Value::as_str) == Some("reduce-events")
            && zone == Some(DeckOrHand::Hand)
            && let Some(source) = resume.get("sourceId").and_then(Value::as_str)
            && let Some(seat) = context.get("seatId").and_then(Value::as_str)
            && self.definition_behavior(self.def(self.instance(source)?)?.as_ref())?
                .is_some_and(|behavior| matches!(behavior.id.as_str(),
                    "event.reducing-risk" | "event.inflexible-plans"))
        {
            if option == "done" {
                let entries: Vec<IdGenerationKey> = literal(context.get("entries").cloned().unwrap_or(Value::Null))?;
                return self.prompt_duplicate_event_keep(actor, source, seat, &entries);
            }
            let page = inspection_page(option)?;
            let cards: Vec<IdGenerationKey> = literal(resume.get("cards").cloned().unwrap_or(Value::Null))?;
            return self.prompt_inspection_review(actor, source, &cards, page, DeckOrHand::Hand, Some(context));
        }
        if review
            && zone == Some(DeckOrHand::Deck)
            && context.get("kind").and_then(Value::as_str) == Some("bottom")
            && let Some(deck_seat) = context.get("deckSeat").and_then(Value::as_str)
            && let Some(source) = resume.get("sourceId").and_then(Value::as_str)
            && self.pci_inspection_supported(
                actor, source, deck_seat, context.get("afterConflictId").and_then(Value::as_str),
            )?
        {
            if option != "done" {
                let page = inspection_page(option)?;
                let cards: Vec<IdGenerationKey> = literal(resume.get("cards").cloned().unwrap_or(Value::Null))?;
                return self.prompt_inspection_review(actor, source, &cards, page, DeckOrHand::Deck, Some(context));
            }
            let entries: Vec<IdGenerationKey> = literal(context.get("entries").cloned().unwrap_or(Value::Null))?;
            return self.prompt_psi_inspected_bottom(
                actor, source, deck_seat, context.get("afterConflictId").and_then(Value::as_str), &entries,
            );
        }
        if review
            && zone == Some(DeckOrHand::Hand)
            && context.get("kind").and_then(Value::as_str) == Some("hands")
            && let Some(source) = resume.get("sourceId").and_then(Value::as_str)
            && context.get("sourceId").and_then(Value::as_str) == Some(source)
            && self.behavior(self.instance(source)?)?.is_some_and(|behavior| behavior.id == "event.portents")
        {
            if option != "done" {
                let page = inspection_page(option)?;
                let cards: Vec<IdGenerationKey> = literal(resume.get("cards").cloned().unwrap_or(Value::Null))?;
                return self.prompt_inspection_review(actor, source, &cards, page, DeckOrHand::Hand, Some(context));
            }
            let remaining: usize = literal(context.get("remaining").cloned().unwrap_or(Value::Null))?;
            return self.prompt_portents_hand(actor, source, remaining);
        }
        if review && zone == Some(DeckOrHand::Hand)
            && context.get("rewardKind").and_then(Value::as_str) == Some(UNDERUTILIZED_REWARD)
        {
            let follow: ScanDiscard = literal(context.clone())?;
            let conflict = self.conflict(&follow.conflict_id)?;
            if follow.kind != "follow-reward" || follow.zone != ZoneName::Hand || follow.remaining != 0
                || conflict.behavior_id != "conflict.underutilized-resources"
                || conflict.initiator_seat != actor || conflict.inspection_reward_done != Some(true)
                || conflict.target_faction_seat.as_deref() != Some(follow.seat_id.as_str())
                || conflict.card_instance_id.as_deref().or(conflict.inspection_source_id.as_deref())
                    != Some(follow.source_id.as_str())
                || resume.get("sourceId").and_then(Value::as_str) != Some(follow.source_id.as_str())
            {
                return Err(EngineError::Unsupported("Underutilized Resources: mismatched inspection"));
            }
            if option == "done" {
                return self.finish_underutilized_review(&follow);
            }
            let page = inspection_page(option)?;
            return self.prompt_inspection_review(
                actor, &follow.source_id, &follow.entries, page, DeckOrHand::Hand, Some(context),
            );
        }
        if context.get("rewardKind").and_then(Value::as_str) == Some(PRECISION_REWARD) {
            let mut scan: ScanDiscard = literal(context.clone())?;
            let conflict = self.conflict(&scan.conflict_id)?;
            if scan.kind != "follow-reward" || scan.zone != ZoneName::Hand
                || conflict.behavior_id != "conflict.precision-strike" || conflict.initiator_seat != actor
                || conflict.inspection_reward_done != Some(true)
                || conflict.card_instance_id.as_deref() != Some(scan.source_id.as_str())
                || context.get("optionalDiscard").is_some()
            {
                return Err(EngineError::Unsupported("Precision Strike: mismatched inspection"));
            }
            if review {
                if option != "done" {
                    return self.prompt_inspection_review(
                        actor, &scan.source_id, &scan.entries, inspection_page(option)?, DeckOrHand::Hand, Some(context),
                    );
                }
            } else {
                if scan.remaining <= 0
                    || !scan.entries.iter().any(|entry| entry.id == option && self.scan_entry_live(&scan.seat_id, entry))
                {
                    return Err(EngineError::Rejected("That inspected card changed.".to_owned()));
                }
                self.remove_instance(option, ZoneName::Discard)?;
                let card = self.instance_mut(option)?;
                card.face_down = false;
                let generation = card.entry_generation;
                self.with_conflict_benefit(&scan.conflict_id, |engine| {
                    engine.record_benefit(json!({
                        "kind":"handDiscard","seatId":scan.seat_id,"amount":1,"targetInstanceId":option,
                        "targetEntryGeneration":generation,"sourceInstanceId":scan.source_id,
                    }))
                })?;
                scan.entries.retain(|entry| entry.id != option);
                scan.remaining -= 1;
            }
            return self.prompt_precision_strike_discard(actor, &scan, context);
        }
        if context.get("kind").and_then(Value::as_str) != Some("follow-reward") {
            return Err(EngineError::unsupported_named("resolveOptionNative: an untranslated flow", "an inspection follow-up"));
        }
        if review {
            // ts: the hand-inspection flow: page through, then `promptFollowDiscard`
            if option != "done" {
                let source: String = literal(resume.get("sourceId").cloned().unwrap_or(Value::Null))?;
                let page = inspection_page(option)?;
                let cards: Vec<IdGenerationKey> = literal(resume.get("cards").cloned().unwrap_or(Value::Null))?;
                return self.prompt_inspection_review(actor, &source, &cards, page, zone.unwrap_or(DeckOrHand::Hand), Some(context));
            }
            return self.prompt_follow_discard(actor, object(context)?);
        }
        self.answer_follow_discard(actor, object(context)?, option)
    }

    // ts: the follow-discard flow of Engine.resolveOptionNative
    fn answer_follow_discard(&mut self, actor: &str, context: Map<String, Value>, selected: &str) -> EngineResult<()> {
        let scan: ScanDiscard = literal(Value::Object(context.clone()))?;
        let deck = scan.zone == ZoneName::Deck;
        if deck {
            self.inspected_deck_prefix(&scan.seat_id, &scan.entries)?;
        }
        if selected == "decline" && context.get("optionalDiscard").is_some_and(|flag| flag.as_bool() == Some(true)) {
            return self.finish_telepathic_inspection(&scan.conflict_id);
        }
        if selected == "decline" {
            return self.prompt_inspected_deck_order(
                actor, &scan.source_id, &scan.seat_id, &json!(entry_refs(&scan.entries)), &[], Some(&scan.conflict_id),
            );
        }
        if !scan.entries.iter().any(|entry| entry.id == selected && self.follow_entry_live(&scan, entry)) {
            return Err(EngineError::Rejected("That inspected card changed.".to_owned()));
        }
        self.remove_instance(selected, ZoneName::Discard)?;
        let card = self.instance_mut(selected)?;
        card.face_down = false;
        let generation = card.entry_generation;
        if !deck {
            let previous = std::mem::replace(&mut self.context.recording_event_effects, true);
            let recorded = self.record_benefit(json!({
                "kind":"handDiscard","seatId":scan.seat_id,"amount":1,"targetInstanceId":selected,
                "targetEntryGeneration":generation,"conflictId":scan.conflict_id,"sourceInstanceId":scan.source_id
            }));
            self.context.recording_event_effects = previous;
            recorded?;
        }
        let mut next = context;
        let entries: Vec<_> = scan.entries.iter().filter(|entry| entry.id != selected).cloned().collect();
        next.insert("entries".to_owned(), json!(entry_refs(&entries)));
        next.insert("remaining".to_owned(), json!(scan.remaining - 1));
        self.prompt_follow_discard(actor, next)
    }

    fn follow_entry_live(&self, scan: &ScanDiscard, entry: &IdGenerationKey) -> bool {
        self.state.instances.get(&entry.id).is_some_and(|card| {
            card.zone == scan.zone && card.owner_seat == scan.seat_id
                && card.secret_key == entry.key && card.entry_generation == entry.generation
        })
    }

    // ts: Engine.promptFollowDiscard
    fn prompt_follow_discard(&mut self, actor: &str, context: Map<String, Value>) -> EngineResult<()> {
        let scan: ScanDiscard = literal(Value::Object(context.clone()))?;
        let deck = scan.zone == ZoneName::Deck;
        if context.get("rewardKind").and_then(Value::as_str) == Some(UNDERUTILIZED_REWARD) {
            return Err(EngineError::Unsupported("promptFollowDiscard: matching in-play cards"));
        }
        let entries: Vec<_> = scan.entries.iter().filter(|entry| self.follow_entry_live(&scan, entry)).cloned().collect();
        if entries.is_empty() || scan.remaining <= 0 {
            if deck {
                return self.prompt_inspected_deck_order(
                    actor, &scan.source_id, &scan.seat_id, &json!(entry_refs(&entries)), &[], Some(&scan.conflict_id),
                );
            }
            return self.finish_telepathic_inspection(&scan.conflict_id);
        }
        let mut options = Vec::new();
        if deck {
            options.push(json!({"id":"decline","label":"Keep the remaining cards and choose their order"}));
        } else if context.get("optionalDiscard").is_some_and(|flag| flag.as_bool() == Some(true)) {
            options.push(json!({"id":"decline","label":"Do not discard an inspected card"}));
        }
        for entry in &entries {
            options.push(json!({"id":entry.id,"label":self.def(self.instance(&entry.id)?)?.name}));
        }
        let mut resume = context;
        resume.insert("flow".to_owned(), json!("follow-discard"));
        resume.insert("entries".to_owned(), json!(entry_refs(&entries)));
        let prompt = if deck {
            format!("You may discard up to {} more inspected cards.", scan.remaining)
        } else {
            format!("Choose an inspected card to discard ({} remaining).", scan.remaining)
        };
        let choice = self.choice(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"chooser",
            "prompt":prompt,
            "publicPrompt":format!("{} is resolving inspected cards.",self.name(actor)),
            "options":options,"min":1,"max":1
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.applyConflictCardRewards, the leading side's hand inspection (Well of Forever)
    pub(super) fn prompt_well_hand(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let Some(actor) = conflict.leading_inspection_seat.clone() else {
            return Ok(());
        };
        if conflict.inspection_reward_done == Some(true)
            || conflict.declaration_blanked_at_reveal == Some(true)
            || conflict.status == crate::model::ConflictStateStatus::Canceled
        {
            return Ok(());
        }
        let source = conflict.card_instance_id.clone();
        self.conflict_mut(id)?.inspection_reward_done = Some(true);
        let mut options = vec![json!({"id":"decline","label":"Do not inspect a hand"})];
        for seat in active_factions(&self.state) {
            options.push(json!({"id":seat.seat_id,"label":self.name(&seat.seat_id)}));
        }
        let mut resume = object(json!({"flow":"well-hand","conflictId":id}))?;
        if let Some(source) = source {
            resume.insert("sourceId".to_owned(), json!(source));
        }
        let choice = self.choice(json!({
            "chooserSeat":actor,"kind":"list","optional":true,"visibility":"chooser",
            "prompt":"You may inspect one player's hand.",
            "publicPrompt":format!("{} may inspect a hand.", self.name(&actor)),
            "options":options,"min":1,"max":1
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: the well-hand flow of Engine.resolveOptionNative
    pub(super) fn answer_well_hand(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let id: String = literal(pending.resume.get("conflictId").cloned().unwrap_or(Value::Null))?;
        if !self.state.conflicts.iter().any(|conflict| conflict.id == id && conflict.leading_inspection_seat.as_deref() == Some(actor)) {
            return Err(EngineError::Rejected("That leading-side reward changed.".to_owned()));
        }
        if option == "decline" {
            return self.finish_telepathic_inspection(&id);
        }
        if !active_factions(&self.state).any(|seat| seat.seat_id == option) {
            return Err(EngineError::Rejected("Choose an active hand owner.".to_owned()));
        }
        let mut entries = Vec::new();
        let mut names = Vec::new();
        for card in self.hand(option)? {
            names.push(self.def(card)?.name.clone());
            entries.push(IdGenerationKey { id: card.id.clone(), key: card.secret_key.clone(), generation: card.entry_generation });
        }
        if entries.is_empty() {
            return self.finish_telepathic_inspection(&id);
        }
        let source = pending.resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        self.begin_inspection_review(actor, &source, &entries, &names, DeckOrHand::Hand)?;
        if let Some(pending) = self.state.pending.as_mut() {
            pending.resume.insert("inspectionNext".to_owned(), json!({
                "kind":"follow-reward","rewardKind":"well","optionalDiscard":true,"conflictId":id,
                "seatId":option,"sourceId":source,"zone":"hand","entries":entry_refs(&entries),"remaining":1,
            }))?;
        }
        Ok(())
    }
}

impl Engine {
    // ts: Engine.beginInspectionVerdict, deep-scan and no-surprises
    pub(super) fn begin_inspection_verdict(&mut self, id: &str, deep_scan: bool) -> EngineResult<()> {
        self.conflict_mut(id)?.inspection_reward_done = Some(true);
        let conflict = self.conflict(id)?;
        let actor = conflict.initiator_seat.clone();
        let source = conflict.card_instance_id.clone()
            .ok_or(EngineError::Unsupported("beginInspectionVerdict: no inspection source"))?;
        let margin = conflict.support - conflict.opposition;
        let target = self.live_conflict_card_target(conflict).map(|card| (card.id.clone(), card.entry_generation));
        let Some(seat) = conflict.target_faction_seat.clone() else {
            return Ok(());
        };
        if deep_scan && margin < 10 {
            return Ok(());
        }
        let cards = if deep_scan {
            self.hand(&seat)?
        } else {
            let mut cards = Vec::new();
            for card in self.state.instances.values() {
                if self.reviewed_contingency(card, &seat)? {
                    cards.push(card);
                }
            }
            cards
        };
        let mut entries = Vec::new();
        let mut names = Vec::new();
        for card in cards {
            names.push(self.def(card)?.name.clone());
            entries.push(IdGenerationKey { id: card.id.clone(), key: card.secret_key.clone(), generation: card.entry_generation });
        }
        if entries.is_empty() {
            return Ok(());
        }
        let mut context = object(json!({
            "kind":"verdict-review","mode":if deep_scan { "deep-scan" } else { "no-surprises" },
            "conflictId":id,"sourceId":source,"seatId":seat,
            "remaining":margin.div_euclid(10),
        }))?;
        if let Some((target_id, generation)) = target {
            context.insert("targetId".to_owned(), json!(target_id));
            context.insert("targetGeneration".to_owned(), json!(generation));
        }
        context.insert("entries".to_owned(), json!(entry_refs(&entries)));
        if deep_scan {
            self.begin_inspection_review(&actor, &source, &entries, &names, DeckOrHand::Hand)?;
        } else {
            self.begin_support_inspection(&actor, &source, &entry_refs(&entries), &names)?;
        }
        if let Some(pending) = self.state.pending.as_mut() {
            pending.resume.insert("inspectionNext".to_owned(), Value::Object(context))?;
        }
        Ok(())
    }

    fn reviewed_contingency(&self, card: &CardInstance, seat: &str) -> EngineResult<bool> {
        Ok(self.in_play(card)
            && card.controller_seat == seat
            && self.def(card)?.primary_type == CardType::Contingency)
    }

    // ts: Engine.promptInspectionVerdict, deep-scan and no-surprises
    fn prompt_inspection_verdict(&mut self, actor: &str, context: &Value) -> EngineResult<()> {
        let deep_scan = context.get("mode").and_then(Value::as_str) == Some("deep-scan");
        let conflict_id: String = literal(context.get("conflictId").cloned().unwrap_or(Value::Null))?;
        let seat: String = literal(context.get("seatId").cloned().unwrap_or(Value::Null))?;
        let remaining = context.get("remaining").and_then(Value::as_i64).unwrap_or_default();
        let reviewed: Vec<IdGenerationKey> = literal(context.get("entries").cloned().unwrap_or(json!([])))?;
        let mut entries = Vec::new();
        for entry in reviewed {
            let live = if deep_scan {
                self.scan_entry_live(&seat, &entry)
            } else if let Some(card) = self.state.instances.get(&entry.id) {
                card.entry_generation == entry.generation
                    && card.secret_key == entry.key
                    && self.reviewed_contingency(card, &seat)?
            } else {
                false
            };
            if live {
                entries.push(entry);
            }
        }
        if entries.is_empty() || remaining <= 0 {
            return self.finish_telepathic_inspection(&conflict_id);
        }
        let mut options = Vec::new();
        if !deep_scan {
            options.push(json!({"id":"done","label":"Discard no more"}));
        }
        for entry in &entries {
            options.push(json!({"id":entry.id,"label":self.def(self.instance(&entry.id)?)?.name}));
        }
        let mut resume = object(context.clone())?;
        resume.insert("entries".to_owned(), json!(entry_refs(&entries)));
        resume.insert("flow".to_owned(), json!("conflict-verdict-choice"));
        let prompt = if deep_scan {
            format!("Choose a card for the bottom of the draw pile ({remaining} remaining).")
        } else {
            format!("Discard up to {remaining} inspected contingencies.")
        };
        let choice = self.choice(json!({
            "chooserSeat":actor,"kind":"list","optional":!deep_scan,"visibility":"chooser",
            "prompt":prompt,
            "publicPrompt":"Choose from the reviewed cards.",
            "options":options,"min":1,"max":1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveInspectionVerdict, deep-scan and no-surprises
    pub(super) fn answer_inspection_verdict(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let context = serde_json::to_value(&pending.resume).map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
        let deep_scan = context.get("mode").and_then(Value::as_str) == Some("deep-scan");
        let conflict_id: String = literal(context.get("conflictId").cloned().unwrap_or(Value::Null))?;
        let source: String = literal(context.get("sourceId").cloned().unwrap_or(Value::Null))?;
        let Some(conflict) = self.state.conflicts.iter().find(|conflict| conflict.id == conflict_id) else {
            return Err(EngineError::Rejected("That conflict result is no longer available.".to_owned()));
        };
        if !self.state.instances.contains_key(&source) {
            return Err(EngineError::Rejected("That conflict result is no longer available.".to_owned()));
        }
        if actor != conflict.initiator_seat {
            return Err(EngineError::Rejected("Only the conflict initiator may choose.".to_owned()));
        }
        if !deep_scan && matches!(option, "done" | "decline") {
            return self.finish_telepathic_inspection(&conflict_id);
        }
        let seat: String = literal(context.get("seatId").cloned().unwrap_or(Value::Null))?;
        let remaining = context.get("remaining").and_then(Value::as_i64).unwrap_or_default();
        let entries: Vec<IdGenerationKey> = literal(context.get("entries").cloned().unwrap_or(json!([])))?;
        let entry = entries.iter().find(|entry| entry.id == option);
        let live = match (entry, self.state.instances.get(option)) {
            (Some(entry), Some(card)) => entry.generation == card.entry_generation && entry.key == card.secret_key,
            _ => false,
        };
        if !live || remaining <= 0 {
            return Err(EngineError::Rejected("That inspected entry changed.".to_owned()));
        }
        let card = self.instance(option)?;
        if deep_scan {
            if card.zone != ZoneName::Hand || self.zone_seat(card) != seat {
                return Err(EngineError::Rejected("Choose an inspected hand card.".to_owned()));
            }
            self.move_zone(option, ZoneName::Deck)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(option)?;
            card.face_down = true;
            card.secret_key = format!("deck-{option}-{serial}");
            let mut order: Vec<String> = self.state.deck_order.get(&seat).into_iter().flatten()
                .filter(|id| id.as_str() != option).cloned().collect();
            order.push(option.to_owned());
            self.set_deck_order(&seat, order)?;
        } else {
            if !self.reviewed_contingency(card, &seat)? {
                return Err(EngineError::Rejected("Choose an inspected contingency.".to_owned()));
            }
            self.remove_instance(option, ZoneName::Discard)?;
            self.instance_mut(option)?.face_down = false;
        }
        let rest: Vec<_> = entries.iter().filter(|entry| entry.id != option).cloned().collect();
        let mut next = object(context)?;
        next.insert("remaining".to_owned(), json!(remaining - 1));
        next.insert("entries".to_owned(), json!(entry_refs(&rest)));
        self.prompt_inspection_verdict(actor, &Value::Object(next))
    }
}
