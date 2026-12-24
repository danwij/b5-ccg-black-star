//! The victory check at the end of a turn (gameplay spine, milestone 9): `checkVictory`, the
//! eligibility rules of `currentVictoryCandidates` and the `powerOf` read behind them. Card
//! victories and upkeeps that are not translated are guarded: each is refused whenever a card or
//! record that could make TypeScript act is present.

use serde_json::{Value, json};

use super::{
    Engine,
    blanking::Reader,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction},
    projection::num,
    sponsor_costs::tension_key,
};
use crate::model::{
    AbilityName, AgendaBehaviorAgendaRoundPolicy, AgendaBehaviorElderPower,
    ContingencyBehaviorVoteResponse, OperationKind, CardDefinition,
    CardInstance, CardType, ConflictBehaviorLateConflictKind, ConflictStateStatus,
    ContinuityCardPolicy, EnhancementBehaviorAttachmentPolicy, EnhancementOrContingencyOrAftermath,
    FactionState, MarkName, OngoingCardPolicy, OngoingVictoryCheckpoint, PhaseName,
    ResponseCardPolicy, Status, TargetOrGlobal, TurnRuleKind, ZoneName, js,
};

fn in_play_zone(card: &CardInstance) -> bool {
    matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
}

fn board_zone(card: &CardInstance) -> bool {
    matches!(
        card.zone,
        ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda
    )
}

fn counter(card: &CardInstance, key: &str) -> i64 {
    card.effect_counters
        .as_ref()
        .and_then(|counters| counters.get(key))
        .copied()
        .unwrap_or(0)
}

/// JavaScript `left > right`; false when either side is NaN.
fn exceeds(left: f64, right: f64) -> bool {
    left > right
}

/// JavaScript `left >= right`; false when either side is NaN.
fn reaches(left: f64, right: f64) -> bool {
    left >= right
}


fn has_babylon_four(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.match_indices("babylon").any(|(start, _)| {
        let Some(after_name) = lower.get(start + "babylon".len()..) else {
            return false;
        };
        let mut characters = after_name.chars().peekable();
        if !characters.next().is_some_and(super::traits::js_whitespace) {
            return false;
        }
        while characters.peek().is_some_and(|character| super::traits::js_whitespace(*character)) {
            characters.next();
        }
        characters.next() == Some('4')
    })
}

fn positive_or_negative(value: f64) -> bool {
    value != 0.0 && !value.is_nan()
}

/// Appends one `powerOf` breakdown entry when a sink was given.
fn push_breakdown(
    breakdown: &mut Option<&mut Vec<Value>>,
    label: String,
    amount: f64,
    source_id: Option<&str>,
) -> EngineResult<()> {
    let Some(out) = breakdown else {
        return Ok(());
    };
    let mut entry = serde_json::Map::new();
    entry.insert("label".into(), json!(label));
    entry.insert("amount".into(), super::participation::number(amount)?);
    if let Some(id) = source_id {
        entry.insert("sourceId".into(), json!(id));
    }
    out.push(Value::Object(entry));
    Ok(())
}

/// The mark's TypeScript name, as a template literal prints it.
fn mark_label(mark: MarkName) -> EngineResult<String> {
    match serde_json::to_value(mark) {
        Ok(Value::String(text)) => Ok(text),
        _ => Err(EngineError::Unrepresentable("a mark name".to_owned())),
    }
}

impl<'a> Reader<'a> {
    // ts: factionTension (stats.ts)
    pub(crate) fn faction_tension(&self, from: &FactionState, to: &FactionState) -> f64 {
        let state = self.state;
        let same = from.race == to.race;
        let side = |seat: &FactionState| {
            if same || state.civil_war_races.contains(&seat.race) {
                seat.faction_id.clone()
            } else {
                seat.race.clone()
            }
        };
        state
            .tensions
            .get(&tension_key(&side(from), &side(to)))
            .or_else(|| state.tensions.get(&tension_key(&from.race, &to.race)))
            .map_or(2.0, |tension| *tension as f64)
    }

    // ts: tensionRaceCount (stats.ts)
    fn tension_race_count(&self, seat: &FactionState, mutual: bool) -> f64 {
        let mut races: Vec<&str> = Vec::new();
        for other in &self.state.factions {
            if !other.eliminated
                && other.seat_id != seat.seat_id
                && self.faction_tension(other, seat) == 1.0
                && (!mutual || self.faction_tension(seat, other) == 1.0)
                && !races.contains(&other.race.as_str())
            {
                races.push(&other.race);
            }
        }
        races.len() as f64
    }

    /// `sourceName` in `powerOf`: a face-down card reads as an effect, otherwise its printed name.
    fn source_name(&self, source: Option<&CardInstance>) -> String {
        match source {
            Some(card) if card.face_down => "Face-down card effect".to_owned(),
            Some(card) => self
                .content
                .definition(&card.definition_id)
                .map_or_else(|| "Card effect".to_owned(), |d| d.name.clone()),
            None => "Card effect".to_owned(),
        }
    }

    // ts: agendaPowerAllowed (stats.ts)
    pub(crate) fn agenda_power_allowed(
        &self,
        seat_id: &str,
        definition: &CardDefinition,
    ) -> EngineResult<bool> {
        let Some(race) = definition
            .printed_race
            .as_deref()
            .filter(|race| !race.is_empty())
        else {
            return Ok(true);
        };
        if race == "Neutral" || race == "None" {
            return Ok(true);
        }
        for card in controlled(&self.state.instances, seat_id) {
            if in_play_zone(card)
                && !self.card_text_blanked(card)?
                && self.card_behavior(card)?.is_some_and(|behavior| {
                    behavior
                        .character
                        .as_ref()
                        .is_some_and(|c| c.forbid_racial_agenda_power == Some(true))
                })
            {
                return Ok(false);
            }
        }
        Ok(true)
    }

    /// `(convertedCardType ?? definition.primaryType) === type`, for a type no conversion makes.
    fn unconverted_of(&self, card: &'a CardInstance, kind: CardType) -> EngineResult<bool> {
        if card.converted_card_type.is_some() {
            return Ok(false);
        }
        Ok(self
            .effective_catalog_definition(card)?
            .is_some_and(|definition| definition.primary_type == kind))
    }

    // ts: powerOf (stats.ts)
    /// A faction's power: its effective influence rating with permanent bonuses, agenda and card
    /// power and penalties.
    pub(crate) fn power_of(
        &self,
        entry: &'a FactionState,
        omit_leader_match: bool,
    ) -> EngineResult<f64> {
        self.power_of_with(entry, omit_leader_match, None)
    }

    /// `powerOf` with its `breakdown` sink: each contribution is pushed as `{label, amount, sourceId?}`.
    pub(crate) fn power_of_with(
        &self,
        entry: &'a FactionState,
        omit_leader_match: bool,
        breakdown: Option<&mut Vec<Value>>,
    ) -> EngineResult<f64> {
        self.power_of_inner(entry, omit_leader_match, breakdown, false)
    }

    /// `powerOf` with its `omitJoinUs` flag, which leaves out Come Join Us copied power.
    fn power_of_inner(
        &self,
        entry: &'a FactionState,
        omit_leader_match: bool,
        mut breakdown: Option<&mut Vec<Value>>,
        omit_join_us: bool,
    ) -> EngineResult<f64> {
        let state = self.state;
        let seat_id = entry.seat_id.as_str();
        let rating = self.effective_influence_rating(entry)?;
        push_breakdown(
            &mut breakdown,
            "Influence rating (spent influence still counts)".to_owned(),
            rating,
            None,
        )?;
        let mut bound = false;
        for binding in state.influence_only_agenda_bindings.iter().flatten() {
            if binding.seat_id == entry.seat_id
                && state
                    .instances
                    .get(&binding.agenda_id)
                    .is_some_and(|agenda| {
                        agenda.zone == ZoneName::Agenda
                            && agenda.entry_generation as f64 == binding.generation.0
                    })
            {
                bound = true;
            }
        }
        let mut restricted = false;
        for (source, effect) in self.table_enhancements()? {
            restricted = match effect.influence_only_power {
                Some(TargetOrGlobal::Global) => true,
                Some(TargetOrGlobal::Target) => {
                    let text_active = |card: &'a CardInstance| -> EngineResult<bool> {
                        Ok(!self.card_text_blanked(card)?)
                    };
                    self.faction_enhancement_seats(source, Some(&text_active))?
                        .contains(&seat_id)
                }
                None => false,
            };
            if restricted {
                break;
            }
        }
        if (bound || restricted)
            && !self
                .active_agenda_policies(seat_id)?
                .iter()
                .any(|agenda| agenda.ignore_influence_only_power == Some(true))
        {
            push_breakdown(
                &mut breakdown,
                "Power restricted to influence only; other bonuses and penalties do not count"
                    .to_owned(),
                0.0,
                None,
            )?;
            return self.continuity_victory_power(rating, entry);
        }

        let mut penalty = 0.0;
        for source in self.active_stat_sources() {
            if !in_play_zone(source) || self.card_text_blanked(source)? {
                continue;
            }
            let Some(behavior) = self.card_behavior(source)? else {
                continue;
            };
            if behavior
                .enhancement
                .as_ref()
                .is_some_and(|e| e.global_power_penalty_unrest_minus_one == Some(true))
            {
                penalty += entry.unrest as f64 - 1.0;
                if entry.unrest != 1 {
                    let label = format!(
                        "{}: unrest {} minus 1",
                        self.source_name(Some(source)),
                        entry.unrest
                    );
                    push_breakdown(
                        &mut breakdown,
                        label,
                        -(entry.unrest as f64 - 1.0),
                        None,
                    )?;
                }
            }
            let Some(effect) = behavior
                .character
                .as_ref()
                .and_then(|c| c.race_power_penalty_per_faction_marks.as_ref())
                .filter(|effect| effect.race == entry.race)
            else {
                continue;
            };
            let count: f64 = controlled(&state.instances, seat_id)
                .filter(|card| board_zone(card))
                .map(|card| card.marks.get(effect.mark).unwrap_or(0) as f64)
                .sum();
            penalty += (count / effect.per.0).floor();
            if count >= effect.per.0 {
                let label = format!(
                    "{}: {} {} marks / {} (rounded down)",
                    self.source_name(Some(source)),
                    js::number_to_string(count),
                    mark_label(effect.mark)?,
                    js::number_to_string(effect.per.0)
                );
                push_breakdown(&mut breakdown, label, -(count / effect.per.0).floor(), None)?;
            }
        }

        let mut agenda_power = self.agenda_power(entry, rating, omit_leader_match, &mut breakdown)?;
        if !omit_join_us {
            agenda_power += self.come_join_us_power(entry, omit_leader_match, &mut breakdown)?;
        }

        let mut tyranny = 0.0;
        for source in state.instances.values() {
            if source.controller_seat == seat_id
                && source.converted_card_type
                    == Some(EnhancementOrContingencyOrAftermath::Aftermath)
                && in_play_zone(source)
                && !source.face_down
                && !self.card_text_blanked(source)?
                && self.card_behavior(source)?.is_some_and(|behavior| {
                    behavior.conflict.as_ref().is_some_and(|c| {
                        c.late_conflict_kind == Some(ConflictBehaviorLateConflictKind::Tyranny)
                    })
                })
            {
                tyranny += 1.0;
            }
        }
        if tyranny != 0.0 {
            tyranny *= state
                .isa
                .members
                .iter()
                .filter(|id| {
                    state
                        .factions
                        .iter()
                        .any(|seat| &seat.seat_id == *id && !seat.eliminated)
                })
                .count() as f64;
        }

        let mut enhancement_power = 0.0;
        for (source, effect) in self.table_enhancements()? {
            if source.controller_seat != seat_id {
                continue;
            }
            let primary = self
                .effective_catalog_definition(source)?
                .map(|definition| definition.primary_type);
            if primary != Some(CardType::Conflict)
                || source.converted_card_type
                    == Some(EnhancementOrContingencyOrAftermath::Enhancement)
            {
                enhancement_power += effect.power_while_in_play.map_or(0.0, |power| power.0);
            }
        }

        let mut excluded = 0.0;
        for gain in entry.permanent_agenda_power.iter().flatten() {
            let Some(raw) = self.content.definition(&gain.definition_id) else {
                continue;
            };
            let mut definition = raw.clone();
            if let Some(printed_race) = gain.printed_race.as_ref() {
                definition.printed_race.clone_from(printed_race);
            }
            if !self.agenda_power_allowed(seat_id, &definition)? {
                excluded += gain.amount.0;
            }
        }

        let mut mutual = 0.0;
        for card in controlled(&state.instances, seat_id) {
            if in_play_zone(card)
                && !self.card_text_blanked(card)?
                && self.card_behavior(card)?.is_some_and(|behavior| {
                    behavior
                        .character
                        .as_ref()
                        .is_some_and(|c| c.power_per_mutual_one_race == Some(true))
                })
            {
                mutual += 1.0;
            }
        }
        let character_power = mutual * self.tension_race_count(entry, true);

        if breakdown.is_some() {
            let mut recorded = 0.0;
            for operation in &state.operations {
                if !matches!(operation.kind, OperationKind::PowerBonus)
                    || operation.seat_id != entry.seat_id
                    || operation.reversed
                    || operation.amount == 0
                {
                    continue;
                }
                let event = state
                    .event_plays
                    .iter()
                    .find(|play| play.operation_ids.contains(&operation.id));
                let aftermath = state
                    .aftermath_plays
                    .iter()
                    .find(|play| Some(&play.id) == operation.aftermath_play_id.as_ref());
                let conflict = state
                    .conflicts
                    .iter()
                    .find(|c| Some(&c.id) == operation.conflict_id.as_ref());
                let source = state
                    .instances
                    .get(operation.source_instance_id.as_deref().unwrap_or(""));
                let definition_id = event
                    .map(|play| play.definition_id.as_str())
                    .or(aftermath.map(|play| play.definition_id.as_str()));
                let label: Option<String> = if source.is_some() {
                    Some(self.source_name(source))
                } else if let Some(id) = definition_id.filter(|id| !id.is_empty()) {
                    self.content.definition(id).map(|d| d.name.clone())
                } else {
                    conflict
                        .and_then(|c| c.card_instance_id.as_deref())
                        .filter(|id| !id.is_empty())
                        .map(|card| self.source_name(state.instances.get(card)))
                };
                let label = label.filter(|text| !text.is_empty());
                let payoff = match source {
                    Some(source) if !source.face_down => {
                        self.card_behavior(source)?.is_some_and(|behavior| {
                            behavior.contingency.as_ref().is_some_and(|c| {
                                matches!(
                                    c.vote_response,
                                    Some(ContingencyBehaviorVoteResponse::CancelPayoff)
                                )
                            })
                        })
                    }
                    _ => false,
                };
                let kind = if event.is_some() {
                    "event"
                } else if aftermath.is_some() {
                    "aftermath"
                } else if conflict.is_some() {
                    "conflict reward"
                } else {
                    "action"
                };
                let text = if payoff {
                    format!(
                        "{}: power cost to cancel a council vote",
                        label.as_deref().unwrap_or("undefined")
                    )
                } else if let Some(label) = label.as_deref() {
                    format!("{label}: previous {kind}")
                } else {
                    "Previous power effect".to_owned()
                };
                let amount = operation.amount as f64;
                push_breakdown(&mut breakdown, text, amount, None)?;
                recorded += amount;
            }

            let mut gains: Vec<(String, f64)> = Vec::new();
            for gain in entry.permanent_agenda_power.iter().flatten() {
                let name = self
                    .content
                    .definition(&gain.definition_id)
                    .map(|d| d.name.clone())
                    .filter(|name| !name.is_empty());
                let Some(name) = name else {
                    continue;
                };
                if !positive_or_negative(gain.amount.0) {
                    continue;
                }
                match gains.iter_mut().find(|(existing, _)| *existing == name) {
                    Some((_, total)) => *total += gain.amount.0,
                    None => gains.push((name, gain.amount.0)),
                }
                recorded += gain.amount.0;
            }
            for (name, amount) in gains {
                push_breakdown(
                    &mut breakdown,
                    format!("{name} permanent power"),
                    amount,
                    None,
                )?;
            }

            if entry.power_bonus as f64 != recorded {
                push_breakdown(
                    &mut breakdown,
                    "Other permanent power gains / losses from previous effects".to_owned(),
                    entry.power_bonus as f64 - recorded,
                    None,
                )?;
            }
            if positive_or_negative(excluded) {
                push_breakdown(
                    &mut breakdown,
                    "Permanent agenda power excluded by current effects".to_owned(),
                    -excluded,
                    None,
                )?;
            }
            if positive_or_negative(enhancement_power) {
                push_breakdown(
                    &mut breakdown,
                    "Power from enhancements in play".to_owned(),
                    enhancement_power,
                    None,
                )?;
            }
            if positive_or_negative(tyranny) {
                push_breakdown(
                    &mut breakdown,
                    "Tyranny Enthroned: ISA membership power".to_owned(),
                    tyranny,
                    None,
                )?;
            }
            if positive_or_negative(character_power) {
                push_breakdown(
                    &mut breakdown,
                    "Character power from mutual tensions of 1".to_owned(),
                    character_power,
                    None,
                )?;
            }
        }

        // `composePower`
        let banked =
            entry.power_bonus as f64 - excluded + enhancement_power + character_power + tyranny;
        self.continuity_victory_power(rating + banked + agenda_power - penalty, entry)
    }

    // ts: continuityVictoryPower (stats.ts)
    fn continuity_victory_power(&self, value: f64, entry: &FactionState) -> EngineResult<f64> {
        if !self.heavy_victory {
            return Ok(value);
        }
        let capped = self
            .continuity_cards(ContinuityCardPolicy::Heavy)?
            .iter()
            .any(|card| {
                counter(card, "heavyActive") == 1
                    && !card.continuity_heavy_exempt.iter().flatten().any(|exempt| {
                        exempt.generation == card.entry_generation
                            && exempt.seat == entry.seat_id
                            && exempt.operation_id.as_ref().is_none_or(|id| {
                                id.is_empty()
                                    || self.state.operations.iter().any(|operation| {
                                        operation.id == *id && !operation.reversed
                                    })
                            })
                    })
            });
        Ok(if capped { js::min(value, 19.0) } else { value })
    }

    /// The agenda loop of `powerOf`.
    // ts: powerOf (stats.ts), the Come Join Us copied agenda power
    fn come_join_us_power(
        &self,
        entry: &'a FactionState,
        omit_leader_match: bool,
        breakdown: &mut Option<&mut Vec<Value>>,
    ) -> EngineResult<f64> {
        let state = self.state;
        let mut agendas = Vec::new();
        for card in state.instances.values() {
            if card.zone == ZoneName::Agenda && !card.face_down && !card.neutralized && !self.card_text_blanked(card)? {
                agendas.push(card);
            }
        }
        let mut copies = Vec::new();
        for card in &agendas {
            if self.card_behavior(card)?.is_some_and(|b| b.agenda.as_ref().is_some_and(|a| a.come_join_us == Some(true))) {
                copies.push(*card);
            }
        }
        if !copies.iter().any(|card| card.controller_seat == entry.seat_id) {
            return Ok(0.0);
        }
        let mut base: Vec<(&str, f64)> = Vec::new();
        for agenda in &agendas {
            let owner = state.factions.iter().find(|seat| seat.seat_id == agenda.controller_seat)
                .ok_or(EngineError::Invariant("Come Join Us: an agenda's controller"))?;
            let mut parts = Vec::new();
            self.power_of_inner(owner, omit_leader_match, Some(&mut parts), true)?;
            let ongoing: f64 = parts.iter()
                .filter(|part| part.get("sourceId").and_then(Value::as_str) == Some(agenda.id.as_str()))
                .filter_map(|part| part.get("amount").and_then(Value::as_f64))
                .sum();
            let granted: f64 = owner.permanent_agenda_power.iter().flatten().filter(|grant| match &grant.source_id {
                Some(id) => *id == agenda.id && grant.source_generation.is_some_and(|g| g.0 == agenda.entry_generation as f64),
                None => grant.definition_id == agenda.definition_id,
            }).map(|grant| grant.amount.0).sum();
            let bonuses: f64 = state.operations.iter().filter(|operation| {
                operation.kind == OperationKind::PowerBonus && !operation.reversed
                    && operation.seat_id == owner.seat_id
                    && operation.source_instance_id.as_deref() == Some(agenda.id.as_str())
                    && operation.source_generation.is_none_or(|g| g == agenda.entry_generation)
            }).map(|operation| operation.amount as f64).sum();
            base.push((agenda.id.as_str(), (ongoing + granted + bonuses).max(0.0)));
        }
        let lookup = |list: &[(&str, f64)], id: &str| list.iter().find(|(key, _)| *key == id).map_or(0.0, |(_, value)| *value);
        let marks = |card: &CardInstance| card.effect_counters.as_ref()
            .and_then(|counters| counters.get("comeJoinMarks").copied()).unwrap_or(0).max(0) as f64;
        // Monotone capped equations give mutual copied gains a finite least fixed point.
        let mut values = base.clone();
        let mut changed = true;
        while changed {
            changed = false;
            let mut next = values.clone();
            for copy in &copies {
                let value = lookup(&base, &copy.id) + agendas.iter().filter(|card| card.id != copy.id)
                    .map(|card| marks(card).min(lookup(&values, &card.id))).sum::<f64>();
                if value != lookup(&values, &copy.id) {
                    match next.iter_mut().find(|(key, _)| *key == copy.id) {
                        Some(slot) => slot.1 = value,
                        None => next.push((copy.id.as_str(), value)),
                    }
                    changed = true;
                }
            }
            values = next;
        }
        let mut total = 0.0;
        for source in copies.iter().filter(|card| card.controller_seat == entry.seat_id) {
            let amount = lookup(&values, &source.id) - lookup(&base, &source.id);
            total += amount;
            if amount != 0.0 {
                push_breakdown(breakdown, "Come Join Us: marked agenda power".to_owned(), amount, Some(&source.id))?;
            }
        }
        Ok(total)
    }

    fn agenda_power(
        &self,
        entry: &'a FactionState,
        rating: f64,
        omit_leader_match: bool,
        breakdown: &mut Option<&mut Vec<Value>>,
    ) -> EngineResult<f64> {
        let state = self.state;
        let seat_id = entry.seat_id.as_str();
        let mut total = 0.0;
        for source in self.active_stat_sources() {
            if source.controller_seat != seat_id
                || source.zone != ZoneName::Agenda
                || source.face_down
                || source.neutralized
                || self.card_text_blanked(source)?
            {
                continue;
            }
            let definition = self.effective_catalog_definition(source)?;
            let agenda = self
                .card_behavior(source)?
                .and_then(|behavior| behavior.into_owned().agenda);
            let babylon_allowed = !self.table_enhancements()?.iter().any(|(source, effect)| {
                effect.response_policy == Some(ResponseCardPolicy::Hope)
                    && counter(source, "hopeActive") != 0
            });
            let mut power = 0.0;
            if let Some(agenda) = agenda.as_ref() {
                let continuity = agenda.continuity_policy;
                let babylon = || -> EngineResult<f64> { Ok(self.effective_babylon_influence()?.0) };
                if let Some(per) = agenda.power_per_babylon_influence
                    && positive_or_negative(per.0)
                    && babylon_allowed
                {
                    power += (babylon()? / per.0).floor();
                }
                if agenda.agenda_round_policy == Some(AgendaBehaviorAgendaRoundPolicy::Forging) {
                    power += source
                        .agenda_round_data
                        .as_ref()
                        .and_then(|data| data.races.as_ref())
                        .map_or(0, Vec::len) as f64;
                }
                if continuity == Some(ContinuityCardPolicy::Feast) {
                    power += source.chaos as f64;
                }
                if agenda.response_policy == Some(ResponseCardPolicy::PowerSupreme) {
                    power += counter(source, "power") as f64;
                }
                if agenda.ongoing_policy == Some(OngoingCardPolicy::Manifest) {
                    for card in controlled(&state.instances, seat_id) {
                        if card.uncontrolled_global != Some(true)
                            && in_play_zone(card)
                            && let Some(definition) = self.effective_catalog_definition(card)?
                            && definition.primary_type == CardType::Location
                            && !self.card_loyal_to(card, definition, Some(&entry.race))?
                        {
                            power += 1.0;
                        }
                    }
                }
                if agenda.power_from_same_race_influence_gap == Some(true)
                    && !state.civil_war_races.contains(&entry.race)
                {
                    let mut highest: Option<f64> = None;
                    for other in &state.factions {
                        if !other.eliminated
                            && other.seat_id != entry.seat_id
                            && other.race == entry.race
                        {
                            let value = self.effective_influence_rating(other)?;
                            highest = Some(highest.map_or(value, |best| js::max(best, value)));
                        }
                    }
                    if let Some(highest) = highest {
                        power += rating - highest;
                    }
                }
                if let Some(within) = agenda.power_match_leader_within
                    && positive_or_negative(within.0)
                    && !omit_leader_match
                {
                    let own = self.power_of(entry, true)?;
                    let mut leader = own;
                    for other in &state.factions {
                        if !other.eliminated && other.seat_id != entry.seat_id {
                            leader = js::max(leader, self.power_of(other, true)?);
                        }
                    }
                    let gap = leader - own;
                    if gap > 0.0 && gap <= within.0 {
                        power += gap;
                    }
                }
                for mark in agenda.power_from_faction_marks.iter().flatten() {
                    power += self.faction_mark_count(entry, *mark)?;
                }
                if let Some(numbers) = agenda.safety_in_numbers.as_ref() {
                    let mut members = 0.0;
                    for card in controlled(&state.instances, seat_id) {
                        if card.zone == ZoneName::InnerCircle
                            && self.unconverted_of(card, CardType::Character)?
                            && let Some(definition) = self.effective_catalog_definition(card)?
                            && self.card_loyal_to(card, definition, Some("Non-Aligned"))?
                            && self.has_character_trait(
                                Some(card),
                                definition,
                                &numbers.ambassador_trait,
                            )?
                        {
                            members += 1.0;
                        }
                    }
                    power += f64::floor(members / 2.0);
                }
                if agenda.power_per_incoming_one_race == Some(true) {
                    power += self.tension_race_count(entry, false);
                }
                if agenda.power_per_alliance == Some(true) {
                    let mut alliances: Vec<&str> = Vec::new();
                    for relation in &state.relations {
                        if relation.kind == "alliance"
                            && relation.parties.iter().any(|party| party == seat_id)
                            && self.diplomatic_state_active(relation)
                        {
                            let id = relation
                                .treaty
                                .as_ref()
                                .map_or(relation.id.as_str(), |treaty| treaty.id.as_str());
                            if !alliances.contains(&id) {
                                alliances.push(id);
                            }
                        }
                    }
                    power += alliances.len() as f64;
                }
                if continuity == Some(ContinuityCardPolicy::Colony) {
                    for card in controlled(&state.instances, seat_id) {
                        if in_play_zone(card)
                            && self
                                .effective_catalog_definition(card)?
                                .is_some_and(|d| d.primary_type == CardType::Location)
                            && card
                                .sponsored_by_seat
                                .as_deref()
                                .is_some_and(|sponsor| sponsor != seat_id)
                        {
                            power += 1.0;
                        }
                    }
                }
                if continuity == Some(ContinuityCardPolicy::Maintain) {
                    power += counter(source, "peace") as f64;
                }
                if continuity == Some(ContinuityCardPolicy::Gather) {
                    for card in controlled(&state.instances, seat_id) {
                        if in_play_zone(card)
                            && !super::blanking::rumor_enhancement(card)
                            && self.card_behavior(card)?.is_some_and(|behavior| {
                                behavior.character.as_ref().is_some_and(|c| {
                                    c.disaffected_sponsor_race
                                        .as_deref()
                                        .is_some_and(|race| !race.is_empty())
                                })
                            })
                        {
                            power += 1.0;
                        }
                    }
                }
                if continuity == Some(ContinuityCardPolicy::HigherCalling) {
                    let mut marks = 0.0;
                    for card in controlled(&state.instances, seat_id) {
                        if in_play_zone(card) && self.unconverted_of(card, CardType::Character)? {
                            marks += self.character_mark_count(card, MarkName::Destiny)?;
                        }
                    }
                    power += f64::floor(marks / 2.0);
                }
                if let Some(rule) = agenda.power_per_faction_mark.as_ref() {
                    power += (self.faction_mark_count(entry, rule.mark)? / rule.per.0).floor();
                }
                if let Some(per) = agenda.power_per_foreign_lost_aftermath
                    && positive_or_negative(per.0)
                {
                    power += (self.foreign_lost_aftermaths(seat_id)? / per.0).floor();
                }
                if agenda.power_from_highest_own_tension == Some(true) {
                    let race = format!("{}->", entry.race);
                    let own = format!("{}->", entry.faction_id);
                    let mut highest = 0.0;
                    for (key, value) in state.tensions.iter() {
                        if key.starts_with(&race) || key.starts_with(&own) {
                            highest = js::max(highest, *value as f64);
                        }
                    }
                    power += highest;
                }
                if let Some(toward) = agenda
                    .power_from_tension_toward
                    .as_deref()
                    .filter(|toward| !toward.is_empty())
                {
                    power += state
                        .tensions
                        .get(&tension_key(&entry.race, toward))
                        .map_or(2.0, |tension| *tension as f64);
                }
                let shadow = state.shadow_influence as f64;
                let vorlon = state.vorlon_influence as f64;
                match agenda.elder_power {
                    Some(AgendaBehaviorElderPower::ShadowMinusVorlon) => power += shadow - vorlon,
                    Some(AgendaBehaviorElderPower::VorlonMinusShadow) => power += vorlon - shadow,
                    Some(AgendaBehaviorElderPower::BabylonMinusAverage) if babylon_allowed => {
                        power += babylon()? - ((shadow + vorlon) / 2.0).ceil();
                    }
                    Some(AgendaBehaviorElderPower::LowerMinusHalfHigher) => {
                        power += js::min(shadow, vorlon) - (js::max(shadow, vorlon) / 2.0).ceil();
                    }
                    Some(AgendaBehaviorElderPower::BabylonMinusAverage) | None => {}
                }
                if babylon_allowed
                    && agenda.babylon_power_after_prewar_twenty == Some(true)
                    && (state.babylon_reached_twenty_before_shadow_war == Some(true)
                        || (!state.shadow_war
                            && state.shadow_war_has_begun != Some(true)
                            && !state.shadow_vorlon_influence_locked
                            && babylon()? >= 20.0))
                {
                    power += babylon()?;
                }
                if let Some(ready) = agenda.power_per_ready_inner_circle_trait.as_ref() {
                    let mut members = 0.0;
                    for card in controlled(&state.instances, seat_id) {
                        if card.zone == ZoneName::InnerCircle
                            && !card.rotated
                            && !card.neutralized
                            && let Some(definition) = self.effective_catalog_definition(card)?
                            && self.has_character_trait(Some(card), definition, &ready.r#trait)?
                        {
                            members += 1.0;
                        }
                    }
                    power += f64::floor(members / ready.per.0);
                }
                if let Some(total_rule) = agenda
                    .power_per_ready_character_ability_total
                    .as_ref()
                    .filter(|rule| rule.per.0 > 0.0)
                {
                    let mut amount = 0.0;
                    for card in controlled(&state.instances, seat_id) {
                        if in_play_zone(card)
                            && !card.rotated
                            && !card.neutralized
                            && self.unconverted_of(card, CardType::Character)?
                            && let Some(definition) = self.effective_catalog_definition(card)?
                        {
                            amount +=
                                self.current_ability(card, definition, total_rule.ability)?;
                        }
                    }
                    power += (amount / total_rule.per.0).floor();
                }
                if let Some(mark) = agenda.power_per_character_with_mark {
                    for card in controlled(&state.instances, seat_id) {
                        if in_play_zone(card)
                            && self.unconverted_of(card, CardType::Character)?
                            && self.character_mark_count(card, mark)? > 0.0
                        {
                            power += 1.0;
                        }
                    }
                }
                if agenda.power_per_inner_circle_race == Some(true) {
                    let mut races: Vec<String> = Vec::new();
                    for card in controlled(&state.instances, seat_id) {
                        if card.zone == ZoneName::InnerCircle
                            && self.unconverted_of(card, CardType::Character)?
                            && let Some(definition) = self.effective_catalog_definition(card)?
                        {
                            let race = self
                                .effective_race(card, definition)?
                                .unwrap_or_else(|| "Neutral".to_owned());
                            if !races.contains(&race) {
                                races.push(race);
                            }
                        }
                    }
                    power += races.len() as f64;
                }
                if let Some(above) = agenda.power_per_ready_fleet_unmodified_above {
                    for card in controlled(&state.instances, seat_id) {
                        if in_play_zone(card)
                            && !card.rotated
                            && !card.neutralized
                            && self.effective_catalog_definition(card)?.is_some_and(|d| {
                                d.primary_type == CardType::Fleet
                                    && d.printed_abilities.military.unwrap_or(0) as f64 > above.0
                            })
                        {
                            power += 1.0;
                        }
                    }
                }
                if let Some(threshold) = agenda.power_per_ready_character_ability_threshold
                    && positive_or_negative(threshold.0)
                {
                    for card in controlled(&state.instances, seat_id) {
                        if !in_play_zone(card)
                            || card.rotated
                            || card.neutralized
                            || !self.unconverted_of(card, CardType::Character)?
                        {
                            continue;
                        }
                        let Some(definition) = self.effective_catalog_definition(card)? else {
                            continue;
                        };
                        for ability in [
                            AbilityName::Diplomacy,
                            AbilityName::Intrigue,
                            AbilityName::Psi,
                            AbilityName::Leadership,
                        ] {
                            if self.current_ability(card, definition, ability)? >= threshold.0 {
                                power += 1.0;
                                break;
                            }
                        }
                    }
                }
            }

            let policies = self.table_enhancements()?;
            let mut duplicate = false;
            if policies
                .iter()
                .any(|(_, effect)| effect.suppress_duplicate_agenda_power == Some(true))
            {
                let identity = definition.as_ref().map(|d| d.identity_key.clone());
                let mut copies = 0;
                for other in self.active_stat_sources() {
                    if other.zone == ZoneName::Agenda
                        && !other.face_down
                        && self
                            .effective_catalog_definition(other)?
                            .map(|d| d.identity_key.clone())
                            == identity
                    {
                        copies += 1;
                    }
                }
                duplicate = copies > 1;
            }
            let mut suppressed = false;
            for modifier in self.active_stat_sources() {
                if modifier.attached_to.as_deref() == Some(source.id.as_str())
                    && modifier.zone == ZoneName::Support
                    && !modifier.face_down
                    && !modifier.neutralized
                    && !self.card_text_blanked(modifier)?
                    && self.card_behavior(modifier)?.is_some_and(|behavior| {
                        behavior
                            .aftermath
                            .as_ref()
                            .is_some_and(|a| a.suppress_host_agenda_power == Some(true))
                    })
                {
                    suppressed = true;
                    break;
                }
            }
            let forbidden = match definition.as_ref() {
                Some(definition) => !self.agenda_power_allowed(seat_id, definition)?,
                None => false,
            };
            if duplicate || suppressed || forbidden {
                continue;
            }
            let halves = policies
                .iter()
                .filter(|(modifier, effect)| {
                    effect.halve_host_agenda_power == Some(true)
                        && modifier.attached_to.as_deref() == Some(source.id.as_str())
                })
                .count();
            if let Some(inertia) = source.continuity_inertia.as_ref()
                && inertia.generation.0 == source.entry_generation as f64
                && self
                    .continuity_cards(ContinuityCardPolicy::Inertia)?
                    .iter()
                    .any(|card| {
                        inertia.sources.iter().any(|saved| {
                            saved.id == card.id && saved.generation == card.entry_generation
                        })
                    })
            {
                power = js::min(power, inertia.limit.0);
            }
            let halves = i32::try_from(halves)
                .map_err(|_| EngineError::Invariant("too many halving effects"))?;
            let amount = (power / 2f64.powi(halves)).ceil();
            total += amount;
            if positive_or_negative(power) {
                let label = format!(
                    "{}: agenda power{}",
                    self.source_name(Some(source)),
                    if halves != 0 {
                        " (reduced by attached effects, rounded up)"
                    } else {
                        ""
                    }
                );
                push_breakdown(breakdown, label, amount, Some(source.id.as_str()))?;
            }
        }
        Ok(total)
    }

    /// Aftermaths of subtype "lost" that this seat does not own the target of.
    fn foreign_lost_aftermaths(&self, seat_id: &str) -> EngineResult<f64> {
        let state = self.state;
        let mut count = 0.0;
        for card in self.active_stat_sources() {
            let Some(definition) = self.effective_catalog_definition(card)? else {
                continue;
            };
            let aftermath = match card.converted_card_type {
                Some(kind) => kind == EnhancementOrContingencyOrAftermath::Aftermath,
                None => definition.primary_type == CardType::Aftermath,
            };
            let lost = card
                .converted_subtypes
                .as_ref()
                .unwrap_or(&definition.subtypes)
                .iter()
                .any(|kind| kind.to_lowercase() == "lost");
            if !board_zone(card) || !aftermath || !lost {
                continue;
            }
            let host = card
                .attached_to
                .as_deref()
                .and_then(|id| state.instances.get(id));
            let target = match host.filter(|host| board_zone(host)) {
                Some(host) => Some(host.controller_seat.as_str()),
                None => card.enhanced_faction_seat.as_deref(),
            };
            if target.is_some_and(|target| {
                !target.is_empty()
                    && target != seat_id
                    && state
                        .factions
                        .iter()
                        .any(|seat| seat.seat_id == target && !seat.eliminated)
            }) {
                count += 1.0;
            }
        }
        Ok(count)
    }
}

impl Engine {
    pub fn power_of(&self, seat: &FactionState) -> EngineResult<f64> {
        super::repeat_probe::probed!("power_of", self.probe_point(), (&seat.seat_id, super::repeat_probe::address(seat)), super::repeat_probe::out_debug, {
        self.reader().power_of(seat, false)
        })
    }

    /// `powerOf` for one seat together with its breakdown entries.
    pub(crate) fn power_breakdown(&self, seat: &FactionState) -> EngineResult<(f64, Vec<Value>)> {
        let mut entries = Vec::new();
        let power = self.reader().power_of_with(seat, false, Some(&mut entries))?;
        Ok((power, entries))
    }

    // ts: Engine.victoryCheckBlockedUncached
    pub(crate) fn victory_check_blocked(&self, seat: &FactionState) -> EngineResult<bool> {
        if !self
            .active_turn_rules(TurnRuleKind::NoVictoryChecks)
            .is_empty()
        {
            return Ok(true);
        }
        let mut required = false;
        for source in self.state.instances.values() {
            if self.in_play(source)
                && self.behavior(source)?.is_some_and(|behavior| {
                    behavior
                        .enhancement
                        .as_ref()
                        .is_some_and(|e| e.requires_conflict_win_to_check_victory == Some(true))
                })
                && !self.host_text_blanked(source)?
                && self
                    .faction_enhancement_targets(source)?
                    .contains(&seat.seat_id)
            {
                required = true;
                break;
            }
        }
        Ok(required
            && !self.state.conflicts.iter().any(|conflict| {
                conflict.status == ConflictStateStatus::Resolved
                    && conflict.initiator_seat == seat.seat_id
                    && conflict.won == Some(true)
            }))
    }

    // ts: Engine.standardVictoryBlockedUncached
    pub(crate) fn standard_victory_blocked(&self, seat: &FactionState) -> EngineResult<bool> {
        for source in controlled(&self.state.instances, &seat.seat_id) {
            if source.zone == ZoneName::Agenda
                && !source.face_down
                && self
                    .behavior(source)?
                    .is_some_and(|b| b.agenda.as_ref().is_some_and(|a| a.major))
            {
                return Ok(true);
            }
        }
        for source in controlled(&self.state.instances, &seat.seat_id) {
            if self.in_play(source)
                && self.behavior(source)?.is_some_and(|b| {
                    b.character
                        .as_ref()
                        .is_some_and(|c| c.blocks_standard_victory == Some(true))
                })
                && !self.host_text_blanked(source)?
            {
                return Ok(true);
            }
        }
        for source in self.state.instances.values() {
            if self.in_play(source)
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement.as_ref().is_some_and(|e| {
                        e.blocks_standard_victory_at_unrest
                            .is_some_and(|unrest| seat.unrest as f64 >= unrest.0)
                    })
                })
                && !self.host_text_blanked(source)?
                && self
                    .faction_enhancement_targets(source)?
                    .contains(&seat.seat_id)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.allFactionHomeworlds
    pub(crate) fn all_faction_homeworlds(&self, actor: &str) -> EngineResult<bool> {
        let mut races = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card) && self.is_homeworld(card)? {
                races.push(self.racial_homeworld_race(card)?);
            }
        }
        Ok(races.len() >= 3
            && self
                .state
                .factions
                .iter()
                .all(|seat| races.iter().any(|race| race.as_ref() == Some(&seat.race))))
    }

    // ts: Engine.preeminenceVictory
    pub(super) fn preeminence_victory(&self, actor: &str) -> EngineResult<bool> {
        let seat = faction(&self.state, actor)?;
        let Some(agenda) = controlled(&self.state.instances, actor)
            .find(|card| card.zone == ZoneName::Agenda && !card.face_down)
        else {
            return Ok(false);
        };
        let mut attached = false;
        // ts: Engine.liveHostEnhancements
        for source in self.reader().attached_cards(&agenda.id) {
            if source.attached_to.as_deref() == Some(agenda.id.as_str())
                && self.in_play(source)
                && !source.neutralized
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement.as_ref().is_some_and(|e| {
                        e.attachment_policy
                            == Some(EnhancementBehaviorAttachmentPolicy::Preeminence)
                    })
                })
            {
                attached = true;
                break;
            }
        }
        if !attached {
            return Ok(false);
        }
        let mut highest = js::max(
            self.state.shadow_influence as f64,
            self.state.vorlon_influence as f64,
        );
        for other in active_factions(&self.state) {
            if !self.allied(&other.seat_id, actor) {
                highest = js::max(highest, self.reader().effective_influence_rating(other)?);
            }
        }
        Ok(self.reader().effective_influence_rating(seat)? > highest)
    }

    // ts: Engine.agendaVictoryReadyMilitary
    pub(crate) fn agenda_victory_ready_military(&self, actor: &str) -> EngineResult<f64> {
        let mut total = 0.0;
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card)
                && !card.face_down
                && !card.rotated
                && !card.neutralized
                && self.def(card)?.primary_type == CardType::Fleet
            {
                let definition = self.def(card)?;
                total += self.reader().effective_printed_ability(
                    card,
                    &definition,
                    AbilityName::Military,
                )?;
            }
        }
        Ok(total)
    }

    // ts: Engine.responseStealCount
    pub(crate) fn response_steal_count(&self, actor: &str) -> EngineResult<f64> {
        let mut count = 0.0;
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card) || card.enhanced_faction_seat.as_deref() != Some(actor) {
                continue;
            }
            let definition = self.def(card)?;
            let is_aftermath = card.converted_card_type.map_or(
                definition.primary_type == CardType::Aftermath,
                |converted| converted == EnhancementOrContingencyOrAftermath::Aftermath,
            );
            if !is_aftermath {
                continue;
            }
            let subtypes = card.converted_subtypes.as_deref().unwrap_or(&definition.subtypes);
            if !subtypes.iter().any(|subtype| js::contains_word_ignore_ascii_case(subtype, "won")) {
                continue;
            }
            let text = definition
                .effective_text_by_ruleset
                .get(&self.state.manifest.ruleset_id)
                .map(String::as_str)
                .unwrap_or(definition.printed_text.as_str());
            if has_babylon_four(text) {
                count += 1.0;
            }
        }
        Ok(count)
    }

    // ts: Engine.currentVictoryCandidates
    pub fn current_victory_candidates(&self) -> EngineResult<Vec<OngoingVictoryCheckpoint>> {
        let _reads = self.share_reads();
        if !self.context.continuity_victory
            && self
                .continuity_sources(ContinuityCardPolicy::Heavy, false)?
                .iter()
                .any(|card| counter(card, "heavyActive") == 1)
        {
            let mut capped = self.clone();
            capped.context.continuity_victory = true;
            return capped.current_victory_candidates();
        }
        let state = &self.state;
        let active: Vec<&FactionState> = active_factions(state).collect();
        let mut winners: Vec<OngoingVictoryCheckpoint> = Vec::new();
        for record in state.ongoing_major_victories.iter().flatten() {
            if record.turn != state.turn {
                continue;
            }
            for seat in &active {
                if seat.seat_id == record.actor && !self.victory_check_blocked(seat)? {
                    winners.push(winner(&record.actor, "agenda"));
                    break;
                }
            }
        }
        // ts: Engine.leadersWorldBurnSources
        for source in state.instances.values() {
            if source.zone != ZoneName::Agenda
                || source.face_down
                || self.host_text_blanked(source)?
                || !self.behavior(source)?.is_some_and(|b| {
                    b.agenda
                        .as_ref()
                        .is_some_and(|a| a.leaders_world_burn == Some(true))
                })
                || counter(source, "burn") < 5
            {
                continue;
            }
            for seat in &active {
                if seat.seat_id == source.controller_seat && !self.victory_check_blocked(seat)? {
                    winners.push(winner(&source.controller_seat, "major-burn"));
                    break;
                }
            }
        }
        let power_supreme: Vec<String> = self
            .response_sources(ResponseCardPolicy::PowerSupreme)?
            .iter()
            .map(|card| card.controller_seat.clone())
            .collect();
        let ignore_rules = self.active_turn_rules(TurnRuleKind::IgnorePlayerPower);
        let ignored = |actor: &str, target: &str| {
            ignore_rules.iter().any(|effect| {
                effect.actor_seat.as_deref() == Some(actor)
                    && effect.target_seat.as_deref() == Some(target)
            }) || (actor != target
                && power_supreme.iter().any(|seat| seat == target)
                && !self.allied(actor, target))
        };
        let sides = self.victory_sides(&active);
        // A side's power as `viewer` counts it; `None` when every one of its seats is ignored.
        let counted = |viewer: &[&FactionState], side: &[&FactionState]| -> EngineResult<Option<f64>> {
            let mut total = None;
            for &seat in side {
                if !viewer.iter().any(|actor| ignored(&actor.seat_id, &seat.seat_id)) {
                    total = Some(total.unwrap_or(0.0) + self.power_of(seat)?);
                }
            }
            Ok(total)
        };
        let rivals = |index: usize, side: &[&FactionState]| -> EngineResult<Vec<f64>> {
            let mut totals = Vec::new();
            for (other, seats) in sides.iter().enumerate() {
                if other != index {
                    totals.extend(counted(side, seats)?);
                }
            }
            Ok(totals)
        };
        for (index, side) in sides.iter().enumerate() {
            if self.power_victory_blocked(side)? {
                continue;
            }
            let Some(own) = counted(side, side)? else {
                continue;
            };
            let others = rivals(index, side)?;
            let goal = self.power_goal(side)?;
            if own >= goal.standard && others.iter().all(|other| exceeds(own, other - goal.reduction)) {
                let major = goal.major.iter().any(|(needed, margin)| {
                    own >= *needed && others.iter().all(|other| reaches(own, other + margin))
                });
                // R1 p. 5: the Shadow War bars Standard Victory only.
                if major || !state.shadow_war && !self.side_standard_blocked(side)? {
                    let method = if major { "major-margin" } else { "standard" };
                    winners.extend(side.iter().map(|seat| winner(&seat.seat_id, method)));
                }
            }
        }
        let babylon = self.effective_babylon_influence()?.0;
        if babylon >= 20.0 && !state.shadow_war {
            for (index, side) in sides.iter().enumerate() {
                let Some(own) = counted(side, side)? else {
                    continue;
                };
                if rivals(index, side)?.iter().all(|other| exceeds(own, *other))
                    && !self.power_victory_blocked(side)?
                    && !self.side_standard_blocked(side)?
                {
                    for seat in side {
                        if !winners.iter().any(|w| w.seat_id == seat.seat_id) {
                            winners.push(winner(&seat.seat_id, "babylon-5"));
                        }
                    }
                }
            }
        }
        self.agenda_major_victories(&active, &mut winners, &ignored)?;
        self.elder_race_victory(&active, &mut winners)?;
        for candidate in self.agenda_victory_candidates(&active)? {
            match winners.iter_mut().find(|w| w.seat_id == candidate.seat_id) {
                None => winners.push(candidate),
                Some(prior) => {
                    if candidate.method.starts_with("major") {
                        prior.method = candidate.method;
                    }
                }
            }
        }
        self.response_victories(&active, &mut winners)?;
        for entry in &mut winners {
            if entry.method != "standard" && entry.method != "babylon-5" {
                continue;
            }
            for source in state.instances.values() {
                if source.uncontrolled_global != Some(true)
                    && self.allied(&source.controller_seat, &entry.seat_id)
                    && self.in_play(source)
                    && !self.host_text_blanked(source)?
                    && self.behavior(source)?.is_some_and(|b| {
                        b.character
                            .as_ref()
                            .is_some_and(|c| c.standard_victory_becomes_major == Some(true))
                    })
                {
                    entry.method = "major-emperor".to_owned();
                    break;
                }
            }
        }
        // Race against race: partners win together, an eliminated one included.
        if self.race_teams() {
            for seat in &state.factions {
                if !winners.iter().any(|w| w.seat_id == seat.seat_id)
                    && winners.iter().any(|w| self.allied(&w.seat_id, &seat.seat_id))
                {
                    winners.push(winner(&seat.seat_id, "race-partner"));
                }
            }
        }
        Ok(winners)
    }

    /// Race against race (docs/same-race-team-play-plan.md): the factions of one race win together.
    pub(crate) fn race_teams(&self) -> bool {
        self.state.manifest.mechanism_owners.victories == "race-teams"
    }

    /// The same seat, or partners of one race in race against race.
    fn allied(&self, left: &str, right: &str) -> bool {
        let race = |id: &str| self.state.factions.iter().find(|seat| seat.seat_id == id).map(|seat| &seat.race);
        left == right || self.race_teams() && race(left).is_some() && race(left) == race(right)
    }

    /// Who wins on power together: each seat alone, or each race in race against race.
    fn victory_sides<'a>(&self, active: &[&'a FactionState]) -> Vec<Vec<&'a FactionState>> {
        let mut sides: Vec<Vec<&FactionState>> = Vec::new();
        for &seat in active {
            match sides.iter_mut().find(|side| side.iter().any(|other| self.allied(&other.seat_id, &seat.seat_id))) {
                Some(side) => side.push(seat),
                None => sides.push(vec![seat]),
            }
        }
        sides
    }

    fn side_power(&self, side: &[&FactionState]) -> EngineResult<f64> {
        side.iter().try_fold(0.0, |total, seat| Ok(total + self.power_of(seat)?))
    }

    /// No power victory at all: one seat of the side may not check for victory, or is Drakh.
    fn power_victory_blocked(&self, side: &[&FactionState]) -> EngineResult<bool> {
        for seat in side {
            if !seat.standard_victory_eligible || self.victory_check_blocked(seat)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn side_standard_blocked(&self, side: &[&FactionState]) -> EngineResult<bool> {
        for seat in side {
            if self.standard_victory_blocked(seat)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// What a side needs to win on power. In race against race a card that changes one partner's
    /// printed 20 power or lead of 10 changes the race's target or lead by as much.
    fn power_goal(&self, side: &[&FactionState]) -> EngineResult<PowerGoal> {
        let (target, lead) = (self.state.manifest.victory_power as f64, self.state.manifest.major_margin as f64);
        let race = self.race_teams();
        let mut goal = PowerGoal { standard: target, major: vec![(f64::NEG_INFINITY, lead)], reduction: 0.0 };
        for seat in side {
            let mut thresholds = Vec::new();
            for card in controlled(&self.state.instances, &seat.seat_id) {
                if self.in_play(card)
                    && !self.host_text_blanked(card)?
                    && let Some(values) = self.behavior(card)?.and_then(|b| {
                        b.character
                            .as_ref()
                            .and_then(|c| c.victory_thresholds.as_ref())
                            .map(|t| (t.standard.0, t.major.0, t.margin.0))
                    })
                {
                    thresholds.push(values);
                }
            }
            let reduction = seat.threshold_reduction as f64;
            goal.reduction += reduction;
            match thresholds.iter().map(|values| values.0).reduce(js::min) {
                None => goal.standard -= reduction,
                Some(standard) if race => {
                    goal.standard += standard - 20.0;
                    let lead = thresholds.iter().map(|values| values.2).fold(10.0, js::min) - 10.0;
                    goal.major.iter_mut().for_each(|(_, margin)| *margin += lead);
                }
                Some(standard) => {
                    goal.standard = standard;
                    goal.major = thresholds.iter().map(|values| (values.1, values.2)).collect();
                }
            }
        }
        Ok(goal)
    }

    /// Race against race: each race's combined power against its target and lead, in seat order.
    /// Eliminated partners add nothing, as in the victory check.
    pub(crate) fn race_standings(&self) -> EngineResult<Vec<Value>> {
        let mut races: Vec<&str> = Vec::new();
        for seat in &self.state.factions {
            if !races.contains(&seat.race.as_str()) {
                races.push(&seat.race);
            }
        }
        let mut out = Vec::new();
        for race in races {
            let side: Vec<&FactionState> = active_factions(&self.state).filter(|seat| seat.race == race).collect();
            let goal = self.power_goal(&side)?;
            let lead = goal.major.first().map_or(self.state.manifest.major_margin as f64, |(_, margin)| *margin);
            let seats: Vec<&str> = self.state.factions.iter().filter(|seat| seat.race == race).map(|seat| seat.seat_id.as_str()).collect();
            out.push(json!({"race": race, "seatIds": seats, "power": num(self.side_power(&side)?), "target": num(goal.standard), "lead": num(lead)}));
        }
        Ok(out)
    }

    /// Race against race: the last race with a faction left wins. True when the match ended.
    pub(crate) fn check_last_race(&mut self) -> EngineResult<bool> {
        if !self.race_teams() || self.state.status != Status::Playing {
            return Ok(false);
        }
        let Some(race) = active_factions(&self.state).map(|seat| seat.race.clone()).next() else {
            return Ok(false);
        };
        if active_factions(&self.state).any(|seat| seat.race != race) {
            return Ok(false);
        }
        self.state.winners = self
            .state
            .factions
            .iter()
            .filter(|seat| seat.race == race)
            .map(|seat| winner(&seat.seat_id, "last-race"))
            .collect();
        self.state.status = Status::Finished;
        self.state.phase = PhaseName::Finished;
        self.state.pending = None;
        self.log("public", &format!("Victory: {race} (last-race)."), None)?;
        Ok(true)
    }

    // ts: secretMastersVictory (packages/engine-kernel/src/engine.ts:4023)
    pub(crate) fn secret_masters_victory(&self, actor: &str) -> EngineResult<bool> {
        let state = &self.state;
        if self.power_of(faction(state, actor)?)? < 15.0 {
            return Ok(false);
        }
        for f in active_factions(state).filter(|f| !self.allied(&f.seat_id, actor)) {
            let mut total = 0usize;
            let mut live = 0usize;
            for c in controlled(&state.instances, &f.seat_id) {
                if self.in_play(c)
                    && self.def(c)?.primary_type == CardType::Character
                    && f.ambassador_instance_id.as_deref() != Some(c.id.as_str())
                {
                    total += 1;
                    if self.pawn_live(actor, c) {
                        live += 1;
                    }
                }
            }
            if live < total.div_ceil(2) {
                return Ok(false);
            }
        }
        Ok(true)
    }

    /// The per-seat agenda victories of `currentVictoryCandidates`.
    fn agenda_major_victories(
        &self,
        active: &[&FactionState],
        winners: &mut Vec<OngoingVictoryCheckpoint>,
        ignored: &dyn Fn(&str, &str) -> bool,
    ) -> EngineResult<()> {
        let state = &self.state;
        for &seat in active {
            if self.victory_check_blocked(seat)? {
                continue;
            }
            let id = seat.seat_id.as_str();
            if self.preeminence_victory(id)? {
                set_method(winners, id, "agenda");
            }
            let agenda = self.active_agenda(seat)?;
            if agenda
                .as_ref()
                .is_some_and(|a| a.victory_all_faction_homeworlds == Some(true))
                && self.all_faction_homeworlds(id)?
            {
                set_method(winners, id, "major-homeworlds");
            }
            if agenda
                .as_ref()
                .is_some_and(|a| a.secret_masters == Some(true))
                && self.secret_masters_victory(id)?
            {
                set_method(winners, id, "major-secret-masters");
            }
            if agenda
                .as_ref()
                .is_some_and(|a| a.victory_unique_highest_power == Some(true))
                && !ignored(id, id)
            {
                let own = self.power_of(seat)?;
                let mut ahead = true;
                for &other in active {
                    if !self.allied(&other.seat_id, id)
                        && !ignored(id, &other.seat_id)
                        && !exceeds(own, self.power_of(other)?)
                    {
                        ahead = false;
                        break;
                    }
                }
                if ahead {
                    set_method(winners, id, "major-transcendence");
                }
            }
            let source =
                controlled(&state.instances, id).find(|card| card.zone == ZoneName::Agenda);
            let source = match source {
                Some(card) if !card.face_down && !self.host_text_blanked(card)? => Some(card),
                _ => None,
            };
            let policy = match source {
                Some(card) => self.behavior(card)?.and_then(|b| b.agenda.clone()),
                None => None,
            };
            let mut special = None;
            if let Some(policy) = policy.as_ref() {
                if policy.continuity_policy == Some(ContinuityCardPolicy::Nexus)
                    && self.power_of(seat)? >= 15.0
                {
                    let own = self.power_of(seat)?;
                    let mut all = true;
                    for &other in active {
                        if !self.allied(&other.seat_id, id)
                            && !(exceeds(own, self.power_of(other)?)
                                && self.faction_mark_total(other, MarkName::Destiny)? == 0.0)
                        {
                            all = false;
                            break;
                        }
                    }
                    if all {
                        special = Some("major-nexus");
                    }
                }
                if special.is_none() {
                    if policy.force_majeure == Some(true)
                        && let Some(source) = source
                        && self.force_majeure_victory(id, source)?
                    {
                        special = Some("major-force-majeure");
                    } else if policy.foment_discord == Some(true)
                        && seat.unrest == 1
                        && self.power_of(seat)? >= 15.0
                        && active
                            .iter()
                            .all(|other| self.allied(&other.seat_id, id) || other.unrest == 5)
                    {
                        special = Some("major-discord");
                    }
                }
            }
            if let Some(special) = special {
                set_method(winners, id, special);
            }
            if let Some(mark) = agenda
                .as_ref()
                .and_then(|a| a.victory_all_faction_mark_and_highest_influence)
            {
                let mut all = true;
                for &other in active {
                    if !exceeds(self.faction_mark_total(other, mark)?, 0.0) {
                        all = false;
                        break;
                    }
                }
                if all {
                    let own = self.reader().effective_influence_rating(seat)?;
                    for &other in active {
                        if !self.allied(&other.seat_id, id)
                            && !exceeds(own, self.reader().effective_influence_rating(other)?)
                        {
                            all = false;
                            break;
                        }
                    }
                }
                if all {
                    set_method(winners, id, "agenda");
                }
            }
        }
        Ok(())
    }

    /// The elder-mark threshold victory of `currentVictoryCandidates`.
    fn elder_race_victory(
        &self,
        active: &[&FactionState],
        winners: &mut Vec<OngoingVictoryCheckpoint>,
    ) -> EngineResult<()> {
        let mut threshold = f64::INFINITY;
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !source.face_down
                && !self.host_text_blanked(source)?
                && let Some(value) = self.behavior(source)?.and_then(|b| {
                    b.enhancement
                        .as_ref()
                        .and_then(|e| e.elder_mark_victory_threshold)
                })
            {
                threshold = js::min(threshold, value.0);
            }
        }
        let shadow = self.permanent_elder(crate::model::ShadowOrVorlon::Shadow);
        let vorlon = self.permanent_elder(crate::model::ShadowOrVorlon::Vorlon);
        if !(reaches(shadow.max(vorlon) as f64, threshold) && shadow != vorlon) {
            return Ok(());
        }
        let mark = if shadow > vorlon {
            MarkName::Shadow
        } else {
            MarkName::Vorlon
        };
        let mut totals = Vec::with_capacity(active.len());
        for &seat in active {
            totals.push((seat, self.faction_mark_total(seat, mark)?));
        }
        let Some(maximum) = totals.iter().map(|(_, total)| *total).reduce(js::max) else {
            return Ok(());
        };
        let leaders: Vec<&FactionState> = totals
            .iter()
            .filter(|(_, total)| *total == maximum)
            .map(|(seat, _)| *seat)
            .collect();
        // The single most marks; partners do not block each other by tying.
        if let Some((leader, tied)) = leaders.split_first()
            && tied.iter().all(|other| self.allied(&leader.seat_id, &other.seat_id))
            && !self.victory_check_blocked(leader)?
        {
            set_method(winners, &leader.seat_id, "major-elder-races");
        }
        Ok(())
    }

    // ts: Engine.agendaVictoryCandidates
    fn agenda_victory_candidates(
        &self,
        active: &[&FactionState],
    ) -> EngineResult<Vec<OngoingVictoryCheckpoint>> {
        let state = &self.state;
        let sides = self.victory_sides(active);
        let mut found = Vec::new();
        for &seat in active {
            if self.victory_check_blocked(seat)? {
                continue;
            }
            // ts: Engine.agendaVictorySources, kind "search-home"
            let mut search_home = false;
            for source in state.instances.values() {
                if source.zone == ZoneName::Agenda
                    && !source.face_down
                    && !source.neutralized
                    && source.controller_seat == seat.seat_id
                    && !self.host_text_blanked(source)?
                    && self.continuity_kind(source)? == Some(ContinuityCardPolicy::SearchHome)
                {
                    search_home = true;
                    break;
                }
            }
            if search_home {
                let race = if seat.drakh { "Drakh" } else { seat.race.as_str() };
                let mut disloyal_home = false;
                for card in controlled(&state.instances, &seat.seat_id) {
                    if self.in_play(card) && self.is_homeworld(card)? && !self.loyal_to(card, Some(race))? {
                        disloyal_home = true;
                        break;
                    }
                }
                let mut others_locationless = true;
                for &other in active.iter().filter(|other| !self.allied(&other.seat_id, &seat.seat_id)) {
                    for card in controlled(&state.instances, &other.seat_id) {
                        if self.in_play(card) && self.def(card)?.primary_type == CardType::Location {
                            others_locationless = false;
                        }
                    }
                }
                if disloyal_home && others_locationless {
                    found.push(winner(&seat.seat_id, "major-search-home"));
                }
            }
            if !state.shadow_war
                && let Some(side) = sides.iter().find(|side| side.iter().any(|ally| ally.seat_id == seat.seat_id))
                && !self.power_victory_blocked(side)?
                && !self.side_standard_blocked(side)?
                && state.conflicts.iter().any(|conflict| {
                    conflict.status == ConflictStateStatus::Resolved
                        && conflict.won == Some(true)
                        && conflict
                            .agenda_victory_win
                            .as_ref()
                            .is_some_and(|win| win.actor == seat.seat_id && win.turn == state.turn)
                })
            {
                let own = self.side_power(side)?;
                let mut ahead = true;
                for rival in sides.iter().filter(|rival| !rival.iter().any(|ally| ally.seat_id == seat.seat_id)) {
                    if !exceeds(own, self.side_power(rival)?) {
                        ahead = false;
                        break;
                    }
                }
                if ahead {
                    found.push(winner(&seat.seat_id, "standard-onslaught"));
                }
            }
        }
        Ok(found)
    }

    // ts: Engine.offerEndTurnEventReturns
    pub(super) fn offer_paid_recovery_returns(&mut self) -> EngineResult<bool> {
        let turn = self.state.turn;
        let mut next = None;
        for item in self.state.end_turn_event_returns.iter_mut().flatten() {
            if item.resolved || item.canceled == Some(true) || item.turn != turn {
                continue;
            }
            if !self.state.instances.get(&item.source_id).is_some_and(|card| {
                card.entry_generation == item.generation && card.zone == ZoneName::Discard
            }) {
                item.canceled = Some(true);
                continue;
            }
            next = Some(item.clone());
            break;
        }
        let Some(item) = next else { return Ok(false); };
        let name = self.def(self.instance(&item.source_id)?)?.name.clone();
        let options = if item.hand_only == Some(true) {
            json!([{"id":"hand","label":"Return to hand"}])
        } else {
            json!([{"id":"hand","label":"Return to hand"},{"id":"deck","label":"Return to top of deck"},
                {"id":"decline","label":"Leave in discard"}])
        };
        let choice = self.choice(json!({
            "questionSourceId":item.source_id,"chooserSeat":item.actor,"kind":"list",
            "optional":false,"visibility":"public",
            "prompt":format!("Return {name} at the end of the turn?"),
            "publicPrompt":format!("{} may recover an event.",self.name(&item.actor)),
            "options":options,"min":1,"max":1,
        }), super::helpers::literal(json!({"flow":"end-turn-event-return","returnId":item.id}))?)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.finishEndTurnEventReturn
    pub(super) fn finish_paid_recovery_return(&mut self, actor: &str, id: &str, destination: &str) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That end-turn return is no longer available.".to_owned());
        let index = self.state.end_turn_event_returns.iter().flatten().position(|item| item.id == id)
            .ok_or_else(changed)?;
        let item = self.state.end_turn_event_returns.as_ref().and_then(|items| items.get(index))
            .ok_or_else(changed)?;
        let card = self.state.instances.get(&item.source_id).ok_or_else(changed)?;
        let allowed = if item.hand_only == Some(true) { destination == "hand" }
            else { matches!(destination, "hand" | "deck" | "decline") };
        if item.actor != actor || item.resolved || item.canceled == Some(true)
            || item.turn != self.state.turn || card.entry_generation != item.generation
            || card.zone != ZoneName::Discard || !allowed
        {
            return Err(changed());
        }
        let source_id = item.source_id.clone();
        let mut settled = self.clone();
        let item = settled.state.end_turn_event_returns.as_mut().and_then(|items| items.get_mut(index))
            .ok_or_else(changed)?;
        item.resolved = true;
        if destination != "decline" {
            let (zone, kind) = if destination == "deck" {
                (ZoneName::Deck, crate::model::DeckOrHand::Deck)
            } else {
                (ZoneName::Hand, crate::model::DeckOrHand::Hand)
            };
            item.destination = Some(kind);
            settled.move_zone(&source_id, zone)?;
            let serial = settled.state.next_serial;
            settled.state.next_serial += 1;
            let key = format!("{destination}-{actor}-{serial}");
            let card = settled.instance_mut(&source_id)?;
            card.face_down = true;
            card.secret_key = key.clone();
            let item = settled.state.end_turn_event_returns.as_mut().and_then(|items| items.get_mut(index))
                .ok_or_else(changed)?;
            item.return_secret_key = Some(key);
            if destination == "deck" {
                let mut order = vec![source_id.clone()];
                order.extend(settled.state.deck_order.get(actor).into_iter().flatten()
                    .filter(|id| **id != source_id).cloned());
                settled.set_deck_order(actor, order)?;
            }
        }
        let result = settled.check_victory();
        if result.is_ok() || matches!(&result, Err(EngineError::Paused | EngineError::Settled)) {
            *self = settled;
        }
        result
    }

    // ts: Engine.checkVictory
    /// The end of a turn: eliminations, the Shadow War, the victory check, the end-of-turn
    /// expiries, then either the finished match or the next turn's Ready round.
    pub(crate) fn check_victory(&mut self) -> EngineResult<()> {
        // ts: Engine.recurringThirdspaceEliminations
        self.recurring_thirdspace_eliminations()?;
        if self.state.status == Status::Finished || self.check_last_race()? {
            return Ok(());
        }
        if self.offer_paid_recovery_returns()? {
            return Ok(());
        }
        self.check_shadow_war_threshold()?;
        let winners = match self.state.ongoing_victory_checkpoint.as_ref() {
            Some(saved) => saved.clone(),
            None => self.current_victory_candidates()?,
        };
        if self.prompt_ongoing_upkeep(&winners)? {
            return Ok(());
        }
        self.state.ongoing_victory_checkpoint = None;
        self.expire_end_of_turn()?;
        if !winners.is_empty() {
            let summary = winners
                .iter()
                .map(|entry| format!("{} ({})", self.name(&entry.seat_id), entry.method))
                .collect::<Vec<_>>()
                .join(", ");
            self.state.winners = winners;
            self.state.status = Status::Finished;
            self.state.phase = PhaseName::Finished;
            self.state.pending = None;
            return self.log("public", &format!("Victory: {summary}."), None);
        }
        self.state.turn += 1;
        self.begin_ready()
    }

    // ts: Engine.promptOngoingUpkeep
    /// A source without mobilization tokens marks itself paid; true when a prompt is open.
    fn prompt_ongoing_upkeep(&mut self, winners: &[OngoingVictoryCheckpoint]) -> EngineResult<bool> {
        let turn = self.state.turn;
        let sources: Vec<String> = self
            .ongoing_sources(OngoingCardPolicy::Gear)?
            .iter()
            .map(|source| source.id.clone())
            .collect();
        for id in sources {
            let source = self
                .state
                .instances
                .get_mut(&id)
                .ok_or_else(|| EngineError::Rejected(format!("Missing instance {id}.")))?;
            if counter(source, "gearPaid") == turn
                && source
                    .effect_counters
                    .as_ref()
                    .is_some_and(|c| c.get("gearPaid").is_some())
            {
                continue;
            }
            let cost = counter(source, "mobilization");
            if cost != 0 {
                let winners = serde_json::to_value(winners)
                    .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
                self.prompt_gear_upkeep(&id, cost, winners)?;
                return Ok(true);
            }
            source
                .effect_counters
                .get_or_insert_with(crate::model::JsRecord::new)
                .insert("gearPaid".to_owned(), turn)?;
        }
        Ok(false)
    }
}

fn winner(seat_id: &str, method: &str) -> OngoingVictoryCheckpoint {
    OngoingVictoryCheckpoint {
        seat_id: seat_id.to_owned(),
        method: method.to_owned(),
    }
}

/// Give the seat's existing victory this method, or add it.
fn set_method(winners: &mut Vec<OngoingVictoryCheckpoint>, seat_id: &str, method: &str) {
    match winners.iter_mut().find(|w| w.seat_id == seat_id) {
        Some(existing) => existing.method = method.to_owned(),
        None => winners.push(winner(seat_id, method)),
    }
}

/// The power, then `(power, lead)` pairs for a Major Victory, and what comes off every rival's power.
struct PowerGoal {
    standard: f64,
    major: Vec<(f64, f64)>,
    reduction: f64,
}

impl Engine {
    // ts: Engine.forceMajeureVictory
    /// Twice the other players' fleet military and 20 more, after a war won this turn that the
    /// Force Majeure source recorded.
    pub(crate) fn force_majeure_victory(&self, seat: &str, source: &CardInstance) -> EngineResult<bool> {
        let total = |actor: &str| -> EngineResult<f64> {
            let mut sum = 0.0;
            for card in controlled(&self.state.instances, actor) {
                if self.in_play(card) && self.def(card)?.primary_type == CardType::Fleet {
                    sum += self.reader().current_ability(card, &*self.def(card)?, AbilityName::Military)?;
                }
            }
            Ok(sum)
        };
        let own = total(seat)?;
        let mut others = 0.0;
        for faction in active_factions(&self.state) {
            if !self.allied(&faction.seat_id, seat) {
                others += total(&faction.seat_id)?;
            }
        }
        Ok(own >= 2.0 * others
            && own >= others + 20.0
            && self.state.conflicts.iter().any(|conflict| {
                conflict.war
                    && conflict.won == Some(true)
                    && conflict.initiator_seat == seat
                    && conflict.initiated_turn == Some(self.state.turn)
                    && source
                        .effect_counters
                        .as_ref()
                        .and_then(|counters| counters.get(&format!("force:{}", conflict.id)))
                        .copied()
                        == Some(source.entry_generation)
            }))
    }
}

impl Engine {
    // ts: Engine.responseVictoryPenalty
    pub(crate) fn response_victory_penalty(&self, actor: &str) -> f64 {
        let isa = &self.state.isa;
        if isa.exists && !isa.members.iter().any(|member| member == actor) {
            2.0 * isa.members.len() as f64
        } else {
            0.0
        }
    }

    // ts: Engine.responseVictories
    /// Power Supreme's major victory, then Steal Babylon 4's victory with its Won aftermaths.
    fn response_victories(&self, active: &[&FactionState], winners: &mut Vec<OngoingVictoryCheckpoint>) -> EngineResult<()> {
        let power = |seat_id: &str| -> EngineResult<f64> { self.power_of(faction(&self.state, seat_id)?) };
        let sides = self.victory_sides(active);
        let initial: Vec<String> = winners.iter().map(|w| w.seat_id.clone()).collect();
        for source in self.response_sources(ResponseCardPolicy::PowerSupreme)? {
            let actor = source.controller_seat.as_str();
            if self.victory_check_blocked(faction(&self.state, actor)?)? {
                continue;
            }
            let mut highest: f64 = 0.0;
            for other in active.iter().filter(|other| !self.allied(&other.seat_id, actor)) {
                highest = js::max(highest, power(&other.seat_id)?);
            }
            let threshold = js::max(15.0, 2.0 * highest) + self.response_victory_penalty(actor);
            if power(actor)? >= threshold {
                set_method(winners, actor, "major-power-supreme");
            }
        }
        let supreme: Vec<String> = self
            .response_sources(ResponseCardPolicy::PowerSupreme)?
            .iter()
            .map(|card| card.controller_seat.clone())
            .collect();
        for source in self.response_sources(ResponseCardPolicy::StealB4)? {
            let actor = source.controller_seat.as_str();
            let Some(side) = sides.iter().find(|side| side.iter().any(|seat| seat.seat_id == actor)) else {
                continue;
            };
            if self.state.shadow_war
                || self.power_victory_blocked(side)?
                || !initial.iter().any(|id| !self.allied(id, actor))
                || winners.iter().any(|w| self.allied(&w.seat_id, actor))
            {
                continue;
            }
            let discount = self.response_steal_count(actor)?;
            let effective = self.side_power(side)? + discount;
            let mut others = Vec::new();
            for rival in sides.iter().filter(|rival| !rival.iter().any(|seat| seat.seat_id == actor)) {
                let counted: Vec<&FactionState> =
                    rival.iter().filter(|seat| !supreme.contains(&seat.seat_id)).copied().collect();
                if !counted.is_empty() {
                    others.push(self.side_power(&counted)?);
                }
            }
            let mut threshold = self.state.manifest.victory_power as f64 + self.response_victory_penalty(actor);
            for seat in side {
                threshold -= seat.threshold_reduction as f64;
            }
            if discount == 0.0 || effective < threshold || others.iter().any(|other| effective <= *other) {
                continue;
            }
            let lead = self.state.manifest.major_margin as f64;
            let major = others.iter().all(|other| reaches(effective, other + lead));
            if major || !self.side_standard_blocked(side)? {
                winners.push(winner(actor, if major { "major-steal-babylon4" } else { "standard" }));
            }
        }
        Ok(())
    }
}

#[cfg(test)]
#[path = "power_basis_tests.rs"]
mod power_basis_tests;
