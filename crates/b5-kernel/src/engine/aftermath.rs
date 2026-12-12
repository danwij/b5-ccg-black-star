//! The aftermath round (gameplay spine, milestone 7): `aftermathLegal`, the aftermath prompt and
//! its answers, the advance to the next seat, and `cleanupCurrent` with `cleanupConflict`.
//! Playing the card is in `aftermath_play` (milestone 25). Untranslated card mechanisms are sound
//! guards: each is refused at the point TypeScript would call it.

use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal},
};
use crate::model::{
    AbilityName, AftermathBehavior, BetterPlaceOrAloneOrPundits, CardInstance, CardType, OpportunityOrRise, CommitmentRole, ConflictPolicyKind, ConflictState, ConflictStateAftermathOutcome,
    ConflictStateStatus, ContinuityCardPolicy, JsNumber, MarkName, OperationRecord, PhaseName,
    ResponseCardPolicy, TurnRuleKind, ZoneName,
};
use serde_json::{Map, Value, json};
use std::borrow::Cow;

// ts: Engine.aftermathConflictContext
/// The conflict as an aftermath sees it: a recorded outcome margin makes it won by that much.
pub(super) fn aftermath_conflict_context(conflict: &ConflictState) -> EngineResult<Cow<'_, ConflictState>> {
    let Some(margin) = conflict.aftermath_outcome.as_ref().and_then(|outcome| outcome.margin) else {
        return Ok(Cow::Borrowed(conflict));
    };
    let mut changed = conflict.clone();
    if conflict.multi_side {
        for (seat, strength) in conflict.sides.iter() {
            if *seat != conflict.initiator_seat {
                changed.opposition = changed.opposition.max(*strength);
            }
        }
    }
    changed.won = Some(true);
    changed.support = changed.opposition + margin;
    changed.sides.insert(conflict.initiator_seat.clone(), changed.support)?;
    Ok(Cow::Owned(changed))
}

fn truthy(flag: Option<bool>) -> bool {
    flag.unwrap_or(false)
}

/// The serialized name of a unit enum, for comparisons TypeScript makes between strings.
fn spelled<T: serde::Serialize>(value: &T) -> Option<String> {
    match serde_json::to_value(value) {
        Ok(Value::String(text)) => Some(text),
        _ => None,
    }
}

fn text_is(value: &Option<String>) -> Option<&str> {
    value.as_deref().filter(|text| !text.is_empty())
}

impl Engine {
    // ts: Engine.continuityCultureEligible and conflictParticipationUnrestricted
    fn continuity_culture_eligible(&self, conflict: &ConflictState) -> EngineResult<bool> {
        let behavior = get_behavior(Some(&conflict.behavior_id))?;
        let unrestricted = behavior.as_ref().and_then(|b| b.conflict.as_ref()).is_some_and(|effect| {
            effect.support_only_trait.as_ref().is_none_or(String::is_empty)
                && effect.participant_any_traits.as_ref().is_none_or(Vec::is_empty)
                && effect.participation_require_bold_trait.as_ref().is_none_or(String::is_empty)
                && !truthy(effect.participation_require_actor_race_fleets)
                && !truthy(effect.oppose_only_target_race)
                && !truthy(effect.single_highest_participation)
                && !truthy(effect.participation_require_initiator_race)
                && !truthy(effect.original_race_characters_only)
                && !truthy(effect.attacks_only_by_war_fleets)
                && !truthy(effect.racial_fleet_skirmish)
                && !truthy(effect.limited_strike)
        });
        Ok(!unrestricted && self.state.operations.iter().any(|receipt| {
            receipt.conflict_id.as_deref() == Some(conflict.id.as_str())
                && receipt.seat_id == conflict.initiator_seat && !receipt.reversed && receipt.amount > 0
                && matches!(receipt.kind, crate::model::OperationKind::GainInfluence | crate::model::OperationKind::PowerBonus)
        }))
    }

    // ts: Engine.currentResolving, outside an aftermath play
    pub(crate) fn current_resolving(&self) -> EngineResult<Option<&ConflictState>> {
        let id = match self.state.resolving_conflict_id.as_deref() {
            Some(id) => Some(id),
            None => {
                let cursor = usize::try_from(self.state.cursor)
                    .map_err(|_| EngineError::Invariant("cursor is negative"))?;
                let last = self.state.resolution_queue.len().saturating_sub(1);
                self.state
                    .resolution_queue
                    .get(cursor.min(last))
                    .map(String::as_str)
            }
        };
        Ok(self
            .state
            .conflicts
            .iter()
            .find(|conflict| Some(conflict.id.as_str()) == id))
    }

    // ts: Engine.supportingFleetLeadersBySeat
    /// Each seat's leaders in first-commitment order, as TypeScript's Map keeps them.
    pub(super) fn supporting_fleet_leaders_by_seat(
        &self,
        conflict: &ConflictState,
    ) -> EngineResult<Vec<(String, Vec<String>)>> {
        let live_card = |entry: &crate::model::Commitment| {
            self.state.instances.get(&entry.instance_id).filter(|card| {
                entry.entry_generation.is_none_or(|generation| generation == card.entry_generation)
                    && super::helpers::action_active(&self.state, entry.card_action_id.as_deref())
            })
        };
        let mut fleets = Vec::new();
        for entry in &conflict.commitments {
            if let Some(card) = live_card(entry)
                && self.def(card)?.primary_type == CardType::Fleet
            {
                fleets.push(card.id.as_str());
            }
        }
        let mut seen: Vec<&str> = Vec::new();
        let mut by_seat: Vec<(String, Vec<String>)> = Vec::new();
        for entry in &conflict.commitments {
            let Some(card) = live_card(entry) else { continue; };
            if card.zone != ZoneName::Support || seen.contains(&card.id.as_str())
                || self.def(card)?.primary_type != CardType::Character
            {
                continue;
            }
            let led_committed_fleet = super::stat_reads::led_fleet_ids(&self.state, card).iter()
                .any(|id| fleets.contains(id))
                || entry.role == CommitmentRole::Leader
                    && entry.leading_fleet_id.as_deref().is_some_and(|id| fleets.contains(&id));
            if led_committed_fleet {
                seen.push(card.id.as_str());
                match by_seat.iter_mut().find(|(seat, _)| *seat == card.controller_seat) {
                    Some((_, list)) => list.push(card.id.clone()),
                    None => by_seat.push((card.controller_seat.clone(), vec![card.id.clone()])),
                }
            }
        }
        Ok(by_seat)
    }

    // ts: Engine.promptAftermath
    pub(crate) fn prompt_aftermath(&mut self) -> EngineResult<()> {
        let seats = self.turn_order();
        if seats
            .iter()
            .all(|seat| self.state.aftermath_marks.contains(seat))
            && self.state.aftermath_marks.len() == seats.len()
        {
            return self.cleanup_current();
        }
        let cursor = usize::try_from(self.state.cursor)
            .map_err(|_| EngineError::Invariant("cursor is negative"))?;
        let seat_id = cursor
            .checked_rem(seats.len())
            .and_then(|index| seats.get(index))
            .ok_or(EngineError::Invariant("no seat takes the aftermath"))?
            .clone();
        let conflict = self
            .current_resolving()?
            .map(|conflict| conflict.id.clone());
        let mut options = vec![json!({ "id": "pass", "label": "Pass aftermath" })];
        for source in self.valens_war_sources(Some(&seat_id))? {
            options.push(json!({
                "id": format!("valens-war:{source}"),
                "label": "Discard Valen's War to halve an elder power and gain 2 influence",
            }));
        }
        if let Some(conflict) = conflict {
            let hand: Vec<String> = self
                .hand(&seat_id)?
                .iter()
                .map(|card| card.id.clone())
                .collect();
            for card in hand {
                if self.response_kulan_aftermath(&seat_id, &card, &conflict)? {
                    options.push(json!({
                        "id": format!("kulan-aftermath:{card}"),
                        "label": "Put Kulan into play after winning a Crusade conflict",
                    }));
                }
                if self.fleet_aftermath_entry_legal(&seat_id, &card, &conflict)? {
                    let definition = self.def(self.aftermath_card(&card)?)?;
                    let name = &definition.name;
                    options.push(json!({
                        "id": format!("fleet-aftermath:{card}"),
                        "label": format!("Put {name} into play after winning this conflict"),
                    }));
                }
                if self.aftermath_legal(&seat_id, &card, &conflict)? {
                    let name = self.def(self.aftermath_card(&card)?)?.name.clone();
                    let mut option = Map::new();
                    option.insert("id".to_owned(), json!(format!("aftermath:{card}")));
                    option.extend(self.aftermath_option_previews(&seat_id, &card, &conflict, None)?);
                    option.insert("label".to_owned(), json!(format!("Play {name}")));
                    options.push(Value::Object(option));
                }
            }
        }
        let partial = json!({
            "chooserSeat": seat_id,
            "kind": "aftermath",
            "optional": false,
            "visibility": "public",
            "prompt": "Play an aftermath or pass.",
            "publicPrompt": format!("{} may play an aftermath.", self.name(&seat_id)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("aftermath"));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    fn aftermath_card(&self, id: &str) -> EngineResult<&CardInstance> {
        self.state
            .instances
            .get(id)
            .ok_or(EngineError::Invariant("an aftermath card is missing"))
    }

    // ts: Engine.fleetAftermathEntryLegal
    pub(super) fn fleet_aftermath_entry_legal(
        &self,
        actor: &str,
        card: &str,
        conflict: &str,
    ) -> EngineResult<bool> {
        let card = self.aftermath_card(card)?;
        let conflict = self.conflict(conflict)?;
        let behavior = self.behavior(card)?;
        let Some(spec) = behavior.as_ref().and_then(|behavior| {
            behavior.fleet.as_ref().and_then(|fleet| fleet.aftermath_entry.as_ref())
                .or_else(|| {
                    behavior.character.as_ref().and_then(|card| card.aftermath_entry.as_ref())
                })
        }) else {
            return Ok(false);
        };
        if self.zone_seat(card) != actor
            || card.zone != ZoneName::Hand
            || conflict.status != ConflictStateStatus::Resolved
            || conflict.won != Some(true)
            || conflict.initiator_seat != actor
        {
            return Ok(false);
        }
        let definition = self.def(card)?;
        if self.reader().effective_influence_rating(faction(&self.state, actor)?)?
            < spec.minimum_influence.0
            || !self.identity_allows(&definition, Some(actor))?
            || self.entry_mark_gain_prohibited(&definition, actor)?
        {
            return Ok(false);
        }
        let trait_name = spec.r#trait.to_lowercase();
        if let Some(traits) = &conflict.initiating_card_traits {
            return Ok(traits.iter().any(|entry| entry.to_lowercase().contains(&trait_name)));
        }
        let Some(printed) = text_is(&conflict.card_instance_id)
            .and_then(|id| self.state.instances.get(id)) else {
            return Ok(false);
        };
        Ok(self.def(printed)?.bold_traits.iter()
            .any(|entry| entry.to_lowercase().contains(&trait_name)))
    }

    fn finish_fleet_aftermath_entry(
        &mut self,
        actor: &str,
        card_id: &str,
    ) -> EngineResult<()> {
        self.enter_play_by(
            card_id, ZoneName::Support, actor, actor, super::entry::EntryMethod::PutIntoPlay,
        )?;
        let card = self.instance(card_id)?;
        let name = self.def(card)?.name.clone();
        let play = literal(json!({
            "definitionId": card.definition_id,
            "instanceId": card.id,
            "generation": card.entry_generation,
            "playerSeat": actor,
            "turn": self.state.turn,
        }))?;
        self.state.special_card_play_history.get_or_insert_default().push(play);
        self.state.aftermath_marks.clear();
        self.log("public", &format!("{} puts {name} into play after the conflict.", self.name(actor)), None)?;
        self.advance_aftermath_round()
    }

    /// The previews a playable aftermath's option carries, in TypeScript's key order; `selected`
    /// is the target of an aftermath-target option. Each is absent unless its card is one it
    /// measures.
    pub(crate) fn aftermath_option_previews(
        &self,
        actor: &str,
        card: &str,
        conflict: &str,
        selected: Option<&str>,
    ) -> EngineResult<Map<String, Value>> {
        let card = self.aftermath_card(card)?;
        let conflict = self
            .state
            .conflicts
            .iter()
            .find(|entry| entry.id == conflict)
            .ok_or(EngineError::Invariant("an aftermath's conflict is missing"))?;
        let mut out = Map::new();
        let Some(behavior) = self.behavior(card)? else {
            return Ok(out);
        };
        let safe = self.public_development_quote_safe();
        if selected.is_none() {
            if let Some(quote) = self.resolution_aftermath_preview(actor, card, conflict)? {
                out.insert("aftermathResolution".to_owned(), quote);
            }
            if let Some(quote) = self.currency_aftermath_preview(actor, card, conflict)? {
                out.insert("currencyAftermath".to_owned(), quote);
            }
            if let Some(quote) = self.ability_aftermath_preview(actor, card, conflict)? {
                out.insert("abilityAftermath".to_owned(), quote);
            }
        }
        if let Some(quote) = self.elder_development_previews(actor, card, conflict, selected)? {
            out.insert("elderDevelopment".to_owned(), quote);
        }
        if let Some(quote) = self.aftermath_development_previews(actor, card, conflict, selected)? {
            out.insert("aftermathDevelopment".to_owned(), quote);
        }
        // extraFreeDraw
        if selected.is_none()
            && safe
            && let Some(count) = behavior.aftermath.as_ref().and_then(|a| a.optional_free_draw_count)
                .filter(|count| crate::model::js::truthy_number(count.0))
        {
            let (_, maximum) = self.free_draw_counts(actor)?;
            out.insert("extraFreeDraw".to_owned(), json!({
                "gain": super::helpers::safe_integer((count.0 - maximum).max(0.0), "extraFreeDraw: gain")?,
                "deckCount": self.deck(actor).len(),
            }));
        }
        if let Some(quote) = self.aftermath_mark_previews(actor, card, selected, conflict)? {
            out.insert("markDevelopmentChoices".to_owned(), quote);
        }
        Ok(out)
    }

    // ts: Engine.directConflictReceipts
    pub(crate) fn direct_conflict_receipts(&self, conflict: &ConflictState) -> EngineResult<Vec<String>> {
        let source = conflict.card_instance_id.as_ref().and_then(|id| self.state.instances.get(id));
        if conflict.irreversible_effect_reason.as_deref().is_some_and(|reason| !reason.is_empty()) {
            return Ok(Vec::new());
        }
        if let Some(card) = source
            && self.reader().card_irrevocable(card)?
        {
            return Ok(Vec::new());
        }
        let direct: Vec<&OperationRecord> = self.state.operations.iter()
            .filter(|op| op.conflict_id.as_deref() == Some(conflict.id.as_str())
                && op.aftermath_play_id.as_deref().is_none_or(str::is_empty)
                && !op.reversed)
            .collect();
        for op in &direct {
            if op.kind == crate::model::OperationKind::MarkGrant
                && let Some(mark) = op.mark
                && self.purge_mark_blocked(mark)?
            {
                return Ok(Vec::new());
            }
        }
        Ok(direct.into_iter()
            .filter(|op| !truthy(op.homeworld_bonus)
                && op.causal_rule_id.as_deref().is_none_or(str::is_empty)
                && op.reversible)
            .map(|op| op.id.clone())
            .collect())
    }

    // ts: Engine.resolutionAftermathPreview
    /// `None` is TypeScript's `undefined`: no preview for this card.
    pub(crate) fn resolution_aftermath_preview(
        &self,
        actor: &str,
        source: &CardInstance,
        conflict: &ConflictState,
    ) -> EngineResult<Option<Value>> {
        let behavior = self.behavior(source)?;
        let Some(kind) = behavior.as_ref().and_then(|b| b.aftermath.as_ref()?.resolution_change) else {
            return Ok(None);
        };
        if !self.public_development_quote_safe() {
            return Ok(None);
        }
        let name = match kind {
            BetterPlaceOrAloneOrPundits::BetterPlace => "better-place",
            BetterPlaceOrAloneOrPundits::Alone => "alone",
            BetterPlaceOrAloneOrPundits::Pundits => "pundits",
        };
        let payers = self.resolution_aftermath_payers(actor, conflict, name)?;
        let mut influence = Map::new();
        for payer in &payers {
            let fee = if kind == BetterPlaceOrAloneOrPundits::Pundits { self.host_rotate_influence_cost(payer)? } else { 0.0 };
            influence.insert(payer.id.clone(), json!(JsNumber(fee)));
        }
        let (seat, definition) = (faction(&self.state, actor)?, self.def(source)?);
        let cost = (self.shadow_card_surcharge(seat, &definition)? - self.mark_required_play_discount(seat, &definition)?).max(0.0);
        let mut effects = Vec::new();
        let mut modeled = true;
        let mut followups = None;
        match kind {
            BetterPlaceOrAloneOrPundits::BetterPlace => {
                (effects, modeled) = self.reversal_operation_preview(&self.direct_conflict_receipts(conflict)?)?;
            }
            BetterPlaceOrAloneOrPundits::Alone => {
                for card in self.alone_victims(conflict) {
                    effects.push(json!({
                        "kind": "damage", "seatId": card.controller_seat, "targetRef": card.id,
                        "amount": faction(&self.state, &card.controller_seat)?.unrest,
                    }));
                }
            }
            BetterPlaceOrAloneOrPundits::Pundits => {
                let mut rows = Vec::new();
                for count in [1, 4] {
                    if count > payers.len() {
                        continue;
                    }
                    let mut trial = self.clone();
                    trial.conflict_mut(&conflict.id)?.aftermath_outcome = Some(ConflictStateAftermathOutcome {
                        id: "preview".to_owned(),
                        margin: (count >= 4).then_some(10),
                    });
                    let mut opened = Vec::new();
                    for card in self.hand(actor)? {
                        if card.id != source.id
                            && trial.aftermath_legal(actor, &card.id, &conflict.id)?
                            && !self.aftermath_legal(actor, &card.id, &conflict.id)?
                        {
                            opened.push(card.definition_id.clone());
                        }
                    }
                    rows.push(json!({"count": count, "definitionIds": opened}));
                }
                followups = Some(rows);
            }
        }
        let mut out = Map::new();
        out.insert("kind".to_owned(), json!(name));
        out.insert("payments".to_owned(), json!(payers.iter().map(|card| &card.id).collect::<Vec<_>>()));
        out.insert("paymentInfluence".to_owned(), Value::Object(influence));
        out.insert("influenceCost".to_owned(), json!(JsNumber(cost)));
        out.insert("fullyModeled".to_owned(), json!(modeled));
        out.insert("effects".to_owned(), Value::Array(effects));
        if let Some(rows) = followups {
            out.insert("followups".to_owned(), Value::Array(rows));
        }
        Ok(Some(Value::Object(out)))
    }

    // ts: Engine.aftermathLegal
    pub(crate) fn aftermath_legal(
        &self,
        seat_id: &str,
        card_id: &str,
        conflict_id: &str,
    ) -> EngineResult<bool> {
        match self.state.instances.get(card_id) {
            Some(card) => self.with_reaction_budget_read(seat_id, card, |engine| {
                engine.aftermath_legal_with_budget_quote(seat_id, engine.state.instances.get(card_id), conflict_id)
            }),
            None => self.aftermath_legal_with_budget_quote(seat_id, None, conflict_id),
        }
    }

    // ts: Engine.activeConflictPolicies
    fn live_conflict_policies(
        &self,
        kind: ConflictPolicyKind,
    ) -> impl Iterator<Item = &crate::model::ConflictPolicyEffect> {
        let turn = self.state.turn;
        self.state
            .conflict_policies
            .iter()
            .flatten()
            .filter(move |effect| {
                effect.kind == kind && effect.start_turn <= turn && effect.end_turn >= turn
            })
    }

    // ts: Engine.aftermathProtected
    // ts: Engine.surrenderPair
    pub(crate) fn surrender_pair(&self, conflict: &ConflictState) -> Option<[String; 2]> {
        let location = conflict.target_location_id.as_deref().and_then(|id| self.state.instances.get(id));
        let defender = conflict
            .war_defender_seat
            .clone()
            .or_else(|| conflict.target_faction_seat.clone())
            .or_else(|| location.and_then(|card| card.captured_from_seat.clone()))
            .or_else(|| location.map(|card| card.controller_seat.clone()))?;
        (conflict.war && !defender.is_empty() && defender != conflict.initiator_seat)
            .then(|| [conflict.initiator_seat.clone(), defender])
    }

    // ts: Engine.benefitPayers
    pub(crate) fn benefit_payers(&self, actor: &str, kind: OpportunityOrRise) -> EngineResult<Vec<&CardInstance>> {
        let ambassador = faction(&self.state, actor)?.ambassador_instance_id.as_deref();
        let mut payers = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            let definition = self.def(card)?;
            if definition.primary_type != CardType::Character
                || !self.search_cost_character_ready(actor, card)?
                || !self.can_rotate_card_for_cost(card)?
            {
                continue;
            }
            let eligible = match kind {
                OpportunityOrRise::Opportunity => self.has_character_trait(Some(card), &definition, "Corporate")?,
                OpportunityOrRise::Rise => {
                    ambassador != Some(card.id.as_str())
                        && self.reader().current_ability(card, &definition, AbilityName::Intrigue)? >= 3.0
                }
            };
            if eligible {
                payers.push(card);
            }
        }
        Ok(payers)
    }

    // ts: Engine.mostOpposition
    pub(crate) fn most_opposition(&self, conflict: &ConflictState) -> EngineResult<Option<String>> {
        let totals = match &conflict.resolved_opposition_by_seat {
            Some(totals) => totals.clone(),
            None => self.opposition_providers(conflict)?,
        };
        let max = totals.values().copied().fold(0, i64::max);
        let mut best = totals.iter().filter(|(_, amount)| **amount == max && **amount > 0);
        Ok(match (best.next(), best.next()) {
            (Some((seat, _)), None) => Some(seat.clone()),
            _ => None,
        })
    }

    pub(crate) fn aftermath_protected(&self, seat: &str) -> bool {
        self.live_conflict_policies(ConflictPolicyKind::ProtectAftermath)
            .any(|effect| effect.seat_id == seat)
    }

    // ts: Engine.aftermathNameBanned
    pub(crate) fn aftermath_name_banned(&self, name: &str, seat: &str) -> bool {
        !name.is_empty()
            && self
                .state
                .aftermath_negation_bans
                .iter()
                .flatten()
                .any(|ban| ban.name == name && ban.seat == seat && ban.turn == self.state.turn)
    }

    /// Whether a mark requirement holds for the seat.
    fn marks_suffice(&self, seat: &str, mark: MarkName, needed: f64) -> EngineResult<bool> {
        Ok(self.faction_mark_total(faction(&self.state, seat)?, mark)? >= needed)
    }

    // ts: Engine.hiddenAgentParticipants
    pub(crate) fn hidden_agent_participants(
        &self,
        actor: &str,
        conflict: &ConflictState,
    ) -> Vec<String> {
        let mut seats: Vec<String> = Vec::new();
        let historical = conflict.historical_participant_seats.iter().flatten();
        for id in historical.chain(conflict.commitments.iter().map(|entry| &entry.seat_id)) {
            if id != actor
                && !seats.contains(id)
                && active_factions(&self.state).any(|seat| &seat.seat_id == id)
            {
                seats.push(id.clone());
            }
        }
        seats
    }

    // ts: Engine.combatSearchRanger
    pub(crate) fn combat_search_ranger(
        &self,
        actor: &str,
        conflict: &ConflictState,
    ) -> EngineResult<Option<&CardInstance>> {
        let ambassador = faction(&self.state, actor)?.ambassador_instance_id.as_deref();
        for entry in self.resolution_participant_entries(conflict) {
            if entry.role != CommitmentRole::Support || entry.seat_id != actor {
                continue;
            }
            let Some(card) = self.state.instances.get(&entry.instance_id) else {
                continue;
            };
            // `/Ranger One/i`
            if self.in_play(card)
                && card.controller_seat == actor
                && ambassador != Some(card.id.as_str())
                && self.effective_bold_traits(card)?.iter().any(|name| {
                    format!(" {} ", name.to_lowercase().replace(|c: char| !c.is_ascii_alphanumeric(), " "))
                        .contains(" ranger one ")
                })
            {
                return Ok(Some(card));
            }
        }
        Ok(None)
    }

    // ts: Engine.aftermathLegalWithBudgetQuote
    fn aftermath_legal_with_budget_quote(
        &self,
        seat_id: &str,
        card: Option<&CardInstance>,
        conflict_id: &str,
    ) -> EngineResult<bool> {
        let seat = faction(&self.state, seat_id)?;
        if self.payment_spendable(seat)? < self.agenda_round_fee(seat_id)? {
            return Ok(false);
        }
        if let Some(card) = card {
            let definition = self.def(card)?;
            if self.payment_spendable(seat)? < self.aid_entry_fee(seat_id, &definition, None)? {
                return Ok(false);
            }
        }
        let conflict = self.conflict(conflict_id)?;
        let context = aftermath_conflict_context(conflict)?;
        let conflict = context.as_ref();
        let Some(card) = card else {
            return Ok(false);
        };
        if card.zone != ZoneName::Hand || self.zone_seat(card) != seat_id {
            return Ok(false);
        }
        let definition = self.def(card)?;
        if text_is(&conflict.late_conflict_root_id).is_some() && definition.name == "Further Gains"
        {
            return Ok(false);
        }
        let participant = definition
            .subtypes
            .iter()
            .any(|subtype| subtype.to_ascii_lowercase().contains("participant"));
        if conflict
            .recurring_kind
            .is_some_and(|kind| spelled(&kind).as_deref() == Some("plague"))
            || truthy(conflict.recurring_independent) && !participant
        {
            return Ok(false);
        }
        let lost = card
            .converted_subtypes
            .as_ref()
            .unwrap_or(&definition.subtypes)
            .iter()
            .any(|subtype| subtype.to_lowercase().contains("lost"));
        if lost && conflict.aftermath_outcome.is_some() {
            return Ok(false);
        }
        if lost
            && self
                .live_conflict_policies(ConflictPolicyKind::ForbidLostAftermaths)
                .any(|policy| policy.conflict_id.as_deref() == Some(conflict.id.as_str()))
        {
            return Ok(false);
        }
        // ts: Engine.justinBlocksAftermath
        if lost {
            for source in controlled(&self.state.instances, &conflict.initiator_seat) {
                if self.in_play(source)
                    && !self.host_text_blanked(source)?
                    && self.behavior(source)?.is_some_and(|b| {
                        b.character
                            .as_ref()
                            .is_some_and(|c| truthy(c.forbid_lost_aftermaths_on_own_conflicts))
                    })
                {
                    return Ok(false);
                }
            }
        }
        let rule = self.behavior(card)?;
        let behavior = rule.as_ref().and_then(|rule| rule.aftermath.as_ref());
        if let Some(behavior) = behavior
            && !self.aftermath_conditions(seat_id, behavior, conflict)?
        {
            return Ok(false);
        }
        let Some(behavior) = behavior else {
            return Ok(false);
        };
        if truthy(behavior.conflict_conversion_only)
            || conflict.status == ConflictStateStatus::Canceled
            || conflict.won.is_none()
            || !self.play_definition_allowed(&definition, Some(seat_id))?
        {
            return Ok(false);
        }
        let alone = behavior.resolution_change == Some(BetterPlaceOrAloneOrPundits::Alone);
        match behavior.resolution_change {
            Some(BetterPlaceOrAloneOrPundits::BetterPlace) => {
                if self.resolution_aftermath_payers(seat_id, conflict, "better-place")?.is_empty() {
                    return Ok(false);
                }
            }
            Some(BetterPlaceOrAloneOrPundits::Pundits) => {
                let seat = faction(&self.state, seat_id)?;
                let budget = self.payment_spendable(seat)?
                    - (self.shadow_card_surcharge(seat, &definition)?
                        - self.mark_required_play_discount(seat, &definition)?)
                    .max(0.0);
                let mut affordable = false;
                for payer in self.resolution_aftermath_payers(seat_id, conflict, "pundits")? {
                    affordable |= self.host_rotate_influence_cost(payer)? <= budget;
                }
                if !affordable {
                    return Ok(false);
                }
            }
            Some(BetterPlaceOrAloneOrPundits::Alone) => {
                for victim in self.alone_victims(conflict) {
                    if self.aftermath_protected(&victim.controller_seat)
                        || self.aftermath_name_banned(&definition.name, &victim.controller_seat)
                    {
                        return Ok(false);
                    }
                }
            }
            None => {}
        }
        // A recorded outcome counts as won for the card's own outcome filter.
        let won = conflict.aftermath_outcome.is_some() || conflict.won == Some(true);
        if let Some(margin) = behavior.won_margin_at_least {
            let rival = if conflict.multi_side {
                conflict
                    .sides
                    .iter()
                    .filter(|(side, _)| side.as_str() != conflict.initiator_seat)
                    .fold(conflict.opposition, |most, (_, value)| most.max(*value))
            } else {
                conflict.opposition
            };
            if ((conflict.support - rival) as f64) < margin.0 {
                return Ok(false);
            }
        }
        let targeted = behavior
            .target
            .as_ref()
            .is_some_and(|target| spelled(target).as_deref() != Some("none"));
        if !alone && !targeted && self.aftermath_name_banned(&definition.name, seat_id) {
            return Ok(false);
        }
        if !self.casualty_settlement_legal(seat_id, behavior, conflict)? {
            return Ok(false);
        }
        if truthy(behavior.war_surrender) {
            let Some([first, second]) = self.surrender_pair(conflict) else {
                return Ok(false);
            };
            if !self.war_end_target_allowed(seat_id, [&first, &second])?
                || self.aftermath_protected(&first)
                || self.aftermath_protected(&second)
            {
                return Ok(false);
            }
        }
        if let Some(kind) = behavior.benefit_settlement {
            let illegal = self.benefit_payers(seat_id, kind)?.is_empty()
                || (kind == OpportunityOrRise::Opportunity && self.most_opposition(conflict)?.is_none())
                || (kind == OpportunityOrRise::Rise && {
                    let ambassador = self.ambassador_card(faction(&self.state, seat_id)?);
                    conflict.initiator_seat != seat_id
                        || match ambassador {
                            None => true,
                            Some(card) => !self.search_cost_character_ready(seat_id, card)?
                                || !self.can_rotate_card_for_cost(card)?,
                        }
                });
            if illegal {
                return Ok(false);
            }
        }
        if truthy(behavior.once_per_turn_global) {
            let id = rule.as_ref().map(|rule| rule.id.clone());
            for play in &self.state.aftermath_plays {
                if play.turn == Some(self.state.turn)
                    && self.played_behavior_id(&play.definition_id)? == id
                {
                    return Ok(false);
                }
            }
        }
        if truthy(behavior.require_both_elder_mark_plays)
            && !(self.played_mark_this_turn(MarkName::Shadow, None)?
                && self.played_mark_this_turn(MarkName::Vorlon, None)?)
        {
            return Ok(false);
        }
        if let Some(required) = text_is(&behavior.require_event_during_conflict) {
            let mut found = false;
            for play in &self.state.event_plays {
                if !play.reversed
                    && play.turn == Some(self.state.turn)
                    && play
                        .conflict_ids
                        .as_ref()
                        .is_some_and(|ids| ids.contains(&conflict.id))
                    && self.played_behavior_id(&play.definition_id)?.as_deref() == Some(required)
                {
                    found = true;
                    break;
                }
            }
            if !found {
                return Ok(false);
            }
        }
        if let Some(name) = text_is(&behavior.require_conflict_named_influence_gain) {
            let Some(printed) = text_is(&conflict.card_instance_id) else {
                return Ok(false);
            };
            if self.def(self.aftermath_card(printed)?)?.name != name
                || !self.state.operations.iter().any(|op| {
                    let kind = spelled(&op.kind);
                    op.conflict_id.as_deref() == Some(conflict.id.as_str())
                        && !op.reversed
                        && op.amount > 0
                        && (kind.as_deref() == Some("babylonInfluence")
                            || kind.as_deref() == Some("gainInfluence") && op.seat_id == seat_id)
                })
            {
                return Ok(false);
            }
        }
        if let Some(settlement) = &behavior.settlement {
            let kind = spelled(settlement).ok_or(EngineError::Invariant("a settlement kind"))?;
            if !self.settlement_legal(seat_id, &kind, conflict)? {
                return Ok(false);
            }
        }
        if let Some(recovery) = &behavior.recovery {
            match spelled(recovery).as_deref() {
                Some("enhancements") => {
                    if !self.crystal_participant(seat_id, conflict)? {
                        return Ok(false);
                    }
                }
                Some("loyal-character")
                    if conflict.initiator_seat != seat_id
                        || text_is(&conflict.target_faction_seat).is_some()
                        || text_is(&conflict.target_card_id).is_some()
                        || text_is(&conflict.target_location_id).is_some()
                        || text_is(&conflict.target_race).is_some()
                        || self.state.operations.iter().any(|op| {
                            op.conflict_id.as_deref() == Some(conflict.id.as_str())
                                && text_is(&op.aftermath_play_id).is_none()
                                && op.seat_id == seat_id
                                && !op.reversed
                                && op.amount > 0
                                && matches!(
                                    spelled(&op.kind).as_deref(),
                                    Some("gainInfluence" | "powerBonus")
                                )
                        }) =>
                {
                    return Ok(false);
                }
                _ => {}
            }
        }
        if let Some(spec) = behavior.attack_mark
            && self.attack_mark_choices(seat_id, &conflict.id, spec)?.is_empty()
        {
            return Ok(false);
        }
        if truthy(behavior.hidden_agent)
            && (conflict.initiator_seat != seat_id
                || self.hidden_agent_participants(seat_id, conflict).is_empty())
        {
            return Ok(false);
        }
        if let Some(margin) = behavior.failed_margin_at_least {
            let rival = if conflict.multi_side {
                conflict
                    .sides
                    .iter()
                    .filter(|(side, _)| side.as_str() != conflict.initiator_seat)
                    .fold(0, |most, (_, value)| most.max(*value))
            } else {
                conflict.opposition
            };
            if conflict.won != Some(false) || ((rival - conflict.support) as f64) < margin.0 {
                return Ok(false);
            }
        }
        if self.aftermath_protected(seat_id)
            && !alone
            && !targeted
            && !behavior
                .ops
                .iter()
                .any(|op| op.op() == "offerDiscardedConflict")
        {
            return Ok(false);
        }
        if targeted && let Some(target) = &behavior.target {
            let target = spelled(target)
                .ok_or_else(|| EngineError::Unrepresentable("an aftermath target".to_owned()))?;
            if self
                .aftermath_targets(
                    seat_id,
                    conflict,
                    &target,
                    behavior.require_bold_trait.as_deref(),
                    Some(behavior),
                )?
                .is_empty()
            {
                return Ok(false);
            }
        }
        if matches!(
            spelled(&definition.identity_class).as_deref(),
            Some("unique" | "limited")
        ) && !self.identity_allows(&definition, None)?
        {
            return Ok(false);
        }
        if truthy(behavior.faction_aftermath)
            && behavior
                .casualty_settlement
                .as_ref()
                .and_then(spelled)
                .as_deref()
                != Some("hatred")
        {
            let aimed = if truthy(behavior.require_target_initiator_faction)
                || behavior.target.as_ref().and_then(spelled).as_deref() == Some("initiator-faction")
            {
                conflict.initiator_seat.as_str()
            } else {
                seat_id
            };
            for other in self.state.instances.values() {
                if self.in_play(other)
                    && self
                        .faction_enhancement_targets(other)?
                        .iter()
                        .any(|seat| seat == aimed)
                    && self.def(other)?.identity_key == definition.identity_key
                {
                    return Ok(false);
                }
            }
        }
        if let Some(required) = &behavior.require_conflict_traits_any {
            let traits = match &conflict.initiating_card_traits {
                Some(traits) => traits.clone(),
                None => match text_is(&conflict.card_instance_id)
                    .and_then(|printed| self.state.instances.get(printed))
                {
                    Some(printed) => self.effective_bold_traits(printed)?,
                    None => Vec::new(),
                },
            };
            if !required.iter().any(|wanted| {
                let wanted = wanted.to_lowercase();
                traits.iter().any(|t| t.to_lowercase().contains(&wanted))
            }) {
                return Ok(false);
            }
        }
        if truthy(behavior.require_opposing_character_neutralized)
            && !conflict
                .neutralized_character_entries
                .iter()
                .flatten()
                .any(|neutralized| {
                    conflict.commitments.iter().any(|entry| {
                        entry.instance_id == neutralized.id
                            && entry.role == CommitmentRole::Oppose
                            && entry
                                .entry_generation
                                .is_none_or(|g| g == neutralized.generation)
                    })
                })
        {
            return Ok(false);
        }
        if truthy(behavior.require_opposable) && conflict.multi_side {
            return Ok(false);
        }
        if truthy(behavior.require_babylon4_conflict) && !self.conflict_is_babylon4(conflict)? {
            return Ok(false);
        }
        if behavior.combat_search_policy == Some(crate::model::CombatSearchPolicy::Valen)
            && (text_is(&conflict.card_instance_id).is_none()
                || self.combat_search_ranger(seat_id, conflict)?.is_none())
        {
            return Ok(false);
        }
        if truthy(behavior.require_shadow_war_and_no_elder_marks)
            && (!self.state.shadow_war
                || self.faction_mark_total(seat, MarkName::Shadow)? > 0.0
                || self.faction_mark_total(seat, MarkName::Vorlon)? > 0.0)
        {
            return Ok(false);
        }
        if truthy(behavior.require_own_multiple_neutralized_in_conflict)
            && !conflict
                .neutralized_character_entries
                .iter()
                .flatten()
                .any(|entry| entry.seat_id == seat_id && entry.multiple)
        {
            return Ok(false);
        }
        let surcharge = self.shadow_card_surcharge(seat, &definition)?
            - self.mark_required_play_discount(seat, &definition)?;
        if self.payment_spendable(seat)? < surcharge.max(0.0) {
            return Ok(false);
        }
        if !self.aftermath_outcome_matches(seat_id, behavior, conflict, won)? {
            return Ok(false);
        }
        self.aftermath_remaining_requirements(seat_id, card, behavior, conflict)
    }

    // ts: Engine.babylon4Victories
    pub(crate) fn babylon4_victories(&self, actor: &str) -> EngineResult<usize> {
        let mut wins = 0;
        for conflict in &self.state.conflicts {
            if conflict.status == ConflictStateStatus::Resolved
                && conflict.initiator_seat == actor
                && conflict.won == Some(true)
                && self.conflict_is_babylon4(conflict)?
            {
                wins += 1;
            }
        }
        Ok(wins)
    }

    // ts: Engine.responseToastSeats
    pub(crate) fn response_toast_seats(&self, conflict: &ConflictState) -> EngineResult<Vec<String>> {
        let mut seats = Vec::new();
        for seat in active_factions(&self.state) {
            let mut gained = false;
            for op in &self.state.operations {
                gained = gained
                    || (super::monitored_contracts::wire(&op.kind)? == "gainInfluence"
                        && op.conflict_id.as_deref() == Some(conflict.id.as_str())
                        && op.seat_id == seat.seat_id
                        && op.amount > 0
                        && !op.reversed);
            }
            if gained {
                seats.push(seat.seat_id.clone());
            }
        }
        Ok(seats)
    }

    // ts: Engine.culturalConnectionRaces
    pub(crate) fn cultural_connection_races(
        &self,
        actor: &str,
        conflict: &ConflictState,
    ) -> EngineResult<Vec<String>> {
        let support = match &conflict.resolved_support_by_seat {
            Some(support) => support.clone(),
            None => self.support_providers(conflict)?,
        };
        let supported = |seat: &str| support.get(seat).is_some_and(|total| *total > 0);
        let mut races = std::collections::BTreeSet::new();
        if !supported(actor) {
            return Ok(Vec::new());
        }
        let own = &faction(&self.state, actor)?.race;
        let toasted = self.response_toast_seats(conflict)?;
        for seat in active_factions(&self.state) {
            if seat.seat_id != actor && seat.race != *own && supported(&seat.seat_id) && toasted.contains(&seat.seat_id) {
                races.insert(seat.race.clone());
            }
        }
        Ok(races.into_iter().collect())
    }

    // ts: Engine.politicsSideOptions (the ids; each label is its id)
    pub(crate) fn politics_side_options(&self, actor: &str) -> EngineResult<Vec<String>> {
        let own = self.political_race(faction(&self.state, actor)?);
        let mut options = Vec::new();
        for endpoint in self.civic_endpoints() {
            if endpoint != own
                && self.politics_endpoint_tension(actor, &endpoint)? <= 2
                && !self.politics_endpoint_war(actor, &endpoint)?
                && active_factions(&self.state).any(|f| self.political_race(f) == endpoint && self.at_war(&f.seat_id))
            {
                options.push(endpoint);
            }
        }
        Ok(options)
    }

    /// The requirements `aftermathLegal` reads before it asks whether the card can be played.
    fn aftermath_conditions(
        &self,
        seat_id: &str,
        behavior: &AftermathBehavior,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        let policy = behavior.continuity_policy;
        if policy == Some(ContinuityCardPolicy::TakingSides) && self.politics_side_options(seat_id)?.is_empty() {
            return Ok(false);
        }
        if policy == Some(ContinuityCardPolicy::Culture) && !self.continuity_culture_eligible(conflict)? {
            return Ok(false);
        }
        if policy == Some(ContinuityCardPolicy::Stops)
            && (text_is(&conflict.card_instance_id).is_none()
                || self
                    .state
                    .continuity_stops_played
                    .iter()
                    .flatten()
                    .any(|seat| seat == seat_id))
        {
            return Ok(false);
        }
        if policy == Some(ContinuityCardPolicy::Carnage)
            && self.state.conflicts.iter().any(|other| {
                other.id != conflict.id && other.status == ConflictStateStatus::Initiated
            })
        {
            return Ok(false);
        }
        if behavior.response_policy == Some(ResponseCardPolicy::FirstOne) {
            let mut others = 0.0;
            let seats: Vec<&str> = active_factions(&self.state)
                .map(|entry| entry.seat_id.as_str())
                .filter(|seat| *seat != seat_id)
                .collect();
            for seat in seats {
                others +=
                    self.faction_mark_total(faction(&self.state, seat)?, MarkName::Destiny)?;
            }
            if !self.marks_suffice(seat_id, MarkName::Destiny, f64::max(2.0, others))? {
                return Ok(false);
            }
        }
        if behavior.response_policy == Some(ResponseCardPolicy::Toast)
            && self.response_toast_seats(conflict)?.len() < 2
        {
            return Ok(false);
        }
        let condition = behavior.condition_aftermath.as_ref().and_then(spelled);
        match condition.as_deref() {
            Some("quest") => {
                let named = conflict.initiator_seat == seat_id
                    && conflict.won == Some(true)
                    && match text_is(&conflict.card_instance_id) {
                        Some(printed) => {
                            self.def(self.aftermath_card(printed)?)?.name == "Well of Forever"
                        }
                        None => false,
                    };
                if !named {
                    return Ok(false);
                }
                for wanted in ["Galen", "Isabelle"] {
                    let mut found = false;
                    for card in controlled(&self.state.instances, seat_id) {
                        if card.zone == ZoneName::InnerCircle && self.def(card)?.name == wanted {
                            found = true;
                            break;
                        }
                    }
                    if !found {
                        return Ok(false);
                    }
                }
            }
            Some("universal") => {
                let turn = self.state.turn;
                let gains: i64 = self
                    .state
                    .operations
                    .iter()
                    .filter(|op: &&OperationRecord| {
                        spelled(&op.kind).as_deref() == Some("gainInfluence")
                            && op.seat_id == conflict.initiator_seat
                            && op.effect_turn == Some(turn)
                            && !op.reversed
                    })
                    .map(|op| op.amount)
                    .sum();
                if gains < 3 {
                    return Ok(false);
                }
            }
            Some("consumed") => {
                let initiator = faction(&self.state, &conflict.initiator_seat)?;
                if self.faction_mark_total(initiator, MarkName::Shadow)? < 5.0
                    || self.reader().effective_influence_rating(initiator)?
                        >= self.state.shadow_influence as f64
                {
                    return Ok(false);
                }
            }
            _ => {}
        }
        if truthy(behavior.cultural_connections)
            && self.cultural_connection_races(seat_id, conflict)?.is_empty()
        {
            return Ok(false);
        }
        if truthy(behavior.valens_war)
            && (conflict.initiator_seat != seat_id || self.babylon4_victories(seat_id)? < 6)
        {
            return Ok(false);
        }
        if truthy(behavior.friendless_forgotten) {
            let entries = self.resolution_participant_entries(conflict);
            if !active_factions(&self.state)
                .filter(|seat| seat.seat_id != conflict.initiator_seat)
                .all(|seat| {
                    entries.iter().any(|entry| {
                        entry.seat_id == seat.seat_id && entry.role == CommitmentRole::Oppose
                    })
                })
            {
                return Ok(false);
            }
        }
        if truthy(behavior.sanctuary) && conflict.target_faction_seat.as_deref() != Some(seat_id) {
            return Ok(false);
        }
        if let Some(race) = text_is(&behavior.require_actor_race)
            && faction(&self.state, seat_id)?.race != race
        {
            return Ok(false);
        }
        Ok(true)
    }

    // ts: getBehavior(this.deps.catalog.get(play.definitionId)?.behaviorRefsByRuleset[…])?.id
    fn played_behavior_id(&self, definition_id: &str) -> EngineResult<Option<String>> {
        let Some(definition) = self.content.definition(definition_id) else {
            return Ok(None);
        };
        let reference = definition
            .behavior_refs_by_ruleset
            .get(&self.state.manifest.ruleset_id)
            .map(String::as_str);
        Ok(get_behavior(reference)?.map(|behavior| behavior.id.clone()))
    }

    /// The outcome filters of `aftermathLegal`: the won or lost conflict the card follows.
    fn aftermath_outcome_matches(
        &self,
        seat_id: &str,
        behavior: &AftermathBehavior,
        conflict: &ConflictState,
        won: bool,
    ) -> EngineResult<bool> {
        let rules = self.state.phase == PhaseName::Resolution
            && !self
                .active_turn_rules(TurnRuleKind::IgnoreAftermathOutcome)
                .is_empty();
        let ignore_outcome = rules
            || self.damaged_aftermath_override(conflict, behavior)?
                && match behavior.target.as_ref().and_then(spelled).filter(|t| t != "none") {
                    Some(target) => !self
                        .aftermath_targets(
                            seat_id,
                            conflict,
                            &target,
                            behavior.require_bold_trait.as_deref(),
                            Some(behavior),
                        )?
                        .is_empty(),
                    None => faction(&self.state, seat_id)?.unrest == 5,
                };
        if behavior.use_selected_filter {
            let Some(filter) = &conflict.selected_filter else {
                return Ok(false);
            };
            if spelled(&filter.r#type).as_deref() != Some(conflict.r#type.as_str())
                || (!ignore_outcome && won != filter.won)
            {
                return Ok(false);
            }
        }
        if let Some(options) = &behavior.outcomes_by_type
            && !options.iter().any(|option| {
                option.r#type == conflict.r#type
                    && (ignore_outcome || option.won.is_none_or(|expected| expected == won))
            })
        {
            return Ok(false);
        }
        if truthy(behavior.unity_tokens) && conflict.initiator_seat != seat_id {
            return Ok(false);
        }
        if !ignore_outcome
            && behavior.needs_won.is_some_and(|expected| expected != won)
            && !behavior.use_selected_filter
        {
            return Ok(false);
        }
        if !behavior.use_selected_filter
            && behavior.needs_won == Some(true)
            && conflict.initiator_seat != seat_id
            && !truthy(behavior.any_player_may_play)
            && !behavior.needs_participant
            && !truthy(behavior.require_initiator_gained_influence_from_conflict)
        {
            return Ok(false);
        }
        Ok(true)
    }

    /// The participation, location, influence and mark requirements `aftermathLegal` ends with.
    fn aftermath_remaining_requirements(
        &self,
        seat_id: &str,
        card: &CardInstance,
        behavior: &AftermathBehavior,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        if behavior.recovery == Some(crate::model::AftermathBehaviorRecovery::Enhancements)
            && !self.crystal_participant(seat_id, conflict)?
        {
            return Ok(false);
        }
        if behavior.needs_participant && !truthy(behavior.any_player_may_play) {
            let mut mine = conflict
                .commitments
                .iter()
                .filter(|entry| entry.seat_id == seat_id)
                .peekable();
            if mine.peek().is_none()
                || behavior.needs_supported
                    && !mine.any(|entry| entry.role == CommitmentRole::Support)
            {
                return Ok(false);
            }
        }
        if truthy(behavior.require_own_non_neutralized_participant_fleet)
            && !self
                .participant_fleet_cards(conflict)?
                .iter()
                .any(|fleet| fleet.controller_seat == seat_id && !fleet.neutralized)
        {
            return Ok(false);
        }
        if truthy(behavior.require_location_captured_this_conflict)
            && conflict.locations_captured_ids.is_empty()
        {
            return Ok(false);
        }
        if truthy(behavior.require_location_captured_or_neutralized_this_conflict)
            && conflict.locations_captured_ids.is_empty()
            && conflict.locations_neutralized_ids.is_empty()
        {
            return Ok(false);
        }
        if let Some(need) = &behavior.require_faction_marks
            && !self.entry_mark_requirement_met(seat_id, need, None)?
        {
            return Ok(false);
        }
        if truthy(behavior.require_more_support_than_initiator)
            && self.faction_conflict_support(conflict, seat_id)?
                <= self.faction_conflict_support(conflict, &conflict.initiator_seat)?
        {
            return Ok(false);
        }
        if truthy(behavior.require_war) && !conflict.war {
            return Ok(false);
        }
        let delayed = get_behavior(Some(&conflict.behavior_id))?.is_some_and(|b| {
            b.conflict
                .as_ref()
                .and_then(|c| c.settlement.as_ref())
                .and_then(spelled)
                .as_deref()
                == Some("delay")
        });
        if delayed
            && !truthy(conflict.declaration_blanked_at_reveal)
            && (!behavior.conflict_types.is_empty()
                || behavior.use_selected_filter
                || behavior
                    .outcomes_by_type
                    .as_ref()
                    .is_some_and(|options| !options.is_empty()))
        {
            return Ok(false);
        }
        if !behavior.conflict_types.is_empty()
            && !behavior.conflict_types.contains(&conflict.r#type)
        {
            return Ok(false);
        }
        if let Some(mark) = behavior.require_conflict_participant_has_mark {
            // "Supported by a character with a ... Mark": printed marks count, opposers do not.
            let mut found = false;
            for entry in &conflict.commitments {
                if entry.role != CommitmentRole::Support {
                    continue;
                }
                if let Some(card) = self.state.instances.get(&entry.instance_id)
                    && self.def(card)?.primary_type == CardType::Character
                    && self.mark_total(card, mark)? > 0.0
                {
                    found = true;
                    break;
                }
            }
            if !found {
                return Ok(false);
            }
        }
        let gained = |test: &dyn Fn(&str) -> bool| {
            self.state.operations.iter().any(|entry| {
                spelled(&entry.kind).as_deref() == Some("gainInfluence")
                    && !entry.reversed
                    && entry.conflict_id.as_deref() == Some(conflict.id.as_str())
                    && test(&entry.seat_id)
            })
        };
        let initiator = conflict.initiator_seat.as_str();
        if truthy(behavior.require_non_initiator_gained_influence_from_conflict)
            && !gained(&|seat| seat != initiator)
        {
            return Ok(false);
        }
        if truthy(behavior.require_initiator_gained_influence_from_conflict)
            && !gained(&|seat| seat == initiator)
        {
            return Ok(false);
        }
        if truthy(behavior.require_conflict_target_lost_influence) {
            let target = conflict
                .target_faction_seat
                .as_deref()
                .or_else(|| {
                    text_is(&conflict.target_card_id)
                        .and_then(|id| self.state.instances.get(id))
                        .map(|card| card.controller_seat.as_str())
                })
                .filter(|seat| !seat.is_empty());
            let Some(target) = target else {
                return Ok(false);
            };
            if !self.state.operations.iter().any(|entry| {
                spelled(&entry.kind).as_deref() == Some("loseInfluence")
                    && !entry.reversed
                    && entry.conflict_id.as_deref() == Some(conflict.id.as_str())
                    && entry.seat_id == target
            }) {
                return Ok(false);
            }
        }
        if truthy(behavior.require_initiator_played_sv_mark_card_this_turn)
            && !self.initiator_played_sv_mark_card_this_turn(&conflict.initiator_seat, &conflict.id)?
        {
            return Ok(false);
        }
        // The targets of the card's own kind were found above, which also answers the later
        // repeats of `aftermathTargets`. Two cards ask for another kind.
        if truthy(behavior.target_all_controlled_characters) {
            let target = behavior.target.as_ref().and_then(spelled);
            if self
                .aftermath_targets(
                    seat_id,
                    conflict,
                    target.as_deref().unwrap_or("character"),
                    behavior.require_bold_trait.as_deref(),
                    Some(behavior),
                )?
                .is_empty()
            {
                return Ok(false);
            }
        }
        if behavior
            .ops
            .iter()
            .any(|op| op.op() == "initiatorPowerBonusRotatingMedia")
        {
            let mut media = false;
            for other in controlled(&self.state.instances, seat_id) {
                if matches!(other.zone, ZoneName::Support | ZoneName::InnerCircle)
                    && !other.rotated
                    && !other.neutralized
                    && self.def(other)?.primary_type == CardType::Character
                    && self
                        .effective_bold_traits(other)?
                        .iter()
                        .any(|t| t.to_lowercase().contains("media"))
                {
                    media = true;
                    break;
                }
            }
            if !media {
                return Ok(false);
            }
        }
        if truthy(behavior.require_actor_psi_corps)
            && !faction(&self.state, seat_id)?
                .designations
                .iter()
                .any(|designation| spelled(designation).as_deref() == Some("psi-corps"))
        {
            return Ok(false);
        }
        if let Some(need) = &behavior.require_actor_faction_marks
            && !self.entry_mark_requirement_met(seat_id, need, None)?
        {
            return Ok(false);
        }
        if truthy(behavior.require_conflict_is_babylon4) && !self.conflict_is_babylon4(conflict)? {
            return Ok(false);
        }
        let key = format!("{}:{}", card.definition_id, conflict.id);
        Ok(!(behavior.immediate
            && !truthy(behavior.immediate_per_target)
            && conflict.immediate_aftermaths.contains(&key)))
    }

    /// The casualty settlement clauses of `aftermathLegal`: a Martyr already played, the Soul
    /// Hunters of a harvest and the fleets destroyed for a renowned captain.
    fn casualty_settlement_legal(
        &self,
        seat_id: &str,
        behavior: &AftermathBehavior,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        let Some(kind) = behavior.casualty_settlement.as_ref().and_then(spelled) else {
            return Ok(true);
        };
        match kind.as_str() {
            "martyr" => {
                for play in &self.state.aftermath_plays {
                    if play.player_seat != seat_id || play.conflict_id != conflict.id {
                        continue;
                    }
                    let Some(definition) = self.content.definition(&play.definition_id) else {
                        continue;
                    };
                    let reference = definition
                        .behavior_refs_by_ruleset
                        .get(&self.state.manifest.ruleset_id)
                        .map(String::as_str);
                    if get_behavior(reference)?.is_some_and(|b| {
                        b.aftermath.as_ref().is_some_and(|a| {
                            a.casualty_settlement.as_ref().and_then(spelled).as_deref()
                                == Some("martyr")
                        })
                    }) {
                        return Ok(false);
                    }
                }
            }
            // ts: Engine.casualtySoulHunters
            "harvest" => return Ok(!self.casualty_soul_hunters(seat_id)?.is_empty()),
            // ts: Engine.renownedFleetStrength
            "renowned" => {
                if conflict.support - conflict.opposition < 5 {
                    return Ok(false);
                }
                let mut seen = Vec::new();
                let mut total = 0;
                for attack in self.state.attack_history.iter().flatten() {
                    if attack.turn != self.state.turn
                        || !attack.completed
                        || attack.conflict_id.as_deref() != Some(conflict.id.as_str())
                        || attack.attacker_seat.as_deref() != Some(conflict.initiator_seat.as_str())
                        || attack.target_type.as_deref() != Some("fleet")
                        || attack.neutralized != Some(true)
                    {
                        continue;
                    }
                    let key = (attack.target_id.as_str(), attack.target_generation);
                    if !seen.contains(&key) {
                        seen.push(key);
                        total += attack.target_military.unwrap_or(0);
                    }
                }
                return Ok(total >= 5);
            }
            _ => {}
        }
        Ok(true)
    }

    // ts: Engine.factionConflictSupport
    /// Total support contribution from one seat toward a conflict.
    pub(super) fn faction_conflict_support(&self, conflict: &ConflictState, seat: &str) -> EngineResult<f64> {
        let mut total = 0.0;
        for commitment in conflict
            .commitments
            .iter()
            .chain(conflict.supplied_strength.iter().flatten())
        {
            if commitment.seat_id == seat && commitment.role == CommitmentRole::Support {
                total += self.contribution(commitment, conflict)?;
            }
        }
        Ok(total)
    }

    // ts: Engine.valensWarSources
    pub(crate) fn valens_war_sources(&self, actor: Option<&str>) -> EngineResult<Vec<String>> {
        if self.state.phase != PhaseName::Resolution {
            return Ok(Vec::new());
        }
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !source.face_down
                && !source.neutralized
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| b.aftermath.as_ref().is_some_and(|a| a.valens_war == Some(true)))
                && actor.is_none_or(|actor| source.controller_seat == actor)
            {
                sources.push(source.id.clone());
            }
        }
        Ok(sources)
    }

    // ts: Engine.promptValensWar
    pub(crate) fn prompt_valens_war(&mut self, source_id: &str, after: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let (seat, generation) = (source.controller_seat.clone(), source.entry_generation);
        let choice = self.choice(json!({
            "chooserSeat": seat, "kind": "list", "optional": true, "visibility": "public",
            "prompt": "Discard Valen's War to halve Shadow or Vorlon influence and gain two influence?",
            "publicPrompt": format!("{} may use Valen's War.", self.name(&seat)),
            "options": [
                {"id": "shadow", "label": "Discard; halve Shadow influence and gain 2 influence"},
                {"id": "vorlon", "label": "Discard; halve Vorlon influence and gain 2 influence"},
                {"id": "decline", "label": "Keep Valen's War"},
            ],
            "min": 1, "max": 1,
        }), literal(json!({
            "flow": "valens-war", "sourceId": source_id, "generation": generation, "turn": self.state.turn, "after": after,
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.promptRetainedValensWar
    pub(crate) fn prompt_retained_valens_war(&mut self) -> EngineResult<bool> {
        let (turn, order) = (self.state.turn, self.turn_order());
        let sources = self.valens_war_sources(None)?;
        let source = sources
            .iter()
            .filter_map(|id| self.state.instances.get(id))
            .filter(|card| card.effect_counters.as_ref().and_then(|counters| counters.get("valensWarOffer")) != Some(&turn))
            .min_by_key(|card| order.iter().position(|seat| *seat == card.controller_seat))
            .map(|card| card.id.clone());
        let Some(source) = source else { return Ok(false) };
        self.instance_mut(&source)?.effect_counters.get_or_insert_default().insert("valensWarOffer".to_owned(), turn)?;
        self.prompt_valens_war(&source, "next")?;
        Ok(true)
    }

    // ts: Engine.finishValensWar
    pub(crate) fn finish_valens_war(&mut self, actor: &str, option: &str, pending: &crate::model::PendingChoice) -> EngineResult<()> {
        let resume = &pending.resume;
        let source_id = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let generation = resume.get("generation").and_then(Value::as_i64);
        let after = resume.get("after").and_then(Value::as_str).unwrap_or_default().to_owned();
        let found = self.valens_war_sources(Some(actor))?.contains(&source_id)
            && self.state.instances.get(&source_id).is_some_and(|card| Some(card.entry_generation) == generation);
        if !found || resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn) {
            return Err(EngineError::Rejected("That Valen's War opportunity changed.".to_owned()));
        }
        if option != "decline" {
            let influence = match option {
                "shadow" => self.state.shadow_influence,
                "vorlon" => self.state.vorlon_influence,
                _ => return Err(EngineError::Rejected("Choose an elder power.".to_owned())),
            };
            let amount = crate::model::js::ceil(influence as f64 / 2.0);
            self.remove_instance(&source_id, ZoneName::Discard)?;
            let lose = if option == "shadow" { "loseShadowInfluence" } else { "loseVorlonInfluence" };
            let ops: Vec<crate::model::EffectOp> = literal(json!([{"op": lose, "amount": JsNumber(amount)}, {"op": "gainInfluence", "amount": 2}]))?;
            self.apply_ops(actor, &source_id, &ops, &[])?;
            self.state.aftermath_marks = Vec::new();
        }
        if after == "next" {
            self.resolve_next_conflict()
        } else if option == "decline" {
            self.prompt_aftermath()
        } else {
            self.advance_aftermath_round()
        }
    }

    // ts: Engine.resolveAftermath, with resolveAftermathWithBudgetQuote
    /// The pass and play answers of the aftermath round. A card entering after
    /// the conflict are not translated.
    pub(crate) fn resolve_aftermath(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let card = option.strip_prefix("aftermath:").map(str::to_owned);
        self.with_reaction_budget(actor, card.as_deref(), |engine| {
            engine.resolve_aftermath_with_budget_quote(actor, option)
        })
    }

    // ts: Engine.resolveAftermathWithBudgetQuote
    fn resolve_aftermath_with_budget_quote(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        if let Some(id) = option.strip_prefix("valens-war:") {
            if !self.valens_war_sources(Some(actor))?.iter().any(|source| source == id) {
                return Err(EngineError::Rejected("That Valen's War is unavailable.".to_owned()));
            }
            return self.prompt_valens_war(id, "aftermath");
        }
        if let Some(id) = option.strip_prefix("aftermath:")
            && self.prepare_dark_legacy(actor, id, "aftermath", option)?
        {
            return Ok(());
        }
        let conflict = self
            .current_resolving()?
            .map(|conflict| conflict.id.clone());
        if option == "pass" {
            if !self.state.aftermath_marks.iter().any(|seat| seat == actor) {
                self.state.aftermath_marks.push(actor.to_owned());
            }
            return self.advance_aftermath_round();
        }
        let Some(conflict) = conflict else {
            return self.advance_aftermath_round();
        };
        if let Some(card_id) = option.strip_prefix("kulan-aftermath:") {
            return self.finish_kulan_aftermath(actor, card_id, &conflict);
        }
        if let Some(card_id) = option.strip_prefix("fleet-aftermath:") {
            if !self.state.instances.contains_key(card_id)
                || !self.fleet_aftermath_entry_legal(actor, card_id, &conflict)?
            {
                return Err(EngineError::Rejected(
                    "That card cannot enter in this aftermath window.".to_owned(),
                ));
            }
            return self.finish_fleet_aftermath_entry(actor, card_id);
        }
        // TypeScript takes the rest of any other option as the card.
        let card = option.get("aftermath:".len()..).unwrap_or("").to_owned();
        self.play_aftermath(actor, &card, &conflict)
    }

    // ts: Engine.combatSearchAdvanceAftermath
    fn combat_search_advance_aftermath(&mut self) -> EngineResult<bool> {
        let Some(search) = self.state.combat_search_valen.as_mut() else {
            return Ok(false);
        };
        if search.stage == crate::model::WaitingOrPlaying::Playing {
            self.state.combat_search_valen = None;
            return Ok(false);
        }
        let (actor, card_id, generation) = (search.actor.clone(), search.card_id.clone(), search.generation);
        let live = self.state.instances.get(&card_id).is_some_and(|card| {
            card.entry_generation == generation && card.zone == ZoneName::Hand
        });
        if !live {
            return Err(EngineError::Rejected("The searched Vorlon entry changed.".to_owned()));
        }
        search.stage = crate::model::WaitingOrPlaying::Playing;
        let frame = crate::model::FreeCharacterEntries {
            combat_search_valen: Some(true),
            after_conflict_id: None,
            card_id: card_id.clone(),
            pending: None,
            active_seat: self.state.active_seat.clone(),
            response_queue: self.state.response_queue.clone(),
            response_index: self.state.response_index,
            revealed_this_trigger: self.state.revealed_this_trigger.clone(),
            trigger_serial: self.state.trigger_serial,
            acolyte_uses: self.state.acolyte_uses.clone(),
        };
        self.state.free_character_entries.get_or_insert_with(Vec::new).push(frame);
        self.state.pending = None;
        self.state.acolyte_uses = None;
        self.state.resume_stack.push(crate::model::PremonitionReplaysResumeStack {
            r#type: crate::model::PremonitionReplaysResumeStackType::AfterFreeEntry,
            actor: actor.clone(),
            substantive: false,
        });
        self.finish_sponsor(&actor, &card_id, "faction", &actor)?;
        Ok(true)
    }

    // ts: Engine.omenAdvanceAftermath
    fn omen_advance_aftermath(&mut self) -> EngineResult<bool> {
        while let Some(queue) = self.state.omen_inevitable.as_mut()
            && let Some(last) = queue.last_mut()
        {
            if last.stage == crate::model::WaitingOrPlaying::Waiting {
                last.stage = crate::model::WaitingOrPlaying::Playing;
                let (actor, conflict, selected) = (last.actor.clone(), last.conflict_id.clone(), last.selected_id.clone());
                self.state.resolving_conflict_id = Some(conflict);
                self.state.pending = None;
                self.resolve_aftermath(&actor, &format!("aftermath:{selected}"))?;
                return Ok(true);
            }
            let actor = last.actor.clone();
            queue.pop();
            self.shuffle_owned_deck(&actor, "inevitable-destiny")?;
        }
        Ok(false)
    }

    // ts: Engine.advanceAftermathRound
    pub(crate) fn advance_aftermath_round(&mut self) -> EngineResult<()> {
        if self.combat_search_advance_aftermath()? {
            return Ok(());
        }
        if self.omen_advance_aftermath()? {
            return Ok(());
        }
        for card in self.state.instances.values_mut() {
            card.shadow_play = None;
            card.vorlon_play = None;
        }
        // A public planning world stops before the next player's opportunity.
        if self.context.planning_actor.is_some() {
            return Ok(());
        }
        let seats = self.turn_order();
        if seats
            .iter()
            .all(|seat| self.state.aftermath_marks.contains(seat))
        {
            return self.cleanup_current();
        }
        let count = super::helpers::length_i64(seats.len(), "the seats")?;
        self.state.cursor = (self.state.cursor + 1)
            .checked_rem(count)
            .ok_or(EngineError::Invariant("no seat takes the aftermath"))?;
        self.prompt_aftermath()
    }

    // ts: Engine.cleanupCurrent
    pub(crate) fn cleanup_current(&mut self) -> EngineResult<()> {
        let conflict = self
            .current_resolving()?
            .map(|conflict| conflict.id.clone());
        if let Some(id) = &conflict {
            self.cleanup_conflict(id)?;
        }
        let position = conflict.as_ref().and_then(|id| {
            self.state
                .resolution_queue
                .iter()
                .position(|entry| entry == id)
        });
        self.state.cursor = match position {
            Some(index) => super::helpers::length_i64(index, "the resolution queue")? + 1,
            None => 0,
        };
        self.resolve_next_conflict()
    }

    // ts: Engine.cleanupConflict
    pub(crate) fn cleanup_conflict(&mut self, id: &str) -> EngineResult<()> {
        if spelled(&self.conflict(id)?.status).as_deref() == Some("postponed") {
            return Ok(());
        }
        self.learn_from_conflict(id)?;
        let card = self.conflict(id)?.card_instance_id.clone();
        let sources: Vec<String> = self.state.instances.keys().cloned().collect();
        for source_id in sources {
            let source = self.aftermath_card(&source_id)?;
            if !source.face_down
                || !self.in_play(source)
                || source.attached_to != card
                || !self.behavior(source)?.is_some_and(|b| {
                    b.contingency
                        .as_ref()
                        .is_some_and(|c| c.resolution_outcome.is_some())
                })
            {
                continue;
            }
            let bound = match &source.conflict_contingency_id {
                Some(bound) => bound == id,
                None => !self.state.conflicts.iter().any(|other| {
                    other.id != id
                        && other.card_instance_id == card
                        && matches!(
                            other.status,
                            ConflictStateStatus::Initiated | ConflictStateStatus::Declared
                        )
                }),
            };
            if !bound {
                continue;
            }
            self.remove_instance(&source_id, ZoneName::Discard)?;
            let source = self
                .state
                .instances
                .get_mut(&source_id)
                .ok_or(EngineError::Invariant("a contingency is missing"))?;
            source.face_down = false;
            source.attached_to = None;
        }
        if let Some(card) = card.filter(|card| self.state.instances.contains_key(card)) {
            self.discard_conflict_card(id, &card)?;
        }
        let conflict = self.conflict(id)?;
        let entries = match &conflict.fleet_support_entries {
            Some(_) => None,
            None => {
                let mut entries = Vec::new();
                for entry in &conflict.commitments {
                    if entry.role != CommitmentRole::Support {
                        continue;
                    }
                    let Some(card) = self.state.instances.get(&entry.instance_id) else {
                        continue;
                    };
                    if self.def(card)?.primary_type == CardType::Fleet {
                        entries.push(crate::model::IdGeneration {
                            id: entry.instance_id.clone(),
                            generation: card.entry_generation,
                        });
                    }
                }
                Some(entries)
            }
        };
        let conflict = self.conflict_mut(id)?;
        if let Some(entries) = entries {
            conflict.fleet_support_entries = Some(entries);
        }
        conflict.commitments = Vec::new();
        conflict.immediate_aftermaths = Vec::new();
        Ok(())
    }

    // ts: Engine.learnFromConflict
    /// A Fast Learner's host gains +1 printed in each ability it used to participate, below 5.
    fn learn_from_conflict(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?.clone();
        if conflict.status != ConflictStateStatus::Resolved {
            return Ok(());
        }
        let sources: Vec<String> = self.state.instances.keys().cloned().collect();
        for source_id in sources {
            let source = self.instance(&source_id)?;
            if !self.in_play(source) || self.host_text_blanked(source)?
                || !self.behavior(source)?.is_some_and(|b| b.enhancement.as_ref().is_some_and(|e| truthy(e.fast_learner)))
            {
                continue;
            }
            let Some(host) = text_is(&source.attached_to).and_then(|host| self.state.instances.get(host)) else { continue };
            let definition = self.def(host)?;
            if !self.in_play(host) || definition.primary_type != CardType::Character || host.neutralized
                || host.neutralized_at_turn == Some(self.state.turn)
            {
                continue;
            }
            let key = format!("learned:{}:{}:{}", conflict.id, host.id, host.entry_generation);
            if source.effect_counters.as_ref().and_then(|counters| counters.get(&key)).is_some_and(|n| *n != 0) {
                continue;
            }
            let mut abilities: Vec<AbilityName> = Vec::new();
            let mut any = false;
            for entry in self.resolution_participant_entries(&conflict) {
                if entry.instance_id != host.id
                    || entry.entry_generation.is_some_and(|at| at != host.entry_generation)
                    || !super::helpers::action_active(&self.state, entry.card_action_id.as_deref())
                {
                    continue;
                }
                any = true;
                let ability = if entry.role == CommitmentRole::Leader { AbilityName::Leadership } else { entry.source_ability };
                if !abilities.contains(&ability) {
                    abilities.push(ability);
                }
            }
            let host_id = host.id.clone();
            for ability in abilities {
                let host = self.instance(&host_id)?;
                let definition = self.def(host)?;
                let printed = self.reader().effective_printed_ability(host, &definition, ability)?;
                if printed >= 5.0 || self.host_blocks_ability_increases(host)? {
                    continue;
                }
                // Materialize a granted printed floor (Hand of Valen) before the permanent +1.
                let mut next = host.clone();
                let mut delta = next.printed_delta.get(ability).unwrap_or(0) + 1;
                set_printed_delta(&mut next, ability, delta);
                let mut steps = 0;
                while self.reader().effective_printed_ability(&next, &definition, ability)? < printed + 1.0 {
                    steps += 1;
                    if steps > 100 {
                        return Err(EngineError::Invariant("learnFromConflict: the printed floor never rises"));
                    }
                    delta += 1;
                    set_printed_delta(&mut next, ability, delta);
                }
                set_printed_delta(self.instance_mut(&host_id)?, ability, delta);
            }
            if any {
                self.instance_mut(&source_id)?.effect_counters.get_or_insert_default().insert(key, 1)?;
            }
        }
        Ok(())
    }

    /// The conflict card's part of `cleanupConflict`: R1 v1.3b, Resolution step 3 discards an
    /// ordinary conflict card after the aftermaths.
    fn discard_conflict_card(&mut self, id: &str, card_id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let card = self.aftermath_card(card_id)?;
        // ts: Engine.recurringKeep
        let kept = conflict
            .recurring_kind
            .is_some_and(|kind| spelled(&kind).as_deref() != Some("plague"))
            && conflict.won == Some(true)
            && self
                .state
                .recurring_conflicts
                .iter()
                .flatten()
                .any(|record| record.prior_conflict_id == conflict.id && !truthy(record.done));
        let ordinary = card.zone == ZoneName::Support
            && self.def(card)?.primary_type == CardType::Conflict
            && card.converted_card_type.is_none()
            && text_is(&card.enhanced_faction_seat).is_none()
            && text_is(&card.attached_to).is_none()
            && !kept;
        // ts: Engine.lateConflictPending, and a pair discards only the generation it declared.
        let late = conflict.late_conflict_root_id.is_some();
        let pending = late && self.late_conflict_pairs(conflict).iter().any(|other| {
            other != id && self.state.conflicts.iter().any(|entry| {
                &entry.id == other
                    && matches!(entry.status, ConflictStateStatus::Declared | ConflictStateStatus::Initiated)
            })
        });
        let same_entry = !late || Some(card.entry_generation) == conflict.declaration_source_generation;
        if ordinary && !pending && same_entry {
            self.discard_face_up(card_id)?;
        }
        let card = self.aftermath_card(card_id)?;
        if card.zone == ZoneName::Support
            && text_is(&card.enhanced_faction_seat).is_none()
            && self.behavior(card)?.is_some_and(|b| {
                b.enhancement.as_ref().is_some_and(|e| {
                    e.activated
                        .as_ref()
                        .is_some_and(|a| a.require_faction_enhancement.is_some())
                })
            })
        {
            self.discard_face_up(card_id)?;
        }
        let card = self.aftermath_card(card_id)?;
        if self.in_play(card)
            && card.converted_card_type.is_none()
            && self.behavior(card)?.is_some_and(|b| {
                b.conflict.as_ref().is_some_and(|c| {
                    truthy(c.discard_unless_converted)
                        || c.on_win
                            .iter()
                            .flatten()
                            .any(|op| op.op() == "convertConflict")
                })
            })
        {
            self.discard_face_up(card_id)?;
        }
        // Crusade or Undermine Trust may already have returned the card to hand; Shadow Symbiont,
        // Forced Impairment and Supplement Security leave it in play as an enhancement.
        let card = self.aftermath_card(card_id)?;
        if !matches!(
            card.zone,
            ZoneName::Discard
                | ZoneName::Removed
                | ZoneName::Hand
                | ZoneName::Support
                | ZoneName::Agenda
                | ZoneName::InnerCircle
        ) {
            self.move_zone(card_id, ZoneName::Discard)?;
            self.face_up(card_id)?;
        }
        Ok(())
    }

    fn discard_face_up(&mut self, id: &str) -> EngineResult<()> {
        self.remove_instance(id, ZoneName::Discard)?;
        self.face_up(id)
    }

    fn face_up(&mut self, id: &str) -> EngineResult<()> {
        self.state
            .instances
            .get_mut(id)
            .ok_or(EngineError::Invariant("a conflict card is missing"))?
            .face_down = false;
        Ok(())
    }
}

fn set_printed_delta(card: &mut CardInstance, ability: AbilityName, value: i64) {
    let slot = match ability {
        AbilityName::Diplomacy => &mut card.printed_delta.diplomacy,
        AbilityName::Intrigue => &mut card.printed_delta.intrigue,
        AbilityName::Military => &mut card.printed_delta.military,
        AbilityName::Psi => &mut card.printed_delta.psi,
        AbilityName::Leadership => &mut card.printed_delta.leadership,
    };
    *slot = Some(value);
}
