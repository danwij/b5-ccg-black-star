//! The rewards of a scored conflict (gameplay spine, milestone 5): `applyConflictCardRewards`,
//! the plain influence ops of `applyOps` and the influence, unrest and benefit bookkeeping under
//! them. Card mechanisms are sound guards: each is refused whenever a card or a recorded rule that
//! could make TypeScript act is present.

use super::error::guard_named;
use super::{
    Engine,
    content::get_behavior,
    draw::DrawKind,
    error::{EngineError, EngineResult},
    helpers::{active_factions, at, at_mut, controlled, faction, length_i64, literal, safe_integer},
    participation::{ability_named, ability_text},
    post_dispatch::reconcile_restricted_influence,
};
use super::entry::EntryMethod;
use crate::model::{
    AbilityName, ConflictBehaviorInspectionReward,
    Behavior, CardInstance, CardType, CharacterPenalties, Commitment, CommitmentRole, ConflictBehavior, ConflictState,
    ConflictModifierKind, ConflictStateStatus,
    ContinuityCardPolicy, DirectedChangeRecord, DrawRecordKind, EffectOp, EffectOpObject210, EffectOpObject210Op, GroupServiceTargets,
    CardInstanceReadySkips, IdGeneration, JsNumber, TrapAttacks,
    LeadersWorldConflictLosses, MarkName, OngoingCardPolicy, OperationRecord, PendingChoice, PhaseName,
    ResponseCardPolicy, TurnRuleKind, ZoneName, js, js::contains_word_ignore_ascii_case,
};
use serde_json::{Value, json};

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition {
        Err(EngineError::Unsupported(path))
    } else {
        Ok(())
    }
}

fn truthy(flag: Option<bool>) -> bool {
    flag.unwrap_or(false)
}

fn positive(amount: Option<JsNumber>) -> Option<f64> {
    amount.map(|amount| amount.0).filter(|amount| *amount > 0.0)
}

// The fields TypeScript keeps of a discarded entry.
pub(crate) const DISCARDED_ENTRY_FIELDS: [&str; 46] = [
    "faceDown",
    "storedOnInstanceId",
    "leaderOf",
    "additionalLeaderOf",
    "ongoingPromotion",
    "aftermathOrigin",
    "teamPlayerDiscount",
    "designatedPlayer",
    "designatedRace",
    "protectedCharacter",
    "namedEvent",
    "zone",
    "controllerSeat",
    "attachedTo",
    "sponsorshipInvestment",
    "hostAbilitySelection",
    "hostAbilitySnapshot",
    "chosenSponsorshipRace",
    "linkedInstanceId",
    "continuous",
    "printedDelta",
    "enhancedFactionSeat",
    "isaEnhancementRelay",
    "uncontrolledGlobal",
    "combatRestrictions",
    "sustainedAbility",
    "neutralizedAtGeneration",
    "readySkips",
    "entryGeneration",
    "chaos",
    "convertedCardType",
    "convertedSubtypes",
    "conversionMargin",
    "readyCounterRound",
    "readyHealingRound",
    "effectCounters",
    "resolutionDamageTurn",
    "agendaQualificationReadyRound",
    "actionStartPaymentTurn",
    "actionDutyPaid",
    "actionDutyOffered",
    "discardOnDrawTurn",
    "drawPenaltyTurn",
    "councilPenaltyActive",
    "racialHomeworldRace",
    "loyaltyRace",
];

/// The named guard for a reward op that is not translated.
fn reward_op_unsupported(op: &str) -> EngineError {
    EngineError::Unsupported(match op {
        "protectionExchange" => "applyOps: protectionExchange",
        "conditionAftermath" => "applyOps: conditionAftermath",
        "convertMark" => "applyOps: convertMark",
        "drawCards" => "applyOps: drawCards",
        "conditionConflict" => "applyOps: conditionConflict",
        "councilOutcome" => "applyOps: councilOutcome",
        "warDiplomacy" => "applyOps: warDiplomacy",
        "dealDamageEqualToWinMargin" => "applyOps: dealDamageEqualToWinMargin",
        "callVote" => "applyOps: callVote",
        "spotlightReplayAftermaths" => "applyOps: spotlightReplayAftermaths",
        _ => return EngineError::unsupported_named("applyOps: another reward op", op),
    })
}

/// `/requires?\s+\d*\s*(shadow|vorlon)\s+marks?/i` on lowercased text.
fn requires_elder_marks_text(text: &str) -> bool {
    let chars: Vec<char> = text.chars().collect();
    let at = |index: usize| chars.get(index).copied();
    let word = |mut index: usize, word: &str| {
        for wanted in word.chars() {
            if at(index) != Some(wanted) {
                return None;
            }
            index += 1;
        }
        Some(index)
    };
    let skip = |mut index: usize, matches: fn(char) -> bool| {
        while at(index).is_some_and(matches) {
            index += 1;
        }
        index
    };
    (0..chars.len()).any(|start| {
        let Some(mut index) = word(start, "require") else { return false; };
        if at(index) == Some('s') {
            index += 1;
        }
        let spaced = skip(index, char::is_whitespace);
        if spaced == index {
            return false;
        }
        let index = skip(skip(spaced, |c| c.is_ascii_digit()), char::is_whitespace);
        let Some(index) = word(index, "shadow").or_else(|| word(index, "vorlon")) else { return false; };
        let spaced = skip(index, char::is_whitespace);
        spaced > index && word(spaced, "mark").is_some()
    })
}

/// The "requires N <mark> Marks" patterns of Engine.matchesDeckSearch.
fn requires_marks(text: &str, mark: &str, sentence_start: bool) -> bool {
    const NUMBERS: [&str; 10] = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
    let lower = text.to_ascii_lowercase();
    lower.split(['.', '!', '?']).any(|sentence| {
        let words: Vec<&str> = sentence.split_whitespace().collect();
        (0..words.len()).any(|at| {
            if sentence_start && at > 0 {
                return false;
            }
            let after = match words.get(at..).unwrap_or_default() {
                ["require" | "requires", tail @ ..] => tail,
                ["must", "have", tail @ ..] if !sentence_start => tail,
                _ => return false,
            };
            let counted = after.first().is_some_and(|word| {
                NUMBERS.contains(word) || *word == "a" && !sentence_start || word.chars().all(|c| c.is_ascii_digit())
            });
            if sentence_start && !counted {
                return false;
            }
            let after = if counted { after.get(1..).unwrap_or_default() } else { after };
            matches!(after, [first, second, ..]
                if *first == mark && matches!(second.trim_end_matches(|c: char| !c.is_ascii_alphabetic()), "mark" | "marks"))
        })
    })
}

impl Engine {
    fn is_oblivion(&self, source: &CardInstance) -> EngineResult<bool> {
        Ok(self.behavior(source)?.is_some_and(|behavior| {
            behavior.event.as_ref().is_some_and(|event| {
                event.recovery_service == Some(crate::model::EventBehaviorRecoveryService::Oblivion)
            })
        }))
    }

    fn begin_oblivion(&mut self, actor: &str, source: &str) -> EngineResult<()> {
        let turn = self.state.turn;
        self.instance_mut(source)?.recovery_data = Some(Box::new(literal(json!({"turn":turn}))?));
        let mut recipients = Vec::new();
        for card in self.state.instances.values() {
            if self.in_play(card) && self.def(card)?.primary_type == CardType::Character {
                let doom = self.mark_total(card, MarkName::Doom)?;
                if doom != 0.0 && self.effect_source_applies(self.instance(source)?, card, Some(actor), &[])? {
                    recipients.push((card.id.clone(), safe_integer(doom, "Facing Oblivion Doom marks")?));
                }
            }
        }
        for (id, doom) in recipients {
            for ability in ["diplomacy", "intrigue", "psi", "military", "leadership"] {
                self.add_continuous_ability(source,
                    &json!({"ability":ability,"amount":-doom,"until":"endOfTurn"}),
                    std::slice::from_ref(&id))?;
                if let Some(modifier) = self.instance_mut(&id)?.continuous.last_mut()
                    && modifier.source_id == source
                {
                    modifier.family = Some("oblivion".to_owned());
                }
            }
        }
        Ok(())
    }

    fn oblivion_cost(&self) -> EngineResult<f64> {
        let mut doom = 0.0;
        for card in self.state.instances.values().filter(|card| self.in_play(card)) {
            doom += self.mark_total(card, MarkName::Doom)?;
        }
        Ok(2.0 * doom)
    }

    fn oblivion_legal(&self, actor: &str, source: &CardInstance) -> EngineResult<bool> {
        if source.zone != ZoneName::Discard
            || !source.recovery_data.as_ref().is_some_and(|data| data.turn == Some(self.state.turn))
            || !self.is_oblivion(source)?
        {
            return Ok(false);
        }
        for card in self.state.instances.values() {
            if self.in_play(card)
                && card.converted_card_type == Some(crate::model::EnhancementOrContingencyOrAftermath::Enhancement)
                && self.is_oblivion(card)?
            {
                return Ok(false);
            }
        }
        let current_play = self.state.event_plays.iter().any(|play| {
            play.source_instance_id.as_deref() == Some(source.id.as_str())
                && play.turn == Some(self.state.turn)
                && !play.reversed
        });
        Ok(current_play
            && self.payment_spendable(faction(&self.state, actor)?)? >= self.oblivion_cost()?
            && !self.action_banned(source, "persist-oblivion")?)
    }

    pub(super) fn oblivion_options(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut offers = Vec::new();
        for card in self.state.instances.values() {
            if self.oblivion_legal(actor, card)? {
                let cost = js::number_to_string(self.oblivion_cost()?);
                offers.push(json!({
                    "id":format!("persist-oblivion:{}:{}",card.id,card.entry_generation),
                    "label":format!("Apply {cost} influence: Facing Oblivion becomes a Global Enhancement"),
                }));
            }
        }
        Ok(offers)
    }

    pub(super) fn persist_oblivion(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let rejected = || EngineError::Rejected("That Facing Oblivion cannot become a global enhancement.".to_owned());
        let (id, generation) = option.rsplit_once(':').ok_or_else(rejected)?;
        let card = self.state.instances.get(id).ok_or_else(rejected)?;
        if generation.parse::<i64>().ok() != Some(card.entry_generation) || !self.oblivion_legal(actor, card)? {
            return Err(rejected());
        }
        let mut settled = self.clone();
        let cost = settled.oblivion_cost()?;
        if let Some(error) = settled.pay_influence(actor, cost)? {
            return Err(EngineError::Rejected(error));
        }
        settled.move_zone(id, ZoneName::Support)?;
        let source = settled.instance_mut(id)?;
        source.face_down = false;
        source.uncontrolled_global = Some(true);
        source.converted_card_type = Some(crate::model::EnhancementOrContingencyOrAftermath::Enhancement);
        source.converted_subtypes = Some(vec!["Global".to_owned()]);
        let generation = source.entry_generation;
        for card in settled.state.instances.values_mut() {
            for modifier in &mut card.continuous {
                if modifier.source_id == id && modifier.family.as_deref() == Some("oblivion") {
                    modifier.until = crate::model::ContinuousModUntil::WhileSourceInPlay;
                    modifier.source_generation = Some(generation);
                }
            }
        }
        settled.begin_card_action(id, "persist-oblivion")?;
        let outcome = settled.after_action(actor, true);
        if outcome.is_ok() || matches!(outcome, Err(EngineError::Paused | EngineError::Settled)) {
            *self = settled;
        }
        outcome
    }

    /// The paid 50 Credits a Week search peeks by authoritative deck order.
    fn fifty_credits_ordered_search(&mut self, actor: &str, source: &str, op: &Value) -> EngineResult<()> {
        use crate::model::{IdGeneration, PhaseName};
        let card = self.instance(source)?;
        let wanted = op.get("trait").and_then(Value::as_str).unwrap_or_default();
        let count = op.get("count").and_then(Value::as_f64).unwrap_or(f64::NAN);
        // `new RegExp("\b"+trait+"\b","i")` over the joined name and traits; a trait with a space spans them.
        if wanted.contains(char::is_whitespace) || wanted.is_empty() {
            return Err(EngineError::Unsupported("orderedDistinctTraitSearch: another search"));
        }
        let source_generation = card.entry_generation;
        let trace = self.state.phase == PhaseName::Action && self.state.attack_context.is_none()
            && self.context.executing_command.is_some();
        let mut picked = Vec::new();
        let mut types = Vec::new();
        for id in self.deck(actor) {
            let card = self.instance(&id)?;
            let definition = self.def(card)?;
            let kind = definition.primary_type;
            if kind == CardType::Event || types.contains(&kind)
                || !std::iter::once(&definition.name).chain(definition.bold_traits.iter())
                    .any(|text| contains_word_ignore_ascii_case(text, wanted))
            {
                continue;
            }
            picked.push(IdGeneration { id, generation:card.entry_generation });
            types.push(kind);
            if (1..=picked.len()).map(|_| 1.0).sum::<f64>() >= count {
                break;
            }
        }
        self.finish_recovery_deck_search(actor, &picked)?;
        if trace && !picked.is_empty() {
            let mut cards = Vec::with_capacity(picked.len());
            for entry in &picked {
                let card = self.instance(&entry.id)?;
                cards.push(json!({"id":card.id,"generation":card.entry_generation,"key":card.secret_key}));
            }
            let trace = literal(json!({
                "sourceId":source,"sourceGeneration":source_generation,"actor":actor,"turn":self.state.turn,
                "sequence":self.state.sequence,"cards":cards,
            }))?;
            self.state.doomed_searches.get_or_insert_default().push(trace);
        }
        Ok(())
    }

    /// A conflict's printed behavior (`getBehavior(conflict.behaviorId)?.conflict`) holds `test`.
    pub(crate) fn printed_conflict_is(
        &self,
        conflict_id: &str,
        test: impl Fn(&ConflictBehavior) -> bool,
    ) -> EngineResult<bool> {
        let conflict = self.conflict(conflict_id)?;
        let printed = get_behavior(Some(&conflict.behavior_id))?;
        Ok(printed
            .as_ref()
            .and_then(|b| b.conflict.as_ref())
            .is_some_and(test))
    }

    pub(crate) fn conflict(&self, id: &str) -> EngineResult<&ConflictState> {
        self.state
            .conflicts
            .iter()
            .find(|conflict| conflict.id == id)
            .ok_or(EngineError::Invariant("a conflict is missing"))
    }

    pub(crate) fn conflict_mut(&mut self, id: &str) -> EngineResult<&mut ConflictState> {
        self.state
            .conflicts
            .iter_mut()
            .find(|conflict| conflict.id == id)
            .ok_or(EngineError::Invariant("a conflict is missing"))
    }

    /// Some in-play card's behavior satisfies `test`.
    pub(crate) fn any_in_play(
        &self,
        test: impl Fn(&CardInstance, &Behavior) -> bool,
    ) -> EngineResult<bool> {
        for card in self.state.instances.values() {
            if self.in_play(card)
                && self
                    .behavior(card)?
                    .is_some_and(|behavior| test(card, &behavior))
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.applyConflictCardRewards
    pub(crate) fn apply_conflict_card_rewards(&mut self, id: &str) -> EngineResult<()> {
        self.late_conflict_rewards(id)?;
        self.recurring_rewards(id)?;
        self.agenda_victory_rewards(id)?;
        self.apply_civic_outcome(id)?;
        self.apply_resolution_policy(id)?;
        if self.state.status == crate::model::Status::Finished {
            return Ok(());
        }
        let (inspection, verdict) = self.conflict_reward_guards(id)?;
        self.apply_requested_conflict_rewards(id)?;
        self.apply_vital_interests(id)?;
        self.record_conflict_turn_obligations(id)?;
        self.apply_character_outcome_rewards(id)?;
        self.settle_subvert_nexus(id)?;
        self.settle_location_rebellion(id)?;
        self.settle_psi_lock(id)?;
        self.settle_recapture(id)?;
        self.settle_printed_source(id)?;
        self.prompt_well_hand(id)?;
        match verdict {
            Some(crate::model::ConflictBehaviorInspectionVerdict::DeepScan) => self.begin_inspection_verdict(id, true)?,
            Some(crate::model::ConflictBehaviorInspectionVerdict::NoSurprises) => self.begin_inspection_verdict(id, false)?,
            Some(crate::model::ConflictBehaviorInspectionVerdict::Plans) => self.begin_agenda_verdict(id, true)?,
            Some(crate::model::ConflictBehaviorInspectionVerdict::Statement) => self.begin_agenda_verdict(id, false)?,
            None => {}
        }
        match inspection {
            Some(ConflictBehaviorInspectionReward::FirstPsiHandDiscard) => self.begin_telepathic_scan(id)?,
            Some(ConflictBehaviorInspectionReward::MatchingInplayHandDiscard) => self.begin_follow_review(id, crate::model::DeckOrHand::Hand)?,
            Some(ConflictBehaviorInspectionReward::SupporterDeckDiscard) => self.begin_follow_review(id, crate::model::DeckOrHand::Deck)?,
            Some(ConflictBehaviorInspectionReward::MarginHandDiscard) => self.prompt_precision_strike_hand(id)?,
            Some(ConflictBehaviorInspectionReward::FreeLocation) => self.begin_free_location_inspection(id)?,
            Some(ConflictBehaviorInspectionReward::RaceHands) => {
                self.conflict_mut(id)?.inspection_reward_done = Some(true);
                let conflict = self.conflict(id)?;
                let seats = active_factions(&self.state)
                    .filter(|seat| conflict.target_race.as_deref() == Some(seat.race.as_str()))
                    .map(|seat| seat.seat_id.clone())
                    .collect();
                self.prompt_race_hand_inspections(id, seats, false)?;
            }
            None => {}
        }
        self.begin_pci_conflict_inspection(id)?;
        self.apply_elder_target_reward(id)?;
        self.record_conflict_victory(id)?;
        self.settle_generated_reward(id)?;
        let conflict = self.conflict(id)?;
        if conflict.r#type == "military" && conflict.status == ConflictStateStatus::Resolved {
            let peace: Vec<String> = self.continuity_sources(ContinuityCardPolicy::Maintain, false)?
                .into_iter().map(|source| source.id.clone()).collect();
            for source in peace {
                self.instance_mut(&source)?.effect_counters.get_or_insert_default().insert("peace".to_owned(), 0)?;
            }
        }
        let conflict = self.conflict(id)?;
        let Some(card_id) = conflict.card_instance_id.clone() else {
            return Ok(());
        };
        if conflict.status == ConflictStateStatus::Canceled
            || truthy(conflict.declaration_blanked_at_reveal)
        {
            return Ok(());
        }
        self.printed_reward(id, &card_id)
    }

    // ts: Engine.applyConflictCardRewards, the printed source (R2:p88:e6, p103:e5)
    fn settle_printed_source(&mut self, id: &str) -> EngineResult<()> {
        use crate::model::ConflictStatePrintedSourceKind as Kind;
        let conflict = self.conflict(id)?;
        let Some(printed) = conflict.printed_source.clone() else {
            return Ok(());
        };
        if truthy(printed.reward_applied) || conflict.status == ConflictStateStatus::Canceled {
            return Ok(());
        }
        let Some(won) = conflict.won else {
            return Ok(());
        };
        let actor = conflict.initiator_seat.clone();
        let margin = Self::conflict_outcome_margin(conflict);
        let target = conflict.target_card_id.as_deref().and_then(|target| self.state.instances.get(target))
            .filter(|target| self.in_play(target) && Some(target.entry_generation) == conflict.target_card_generation)
            .map(|target| target.id.clone());
        if let Some(printed) = self.conflict_mut(id)?.printed_source.as_mut() {
            printed.reward_applied = Some(true);
        }
        let live = self.state.instances.get(&printed.id);
        let live_entry = live.is_some_and(|card| self.in_play(card) && card.entry_generation == printed.generation);
        if live.is_none() {
            // shortcut: a departed source acts through its snapshot, which apply_ops cannot read.
            return if printed.snapshot.is_some() {
                Err(EngineError::Unsupported("applyConflictCardRewards: a departed printed source"))
            } else {
                Ok(())
            };
        }
        let source = printed.id.clone();
        let op = |value: Value| -> EngineResult<EffectOp> { literal(value) };
        match printed.kind {
            Kind::Knowledge if won && margin.max(0).div_euclid(10) > 0 => {
                let count = margin.div_euclid(10);
                self.state.draw_awards = Some(literal(json!({
                    "queue": [{"seatId": actor, "count": count, "sourceId": source, "generation": printed.generation}],
                    "returnSeat": actor, "after": "knowledge", "conflictId": id, "discardCount": count,
                }))?);
                self.continue_draw_awards()?;
            }
            Kind::Arthur if won => {
                self.apply_ops(&actor, &source, &[op(json!({"op": "drawCards", "amount": 1}))?], &[])?;
            }
            Kind::Knowledge | Kind::Arthur | Kind::Sebastian | Kind::MediaCircus => {}
        }
        match (printed.kind, target) {
            (Kind::MediaCircus, Some(target)) if won => {
                let raise = op(json!({"op": "printedAbility", "ability": "diplomacy", "amount": 1}))?;
                self.apply_ops(&actor, &source, &[raise], &[target])?;
            }
            (Kind::Sebastian, Some(target)) if won => {
                let purge = op(json!({"op": "purgeMark", "mark": "destiny", "amount": 1}))?;
                self.apply_ops(&actor, &source, &[purge], &[target])?;
            }
            (Kind::Sebastian, Some(target)) => {
                if live_entry {
                    self.remove_instance(&source, ZoneName::Discard)?;
                }
                let mark = op(json!({"op": "addMark", "mark": "vorlon", "amount": 1}))?;
                self.apply_ops(&actor, &source, &[mark], &[target])?;
            }
            (Kind::Sebastian, None) if !won && live_entry => {
                self.remove_instance(&source, ZoneName::Discard)?;
            }
            _ => {}
        }
        Ok(())
    }

    // ts: Engine.applyConflictCardRewards, Subvert the Nexus, with reactionOperation "nexus-win"
    fn settle_subvert_nexus(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        if conflict.behavior_id != "conflict.subvert-nexus" || truthy(conflict.reaction_nexus_settled) {
            return Ok(());
        }
        let source = conflict
            .generated_source
            .as_ref()
            .and_then(|source| source.entry.as_ref())
            .map(|entry| entry.id.clone())
            .filter(|source| self.state.instances.contains_key(source));
        let due = conflict.won == Some(true) && !truthy(conflict.declaration_blanked_at_reveal);
        let actor = conflict.initiator_seat.clone();
        self.conflict_mut(id)?.reaction_nexus_settled = Some(true);
        let Some(source) = source.filter(|_| due) else {
            return Ok(());
        };
        self.with_conflict_benefit(id, |engine| {
            let target = match engine.current_resolving()? {
                Some(current) => engine.live_conflict_card_target(current).map(|card| card.id.clone()),
                None => None,
            };
            let ambassador = engine.ambassador_card(faction(&engine.state, &actor)?).map(|card| card.id.clone());
            let (Some(target), Some(ambassador)) = (target, ambassador) else {
                return Ok(());
            };
            if engine.mark_total(engine.instance(&target)?, MarkName::Destiny)? > 0.0
                && engine.mark_gain_allowed(engine.instance(&ambassador)?, MarkName::Destiny)?
            {
                let remove = literal(json!({"op": "removeMark", "mark": "destiny", "amount": 1}))?;
                engine.apply_ops(&actor, &source, &[remove], &[target])?;
                let add = literal(json!({"op": "addMark", "mark": "destiny", "amount": 1}))?;
                engine.apply_ops(&actor, &source, &[add], &[ambassador])?;
            }
            Ok(())
        })
    }

    // ts: Engine.applyConflictCardRewards, the elder target reward
    fn apply_elder_target_reward(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let Some(reward) = get_behavior(Some(&conflict.behavior_id))?
            .as_ref()
            .and_then(|behavior| behavior.conflict.as_ref())
            .and_then(|rule| rule.elder_target_reward.clone())
        else {
            return Ok(());
        };
        let Some(elder) = conflict.elder_target else {
            return Ok(());
        };
        if !truthy(conflict.reward_threshold_met)
            || conflict.status == ConflictStateStatus::Canceled
            || truthy(conflict.elder_reward_applied)
        {
            return Ok(());
        }
        let initiator = conflict.initiator_seat.clone();
        self.conflict_mut(id)?.elder_reward_applied = Some(true);
        self.gain_under_policies(&initiator, reward.gain.0, Some(id), None)?;
        let (key, before) = match elder {
            crate::model::ShadowOrVorlon::Shadow => ("shadowInfluence", self.state.shadow_influence),
            crate::model::ShadowOrVorlon::Vorlon => ("vorlonInfluence", self.state.vorlon_influence),
        };
        let after = safe_integer((before as f64 - reward.loss.0).max(0.0), "elder influence")?;
        match elder {
            crate::model::ShadowOrVorlon::Shadow => self.state.shadow_influence = after,
            crate::model::ShadowOrVorlon::Vorlon => self.state.vorlon_influence = after,
        }
        self.record_benefit(json!({"kind": key, "seatId": initiator, "amount": after - before, "conflictId": id}))
    }

    // ts: Engine.beginFollowInspection, free-location
    pub(super) fn begin_free_location_inspection(&mut self, id: &str) -> EngineResult<()> {
        self.conflict_mut(id)?.inspection_reward_done = Some(true);
        let conflict = self.conflict(id)?;
        let (Some(seat), Some(source)) = (conflict.target_faction_seat.clone(), conflict.card_instance_id.clone()) else {
            return Ok(());
        };
        if seat.is_empty() {
            return Ok(());
        }
        let actor = conflict.initiator_seat.clone();
        self.begin_hand_entry_inspection(&actor, &source, &seat, "location", Some(id))
    }

    // ts: Engine.promptRaceHandInspections
    pub(super) fn prompt_race_hand_inspections(
        &mut self,
        id: &str,
        mut remaining: Vec<String>,
        resume: bool,
    ) -> EngineResult<()> {
        while !remaining.is_empty() {
            let seat = remaining.remove(0);
            let mut cards = Vec::new();
            let mut names = Vec::new();
            for card in self.hand(&seat)? {
                cards.push(crate::model::IdGenerationKey {
                    id: card.id.clone(),
                    key: card.secret_key.clone(),
                    generation: card.entry_generation,
                });
                names.push(self.def(card)?.name.clone());
            }
            if cards.is_empty() {
                continue;
            }
            let conflict = self.conflict(id)?;
            let actor = conflict.initiator_seat.clone();
            let source = conflict
                .card_instance_id
                .clone()
                .ok_or(EngineError::Invariant("promptRaceHandInspections: the conflict card"))?;
            self.begin_inspection_review(&actor, &source, &cards, &names, crate::model::DeckOrHand::Hand)?;
            if let Some(pending) = self.state.pending.as_mut() {
                pending.resume.insert(
                    "inspectionNext".to_owned(),
                    json!({"kind": "race-hands", "conflictId": id, "remaining": remaining}),
                )?;
            }
            return Ok(());
        }
        if resume {
            self.finish_telepathic_inspection(id)?;
        }
        Ok(())
    }

    // ts: Engine.applyCivicOutcome, Agitation
    pub(super) fn settle_agitation(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        if truthy(conflict.civic_reward_done) || truthy(conflict.declaration_blanked_at_reveal)
            || conflict.status == ConflictStateStatus::Canceled || conflict.won.is_none()
            || !conflict.card_instance_id.as_deref().is_some_and(|id| self.state.instances.contains_key(id))
            || !self.printed_conflict_is(id, |rule| {
                rule.civic_outcome == Some(crate::model::ConflictBehaviorCivicOutcome::Agitation)
            })?
        {
            return Ok(());
        }
        let actor = conflict.initiator_seat.clone();
        let increment = 1 + (conflict.support - conflict.opposition).max(0).div_euclid(10);
        let pair = conflict.civic_targets.clone().filter(|_| conflict.won == Some(true));
        let mut next = self.clone();
        next.conflict_mut(id)?.civic_reward_done = Some(true);
        if let Some([a, b]) = pair.as_deref() {
            let live = |endpoint: &str| active_factions(&next.state).any(|seat| next.political_race(seat) == endpoint);
            if a != b && live(a) && live(b) {
                let keys = [super::sponsor_costs::tension_key(a, b), super::sponsor_costs::tension_key(b, a)];
                let overflow = keys.iter().any(|key| next.state.tensions.get(key).copied().unwrap_or(2) + increment > 5);
                next.with_conflict_benefit(id, |engine| {
                    for key in &keys {
                        let start = engine.state.change_log.len();
                        let before = engine.state.tensions.get(key).copied().unwrap_or(2);
                        let after = engine.set_tension(key, (before + increment) as f64, Some(&actor))?;
                        engine.record_tension_change(key, (after - before) as f64)?;
                        let changes: Vec<_> = engine.state.change_log.iter().skip(start)
                            .map(|change| (change.id.clone(), change.amount)).collect();
                        for (id, amount) in changes {
                            engine.record_benefit(json!({
                                "kind":"directedChange","seatId":actor,"amount":amount,"ruleEffectId":id,
                            }))?;
                        }
                    }
                    if overflow {
                        engine.begin_agitation_war(&actor, a, b)?;
                    }
                    if keys.iter().all(|key| engine.state.tensions.get(key) == Some(&5)) {
                        engine.civic_remove_states(&[a.as_str(), b.as_str()])?;
                    }
                    Ok(())
                })?;
            }
        }
        *self = next;
        Ok(())
    }

    // ts: Engine.civicMembers
    pub(super) fn civic_members(&self, endpoint: &str) -> Vec<String> {
        active_factions(&self.state).filter(|seat| self.political_race(seat) == endpoint).map(|seat| seat.seat_id.clone()).collect()
    }

    // ts: Engine.civicEndpoints
    pub(super) fn civic_endpoints(&self) -> Vec<String> {
        let mut endpoints: Vec<String> = active_factions(&self.state).map(|seat| self.political_race(seat)).collect();
        endpoints.sort();
        endpoints.dedup();
        endpoints
    }

    // ts: Engine.euphratesCounterparts
    pub(crate) fn euphrates_counterparts(&self, id: &str) -> EngineResult<Vec<String>> {
        let conflict = self.conflict(id)?;
        let target = conflict.target_faction_seat.as_deref().ok_or(EngineError::Invariant("Euphrates without a target faction"))?;
        let other = if faction(&self.state, target)?.race == "Narn" { "Centauri" } else { "Narn" };
        let mut endpoints = Vec::new();
        for endpoint in self.civic_endpoints() {
            let first = self.civic_members(&endpoint).into_iter().next();
            if let Some(first) = first && faction(&self.state, &first)?.race == other {
                endpoints.push(endpoint);
            }
        }
        Ok(endpoints)
    }

    // ts: Engine.civicTension
    pub(super) fn civic_tension(&mut self, from: &str, to: &str, amount: i64, actor: &str) -> EngineResult<()> {
        if from == to {
            return Ok(());
        }
        let key = super::sponsor_costs::tension_key(from, to);
        let before = self.state.tensions.get(&key).copied().unwrap_or(2);
        let start = self.state.change_log.len();
        let after = self.set_tension(&key, (before + amount) as f64, Some(actor))?;
        self.record_tension_change(&key, (after - before) as f64)?;
        let changes: Vec<_> = self.state.change_log.iter().skip(start).map(|change| (change.id.clone(), change.amount)).collect();
        for (id, amount) in changes {
            self.record_benefit(json!({"kind":"directedChange","seatId":actor,"amount":amount,"ruleEffectId":id}))?;
        }
        Ok(())
    }

    // ts: Engine.applyCivicOutcome, Euphrates Treaty
    pub(crate) fn settle_euphrates(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        if truthy(conflict.civic_reward_done) || truthy(conflict.declaration_blanked_at_reveal)
            || conflict.status == ConflictStateStatus::Canceled || conflict.won.is_none()
            || !conflict.card_instance_id.as_deref().is_some_and(|id| self.state.instances.contains_key(id))
            || !self.printed_conflict_is(id, |rule| {
                rule.civic_outcome == Some(crate::model::ConflictBehaviorCivicOutcome::Euphrates)
            })?
        {
            return Ok(());
        }
        if conflict.civic_counterpart.is_none() {
            let options = self.euphrates_counterparts(id)?;
            if options.len() > 1 {
                return Ok(());
            }
            let fallback = || -> EngineResult<String> {
                let target = conflict.target_faction_seat.as_deref().unwrap_or_default();
                Ok(if faction(&self.state, target)?.race == "Narn" { "Centauri" } else { "Narn" }.to_owned())
            };
            let chosen = match options.into_iter().next() {
                Some(option) => option,
                None => fallback()?,
            };
            self.conflict_mut(id)?.civic_counterpart = Some(chosen);
        }
        self.conflict_mut(id)?.civic_reward_done = Some(true);
        let conflict = self.conflict(id)?;
        let source = conflict.card_instance_id.clone().unwrap_or_default();
        let margin = conflict.support - conflict.opposition;
        let won = conflict.won == Some(true);
        let target = conflict.civic_targets.as_ref().and_then(|targets| targets.first().cloned());
        let other = conflict.civic_counterpart.clone();
        let actor = conflict.initiator_seat.clone();
        self.with_conflict_benefit(id, |engine| {
            let (Some(target), Some(other)) = (target, other) else { return Ok(()) };
            engine.civic_tension(&target, &other, -1, &actor)?;
            engine.civic_tension(&other, &target, -1, &actor)?;
            let amount = 1 + margin.abs().div_euclid(10);
            for recipient in engine.civic_members(if won { &target } else { &other }) {
                let gain = literal(json!({"op":"gainInfluence","amount":amount}))?;
                engine.apply_ops(&recipient, &source, &[gain], &[])?;
            }
            Ok(())
        })
    }

    // ts: Engine.promptCivicCounterpart
    pub(crate) fn prompt_civic_counterpart(&mut self, id: &str) -> EngineResult<bool> {
        let conflict = self.conflict(id)?;
        if !self.printed_conflict_is(id, |rule| rule.civic_outcome == Some(crate::model::ConflictBehaviorCivicOutcome::Euphrates))?
            || truthy(conflict.civic_reward_done) || truthy(conflict.declaration_blanked_at_reveal)
            || conflict.status != ConflictStateStatus::Resolved
        {
            return Ok(false);
        }
        let options = self.euphrates_counterparts(id)?;
        let conflict = self.conflict(id)?;
        if conflict.civic_counterpart.is_none() && options.len() > 1 {
            let initiator = conflict.initiator_seat.clone();
            let source = conflict.card_instance_id.clone();
            let mut listed = Vec::new();
            for option in &options {
                let first = self.civic_members(option).into_iter().next().unwrap_or_default();
                listed.push(json!({"id": option, "label": self.name(&first)}));
            }
            let mut data = json!({
                "chooserSeat": initiator, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Choose the other civil-war faction for Euphrates Treaty.",
                "publicPrompt": format!("{} is choosing the treaty counterpart.", self.name(&initiator)),
                "options": listed, "min": 1, "max": 1,
            });
            if let (Some(source), Some(fields)) = (source, data.as_object_mut()) {
                fields.insert("questionSourceId".to_owned(), json!(source));
            }
            let choice = self.choice(data, literal(json!({"flow": "civic-counterpart", "conflictId": id, "turn": self.state.turn}))?)?;
            self.prompt(choice);
            return Ok(true);
        }
        self.settle_euphrates(id)?;
        Ok(false)
    }

    // ts: Engine.resolveOption, the civic-counterpart flow
    pub(crate) fn finish_civic_counterpart(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let id = pending.resume.get("conflictId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let live = self.current_resolving()?.is_some_and(|c| {
            c.id == id && self.state.resolving_conflict_id.as_deref() == Some(id.as_str())
                && c.status == ConflictStateStatus::Resolved && c.initiator_seat == actor
        }) && pending.resume.get("turn").and_then(Value::as_i64) == Some(self.state.turn)
            && self.euphrates_counterparts(&id)?.iter().any(|endpoint| endpoint == option);
        if !live {
            return Err(EngineError::Rejected("That counterpart changed.".to_owned()));
        }
        self.conflict_mut(&id)?.civic_counterpart = Some(option.to_owned());
        self.settle_euphrates(&id)?;
        self.continue_resolved_conflict(&id)
    }

    // ts: Engine.applyConflictCardRewards, the psi lock
    fn settle_psi_lock(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        if !truthy(conflict.won) || truthy(conflict.declaration_blanked_at_reveal)
            || !self.printed_conflict_is(id, |rule| truthy(rule.psi_attack_sustain))?
        {
            return Ok(());
        }
        let Some(reference) = conflict.psi_initial_support.clone() else {
            return Ok(());
        };
        let target = self.live_conflict_card_target(conflict).map(|card| (card.id.clone(), card.entry_generation));
        let initiator = conflict.initiator_seat.clone();
        let live = self.state.instances.get(&reference.id).is_some_and(|source| {
            source.entry_generation == reference.generation && source.rotated && !source.neutralized && self.in_play(source)
        });
        let recorded = self.state.source_actions.iter().flatten().any(|action| action.id == reference.action_id);
        let (true, Some((target, target_generation)), true) = (live, target, recorded) else {
            return Ok(());
        };
        if !super::helpers::action_active(&self.state, Some(&reference.action_id)) {
            return Ok(());
        }
        let boost_id = format!("psi-lock-{id}");
        let boost: crate::model::CardActionRecordBoost = literal(json!({
            "id": boost_id, "generation": reference.generation,
            "spec": {"kind": "readyLock", "readyLock": true, "whileRotated": true, "blankText": false},
            "targets": [{"id": target, "generation": target_generation}],
        }))?;
        self.instance_mut(&reference.id)?.sustained_ability = Some(Box::new(boost.clone()));
        if let Some(record) = self.state.source_actions.iter_mut().flatten().find(|action| action.id == reference.action_id) {
            record.boost = Some(boost);
        }
        self.with_conflict_benefit(id, |engine| engine.record_benefit(json!({
            "kind": "readyLock", "seatId": initiator, "amount": 1,
            "targetInstanceId": reference.id, "targetEntryGeneration": reference.generation, "ruleEffectId": boost_id,
        })))
    }

    // ts: Engine.applyConflictCardRewards, Sponsor Rebels
    fn settle_location_rebellion(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        if truthy(conflict.declaration_blanked_at_reveal)
            || !self.printed_conflict_is(id, |rule| truthy(rule.rebellion_location))?
        {
            return Ok(());
        }
        let Some(source) = conflict.card_instance_id.as_deref().and_then(|id| self.state.instances.get(id))
        else { return Ok(()) };
        let key = format!("rebellion:{id}");
        if source.effect_counters.as_ref().and_then(|counters| counters.get(&key)).is_some_and(|count| *count != 0) {
            return Ok(());
        }
        let source = source.id.clone();
        let actor = conflict.initiator_seat.clone();
        let won = conflict.won == Some(true);
        let margin = (conflict.support - conflict.opposition).max(0);
        let target = conflict.target_location_id.as_deref().and_then(|id| self.state.instances.get(id))
            .filter(|card| self.in_play(card) && Some(card.entry_generation) == conflict.rebellion_target_generation)
            .map(|card| (card.id.clone(), card.entry_generation, card.controller_seat.clone()));
        self.instance_mut(&source)?.effect_counters.get_or_insert_default().insert(key, 1)?;
        self.with_conflict_benefit(id, |engine| {
            if won {
                if let Some((id, generation, controller)) = target {
                    let healing_id = format!("location-healing-{}", engine.state.next_serial);
                    engine.state.next_serial += 1;
                    let card = engine.instance_mut(&id)?;
                    card.location_character_healing_generation = Some(generation);
                    card.location_healing_grants.get_or_insert_default().push(IdGeneration {
                        id: healing_id.clone(), generation,
                    });
                    engine.record_benefit(json!({
                        "kind":"locationHealing","seatId":controller,"amount":1,"targetInstanceId":id,
                        "targetEntryGeneration":generation,"ruleEffectId":healing_id,
                    }))?;
                    let op = literal(json!({"op":"neutralizeReversibly"}))?;
                    engine.apply_ops(&actor, &source, &[op], std::slice::from_ref(&id))?;
                    if engine.state.instances.get(&id).is_some_and(|card| engine.in_play(card)) {
                        let damage = literal(json!({"op":"dealSevereDamage","amount":margin}))?;
                        engine.apply_ops(&actor, &source, &[damage], &[id])?;
                    }
                }
            } else if let Some(ambassador) = engine.ambassador_card(faction(&engine.state, &actor)?) {
                let target = ambassador.id.clone();
                let mark = literal(json!({"op":"addMark","mark":"doom","amount":2}))?;
                engine.apply_ops(&actor, &source, &[mark], &[target])?;
            }
            Ok(())
        })
    }

    // ts: Engine.applyResolutionPolicy
    fn apply_resolution_policy(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let printed = get_behavior(Some(&conflict.behavior_id))?;
        let kind = printed.as_ref().and_then(|b| b.conflict.as_ref()).and_then(|rule| rule.resolution_policy);
        let Some(source_id) = conflict.card_instance_id.clone().filter(|source| self.state.instances.contains_key(source)) else {
            return Ok(());
        };
        let key = format!("policy:{id}");
        let used = self.instance(&source_id)?.effect_counters.as_ref()
            .and_then(|counters| counters.get(&key)).is_some_and(|count| *count != 0);
        if kind.is_none() || truthy(conflict.declaration_blanked_at_reveal) || !truthy(conflict.won) || used {
            return Ok(());
        }
        let initiator = conflict.initiator_seat.clone();
        self.instance_mut(&source_id)?.effect_counters.get_or_insert_default().insert(key, 1)?;
        self.with_conflict_benefit(id, |engine| {
            let conflict = engine.conflict(id)?;
            let Some(target) = engine.live_conflict_card_target(conflict) else {
                return Ok(());
            };
            if faction(&engine.state, &target.controller_seat)?.ambassador_instance_id.as_deref() == Some(target.id.as_str()) {
                return Ok(());
            }
            let definition = engine.def(target)?.into_owned();
            let target = target.id.clone();
            let Some(cost) = definition.printed_cost else {
                return Ok(());
            };
            if cost as f64 > engine.payment_spendable(faction(&engine.state, &initiator)?)? {
                return Ok(());
            }
            if let Some(error) = engine.pay_influence(&initiator, cost as f64)? {
                return Err(EngineError::Rejected(error));
            }
            if definition.identity_class == crate::model::IdentityClass::Limited {
                engine.ban_character_reentry(&definition)?;
            }
            engine.remove_instance(&target, ZoneName::Removed)
        })
    }

    /// The reward branches of `applyConflictCardRewards` that are not translated, in order:
    /// each refuses whenever its own conditions could hold. Returns the supported
    /// inspection reward due for this conflict.
    fn conflict_reward_guards(&self, id: &str) -> EngineResult<(Option<ConflictBehaviorInspectionReward>, Option<crate::model::ConflictBehaviorInspectionVerdict>)> {
        let conflict = self.conflict(id)?;
        let printed = get_behavior(Some(&conflict.behavior_id))?;
        let rule = printed.as_ref().and_then(|b| b.conflict.as_ref());
        let blanked = truthy(conflict.declaration_blanked_at_reveal);
        let won = truthy(conflict.won);
        let mut inspection = None;
        let mut verdict = None;
        if let Some(rule) = rule {
            let inspection_due = won
                && !blanked
                && conflict.status != ConflictStateStatus::Canceled
                && !truthy(conflict.inspection_reward_done);
            if inspection_due {
                verdict = rule.inspection_verdict;
                // A verdict uses up the conflict's one inspection.
                inspection = rule.inspection_reward.filter(|_| verdict.is_none());
            }
        }
        guard(
            conflict.deck_inspection_reward.is_some()
                && won
                && conflict.behavior_id != "conflict.psi-corps-inspection",
            "applyConflictCardRewards: a deck inspection",
        )?;
        Ok((inspection, verdict))
    }

    // ts: Engine.applyConflictCardRewards, the recapture of an Armed Resistance conflict
    fn settle_recapture(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let Some(recapture) = conflict.recapture_source.clone() else {
            return Ok(());
        };
        if recapture.reward_applied == Some(true) || conflict.won.is_none() {
            return Ok(());
        }
        if let Some(entry) = self.conflict_mut(id)?.recapture_source.as_mut() {
            entry.reward_applied = Some(true);
        }
        let conflict = self.conflict(id)?;
        let initiator = conflict.initiator_seat.clone();
        let captured = conflict.status != ConflictStateStatus::Canceled
            && conflict.won == Some(true)
            && Self::conflict_outcome_margin(conflict) >= 10
            && self.state.instances.get(&recapture.location_id).is_some_and(|location| {
                self.in_play(location)
                    && location.entry_generation as f64 == recapture.location_generation.0
                    && location.controller_seat != initiator
            });
        if !captured {
            return Ok(());
        }
        let transfer = super::control_transfer::ControlTransfer {
            until_end_of_turn: false,
            capture: Some(crate::model::WarOrEffect::Effect),
            conflict: Some(id),
        };
        self.transfer_control(&recapture.location_id, &initiator, &transfer)?;
        if self.state.instances.get(&recapture.id).is_some_and(|source| {
            self.in_play(source) && source.entry_generation as f64 == recapture.generation.0
        }) {
            self.remove_instance(&recapture.id, ZoneName::Discard)?;
        }
        Ok(())
    }

    fn apply_vital_interests(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let Some(won) = conflict.won else {
            return Ok(());
        };
        if truthy(conflict.vital_interests_applied) {
            return Ok(());
        }

        let defender = conflict
            .war_defender_seat
            .as_ref()
            .or(conflict.target_faction_seat.as_ref())
            .filter(|seat| !seat.is_empty())
            .cloned();
        let war_win = conflict.war && won && conflict.status != ConflictStateStatus::Canceled;
        let initiator = conflict.initiator_seat.clone();
        self.conflict_mut(id)?.vital_interests_applied = Some(true);
        let Some(defender) = defender.filter(|_| war_win) else {
            return Ok(());
        };

        let sources: Vec<String> = self.state.instances.keys().cloned().collect();
        for source_id in sources {
            let source = self.instance(&source_id)?;
            let Some(amount) = self
                .behavior(source)?
                .and_then(|behavior| behavior.enhancement.as_ref()?.won_war_target_loss)
                .map(|amount| amount.0)
                .filter(|amount| js::truthy_number(*amount))
            else {
                continue;
            };
            if self.in_play(source)
                && !source.neutralized
                && !self.host_text_blanked(source)?
                && self.faction_enhancement_targets(source)?.contains(&initiator)
            {
                // Vital Interests does not count as a loss caused by the conflict.
                self.lose_rating_from(&defender, amount, 3.0, Some(None))?;
            }
        }
        Ok(())
    }

    // ts: Engine.recordConflictTurnObligations
    pub(crate) fn record_conflict_turn_obligations(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let Some(won) = conflict.won else {
            return Ok(());
        };
        if conflict.status == ConflictStateStatus::Canceled
            || conflict.outcome_obligations_turn.is_some()
        {
            return Ok(());
        }
        let initiator = conflict.initiator_seat.clone();
        let turn = self.state.turn;
        self.conflict_mut(id)?.outcome_obligations_turn = Some(turn);
        if won {
            return Ok(());
        }
        for source in self.state.instances.values() {
            let Some(amount) = self
                .behavior(source)?
                .and_then(|behavior| {
                    behavior.aftermath.as_ref()?.next_turn_character_penalty_on_loss
                })
                .filter(|amount| js::truthy_number(amount.0))
            else {
                continue;
            };
            if self.in_play(source)
                && !source.neutralized
                && !self.host_text_blanked(source)?
                && self.faction_enhancement_targets(source)?.contains(&initiator)
            {
                self.state
                    .character_penalties
                    .get_or_insert_with(Vec::new)
                    .push(CharacterPenalties {
                        turn: JsNumber(turn as f64 + 1.0),
                        seat_id: initiator.clone(),
                        amount,
                        source_id: source.id.clone(),
                        source_generation: JsNumber(source.entry_generation as f64),
                        conflict_id: id.to_owned(),
                    });
            }
        }
        Ok(())
    }

    // ts: Engine.applyCharacterOutcomeRewards
    pub(super) fn apply_character_outcome_rewards(&mut self, id: &str) -> EngineResult<()> {
        for card_id in self.instance_ids() {
            let card = self.instance(&card_id)?;
            if !self.in_play(card)
                || self.host_text_blanked(card)?
                || !self.behavior(card)?.is_some_and(|b| {
                    b.character.as_ref().is_some_and(|c| c.conflict_outcome_reward.is_some())
                })
            {
                continue;
            }
            let actor = card.controller_seat.clone();
            let key = format!("{}:{}", card.id, card.entry_generation);
            let conflict = self.conflict(id)?;
            if conflict.character_outcome_rewards.as_ref().is_some_and(|done| done.contains(&key)) {
                continue;
            }
            let war_won = conflict.war && truthy(conflict.won) && conflict.initiator_seat == actor;
            let military_lost = conflict.r#type == "military"
                && conflict.won == Some(false)
                && conflict.initiator_seat != actor
                && conflict.target_faction_seat.as_deref() == Some(actor.as_str());
            if !war_won && !military_lost {
                continue;
            }
            self.conflict_mut(id)?.character_outcome_rewards.get_or_insert_with(Vec::new).push(key);
            self.gain_under_policies(&actor, 1.0, Some(id), None)?;
            let op = literal(serde_json::json!({"op":"adjustUnrest","amount":-1,"who":"actor"}))?;
            self.apply_ops(&actor, &card_id, &[op], &[])?;
        }
        Ok(())
    }

    /// The `conflictVictories` record of `applyConflictCardRewards`.
    pub(super) fn apply_scheduled_conflict_marks(&mut self, id: &str) -> EngineResult<()> {
        use crate::model::ConflictPolicyKind;
        let conflict = self.conflict(id)?;
        if conflict.status != ConflictStateStatus::Resolved { return Ok(()); }
        let rival = if conflict.multi_side {
            conflict.sides.iter().filter(|(seat, _)| *seat != &conflict.initiator_seat)
                .map(|(_, amount)| *amount).fold(conflict.opposition, i64::max)
        } else {
            conflict.opposition
        };
        let margin = conflict.support - rival;
        let mark = match conflict.won {
            Some(true) if margin >= 5 => Some("destiny"),
            Some(false) if margin <= -5 => Some("doom"),
            _ => None,
        };
        let initiator = conflict.initiator_seat.clone();
        let turn = self.state.turn;
        let policies: Vec<_> = self.state.conflict_policies.iter().flatten()
            .filter(|policy| policy.kind == ConflictPolicyKind::StakesMarks
                && policy.conflict_id.as_deref() == Some(id)
                && policy.start_turn <= turn && turn <= policy.end_turn
                && policy.outcome_applied != Some(true))
            .cloned().collect();
        if policies.is_empty() { return Ok(()); }
        let mut settled = self.clone();
        for policy in policies {
            let live = settled.state.conflict_policies.iter_mut().flatten()
                .find(|live| live.id == policy.id)
                .ok_or(EngineError::Invariant("a Stakes policy disappeared"))?;
            live.outcome_applied = Some(true);
            let Some(mark) = mark else { continue; };
            let Some(ambassador) = settled.ambassador_card(faction(&settled.state, &initiator)?) else { continue; };
            let Some(source) = policy.source_snapshot.as_ref().or_else(|| settled.state.instances.get(&policy.source_id))
                else { continue; };
            if !settled.effect_source_applies(source, ambassador, Some(&policy.seat_id), &[])? {
                continue;
            }
            let target = ambassador.id.clone();
            let start = settled.state.operations.len();
            let op = json!({"op":"addMark","mark":mark,"amount":1});
            let recording = settled.context.recording_event_effects;
            settled.context.recording_event_effects = true;
            let awarded = settled.add_mark_op(&policy.seat_id, &policy.source_id, &op, &[target], 1.0);
            settled.context.recording_event_effects = recording;
            awarded?;
            if let Some(play) = settled.state.event_plays.iter_mut().rev().find(|play| {
                play.source_instance_id.as_deref() == Some(policy.source_id.as_str()) && play.turn == Some(policy.start_turn)
            }) {
                for op in settled.state.operations.iter().skip(start) {
                    if !play.operation_ids.contains(&op.id) { play.operation_ids.push(op.id.clone()); }
                }
            }
        }
        *self = settled;
        Ok(())
    }

    fn record_conflict_victory(&mut self, id: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        if conflict.status == ConflictStateStatus::Canceled || !truthy(conflict.won) {
            return Ok(());
        }
        let winner = conflict.initiator_seat.clone();
        let turn = self.state.turn;
        if self
            .state
            .conflict_victories
            .iter()
            .flatten()
            .any(|victory| victory.conflict_id == id && victory.turn == turn)
        {
            return Ok(());
        }
        let record = literal(json!({ "conflictId": id, "seatId": winner, "turn": turn }))?;
        self.state
            .conflict_victories
            .get_or_insert_with(Vec::new)
            .push(record);
        Ok(())
    }

    /// The part of `applyConflictCardRewards` that reads the printed card's behavior.
    fn printed_reward(&mut self, id: &str, card_id: &str) -> EngineResult<()> {
        if self.copy_conflict_reward(id)? {
            return Ok(());
        }
        let Some(card) = self.state.instances.get(card_id) else {
            return Ok(());
        };
        let definition = self.def(card)?;
        let reference = definition
            .behavior_refs_by_ruleset
            .get(&self.state.manifest.ruleset_id)
            .map(String::as_str);
        let printed = get_behavior(reference)?;
        let Some(rule) = printed.as_ref().and_then(|b| b.conflict.as_ref()) else {
            return Ok(());
        };
        let name = definition.name.clone();
        if rule.continuity_policy == Some(ContinuityCardPolicy::Demonstrative)
            && self.conflict_mut(id)?.service_outcome_done.replace(true) != Some(true)
        {
            let conflict = self.conflict(id)?;
            let side = |seat: &str| conflict.sides.get(seat).copied().unwrap_or(0);
            let highest = conflict.sides.values().fold(0, |high, amount| high.max(*amount));
            let victims: Vec<String> = active_factions(&self.state)
                .filter(|seat| highest - side(&seat.seat_id) >= 10)
                .map(|seat| seat.seat_id.clone())
                .collect();
            if !victims.is_empty() {
                let card = self.instance_mut(card_id)?;
                card.demonstrative_victims = Some(victims);
                card.converted_card_type = Some(crate::model::EnhancementOrContingencyOrAftermath::Aftermath);
                card.converted_subtypes = Some(vec!["Global".to_owned()]);
                card.uncontrolled_global = Some(true);
                card.attached_to = None;
                card.face_down = false;
            }
        }
        let conflict = self.conflict(id)?;
        let actor = conflict.initiator_seat.clone();
        let won = conflict.won;
        let is_won = truthy(won);
        let threshold_met = truthy(conflict.reward_threshold_met);
        let margin = (conflict.support - conflict.opposition) as f64;
        let checkpoint = (is_won && rule.on_win.iter().flatten().any(|op| {
            op.op() == "discardOtherSupportingCharacterOfActorRace"
        })).then(|| self.clone());
        self.context.conflict_reward_context_id = Some(id.to_owned());
        let result = self.printed_reward_effects(
            id,
            card_id,
            rule,
            &name,
            &actor,
            won,
            is_won,
            threshold_met,
            margin,
        );
        // TypeScript's `finally` clears the context rather than restoring it.
        self.context.conflict_reward_context_id = None;
        if let Some(checkpoint) = checkpoint
            && result.as_ref().is_err_and(|error| {
                !matches!(error, EngineError::Paused | EngineError::Settled)
            })
        {
            *self = checkpoint;
        }
        result
    }

    #[expect(
        clippy::too_many_arguments,
        reason = "the locals TypeScript reads before the reward block"
    )]
    fn printed_reward_effects(
        &mut self,
        id: &str,
        card_id: &str,
        rule: &ConflictBehavior,
        name: &str,
        actor: &str,
        won: Option<bool>,
        is_won: bool,
        threshold_met: bool,
        margin: f64,
    ) -> EngineResult<()> {
        let turn = self.state.turn;
        let conflict = self.conflict(id)?;
        let target_faction = conflict.target_faction_seat.clone();
        let target_card = conflict.target_card_id.clone();
        let target_location = conflict.target_location_id.clone();
        if is_won
            && truthy(rule.exposed_deadline)
            && let Some(seat) = target_faction.as_deref().filter(|seat| !seat.is_empty())
            && !self.state.exposed_deadlines.iter().flatten().any(|due| due.source_id == card_id && due.start_turn == turn)
        {
            let due = crate::model::ExposedDeadlines {
                source_id: card_id.to_owned(),
                seat_id: seat.to_owned(),
                start_turn: JsNumber(turn as f64),
                due_turn: JsNumber((turn + 2) as f64),
                done: None,
            };
            self.state.exposed_deadlines.get_or_insert_default().push(due);
        }
        let reward_targets: Vec<String> = match (&target_faction, &target_card, &target_location) {
            (Some(seat), _, _) => vec![format!("seat:{seat}")],
            (None, Some(card), _) => vec![card.clone()],
            (None, None, Some(location)) => vec![location.clone()],
            (None, None, None) => Vec::new(),
        };
        if is_won && truthy(rule.skip_action_round_if_won) {
            self.state.skip_action_round_until_turn = Some(turn + 1);
            self.log(
                "public",
                &format!("The Action round will be skipped next turn ({name})."),
                None,
            )?;
        }
        if is_won && truthy(rule.forbid_sustain_if_won) {
            self.state.forbid_sustain_until_turn = Some(turn + 1);
            self.log(
                "public",
                &format!("Sustain is forbidden until the end of next turn ({name})."),
                None,
            )?;
        }
        if let Some(amount) = rule
            .babylon_loss_if_fleet_attack
            .filter(|amount| js::truthy_number(amount.0))
            && won.is_some()
            && !self
                .instance(card_id)?
                .effect_counters
                .as_ref()
                .and_then(|counters| counters.get("fleetAttackBabylon"))
                .is_some_and(|count| *count != 0)
        {
            let mut fleet_attacked = false;
            for attack in self.state.attack_history.iter().flatten() {
                if attack.completed
                    && attack.conflict_id.as_deref() == Some(id)
                    && let Some(attacker) = self.state.instances.get(&attack.attacker_id)
                    && self.def(attacker)?.primary_type == CardType::Fleet
                {
                    fleet_attacked = true;
                    break;
                }
            }
            if fleet_attacked {
                self.instance_mut(card_id)?
                    .effect_counters
                    .get_or_insert_with(Default::default)
                    .insert("fleetAttackBabylon".to_owned(), 1)?;
                let loss = literal(json!({"op":"loseBabylonInfluence", "amount":amount}))?;
                self.apply_ops(actor, card_id, &[loss], &[])?;
            }
        }
        if is_won
            && rule
                .forbid_events_if_won_by
                .is_some_and(|by| margin >= by.0)
        {
            self.state.forbid_events_until_turn = Some(turn + 1);
            self.log(
                "public",
                &format!("Events cannot be played next turn ({name})."),
                None,
            )?;
        }
        if is_won
            && rule
                .forbid_character_sponsor_if_won_by
                .is_some_and(|by| margin >= by.0)
        {
            self.state.forbid_character_sponsor_until_turn = Some(JsNumber((turn + 1) as f64));
            self.log(
                "public",
                &format!("Characters cannot be sponsored next turn ({name})."),
                None,
            )?;
        }
        if is_won && let Some(per) = positive(rule.cannot_attack_turns_per_margin) {
            let turns = (margin / per).floor();
            if turns > 0.0 {
                self.state.cannot_attack_until_turn = Some(JsNumber(turn as f64 + turns));
                self.log(
                    "public",
                    &format!(
                        "Characters and fleets cannot attack for {} turn(s) ({name}).",
                        js::number_to_string(turns)
                    ),
                    None,
                )?;
            }
        }
        if is_won && truthy(rule.forbid_others_initiate_if_won) {
            self.state.only_initiator_may_declare_seat = Some(actor.to_owned());
            self.state.only_initiator_may_declare_until_turn = Some(JsNumber((turn + 1) as f64));
            let seat = self.name(actor);
            self.log(
                "public",
                &format!("Only {seat} may initiate conflicts next turn ({name})."),
                None,
            )?;
        }
        if is_won
            && rule
                .bonus_gain_influence_if_won_by
                .is_some_and(|by| margin >= by.0)
        {
            self.gain_under_policies(actor, 1.0, Some(id), None)?;
            let seat = self.name(actor);
            self.log(
                "public",
                &format!("{seat} gains 1 influence ({name})."),
                None,
            )?;
        }
        if is_won && let Some(per) = positive(rule.lose_babylon_influence_per_win_margin) {
            let amount = (margin / per).floor();
            if amount > 0.0
                && self
                    .active_turn_rules(TurnRuleKind::ProtectBabylonLoss)
                    .is_empty()
            {
                let next = js::max(0.0, self.state.babylon5_influence as f64 - amount);
                self.state.babylon5_influence = safe_integer(next, "babylon5Influence")?;
                self.log(
                    "public",
                    &format!(
                        "Babylon 5 loses {} influence ({name}).",
                        js::number_to_string(amount)
                    ),
                    None,
                )?;
            }
        }
        if is_won
            && !self.state.shadow_vorlon_influence_locked
            && let Some(per) = positive(rule.gain_vorlon_influence_per_win_margin)
        {
            let amount = (margin / per).floor();
            if amount > 0.0 {
                self.gain_elder_influence(actor, safe_integer(amount, "vorlonInfluence")?, false)?;
            }
        }
        if is_won
            && !self.state.shadow_vorlon_influence_locked
            && let Some(per) = positive(rule.gain_shadow_influence_per_win_margin)
        {
            let amount = (margin / per).floor();
            if amount > 0.0 {
                let before = self.state.shadow_influence;
                self.gain_elder_influence(actor, safe_integer(amount, "shadowInfluence")?, true)?;
                let actual = self.state.shadow_influence - before;
                self.log("public", &format!("The Shadows gain {actual} influence ({name})."), None)?;
            }
        }
        if is_won
            && rule
                .discard_conflict_target_if_won_by
                .is_some_and(|by| margin >= by.0)
            && let Some(target) = target_card.as_deref()
            && let Some(card) = self.state.instances.get(target)
            && matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
        {
            let discarded = self.def(card)?.name.clone();
            self.remove_instance(target, ZoneName::Discard)?;
            self.log("public", &format!("{discarded} is discarded ({name})."), None)?;
        }
        if is_won && let Some(per) = positive(rule.reduce_unrest_per_win_margin) {
            let steps = (margin / per).floor();
            if steps > 0.0 {
                let before = faction(&self.state, actor)?.unrest;
                self.set_unrest(actor, before as f64 - steps, card_id, actor)?;
                let after = faction(&self.state, actor)?.unrest;
                self.record_unrest_change(actor, after - before)?;
                let seat = self.name(actor);
                self.log(
                    "public",
                    &format!("{seat}'s unrest drops by {} ({name}).", before - after),
                    None,
                )?;
            }
        }
        if is_won
            && let Some(kind) = rule.racial_treaty
            && target_faction.is_some()
        {
            self.create_racial_treaty(id, card_id, kind)?;
        }
        if is_won && rule.pair_target == Some(crate::model::ConflictBehaviorPairTarget::NonAggression) {
            self.create_non_aggression(id)?;
        }
        if truthy(rule.exchange_outcome_influence)
            && let Some(target) = &target_faction
        {
            let (beneficiary, loser) = if is_won {
                (actor.to_owned(), target.clone())
            } else {
                (target.clone(), actor.to_owned())
            };
            let gain = literal(json!({ "op": "gainInfluence", "amount": 1 }))?;
            self.apply_ops(&beneficiary, card_id, &[gain], &[])?;
            if margin.abs() >= 5.0 {
                let loss = literal(json!({ "op": "loseInfluence", "amount": 1 }))?;
                self.apply_ops(&loser, card_id, &[loss], &[])?;
            }
        }
        let live_target = self.reward_target_live(id, rule)?;
        if is_won
            && live_target
            && let Some(win) = rule.win_margin_ops.as_ref()
            && margin >= win.at_least.0
        {
            self.apply_ops(actor, card_id, &win.ops, &reward_targets)?;
        }
        let on_win = rule.on_win.as_deref().unwrap_or_default();
        let on_lose = rule.on_lose.as_deref().unwrap_or_default();
        if live_target && threshold_met && !on_win.is_empty() {
            if truthy(rule.unique_if_won) {
                self.consume_unique(card_id)?;
            }
            self.apply_ops(actor, card_id, on_win, &reward_targets)?;
            let seat = self.name(actor);
            self.log(
                "public",
                &format!("{seat} receives the conflict reward from {name}."),
                None,
            )?;
        } else if live_target && won == Some(false) && !on_lose.is_empty() {
            self.apply_ops(actor, card_id, on_lose, &reward_targets)?;
            let seat = self.name(actor);
            self.log(
                "public",
                &format!("{seat} suffers the conflict penalty from {name}."),
                None,
            )?;
        }
        if is_won && let Some(kind) = rule.resolution_package {
            use crate::model::ConflictBehaviorResolutionPackage::{ArrestDissidents, CompleteSupport, MakeAngry, MicroHelper, StopHostilities};
            match kind {
                CompleteSupport => self.begin_complete_support_reward(id, card_id)?,
                ArrestDissidents => self.begin_arrest_dissidents_reward(id, card_id)?,
                MicroHelper => {}
                MakeAngry => self.begin_make_angry_reward(id, card_id)?,
                StopHostilities => {
                    let spec = json!({"pass": [{"kind": "endTargetWarUnderBabylon"}], "fail": []});
                    self.open_named_council_vote(actor, card_id, &spec, &[])?;
                }
            }
        }
        if is_won && rule.offer_return_conflict_to_hand_if_margin.is_some_and(|by| margin >= by.0) {
            let seat = self.name(actor);
            let choice = self.choice(json!({
                "chooserSeat":actor,"kind":"return-conflict-hand","optional":true,"visibility":"public",
                "prompt":format!("Return {name} to your hand?"),
                "publicPrompt":format!("{seat} may return {name} to hand."),
                "options":[{"id":"return","label":"Return to hand"},{"id":"decline","label":"Leave it"}],
                "min":1,"max":1,
            }), literal(json!({"flow":"return-conflict-hand","conflictId":id,"instanceId":card_id}))?)?;
            self.prompt(choice);
        }
        Ok(())
    }

    // ts: Engine.finishReturnConflictToHand
    pub(super) fn finish_return_conflict_to_hand(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let field = |key: &str| pending.resume.get(key).and_then(Value::as_str).unwrap_or_default();
        let card_id = field("instanceId").to_owned();
        if !self.state.conflicts.iter().any(|conflict| conflict.id == field("conflictId"))
            || !self.state.instances.contains_key(&card_id)
        {
            return Err(EngineError::Rejected("That return choice is not legal.".to_owned()));
        }
        let name = self.def(self.instance(&card_id)?)?.name.clone();
        if option == "return" {
            self.move_zone(&card_id, ZoneName::Hand)?;
            let card = self.instance_mut(&card_id)?;
            card.face_down = false;
            card.controller_seat = card.owner_seat.clone();
            card.attached_to = None;
            let text = format!("{name} returns to {}'s hand.", self.name(actor));
            self.log("public", &text, None)?;
        } else {
            let text = format!("{} leaves {name} in play.", self.name(actor));
            self.log("public", &text, None)?;
        }
        self.open_current_aftermath()
    }

    // ts: Engine.applyOps, the offerDiscardedConflict op
    fn offer_discarded_conflict(&mut self, source_id: &str) -> EngineResult<()> {
        let chooser = self
            .current_resolving()?
            .ok_or_else(|| EngineError::Rejected("There is no resolving conflict.".to_owned()))?
            .initiator_seat
            .clone();
        let mut options = vec![json!({"id":"decline","label":"Decline"})];
        let mut entries = serde_json::Map::new();
        for card in self.state.instances.values() {
            let definition = self.def(card)?;
            if card.zone == ZoneName::Discard
                && definition.primary_type == CardType::Conflict
                && definition.identity_class != crate::model::IdentityClass::Unique
            {
                options.push(json!({"id":card.id,"label":format!("{} ({} discard pile)", definition.name, self.name(&card.owner_seat))}));
                entries.insert(card.id.clone(), json!(card.entry_generation));
            }
        }
        let generation = self.instance(source_id)?.entry_generation;
        let mut resume = serde_json::Map::new();
        resume.insert("flow".to_owned(), json!("discarded-conflict"));
        resume.insert("sourceId".to_owned(), json!(source_id));
        resume.insert("sourceGeneration".to_owned(), json!(generation));
        resume.insert("entries".to_owned(), Value::Object(entries));
        resume.insert("aftermathPlayId".to_owned(), json!(self.context.aftermath_play_context_id));
        let choice = self.choice(json!({
            "questionSourceId":source_id,"chooserSeat":chooser,"kind":"list","optional":true,"visibility":"public",
            "prompt":"Return a non-Unique conflict to its owner's hand, or decline.",
            "publicPrompt":format!("{} may retrieve a discarded conflict.", self.name(&chooser)),
            "options":options,"min":1,"max":1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    /// Discard a card as the begin* helpers do: remove it, turn it face up and log the source.
    fn discard_and_log(&mut self, id: &str, source: &str) -> EngineResult<()> {
        self.remove_instance(id, ZoneName::Discard)?;
        let card = self.instance_mut(id)?;
        card.face_down = false;
        let name = self.def(self.instance(id)?)?.name.clone();
        self.log("public", &format!("{name} is discarded ({source})."), None)
    }

    /// The one-choice prompts of the discard rewards, min and max 1, whose kind is their flow.
    fn prompt_discard_choice(
        &mut self, source: Option<&str>, chooser: &str, prompt: String, public_prompt: String,
        options: Vec<Value>, resume: serde_json::Map<String, Value>,
    ) -> EngineResult<()> {
        // Each of these prompts has the kind of its flow.
        let kind = resume.get("flow").cloned().unwrap_or(Value::Null);
        let choice = self.choice(json!({
            "questionSourceId":source,"chooserSeat":chooser,"kind":kind,"optional":false,"visibility":"public",
            "prompt":prompt,"publicPrompt":public_prompt,"options":options,"min":1,"max":1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    fn name_options(&self, ids: &[String]) -> EngineResult<Vec<Value>> {
        ids.iter().map(|id| Ok(json!({"id":id,"label":self.def(self.instance(id)?)?.name}))).collect()
    }

    // ts: Engine.beginDiscardTargetControlledGroup
    fn begin_discard_target_controlled_group(&mut self, actor: &str, targets: &[String], source_id: &str) -> EngineResult<()> {
        let target_seat = self.target_seat(&borrowed(targets), actor);
        let mut candidates = Vec::new();
        for card in self.state.instances.values() {
            if card.controller_seat == target_seat
                && matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                && self.def(card)?.primary_type == CardType::Group
            {
                candidates.push(card.id.clone());
            }
        }
        match candidates.as_slice() {
            [] => self.log("public", &format!("{} has no group to discard.", self.name(&target_seat)), None),
            [only] => self.discard_and_log(only, "Loss of Support"),
            _ => {
                let options = self.name_options(&candidates)?;
                let mut resume = serde_json::Map::new();
                resume.insert("flow".to_owned(), json!("discard-target-group"));
                resume.insert("targetSeat".to_owned(), json!(target_seat));
                let prompt = format!("Choose a group controlled by {} to discard.", self.name(&target_seat));
                let public = format!("{} is choosing a group to discard.", self.name(actor));
                self.prompt_discard_choice(Some(source_id), actor, prompt, public, options, resume)
            }
        }
    }

    // ts: Engine.finishDiscardTargetControlledGroup
    pub(super) fn finish_discard_target_controlled_group(&mut self, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let target_seat = pending.resume.get("targetSeat").and_then(Value::as_str).unwrap_or_default();
        let legal = match self.state.instances.get(option) {
            Some(card) => card.controller_seat == target_seat
                && matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                && self.def(card)?.primary_type == CardType::Group,
            None => false,
        };
        if !legal {
            return Err(EngineError::Rejected("That group is not a legal Loss of Support target.".to_owned()));
        }
        self.discard_and_log(option, "Loss of Support")?;
        self.open_current_aftermath()
    }

    // ts: Engine.beginPurgeDisloyalDiscard
    fn begin_purge_disloyal_discard(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let race = faction(&self.state, actor)?.race.clone();
        let mut candidates = Vec::new();
        for card in self.state.instances.values() {
            if card.zone == ZoneName::Support && card.controller_seat != actor
                && self.def(card)?.primary_type == CardType::Character
                && self.loyal_to(card, Some(&race))?
            {
                candidates.push(card.id.clone());
            }
        }
        match candidates.as_slice() {
            [] => self.log("public", &format!("No supporting {race} characters are available to discard."), None),
            [only] => self.discard_and_log(only, "Purge the Disloyal"),
            _ => {
                let options = self.name_options(&candidates)?;
                let mut resume = serde_json::Map::new();
                resume.insert("flow".to_owned(), json!("purge-disloyal-discard"));
                let prompt = format!("Choose a supporting {race} character to discard.");
                let public = format!("{} is choosing a character to discard.", self.name(actor));
                self.prompt_discard_choice(Some(source_id), actor, prompt, public, options, resume)
            }
        }
    }

    // ts: Engine.finishPurgeDisloyalDiscard
    pub(super) fn finish_purge_disloyal_discard(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let race = faction(&self.state, actor)?.race.clone();
        let legal = match self.state.instances.get(option) {
            Some(card) => card.zone == ZoneName::Support && card.controller_seat != actor
                && self.def(card)?.primary_type == CardType::Character
                && self.loyal_to(card, Some(&race))?,
            None => false,
        };
        if !legal {
            return Err(EngineError::Rejected("That character is not a legal Purge the Disloyal target.".to_owned()));
        }
        self.discard_and_log(option, "Purge the Disloyal")?;
        self.open_current_aftermath()
    }

    // ts: Engine.beginCasualtyReportsDiscard
    fn begin_casualty_reports_discard(&mut self) -> EngineResult<()> {
        let id = self.resolving_or_resolved()?.map(|conflict| conflict.id.clone())
            .ok_or_else(|| EngineError::Rejected("Casualty Reports needs a resolving conflict.".to_owned()))?;
        let by_seat = self.supporting_fleet_leaders_by_seat(self.conflict(&id)?)?;
        let mut pending_seats = Vec::new();
        for (seat, leaders) in by_seat {
            match leaders.as_slice() {
                [only] => self.discard_and_log(only, "Casualty Reports")?,
                [] => {}
                _ => pending_seats.push(seat),
            }
        }
        if pending_seats.is_empty() {
            return Ok(());
        }
        self.prompt_casualty_reports_seat(&id, &pending_seats, 0)
    }

    // ts: Engine.promptCasualtyReportsSeat
    fn prompt_casualty_reports_seat(&mut self, conflict_id: &str, seats: &[String], index: usize) -> EngineResult<()> {
        let Some(seat) = seats.get(index) else {
            return Ok(());
        };
        let by_seat = self.supporting_fleet_leaders_by_seat(self.conflict(conflict_id)?)?;
        let leaders = by_seat.into_iter().find(|(id, _)| id == seat).map(|(_, leaders)| leaders).unwrap_or_default();
        let remaining: Vec<String> = leaders.into_iter().filter(|id| {
            self.state.instances.get(id).is_some_and(|card| matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle))
        }).collect();
        match remaining.as_slice() {
            [] => self.prompt_casualty_reports_seat(conflict_id, seats, index + 1),
            [only] => {
                self.discard_and_log(only, "Casualty Reports")?;
                self.prompt_casualty_reports_seat(conflict_id, seats, index + 1)
            }
            _ => {
                let options = self.name_options(&remaining)?;
                let source = self.conflict(conflict_id)?.card_instance_id.clone();
                let mut resume = serde_json::Map::new();
                resume.insert("flow".to_owned(), json!("casualty-reports-discard"));
                resume.insert("conflictId".to_owned(), json!(conflict_id));
                resume.insert("seats".to_owned(), json!(seats));
                resume.insert("seatIndex".to_owned(), json!(index));
                let public = format!("{} must discard a fleet leader (Casualty Reports).", self.name(seat));
                let prompt = "Choose a supporting fleet leader to discard.".to_owned();
                self.prompt_discard_choice(source.as_deref(), seat, prompt, public, options, resume)
            }
        }
    }

    // ts: Engine.finishCasualtyReportsDiscard
    pub(super) fn finish_casualty_reports_discard(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let conflict_id = pending.resume.get("conflictId").and_then(Value::as_str).unwrap_or_default();
        if !self.state.conflicts.iter().any(|conflict| conflict.id == conflict_id) {
            return Err(EngineError::Rejected("Casualty Reports conflict missing.".to_owned()));
        }
        if self.state.instances.get(option).is_none_or(|card| card.controller_seat != actor) {
            return Err(EngineError::Rejected("Choose one of your fleet leaders.".to_owned()));
        }
        self.discard_and_log(option, "Casualty Reports")?;
        let seats: Vec<String> = pending.resume.get("seats").and_then(Value::as_array).map(|seats| {
            seats.iter().filter_map(Value::as_str).map(str::to_owned).collect()
        }).unwrap_or_default();
        let index = pending.resume.get("seatIndex").and_then(Value::as_u64).and_then(|n| usize::try_from(n).ok())
            .unwrap_or(0) + 1;
        let conflict_id = conflict_id.to_owned();
        self.prompt_casualty_reports_seat(&conflict_id, &seats, index)?;
        if self.state.pending.is_none() {
            self.advance_aftermath_round()?;
        }
        Ok(())
    }

    // ts: Engine.beginWellPublicized
    fn begin_well_publicized(&mut self, actor: &str, amount: f64, source_id: &str) -> EngineResult<()> {
        let id = self.resolving_or_resolved()?.map(|conflict| conflict.id.clone())
            .ok_or_else(|| EngineError::Rejected("Well Publicized needs a resolving conflict.".to_owned()))?;
        let mut media = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle) && !card.rotated && !card.neutralized
                && self.def(card)?.primary_type == CardType::Character
                && self.effective_bold_traits(card)?.iter().any(|t| t.to_lowercase().contains("media"))
            {
                media.push(card.id.clone());
            }
        }
        match media.as_slice() {
            [] => Err(EngineError::Rejected("Well Publicized requires a ready Media character.".to_owned())),
            [only] => self.finish_well_publicized(actor, only, &id, amount, false),
            _ => {
                let options = self.name_options(&media)?;
                let mut resume = serde_json::Map::new();
                resume.insert("flow".to_owned(), json!("well-publicized-media"));
                resume.insert("conflictId".to_owned(), json!(id));
                resume.insert("amount".to_owned(), json!(amount));
                let public = format!("{} is rotating a Media character (Well Publicized).", self.name(actor));
                self.prompt_discard_choice(Some(source_id), actor,
                    "Rotate a Media character.".to_owned(), public, options, resume)
            }
        }
    }

    // ts: Engine.finishWellPublicized; `answered` is a pending choice of the well-publicized-media kind
    pub(super) fn finish_well_publicized(
        &mut self, actor: &str, option: &str, conflict_id: &str, amount: f64, answered: bool,
    ) -> EngineResult<()> {
        let initiator = self.state.conflicts.iter().find(|conflict| conflict.id == conflict_id)
            .map(|conflict| conflict.initiator_seat.clone());
        let (Some(initiator), Some(media)) = (initiator, self.state.instances.get(option)) else {
            return Err(EngineError::Rejected("Choose a Media character you control.".to_owned()));
        };
        if media.controller_seat != actor {
            return Err(EngineError::Rejected("Choose a Media character you control.".to_owned()));
        }
        let controller = media.controller_seat.clone();
        let name = self.def(media)?.name.clone();
        self.rotate_for_cost(option, &controller)?;
        let gained = safe_integer(amount, "powerBonus")?;
        let seat = self.state.factions.iter_mut().find(|seat| seat.seat_id == initiator)
            .ok_or(EngineError::Invariant("a seat is missing"))?;
        seat.power_bonus += gained;
        self.record_benefit(json!({"kind":"powerBonus","seatId":initiator,"amount":gained,"conflictId":conflict_id}))?;
        let text = format!("{} rotates {name}; {} gains +{} power.", self.name(actor), self.name(&initiator), js::number_to_string(amount));
        self.log("public", &text, None)?;
        if answered {
            self.advance_aftermath_round()?;
        }
        Ok(())
    }

    // ts: Engine.definitionRequiresShadowOrVorlonMarks
    /// `behavior` is the card's own behavior; without it the definition's is used.
    pub(crate) fn definition_requires_shadow_or_vorlon_marks(
        &self, definition_id: &str, behavior: Option<&Behavior>,
    ) -> EngineResult<bool> {
        let Some(definition) = self.content.definition(definition_id) else {
            return Ok(false);
        };
        let effective = definition.effective_text_by_ruleset.get(&self.state.manifest.ruleset_id)
            .map(String::as_str).unwrap_or_default();
        let text = format!("{} {effective}", definition.printed_text).to_lowercase();
        if requires_elder_marks_text(&text) {
            return Ok(true);
        }
        let own;
        let resolved = match behavior {
            Some(behavior) => Some(behavior),
            None => {
                own = self.definition_behavior(definition)?;
                own.as_deref().map(|behavior| &**behavior)
            }
        };
        let Some(b) = resolved else {
            return Ok(false);
        };
        if b.event.as_ref().and_then(|e| e.marks_required).is_some_and(|n| n.0 != 0.0 && !n.0.is_nan())
            && (text.contains("shadow") || text.contains("vorlon"))
        {
            return Ok(true);
        }
        let gate = b.conflict.as_ref().and_then(|c| c.require_faction_marks.as_ref())
            .or_else(|| b.character.as_ref().and_then(|c| c.sponsor_marks_required.as_ref()))
            .or_else(|| b.fleet.as_ref().and_then(|f| f.sponsor_marks_required.as_ref()))
            .or_else(|| b.group.as_ref().and_then(|g| g.sponsor_marks_required.as_ref()))
            .or_else(|| b.enhancement.as_ref().and_then(|e| e.sponsor_marks_required.as_ref()))
            .or_else(|| b.aftermath.as_ref().and_then(|a| a.require_faction_marks.as_ref()))
            .or_else(|| b.location.as_ref().and_then(|l| l.sponsor_marks_required.as_ref()))
            .or_else(|| b.location.as_ref().and_then(|l| l.sponsor_min_marks_in_play.as_ref()));
        Ok(gate.is_some_and(|gate| matches!(gate.mark, MarkName::Shadow | MarkName::Vorlon)))
    }

    // ts: Engine.cardRequiresShadowOrVorlonMarks
    pub(crate) fn card_requires_shadow_or_vorlon_marks(&self, card: &CardInstance) -> EngineResult<bool> {
        let behavior = self.behavior(card)?;
        self.definition_requires_shadow_or_vorlon_marks(&card.definition_id, behavior.as_deref().map(|b| &**b))
    }

    // ts: Engine.initiatorPlayedSvMarkCardThisTurn
    pub(crate) fn initiator_played_sv_mark_card_this_turn(&self, initiator: &str, conflict_id: &str) -> EngineResult<bool> {
        let turn = self.state.turn;
        for play in &self.state.event_plays {
            if play.reversed || play.player_seat != initiator || play.turn.is_some_and(|t| t != turn) {
                continue;
            }
            if self.definition_requires_shadow_or_vorlon_marks(&play.definition_id, None)? {
                return Ok(true);
            }
        }
        for play in &self.state.aftermath_plays {
            if play.reversed || play.player_seat != initiator || play.turn.is_some_and(|t| t != turn) {
                continue;
            }
            if self.definition_requires_shadow_or_vorlon_marks(&play.definition_id, None)? {
                return Ok(true);
            }
        }
        for entry in &self.state.conflicts {
            if entry.initiator_seat != initiator
                || entry.declared_turn.is_some_and(|t| t != turn) && entry.id != conflict_id
            {
                continue;
            }
            if let Some(card) = entry.card_instance_id.as_ref().and_then(|id| self.state.instances.get(id))
                && self.card_requires_shadow_or_vorlon_marks(card)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.beginDiscardSvMarkCards
    pub(crate) fn begin_discard_sv_mark_cards(
        &mut self, seat_index: usize, after_prompt: bool, source_id: Option<&str>,
    ) -> EngineResult<()> {
        let seats = self.turn_order();
        let Some(seat) = seats.get(seat_index) else {
            // Only open the aftermath when resuming after a prompt.
            return if after_prompt { self.open_current_aftermath() } else { Ok(()) };
        };
        let mut options = Vec::new();
        for card in controlled(&self.state.instances, seat) {
            if self.card_requires_shadow_or_vorlon_marks(card)? {
                options.push(json!({"id":card.id,"label":format!("Discard {}", self.def(card)?.name)}));
            }
        }
        if options.is_empty() {
            return self.begin_discard_sv_mark_cards(seat_index + 1, after_prompt, source_id);
        }
        let max = options.len().max(1);
        options.push(json!({"id":"done","label":"Done"}));
        let mut resume = serde_json::Map::new();
        resume.insert("flow".to_owned(), json!("discard-sv-mark-cards"));
        resume.insert("seatIndex".to_owned(), json!(seat_index));
        let choice = self.choice(json!({
            "questionSourceId":source_id,"chooserSeat":seat,"kind":"discard-sv-mark-cards","optional":true,
            "visibility":"public","prompt":"Optionally discard cards that require Shadow or Vorlon Marks.",
            "publicPrompt":format!("{} may discard mark-requiring cards.", self.name(seat)),
            "options":options,"min":1,"max":max,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishDiscardSvMarkCards
    pub(super) fn finish_discard_sv_mark_cards(
        &mut self, actor: &str, option_ids: &[String], pending: &PendingChoice,
    ) -> EngineResult<()> {
        let seat_index = match pending.resume.get("seatIndex") {
            None | Some(Value::Null) => 0,
            Some(value) => value.as_u64().and_then(|n| usize::try_from(n).ok())
                .ok_or(EngineError::Invariant("discard-sv-mark-cards: a seat index"))?,
        };
        self.with_discard_batch(|engine| {
            for id in option_ids {
                if id == "done" {
                    continue;
                }
                let Some(card) = engine.state.instances.get(id) else { continue; };
                if card.controller_seat != actor || !engine.card_requires_shadow_or_vorlon_marks(card)? {
                    continue;
                }
                engine.remove_instance(id, ZoneName::Discard)?;
                let text = format!("{} discards {}.", engine.name(actor), engine.def(engine.instance(id)?)?.name);
                engine.log("public", &text, None)?;
            }
            Ok(())
        })?;
        self.begin_discard_sv_mark_cards(seat_index + 1, true, pending.question_source_id.as_deref())
    }

    // ts: Engine.finishDiscardedConflict
    pub(super) fn finish_discarded_conflict(&mut self, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        if option == "decline" {
            return self.advance_aftermath_round();
        }
        let resume = &pending.resume;
        let changed = || EngineError::Rejected("That discarded conflict entry changed.".to_owned());
        let source = resume.get("sourceId").and_then(Value::as_str).and_then(|id| self.state.instances.get(id));
        let target = self.state.instances.get(option);
        let (Some(source), Some(target)) = (source, target) else {
            return Err(changed());
        };
        let definition = self.def(target)?;
        if resume.get("sourceGeneration").and_then(Value::as_i64) != Some(source.entry_generation)
            || resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64)
                != Some(target.entry_generation)
            || target.zone != ZoneName::Discard
            || definition.primary_type != CardType::Conflict
            || definition.identity_class == crate::model::IdentityClass::Unique
        {
            return Err(changed());
        }
        self.move_zone(option, ZoneName::Hand)?;
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let card = self.instance_mut(option)?;
        card.controller_seat = card.owner_seat.clone();
        card.face_down = true;
        card.secret_key = format!("hand-{}-{serial}", card.id);
        let (owner, generation, key) = (card.owner_seat.clone(), card.entry_generation, card.secret_key.clone());
        self.context.aftermath_play_context_id =
            resume.get("aftermathPlayId").and_then(Value::as_str).map(str::to_owned);
        let start = self.state.operations.len();
        self.record_benefit(json!({
            "kind":"discardRetrieval","seatId":owner,"amount":1,"targetInstanceId":option,
            "targetEntryGeneration":generation,"retrievalHandKey":key,
        }))?;
        let ids: Vec<String> = self.state.operations.iter().skip(start).map(|op| op.id.clone()).collect();
        if let Some(play_id) = self.context.aftermath_play_context_id.clone()
            && let Some(record) = self.state.aftermath_plays.iter_mut().find(|play| play.id == play_id)
        {
            record.operation_ids.extend(ids);
        }
        self.context.aftermath_play_context_id = None;
        self.advance_aftermath_round()
    }

    fn arrest_dissidents_targets(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let race = &faction(&self.state, actor)?.race;
        let mut targets = Vec::new();
        for card in self.state.instances.values() {
            if card.zone == ZoneName::Support && self.def(card)?.primary_type == CardType::Character
                && self.loyal_to(card, Some(race))?
            {
                targets.push(card);
            }
        }
        Ok(targets)
    }

    fn begin_arrest_dissidents_reward(&mut self, id: &str, source: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let actor = &conflict.initiator_seat;
        let targets = self.arrest_dissidents_targets(actor)?;
        let count = (conflict.support - conflict.opposition).max(0).div_euclid(20)
            .min(length_i64(targets.len(), "Arrest Dissidents target count")?);
        if count == 0 {
            return Ok(());
        }
        let mut options = Vec::new();
        let mut entries = serde_json::Map::new();
        for card in targets {
            options.push(json!({"id":card.id,"label":self.def(card)?.name}));
            entries.insert(card.id.clone(), json!(card.entry_generation));
        }
        let choice = self.choice(
            json!({
                "chooserSeat":actor,"kind":"target","optional":false,
                "visibility":"public","prompt":format!("Discard {count} characters of your race from the support row."),
                "publicPrompt":format!("{} is choosing {} rewards.",self.name(actor),self.def(self.instance(source)?)?.name),
                "options":options,"min":count,"max":count,
            }),
            literal(json!({
                "flow":"resolution-package","kind":"arrest-dissidents","sourceId":source,
                "generation":self.instance(source)?.entry_generation,"conflictId":id,"count":count,"entries":entries,
            }))?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn finish_arrest_dissidents_reward(
        &mut self, actor: &str, answers: &[String], pending: &PendingChoice,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That conflict reward entry changed.".to_owned());
        let data = &pending.resume;
        let id = data.get("conflictId").and_then(Value::as_str).ok_or_else(changed)?;
        let source = data.get("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let conflict = self.conflict(id)?;
        if conflict.won != Some(true) || conflict.initiator_seat != actor
            || conflict.card_instance_id.as_deref() != Some(source)
            || !self.state.instances.get(source).is_some_and(|card| {
                self.in_play(card) && Some(card.entry_generation) == data.get("generation").and_then(Value::as_i64)
            })
        {
            return Err(changed());
        }
        let targets = self.arrest_dissidents_targets(actor)?;
        let count = (conflict.support - conflict.opposition).max(0).div_euclid(20)
            .min(length_i64(targets.len(), "Arrest Dissidents target count")?);
        if length_i64(answers.len(), "Arrest Dissidents selection count")? != count
            || answers.iter().collect::<std::collections::BTreeSet<_>>().len() != answers.len()
            || answers.iter().any(|answer| {
                !targets.iter().any(|card| {
                    &card.id == answer && Some(card.entry_generation) == data.get("entries")
                        .and_then(|entries| entries.get(answer)).and_then(Value::as_i64)
                })
            })
        {
            return Err(EngineError::Rejected("Choose the required current supporting characters.".to_owned()));
        }
        self.with_conflict_benefit(id, |engine| engine.with_discard_batch(|engine| {
            let discard = literal(json!({"op":"discardTarget"}))?;
            for target in answers {
                engine.apply_ops(actor, source, std::slice::from_ref(&discard), std::slice::from_ref(target))?;
            }
            Ok(())
        }))?;
        self.continue_resolved_conflict(id)
    }

    fn complete_support_tensions(&self, actor: &str) -> EngineResult<Vec<String>> {
        let race = self.political_race(faction(&self.state, actor)?);
        let prefix = format!("{race}->");
        Ok(self.state.tensions.keys().filter(|key| key.starts_with(&prefix)).cloned().collect())
    }

    fn begin_complete_support_reward(&mut self, id: &str, source: &str) -> EngineResult<()> {
        let conflict = self.conflict(id)?;
        let actor = &conflict.initiator_seat;
        let unrest = faction(&self.state, actor)?.unrest as f64;
        if ((conflict.support - conflict.opposition).max(0) as f64) < 5.0 * unrest {
            return Ok(());
        }
        let options: Vec<_> = self.complete_support_tensions(actor)?.into_iter()
            .map(|key| json!({"id":format!("tension:{key}"),"label":key})).collect();
        if options.is_empty() {
            return Ok(());
        }
        let choice = self.choice(
            json!({
                "questionSourceId":source,"chooserSeat":actor,"kind":"target","optional":false,
                "visibility":"public","prompt":"Choose one of your tensions to set.",
                "publicPrompt":format!("{} is choosing {} rewards.",self.name(actor),self.def(self.instance(source)?)?.name),
                "options":options,"min":1,"max":1,
            }),
            literal(json!({
                "flow":"resolution-package","kind":"complete-support","sourceId":source,
                "generation":self.instance(source)?.entry_generation,"conflictId":id,"count":1,"entries":{},
            }))?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn finish_complete_support_reward(
        &mut self, actor: &str, answers: &[String], pending: &PendingChoice,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That conflict reward entry changed.".to_owned());
        let data = &pending.resume;
        let id = data.get("conflictId").and_then(Value::as_str).ok_or_else(changed)?;
        let source = data.get("sourceId").and_then(Value::as_str).and_then(|id| self.state.instances.get(id))
            .filter(|card| self.in_play(card) && Some(card.entry_generation) == data.get("generation").and_then(Value::as_i64))
            .ok_or_else(changed)?;
        let conflict = self.conflict(id)?;
        if conflict.won != Some(true) || conflict.initiator_seat != actor
            || conflict.card_instance_id.as_deref() != Some(source.id.as_str())
        {
            return Err(changed());
        }
        let allowed = self.complete_support_tensions(actor)?;
        if data.get("stage").and_then(Value::as_str) == Some("level") {
            let invalid = || EngineError::Rejected("Choose a current tension and legal level.".to_owned());
            let key = data.get("key").and_then(Value::as_str).and_then(|id| id.strip_prefix("tension:"))
                .filter(|key| allowed.iter().any(|known| known == *key)).ok_or_else(invalid)?;
            let [level] = answers else { return Err(invalid()) };
            let level = level.parse::<i32>().ok().filter(|level| (1..=5).contains(level)).ok_or_else(invalid)?;
            self.set_resolution_tension(id, key, i64::from(level))?;
            return self.continue_resolved_conflict(id);
        }
        let [answer] = answers else {
            return Err(EngineError::Rejected("Choose one tension.".to_owned()));
        };
        if !answer.strip_prefix("tension:").is_some_and(|key| allowed.iter().any(|known| known == key)) {
            return Err(EngineError::Rejected("Choose current conflict reward options.".to_owned()));
        }
        let mut resume = serde_json::to_value(data).map_err(|error| {
            EngineError::Unrepresentable(format!("Complete Support resume: {error}"))
        })?;
        let fields = resume.as_object_mut().ok_or(EngineError::Invariant("Complete Support resume fields"))?;
        fields.insert("stage".to_owned(), json!("level"));
        fields.insert("key".to_owned(), json!(answer));
        let options: Vec<_> = (1..=5).map(|level| json!({"id":level.to_string(),"label":level.to_string()})).collect();
        let choice = self.choice(
            json!({
                "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
                "prompt":"Choose the new tension level.","publicPrompt":format!("{} is setting a tension.",self.name(actor)),
                "options":options,"min":1,"max":1,
            }),
            literal(resume)?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    /// Whether the reward's recorded target is still there.
    fn reward_target_live(&self, id: &str, rule: &ConflictBehavior) -> EngineResult<bool> {
        let conflict = self.conflict(id)?;
        if rule.continuity_policy == Some(ContinuityCardPolicy::Compensation)
            || !truthy(rule.validate_target_entries)
        {
            return Ok(true);
        }
        if js::truthy_str(conflict.target_card_id.as_deref()) {
            // ts: Engine.liveConflictCardTarget
            return Ok(conflict
                .target_card_id
                .as_deref()
                .and_then(|id| self.state.instances.get(id))
                .is_some_and(|target| {
                    self.in_play(target)
                        && conflict
                            .target_card_generation
                            .is_none_or(|generation| generation == target.entry_generation)
                }));
        }
        let Some(location_id) = conflict
            .target_location_id
            .as_deref()
            .filter(|id| !id.is_empty())
        else {
            return Ok(true);
        };
        Ok(self
            .state
            .instances
            .get(location_id)
            .is_some_and(|location| {
                self.in_play(location)
                    && conflict
                        .target_location_generation
                        .is_none_or(|generation| generation == location.entry_generation)
            }))
    }

    // ts: Engine.applyOps
    /// The plain influence ops. Ops with a card target, a group source or another effect are not
    /// translated.
    pub(crate) fn apply_ops(
        &mut self,
        actor: &str,
        source_id: &str,
        ops: &[EffectOp],
        targets: &[String],
    ) -> EngineResult<()> {
        let scope = super::EffectApplication {
            actor: actor.to_owned(),
            source_id: source_id.to_owned(),
            faction_targets: targets.iter().filter_map(|id| id.strip_prefix("seat:")).map(str::to_owned).collect(),
        };
        let previous = self.context.effect_application.replace(scope);
        let result = self.apply_accepted_ops(actor, source_id, ops, targets);
        self.context.effect_application = previous;
        result
    }

    /// The card targets the effect applies to; with none of them left there is no effect.
    fn apply_accepted_ops(
        &mut self,
        actor: &str,
        source_id: &str,
        ops: &[EffectOp],
        targets: &[String],
    ) -> EngineResult<()> {
        let (mut accepted, mut cards, mut kept) = (Vec::new(), false, false);
        for target in targets {
            if self.state.instances.contains_key(target) {
                cards = true;
                if !self.effect_application_allows(target)? {
                    continue;
                }
                kept = true;
            }
            accepted.push(target.clone());
        }
        if cards && !kept {
            return Ok(());
        }
        // ts: Engine.conditionalEffectActor, set for the whole of applyApplicableOps.
        let prior = self.context.conditional_effect_actor.replace(actor.to_owned());
        let refs = self.context.damage_source_refs.take();
        let result = self.apply_ops_body(actor, source_id, ops, &accepted);
        self.context.damage_source_refs = refs;
        self.context.conditional_effect_actor = prior;
        result
    }

    fn apply_ops_body(
        &mut self,
        actor: &str,
        source_id: &str,
        ops: &[EffectOp],
        targets: &[String],
    ) -> EngineResult<()> {
        let source = self
            .state
            .instances
            .get(source_id)
            .ok_or(EngineError::Invariant("an effect source is missing"))?;
        let group = self.def(source)?.primary_type == CardType::Group;
        faction(&self.state, actor)?;
        let card_targets: Vec<&str> = targets
            .iter()
            .map(String::as_str)
            .filter(|target| self.state.instances.contains_key(*target))
            .collect();
        if group {
            if !card_targets.is_empty() {
                self.card_targets_accept(actor, source_id, &card_targets, targets)?;
            }
            self.note_group_service_targets(source_id, targets)?;
        }
        for op in ops {
            if let EffectOp::Object144(grant) = op
                && grant.amount.0 == 1.0
                && targets.is_empty()
                && self.instance(source_id)?.controller_seat == actor
                && self.behavior(self.instance(source_id)?)?
                    .is_some_and(|behavior| behavior.id == "character.naparishu")
            {
                if self.effect_application_allows(source_id)? {
                    let source = self.instance_mut(source_id)?;
                    source.chaos = source.chaos.checked_add(1)
                        .ok_or_else(|| EngineError::Unrepresentable("grantChaos: a Chaos total outside native range".to_owned()))?;
                }
                continue;
            }
            if op.op() == "demoteReversibly"
                && let Some(id) = self.context.conflict_reward_context_id.as_deref()
                && let Some(conflict) = self.state.conflicts.iter().find(|conflict| conflict.id == id)
                && conflict.behavior_id == "conflict.question-authority"
                && conflict.initiator_seat == actor && conflict.card_instance_id.as_deref() == Some(source_id)
            {
                if let Some(target) = self.live_conflict_card_target(conflict)
                    && targets.iter().any(|id| id == &target.id)
                {
                    let target = target.id.clone();
                    self.demote_reversibly(actor, source_id, &target)?;
                }
                continue;
            }
            if op.op() == "warDiplomacy" {
                let value = serde_json::to_value(op).map_err(|error| {
                    EngineError::Unrepresentable(format!("War diplomacy op: {error}"))
                })?;
                if value.get("kind").and_then(Value::as_str) == Some("peace-win") {
                    self.apply_peacekeeping(actor, source_id)?;
                    continue;
                }
                if value.get("kind").and_then(Value::as_str) == Some("cease-fire") {
                    self.apply_cease_fire(actor)?;
                    continue;
                }
                if value.get("kind").and_then(Value::as_str) == Some("war-cost") {
                    self.apply_war_protesters(actor)?;
                    continue;
                }
                if let Some(kind @ ("sever" | "surrender")) = value.get("kind").and_then(Value::as_str) {
                    self.apply_war_diplomacy(actor, source_id, kind)?;
                    continue;
                }
            }
            if let EffectOp::Object73(tactical) = op {
                self.apply_tactical_event(actor, source_id, tactical.kind)?;
                continue;
            }
            if op.op() == "shadowAssaultWinChoice" {
                // ts: the op returns from applyApplicableOps, whose finally records the milestone
                self.begin_shadow_assault_win_choice(actor, source_id)?;
                return self.record_babylon_milestone();
            }
            // ts: these ops also return from applyApplicableOps
            match op.op() {
                "discardTargetControlledGroup" => {
                    self.begin_discard_target_controlled_group(actor, targets, source_id)?;
                    return self.record_babylon_milestone();
                }
                "discardSupportingFleetLeadersOnePerSeat" => {
                    self.begin_casualty_reports_discard()?;
                    return self.record_babylon_milestone();
                }
                "initiatorPowerBonusRotatingMedia" => {
                    let value = serde_json::to_value(op)
                        .map_err(|error| EngineError::Unrepresentable(format!("Well Publicized op: {error}")))?;
                    let amount = value.get("amount").and_then(Value::as_f64)
                        .ok_or(EngineError::Invariant("initiatorPowerBonusRotatingMedia without an amount"))?;
                    self.begin_well_publicized(actor, amount, source_id)?;
                    return self.record_babylon_milestone();
                }
                "discardOtherSupportingCharacterOfActorRace" => {
                    self.begin_purge_disloyal_discard(actor, source_id)?;
                    return self.record_babylon_milestone();
                }
                "offerDiscardCardsRequiringShadowVorlonMarks" => {
                    self.begin_discard_sv_mark_cards(0, false, Some(source_id))?;
                    return self.record_babylon_milestone();
                }
                _ => {}
            }
            if op.op() == "babylon4RebuildOffers" {
                // ts: the op returns from applyOps, whose finally records the milestone
                self.begin_babylon4_rebuild_offers()?;
                return self.record_babylon_milestone();
            }
            if op.op() == "notAlone" {
                self.begin_not_alone(actor, source_id)?;
                continue;
            }
            if op.op() == "loyaltyContest" {
                self.play_loyalty_contest(actor, source_id)?;
                continue;
            }
            if let EffectOp::Object74(search) = op {
                self.combat_search_apply(actor, source_id, search.kind)?;
                continue;
            }
            if op.op() == "playerVoteTakeOutsideIntoHand" {
                self.open_secrets_of_success_vote(actor, source_id, targets)?;
                return self.record_babylon_milestone();
            }
            if let EffectOp::Object94(inspection) = op
                && inspection.amount.0 == 3.0
                && self.behavior(self.instance(source_id)?)?
                    .is_some_and(|behavior| behavior.id == "character.centauri-telepath")
            {
                let [target] = targets else {
                    return Err(EngineError::Rejected("Choose an active faction.".to_owned()));
                };
                let target = self.target_seat(&[target], actor);
                self.begin_centauri_hand_top(actor, source_id, &target)?;
                self.check_shadow_war_threshold()?;
                continue;
            }
            if op.op() == "addWisdomTokens" && targets.is_empty()
                && self.behavior(self.instance(source_id)?)?
                    .is_some_and(|behavior| behavior.id == "enhancement.gerontocracy")
            {
                let mut count = 0;
                for card in self.state.instances.values() {
                    if self.in_play(card) && self.def(card)?.primary_type == CardType::Character
                        && self.is_species_member(card, "Hyach")?
                    {
                        count += 1;
                    }
                }
                let counters = self.instance_mut(source_id)?.effect_counters.get_or_insert_default();
                let held = counters.get("wisdom").copied().unwrap_or(0);
                counters.insert("wisdom".to_owned(), held + count)?;
                continue;
            }
            if let EffectOp::Object86(compare) = op {
                self.apply_minds_that_matter(actor, source_id, targets, compare.amount.0)?;
                continue;
            }
            if matches!(op, EffectOp::Object219(_))
                && self.behavior(self.instance(source_id)?)?
                    .is_some_and(|behavior| behavior.id == "group.ranger-operations")
            {
                let [target] = targets else {
                    return Err(EngineError::Rejected("Choose an active faction.".to_owned()));
                };
                let target = target.strip_prefix("seat:").unwrap_or(target);
                if target == actor || !active_factions(&self.state).any(|seat| seat.seat_id == target) {
                    return Err(EngineError::Rejected("Choose an active faction.".to_owned()));
                }
                self.ranger_reveal_sponsorship(actor, target)?;
                self.check_shadow_war_threshold()?;
                continue;
            }
            if matches!(op, EffectOp::Object343(_)) && targets.is_empty()
                && self.context.conflict_reward_context_id.as_deref().is_some_and(|id| {
                    self.state.conflicts.iter().any(|conflict| conflict.id == id
                        && conflict.behavior_id == "conflict.looking-ahead"
                        && conflict.card_instance_id.as_deref() == Some(source_id)
                        && conflict.initiator_seat == actor && conflict.won == Some(true))
                })
                && self.behavior(self.instance(source_id)?)?
                    .is_some_and(|behavior| behavior.id == "conflict.looking-ahead")
            {
                self.instance_mut(source_id)?.enhanced_faction_seat = Some(actor.to_owned());
                self.move_zone(source_id, ZoneName::Support)?;
                let card = self.instance_mut(source_id)?;
                card.face_down = false;
                card.controller_seat = actor.to_owned();
                card.attached_to = None;
                let name = self.def(self.instance(source_id)?)?.name.clone();
                self.log("public", &format!("{name} becomes a faction enhancement for {}.", self.name(actor)), None)?;
                self.check_shadow_war_threshold()?;
                continue;
            }
            if op.op() == "opportunismTransfers" {
                let current = self.current_resolving()?.map(|conflict| conflict.id.clone());
                if let Some(conflict_id) = current
                    && self.active_turn_rules(TurnRuleKind::BlockTransfers).is_empty()
                {
                    let turn = self.state.turn;
                    let payers: Vec<String> = active_factions(&self.state)
                        .filter(|seat| {
                            seat.seat_id != actor
                                && seat.influence_rating > 3
                                && self.state.operations.iter().any(|operation| {
                                    operation.seat_id == seat.seat_id
                                        && operation.amount > 0
                                        && !operation.reversed
                                        && operation.effect_turn == Some(turn)
                                        && operation.conflict_id.as_deref().is_some_and(|id| id != conflict_id)
                                        && operation_kind(operation).is_ok_and(|kind| kind == "gainInfluence")
                                })
                        })
                        .map(|seat| seat.seat_id.clone())
                        .collect();
                    for payer in payers {
                        let loss = literal(json!({"op":"loseInfluence","amount":1}))?;
                        self.apply_ops(actor, source_id, &[loss], &[format!("seat:{payer}")])?;
                        self.gain_under_policies_with_printing(actor, 1.0, Some(&conflict_id), None, true)?;
                    }
                }
                continue;
            }
            if let EffectOp::Object34(discard) = op {
                let named: Vec<_> = targets.iter().map(String::as_str).collect();
                let target = self.target_seat(&named, actor);
                let remaining = safe_integer(discard.amount.0, "a typed hand discard quantity")?;
                let card_type = serde_json::to_value(discard.card_type)
                    .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
                let card_type = card_type.as_str()
                    .ok_or(EngineError::Invariant("a discarded card type is not a name"))?;
                self.prompt_typed_hand_discard(actor, source_id, &target, card_type, remaining)?;
                self.check_shadow_war_threshold()?;
                continue;
            }
            if let EffectOp::Object121(repair) = op
                && repair.leadership_multiplier.0 == 2.0
                && self.behavior(self.instance(source_id)?)?
                    .is_some_and(|behavior| behavior.id == "character.lennan")
            {
                let source = self.instance(source_id)?;
                let led = super::stat_reads::led_fleet_ids(&self.state, source);
                let changed = || EngineError::Rejected("That character must lead a non-neutralized fleet.".to_owned());
                let id = targets.first().map(String::as_str).filter(|id| led.contains(id))
                    .or_else(|| led.first().copied()).ok_or_else(changed)?;
                let fleet = self.instance(id)?;
                if !self.in_play(fleet) || fleet.controller_seat != actor
                    || self.def(fleet)?.primary_type != CardType::Fleet || fleet.neutralized
                {
                    return Err(changed());
                }
                let volume = 2.0 * self.reader().current_ability(source, &*self.def(source)?, AbilityName::Leadership)?;
                let operation: EffectOp = literal(json!({"op":"removeNormalDamage","amount":JsNumber(volume)}))?;
                let target = id.to_owned();
                if self.effect_source_applies(source, fleet, Some(actor), &[])? {
                    self.apply_ops(actor, source_id, &[operation], &[target])?;
                }
                self.check_shadow_war_threshold()?;
                continue;
            }
            if let EffectOp::Object17(inspection) = op
                && targets.is_empty()
                && inspection.who == crate::model::ActorOrTarget::Actor
                && inspection.amount.0 == 1.0
                && self.instance(source_id)?.enhanced_faction_seat.as_deref() == Some(actor)
                && self.behavior(self.instance(source_id)?)?
                    .is_some_and(|behavior| behavior.id == "conflict.looking-ahead")
            {
                self.begin_looking_ahead_inspection(actor, source_id)?;
                self.check_shadow_war_threshold()?;
                continue;
            }
            if let EffectOp::Object17(inspection) = op
                && targets.is_empty()
                && inspection.who == crate::model::ActorOrTarget::Actor
                && inspection.amount.0 == 2.0
                && self.is_psi_intelligence_inspection(source_id)?
            {
                self.begin_psi_intelligence_inspection(actor, source_id)?;
                self.check_shadow_war_threshold()?;
                continue;
            }
            if let EffectOp::Object120(inspection) = op
                && inspection.zone == crate::model::DeckOrHand::Deck
                && inspection.amount.is_some_and(|amount| amount.0 == 10.0)
                && inspection.deck_end == Some(crate::model::EffectOpObject120DeckEnd::Bottom)
                && inspection.deck_owner == Some(crate::model::ActorOrTarget::Target)
                && inspection.optional_other_player.is_none()
                && self.behavior(self.instance(source_id)?)?
                    .is_some_and(|behavior| behavior.id == "character.abbut")
            {
                let [target] = targets else {
                    return Err(EngineError::Rejected("Choose an active faction.".to_owned()));
                };
                let target = target.strip_prefix("seat:").unwrap_or(target);
                if !active_factions(&self.state).any(|seat| seat.seat_id == target) {
                    return Err(EngineError::Rejected("Choose an active faction.".to_owned()));
                }
                self.begin_abbut_deck_review(actor, source_id, target)?;
                self.check_shadow_war_threshold()?;
                continue;
            }
            if let EffectOp::Object120(inspection) = op
                && targets.is_empty()
                && inspection.zone == crate::model::DeckOrHand::Deck
                && inspection.amount.is_some_and(|amount| amount.0 == 10.0)
                && inspection.optional_other_player.is_none()
                && inspection.deck_end.is_none()
                && inspection.deck_owner.is_none()
                && self.behavior(self.instance(source_id)?)?
                    .is_some_and(|behavior| behavior.id == "event.things-to-come")
            {
                self.begin_event_inspection(actor, source_id, actor, crate::model::DeckOrHand::Deck)?;
                self.check_shadow_war_threshold()?;
                continue;
            }
            if matches!(op, EffectOp::Object220(_))
                && targets.is_empty()
                && self.behavior(self.instance(source_id)?)?
                    .is_some_and(|behavior| behavior.id == "event.portents")
            {
                let remaining = self.instance_mut(source_id)?.inspection_rotation_costs
                    .take().map_or(0, |costs| costs.len());
                self.prompt_portents_hand(actor, source_id, remaining)?;
                self.check_shadow_war_threshold()?;
                continue;
            }
            let minds_eye = if let EffectOp::Object120(inspection) = op {
                inspection.zone == crate::model::DeckOrHand::Hand
                    && inspection.amount.is_none()
                    && inspection.optional_other_player.is_none()
                    && inspection.deck_end.is_none()
                    && inspection.deck_owner.is_none()
                    && self.behavior(self.instance(source_id)?)?
                        .is_some_and(|behavior| behavior.id == "event.minds-eye")
            } else {
                false
            };
            let reduces = op.op() == "reduceDuplicateEvents"
                && self.behavior(self.instance(source_id)?)?
                    .is_some_and(|behavior| matches!(behavior.id.as_str(),
                        "event.reducing-risk" | "event.inflexible-plans"));
            let conspiracy = if let EffectOp::Object120(inspection) = op {
                inspection.zone == crate::model::DeckOrHand::Hand
                    && inspection.amount.is_some_and(|amount| amount.0 == 1.0)
                    && inspection.optional_other_player == Some(true)
                    && inspection.deck_end.is_none()
                    && inspection.deck_owner.is_none()
                    && self.behavior(self.instance(source_id)?)?
                        .is_some_and(|behavior| behavior.id == "event.conspiracy")
            } else {
                false
            };
            let value = serde_json::to_value(op).map_err(|error| {
                EngineError::Unrepresentable(format!("an effect op did not serialize: {error}"))
            })?;
            let forced_impairment = op.op() == "attachSelfAsEnhancementOnConflictTarget"
                && self.behavior(self.instance(source_id)?)?.is_some_and(|behavior| behavior.id == "conflict.forced-impairment");
            let media_restore = op.op() == "restoreAppliedInfluence"
                && value.get("amount").and_then(Value::as_f64) == Some(1.0)
                && self.behavior(self.instance(source_id)?)?
                    .is_some_and(|behavior| behavior.id == "enhancement.yellow-journalism");
            let recalled_to_service = op.op() == "retrieveDiscardToHand"
                && self.behavior(self.instance(source_id)?)?.is_some_and(|behavior| behavior.id == "event.recalled-to-service");
            let affirmation = matches!(op.op(), "councilVote" | "adjustAllTensions")
                && self.current_resolving()?.is_some_and(|conflict| {
                    conflict.behavior_id == "conflict.affirmation-of-peace"
                        && conflict.card_instance_id.as_deref() == Some(source_id)
                });
            // Only a purge, or an op that ignores its card targets, runs with one, and only when
            // the effect applies to each of them.
            if !card_targets.is_empty() {
                guard_named(
(!minds_eye && !conspiracy && !reduces && !affirmation && !value
                        .get("op")
                        .is_some_and(|kind| {
                            kind == "convertConflict"
                                || kind == "joinUsConflict"
                                || kind == "timeJumpWin"
                                || (kind == "conditionEffect" && value.get("kind").and_then(Value::as_str) == Some("schism"))
                                || kind == "declareWarState"
                                || kind == "purgeMark"
                                || kind == "removeMark"
                                || kind == "purgeFactionMark"
                                || (kind == "turnRule"
                                    && matches!(value.get("kind").and_then(Value::as_str),
                                        Some("unrest-play-surcharge" | "relaxation")))
                                || (kind == "transferInfluence"
                                    && !self.active_turn_rules(TurnRuleKind::BlockTransfers).is_empty())
                                || kind == "adjustTension"
                                || kind == "adjustTensionBetweenFactions"
                                || kind == "withdrawParticipation"
                                || kind == "adjustUnrestPerFactionMarks"
                                || kind == "halveMutualTensionWithTarget"
                                || kind == "discardOtherPlayersCardsWithTrait"
                                || kind == "gainInfluenceOtherFactionsOfTargetRace"
                                || kind == "scheduleMarginInfluence"
                                || kind == "addMarksPerOutcomeMargin"
                                || kind == "purgeOneOfEachRepeatedMark"
                                || kind == "reduceAllAbilities"
                                || kind == "wifeDestinyBoost"
                                || kind == "convertMark"
                                || kind == "halveTargetAbilities"
                                || kind == "forceApplyInfluence"
                                || kind == "setCurrentAbility"
                                || kind == "grantChaosPerTargetMarks"
                                || kind == "scheduleDrawObligation"
                                || kind == "discardEnhancementReversibly"
                                || kind == "promoteReversibly"
                                || kind == "contextualAttackMark"
                                || kind == "factionEvent"
                            || kind == "grantCombatRestriction"
                            || kind == "grantCannotBeAttacked"
                            || kind == "mercenaryBidBonus"
                            || kind == "grantHalfDamageWhenAttacked"
                            || (kind == "grantActionAttackResistance"
                                && value.get("amount").and_then(Value::as_f64) == Some(2.0))
                            || kind == "ignoreNormalDamageUntilEot"
                            || media_restore
                            || kind == "grantAbilityConversion"
                            || kind == "participationPolicy"
                            || kind == "addMark"
                            || kind == "revealCardType"
                            || kind == "repairPerBaseMilitary"
                            || kind == "removeDamage"
                            || kind == "removeNormalDamage"
                            || kind == "suppressTextUntilEot"
                            || kind == "turnRule"
                            || kind == "reduceAllAbilities"
                            || kind == "boostNonZeroAbilities"
                            || kind == "shuffleDeck"
                            || kind == "entryEconomy"
                            || kind == "damagePerTargetDoomAndLostAftermath"
                            || kind == "rotateTarget"
                            || kind == "continuousAbility"
                            || (kind == "snapshotAbilityPenalty"
                                && value.get("family").and_then(Value::as_str) == Some("shelah"))
                            || kind == "printedAbility"
                            || kind == "fullyHealCharacter"
                            || kind == "medicalAssistance"
                            || kind == "discardTarget"
                            || kind == "skipNextReady"
                            || kind == "promoteTargetToInnerCircle"
                            || kind == "demoteTargetToSupport"
                            || kind == "gainShadowInfluence"
                            || kind == "gainVorlonInfluence"
                            || kind == "loseShadowInfluence"
                            || kind == "loseVorlonInfluence"
                            || kind == "gainInfluence"
                            || kind == "gainInfluenceIfRatingBelow"
                            || kind == "loseInfluence"
                            || kind == "transferInfluenceFromTarget"
                            || kind == "transferInfluence"
                            || kind == "adjustUnrest"
                            || kind == "gainBabylonInfluence"
                            || kind == "loseBabylonInfluence"
                            || kind == "powerBonus"
                            || kind == "dealDamage"
                            || kind == "blankConflictTargetExtendedByMargin"
                            || kind == "returnConflictTargetToOwnerDeck"
                            || (kind == "attachSelfAsEnhancementOnConflictTarget"
                                && forced_impairment)
                            || kind == "dealDamageEqualToWinMargin"
                            || kind == "playerIntervention"
                            || kind == "rotateTargetIfReady"
                            || kind == "casualtyAftermath"
                            || kind == "casualtyTreatment"
                            || kind == "readyAction"
                            || kind == "monitoredDealContext"
                            || kind == "reverseLastGain"
                            || kind == "tryReverseBuild"
                            || kind == "scheduleReadyPayment"
                            || kind == "loseTurnGains"
                            || kind == "drawPerOwnSupportingCharacters"
                            || kind == "grantAlternateParticipation"
                            || kind == "stealInitiatorConflictInfluenceGains"
                            || kind == "takeOutsideIntoHand"
                            || kind == "dealSevereDamage"
                            || kind == "dealSevereDamagePerTargetDoomMarks"
                            || kind == "dealDamagePerOwnNonNeutralizedInnerCircle"
                            || kind == "dealDamagePerTargetFactionDoomMarks"
                            || kind == "damageParticipantFleets"
                            || kind == "damageInitiatorSupportingCharactersPerFailureMargin"
                            || kind == "damageParticipantCharactersPerDoomMarks"
                            || kind == "printedAllAbilitiesPerTargetMarks"
                            || kind == "combatAftermath"
                            || kind == "discardTopOfDeck"
                            || kind == "combatHistoryEvent"
                            || kind == "neutralizeTarget"
                            || kind == "neutralizeWithSevereFromMarks"
                            || kind == "grantTrait"
                            || kind == "temporaryMark"
                            || kind == "neutralizeAttackerIfReady"
                            || (kind == "recoveryService"
                                && matches!(value.get("kind").and_then(Value::as_str), Some("starfire" | "oblivion" | "reprisal" | "retribution")))
                            || kind == "freeTrade"
                            || kind == "replaceLimited"
                            || kind == "takeConflictTargetFromDiscardToSupportIfMarginGeCost"
                            || kind == "neutralizeReversibly"
                            || kind == "demoteReversibly"
                            || kind == "takeControl"
                            || kind == "damagePerActorTension"
                            || kind == "garrisonDuty"
                            || kind == "boostNonzeroFromRotationPsi"
                            || kind == "purgeAllMarksFromTarget"
                            || kind == "lineOfDutyRemoval"
                            || kind == "clearLeadership"
                            || kind == "returnConflictFleet"
                            || kind == "responseCard"
                            || kind == "conditionEffect"
                            || kind == "blockTargetConflictParticipation"
                            || kind == "suppressOppositionAtResolution"
                            || kind == "agendaRoundNeutralize"
                            || kind == "rescueNeutralizedFleetLeader"
                            || kind == "conditionAction"
                            || kind == "removeFromGame"
                            || (kind == "retrieveDiscardToHand"
                                && recalled_to_service)
                            || kind == "modifyPendingAttack"
                            || kind == "zathrasEffect"
                            || kind == "grantAttackOutgoingBonus"
                            || kind == "protectFleetLeader"
                            || kind == "inspectHandForEntry"
                            || kind == "councilVote"
                            || kind == "isaAdmissionVote"
                            || kind == "continuityCard"
                            || kind == "ongoingCard"
                            || kind == "raceDrink"
                            || kind == "resolutionDouble"
                            || kind == "grantChaos"
                            || kind == "pushedWar"
                            || kind == "protectionExchange"
                            || kind == "removeNamedFromPlay"
                            || kind == "blankText"
                            || kind == "transferInfluence"
                            || kind == "lowerRecentUnrest"
                            || kind == "selectiveConflictBenefit"
                            || kind == "doomedExpedition"
                            || kind == "eventStateTreatment"
                            || kind == "discardControlledCharacterOnFailure"
                            || kind == "conflictInfluenceChoice"
                            || kind == "unexpectedActivity"
                            || kind == "feint"
                            || kind == "hiddenAgent"
                            || kind == "returnToPlayFromDiscard"
                            || kind == "remainingTactics"
                            || kind == "takeSupportingControl"
                            || kind == "retrieveDiscardToHand"
                            || kind == "drawCards"
                            || kind == "discardControlledCharacterOnFailure"
                            || kind == "grantChaos"
                            || kind == "grantAttackDamageResist"
                            || kind == "racialEvent"
                            || kind == "grantAbilityAction"
                            || kind == "supplyWithoutParticipation"
                            || kind == "scheduleEconomy"
                            || kind == "reduceAllFromSelectedPsi"
                            || kind == "enhancementUltimatum"
                            || kind == "rotateAmbassador"
                            || kind == "ambassadorAttackDamage"
                            || kind == "sortieGrant"
                            || kind == "grantSpecialAttack"
                            || kind == "dustBoost"
                            || kind == "clearSevereDamage"
                            || kind == "foreignCharacterAction"
                            || kind == "shadowAssaultWinChoice"
                            || kind == "discardHalfTargetHand"
                            || kind == "moveEnhancement"
                            || kind == "grantOtherConflictParticipantsCannotBeAttacked"
                        }))
.then(|| value.get("op").and_then(Value::as_str).unwrap_or("unnamed op")),
"applyOps: card targets",
                )?;
                self.card_targets_accept(actor, source_id, &card_targets, targets)?;
            }
            if op.op() == "dustBoost" {
                self.dust_boost(actor, source_id, targets)?;
                continue;
            }
            if op.op() == "clearSevereDamage" {
                self.clear_severe_damage(targets)?;
                continue;
            }
            if op.op() == "foreignCharacterAction" {
                self.begin_puppeteer_action(actor, source_id, targets.first())?;
                continue;
            }
            if let EffectOp::Object95(inspection) = op {
                let entry = match inspection.entry {
                    crate::model::EffectOpObject95Entry::Location => "location",
                    crate::model::EffectOpObject95Entry::Agenda => "agenda",
                };
                let raw: Vec<&str> = targets.iter().map(String::as_str).collect();
                let seat = self.target_seat(&raw, actor);
                self.begin_hand_entry_inspection(actor, source_id, &seat, entry, None)?;
                continue;
            }
            if op.op() == "inspectPaidDecks" {
                self.inspect_paid_decks(actor, source_id)?;
                continue;
            }
            if let EffectOp::Object27(cycle) = op {
                self.apply_paid_deck_cycle(actor, source_id, cycle)?;
                continue;
            }
            if op.op() == "refreshShadowHands" {
                let queue: Vec<String> = self.turn_order().into_iter().filter(|seat| seat != actor).collect();
                self.refresh_shadow_hand(actor, source_id, &queue)?;
                continue;
            }
            if op.op() == "entryPolicyEvent" {
                let kind = serde_json::to_value(op).ok().and_then(|value| serde_json::from_value(value.get("kind")?.clone()).ok())
                    .ok_or(EngineError::Invariant("entryPolicyEvent: the kind"))?;
                self.apply_entry_policy_event(actor, source_id, kind)?;
                continue;
            }
            if let EffectOp::Object18(inspection) = op {
                let seat = match inspection.who {
                    crate::model::ActorOrTarget::Actor => actor.to_owned(),
                    crate::model::ActorOrTarget::Target => {
                        let raw: Vec<&str> = targets.iter().map(String::as_str).collect();
                        self.target_seat(&raw, actor)
                    }
                };
                let amount = safe_integer(inspection.amount.0, "a deck inspection count").ok()
                    .and_then(|count| usize::try_from(count).ok())
                    .ok_or_else(|| EngineError::Rejected("Choose a nonnegative inspection count.".to_owned()))?;
                self.begin_deck_order_inspection(actor, source_id, &seat, amount)?;
                continue;
            }
            if let EffectOp::Object114(blind) = op {
                let amount = safe_integer(blind.amount.0, "a blind discard count")?;
                self.blind_discard_to_deck(actor, amount)?;
                continue;
            }
            if op.op() == "revealUntilCharacterRestore" {
                self.begin_revealed_character_prefix(actor, source_id)?;
                continue;
            }
            if let EffectOp::Object59(temporal) = op {
                self.apply_final_temporal(actor, source_id, temporal.kind, targets)?;
                continue;
            }
            if matches!(op, EffectOp::Object234(_)) {
                let seat = faction(&self.state, actor)?;
                let amount = self
                    .ambassador_card(seat)
                    .map(|card| self.mark_total(card, MarkName::Destiny))
                    .transpose()?
                    .unwrap_or(0.0);
                if amount > 0.0 {
                    let boost = literal(json!({
                        "op": "continuousAbility", "ability": "military",
                        "amount": JsNumber(amount), "until": "endOfTurn",
                    }))?;
                    let ids = self.instance_ids();
                    for id in ids {
                        let target = self.instance(&id)?;
                        if self.in_play(target) && self.def(target)?.primary_type == CardType::Fleet {
                            self.apply_ops(actor, source_id, std::slice::from_ref(&boost), &[id])?;
                        }
                    }
                }
                continue;
            }
            if op.op() == "conditionalElderPlayBans" {
                let source = self.instance(source_id)?;
                let babylon = self.effective_babylon_influence()?.0;
                let shadow = babylon > self.play_shadow_influence(actor, source)?;
                let vorlon = babylon > self.play_vorlon_influence(actor, source)?;
                let mut rules = Vec::new();
                for (active, kind) in [(shadow, "ban-shadow-plays"), (vorlon, "ban-vorlon-plays")] {
                    if active {
                        rules.push(literal(json!({ "op": "turnRule", "kind": kind }))?);
                    }
                }
                self.apply_ops(actor, source_id, &rules, &[])?;
                continue;
            }
            if op.op() == "transferInfluence"
                && !self.active_turn_rules(TurnRuleKind::BlockTransfers).is_empty()
            {
                continue;
            }
            if op.op() == "withdrawParticipation" {
                let target = targets.first().map(String::as_str).unwrap_or("");
                self.withdraw_participation(actor, &value, target)?;
                continue;
            }
            if op.op() == "scheduleMarginInfluence" {
                let id = self.context.conflict_reward_context_id.as_deref()
                    .ok_or_else(|| EngineError::Rejected("An outcome is required.".to_owned()))?;
                let conflict = self.conflict(id)?;
                let per = value.get("per").and_then(Value::as_f64)
                    .filter(|value| *value > 0.0 && value.is_finite())
                    .ok_or(EngineError::Invariant("scheduleMarginInfluence: invalid divisor"))?;
                let amount = ((conflict.support - conflict.opposition).max(0) as f64 / per).floor();
                if amount > 0.0 {
                    let grant = literal(json!({
                        "op": "scheduleTemporaryInfluence", "amount": JsNumber(amount),
                    }))?;
                    self.apply_ops(actor, source_id, &[grant], &[])?;
                    if value.get("readyPayment").and_then(Value::as_bool) == Some(true) {
                        let payment = literal(json!({
                            "op": "scheduleReadyPayment", "amount": JsNumber(amount), "timing": "ready",
                        }))?;
                        self.apply_ops(actor, source_id, &[payment], targets)?;
                    }
                }
                continue;
            }
            if matches!(op.op(), "grantPawn" | "redirectConflictIncome") {
                self.grant_conflict_permission(actor, op.op() == "grantPawn")?;
                continue;
            }
            if op.op() == "joinUsConflict" {
                self.apply_join_us_conflict(actor, source_id, targets)?;
                continue;
            }
            if op.op() == "ignoreFateAwaits" {
                self.apply_ignore_fate_awaits(actor, source_id)?;
                continue;
            }
            if op.op() == "joinUsMark" {
                self.join_us_mark()?;
                continue;
            }
            if reduces {
                let seat = self.target_seat(&borrowed(targets), actor);
                self.begin_duplicate_event_inspection(actor, source_id, &seat)?;
                self.check_shadow_war_threshold()?;
                continue;
            }
            if conspiracy {
                self.prompt_conspiracy_inspection(actor, source_id, 1.0)?;
                self.check_shadow_war_threshold()?;
                continue;
            }
            if minds_eye {
                let seat = self.target_seat(&borrowed(targets), actor);
                self.begin_event_inspection(actor, source_id, &seat, crate::model::DeckOrHand::Hand)?;
                self.check_shadow_war_threshold()?;
                continue;
            }
            if let EffectOp::Object120(inspection) = op {
                self.inspect_cards(actor, source_id, inspection, targets)?;
                self.check_shadow_war_threshold()?;
                continue;
            }
            if let EffectOp::Object102(tactic) = op {
                self.apply_participant_tactic(actor, source_id, tactic.kind)?;
                continue;
            }
            if op.op() == "conditionEffect" && value.get("kind").and_then(Value::as_str) == Some("schism") {
                self.apply_schism(targets)?;
                continue;
            }
            if op.op() == "conditionEffect"
                && let Some(kind) = value.get("kind").and_then(Value::as_str)
            {
                self.apply_condition_effect(actor, source_id, kind, targets)?;
                continue;
            }
            if matches!(op.op(), "transferInfluenceFromTarget" | "transferInfluence")
                && !self.active_turn_rules(TurnRuleKind::BlockTransfers).is_empty()
            {
                continue;
            }
            if op.op() == "isaAdmissionVote" {
                if !self.isa_admission_allowed(actor, self.instance(source_id)?)? {
                    return Err(EngineError::Rejected("This faction cannot apply for ISA membership.".to_owned()));
                }
                let spec = json!({"pass": [{"kind": "isaAdmission", "seat": actor}], "fail": []});
                self.open_named_council_vote(actor, source_id, &spec, &[])?;
                continue;
            }
            if op.op() == "councilVote" {
                let spec = value.get("spec").ok_or(EngineError::Invariant("a named Council vote spec"))?;
                self.open_named_council_vote(actor, source_id, spec, targets)?;
                continue;
            }
            if affirmation && op.op() == "adjustAllTensions" {
                self.adjust_council_tensions(actor, -1.0, None)?;
                self.check_shadow_war_threshold()?;
                continue;
            }
            if let EffectOp::Object2(reveal) = op {
                self.reveal_selected_card_type(actor, reveal, targets)?;
            } else if let EffectOp::Object32(draw) = op {
                self.draw_then_discard_drawn(actor, source_id, draw.draw.0, draw.discard.0)?;
            } else if let EffectOp::Object33(filter) = op {
                self.draw_then_bottom_hand(actor, source_id, filter.draw.0, filter.bottom.0)?;
            } else if let EffectOp::Object126(repair) = op {
                let target = targets
                    .first()
                    .and_then(|id| self.state.instances.get(id))
                    .ok_or_else(|| EngineError::Rejected("Choose a fleet or location.".to_owned()))?;
                if self.fleet_repair_blocked(target)? {
                    continue;
                }
                let id = target.id.clone();
                self.remove_normal_damage_for_repair(&id, repair.amount.0)?;
            } else if let EffectOp::Object49(purge) = op {
                self.purge_faction_mark(actor, source_id, purge, targets)?;
            } else {
                self.apply_reward_op(actor, source_id, &value, targets)?;
            }
            // These TypeScript branches continue past the Shadow War check.
            if !matches!(
                value.get("op").and_then(Value::as_str),
                Some(
                    "turnRule"
                        | "scheduleDrawObligation"
                        | "discardEnhancementReversibly"
                        | "promoteReversibly"
                        | "factionEvent"
                        | "conflictStrength"
                        | "conflictModifier"
                        | "conflictPolicy"
                        | "conflictEntryPolicy"
                        | "recoveryEvent"
                        | "conditionConflict"
                        | "conditionAftermath"
                        | "councilOutcome"
                        | "playerIntervention"
                        | "scheduleTemporaryInfluence"
                        | "scheduleFactionAllowances"
                        | "casualtyAftermath"
                        | "aftermathBenefit"
                        | "casualtyTreatment"
                        | "scheduleReadyPayment"
                        | "loseTurnGains"
                        | "neutralizeReversibly"
                        | "conflictBenefit"
                        | "agendaRoundNeutralize"
                        | "growingDistrust"
                        | "drawCrusadeCards"
                        | "reduceInfluencePerAttachedHostDestiny"
                        | "boostCharactersPerDestiny"
                        | "grantChaosPerTargetMarks"
                        | "monitoredDealContext"
                )
            ) {
                self.check_shadow_war_threshold()?;
            }
        }
        self.record_babylon_milestone()
    }

    // ts: Engine.applyApplicableOps, turnRule
    fn add_turn_rule(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let kind = op
            .get("kind")
            .and_then(Value::as_str)
            .ok_or(EngineError::Invariant("turnRule: no kind"))?;
        let card_action = if matches!(kind, "ignore-player-power" | "meddling-fleet-tax") {
            None
        } else {
            self.ongoing_action_id(source_id)?
        };
        let actor_seat = matches!(
            kind,
            "final-action"
                | "temporary-aid"
                | "next-card-saving"
                | "ignore-player-power"
                | "fleet-severe-to-leader"
                | "relaxation"
                | "ban-own-shadow-plays"
                | "ban-own-vorlon-plays"
        )
        .then_some(actor);
        let target_seat = matches!(
            kind,
            "ignore-character-strife"
                | "ignore-player-power"
                | "unrest-play-surcharge"
                | "relaxation"
                | "no-free-draws"
                | "no-draws"
                | "no-conflict-income"
                | "automatic-conflict-support"
        )
        .then(|| self.target_seat(&borrowed(targets), actor));
        let race = if matches!(kind, "avert-tension" | "meddling-fleet-tax") {
            Some(match op.get("race").and_then(Value::as_str) {
                Some(race) => race.to_owned(),
                None => faction(&self.state, actor)?.race.clone(),
            })
        } else {
            None
        };
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let id = format!("turn-rule-{serial}");
        let next_turn = op.get("nextTurn").and_then(Value::as_bool) == Some(true);
        let turn = self.state.turn + i64::from(next_turn);
        // `Number.MAX_SAFE_INTEGER` for a standing tax.
        let end_turn = if kind == "meddling-fleet-tax" {
            9_007_199_254_740_991
        } else {
            turn
        };
        let mut rule = serde_json::Map::new();
        rule.insert("id".to_owned(), Value::from(id.as_str()));
        rule.insert("kind".to_owned(), Value::from(kind));
        rule.insert("sourceId".to_owned(), Value::from(source_id));
        let optional = [
            ("cardActionId", card_action),
            ("actorSeat", actor_seat.map(str::to_owned)),
            ("targetSeat", target_seat),
            ("race", race),
            (
                "fromRace",
                op.get("fromRace")
                    .and_then(Value::as_str)
                    .map(str::to_owned),
            ),
        ];
        for (name, value) in optional {
            if let Some(value) = value {
                rule.insert(name.to_owned(), Value::from(value));
            }
        }
        if kind == "next-card-saving" {
            // The play that created the saving is not recorded yet.
            rule.insert("observedPlays".to_owned(), json!(self.zathras_play_count(actor) + 1));
        }
        rule.insert("startTurn".to_owned(), Value::from(turn));
        rule.insert("endTurn".to_owned(), Value::from(end_turn));
        rule.insert("passedSeats".to_owned(), json!([]));
        let rule = literal(Value::Object(rule))?;
        self.state.turn_rules.get_or_insert_default().push(rule);
        self.record_benefit(json!({
            "kind": "turnRule",
            "ruleEffectId": id,
            "seatId": actor,
            "amount": 1,
        }))
    }

    // ts: the growingDistrust op of Engine.applyApplicableOps
    fn add_growing_distrust(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let id = format!("distrust-{serial}");
        let mut rule = json!({
            "id": id,
            "kind": "growing-distrust",
            "actorSeat": actor,
            "sourceId": source_id,
            "startTurn": self.state.turn,
            "endTurn": self.state.turn,
            "passedSeats": [],
        });
        if let Some((target, fields)) = targets.first().zip(rule.as_object_mut()) {
            fields.insert("conflictId".to_owned(), Value::from(target.as_str()));
        }
        let rule = literal(rule)?;
        self.state.turn_rules.get_or_insert_default().push(rule);
        self.record_benefit(json!({
            "kind": "turnRule",
            "seatId": actor,
            "amount": 1,
            "ruleEffectId": id,
        }))
    }

    // ts: the drawCrusadeCards op of Engine.applyApplicableOps
    fn draw_crusade_cards(&mut self, actor: &str, amount: f64) -> EngineResult<()> {
        if self.draws_forbidden(actor)? {
            return Ok(());
        }
        let amount = safe_integer(amount, "a Crusade draw")?;
        let mut order = self
            .state
            .crusade_order
            .get(actor)
            .cloned()
            .unwrap_or_default();
        // `order.slice(0, amount)`: a negative amount counts from the end.
        let size = usize::try_from(amount.unsigned_abs()).unwrap_or(usize::MAX);
        let count = if amount < 0 { order.len().saturating_sub(size) } else { size.min(order.len()) };
        let rest = order.split_off(count);
        for id in order {
            if self
                .state
                .instances
                .get(&id)
                .is_none_or(|card| card.zone != ZoneName::Crusade)
            {
                return Err(EngineError::Rejected("That Crusade pile changed.".to_owned()));
            }
            self.move_zone(&id, ZoneName::Hand)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self
                .state
                .instances
                .get_mut(&id)
                .ok_or(EngineError::Invariant("a Crusade card"))?;
            card.face_down = true;
            card.secret_key = format!("hand-{id}-{serial}");
        }
        self.state.crusade_order.insert(actor.to_owned(), rest)?;
        Ok(())
    }

    // ts: the reduceInfluencePerAttachedHostDestiny op of Engine.applyApplicableOps
    fn reduce_influence_per_host_destiny(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
    ) -> EngineResult<()> {
        let host = self
            .state
            .instances
            .get(source_id)
            .and_then(|source| source.attached_to.as_ref())
            .and_then(|id| self.state.instances.get(id))
            .filter(|host| self.in_play(host));
        let Some(host) = host else {
            return Err(EngineError::Rejected(
                "That aftermath has no host in play.".to_owned(),
            ));
        };
        let amount = self.mark_total(host, MarkName::Destiny)?;
        let name = match op.get("pool").and_then(Value::as_str) {
            Some("shadow") => "loseShadowInfluence",
            Some("vorlon") => "loseVorlonInfluence",
            _ => "loseBabylonInfluence",
        };
        let reduction = literal(json!({ "op": name, "amount": JsNumber(amount) }))?;
        self.apply_ops(actor, source_id, &[reduction], &[])
    }

    // ts: the modifyPendingAttack op of Engine.applyApplicableOps
    fn modify_pending_attack(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
    ) -> EngineResult<()> {
        let context = self
            .state
            .attack_context
            .as_mut()
            .filter(|context| {
                context
                    .attack_option
                    .as_ref()
                    .is_some_and(|option| !option.is_empty())
            })
            .ok_or_else(|| {
                EngineError::Rejected("That effect needs a pending attack.".to_owned())
            })?;
        match op.get("effect").and_then(Value::as_str) {
            Some("preventDamage") => context.prevent_damage = Some(true),
            Some("improvisedWeapon") => {
                let bonus = context.attack_bonus.map_or(0.0, |bonus| bonus.0);
                context.attack_bonus = Some(JsNumber(bonus + 2.0));
            }
            Some("entrap") => context.entrap = Some(true),
            Some("telepathicRevenge") => {
                context.revenge = Some(true);
                let attacker = context.attacker_id.clone();
                let mark = literal(json!({ "op": "addMark", "mark": "doom", "amount": 1 }))?;
                self.apply_ops(actor, source_id, &[mark], &[attacker])?;
            }
            // TypeScript ignores another effect.
            _ => {}
        }
        Ok(())
    }

    // ts: Engine.applyApplicableOps, scheduleDrawObligation
    fn schedule_draw_obligation(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
        amount: f64,
    ) -> EngineResult<()> {
        let kind = op
            .get("kind")
            .and_then(Value::as_str)
            .ok_or(EngineError::Invariant("scheduleDrawObligation: no kind"))?;
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let id = format!("draw-obligation-{serial}");
        let seat = if kind == "initiate-conflict" {
            self.target_seat(&borrowed(targets), actor)
        } else {
            actor.to_owned()
        };
        let amount = safe_integer(amount, "scheduleDrawObligation")?;
        self.record_benefit(json!({
            "kind": "drawObligation",
            "seatId": seat,
            "amount": amount,
            "ruleEffectId": id,
        }))?;
        let operation = self
            .state
            .operations
            .last()
            .filter(|op| op.rule_effect_id.as_deref() == Some(id.as_str()))
            .map(|op| op.id.clone())
            .ok_or_else(|| {
                EngineError::Rejected(
                    "Delayed Draw obligations require event provenance.".to_owned(),
                )
            })?;
        let obligation = literal(json!({
            "id": id,
            "turn": self.state.turn + 1,
            "kind": kind,
            "amount": amount,
            "seatId": seat,
            "sourceId": source_id,
            "operationId": operation,
        }))?;
        self.state
            .draw_obligations
            .get_or_insert_default()
            .push(obligation);
        Ok(())
    }

    // ts: Engine.applyApplicableOps, rotateTargetIfReady
    /// Ordinary characters and Movekk's exact forced fleet rotation.
    pub(super) fn can_effect_rotate_fleet(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        let foreign_isa = card.controller_seat != actor
            && self.active_isa_members().iter().any(|member| member == actor);
        if foreign_isa {
            guard(self.any_in_play(|other, behavior| {
                other.converted_card_type == Some(crate::model::EnhancementOrContingencyOrAftermath::Aftermath)
                    && behavior.conflict.as_ref().is_some_and(|conflict| {
                        conflict.late_conflict_kind == Some(crate::model::ConflictBehaviorLateConflictKind::Tyranny)
                    })
            })?, "rotateTargetIfReady: Tyranny")?;
        }
        Ok(self.messiah_rotation_allowed(card)?
            && !super::blanking::unstuck_placeholder(Some(card))
            && !self.state.immediate_action_burst.as_ref().is_some_and(|burst| {
                burst.blocked.iter().any(|entry| entry.id == card.id && entry.generation == card.entry_generation)
            })
            && !self.as_effect_recipient(card, || {
                self.host_has_aftermath_flag(card, super::sponsor_sources::AftermathFlag::HostCannotAct)
            })?)
    }

    fn rotate_target_if_ready(
        &mut self,
        actor: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let Some(card) = targets.first().and_then(|id| self.state.instances.get(id)) else {
            return Ok(());
        };
        if card.rotated || card.neutralized {
            return Ok(());
        }
        if !self.can_rotate_card(card, actor, super::sponsor_sources::RotationPurpose::Effect)? {
            return Ok(());
        }
        let id = card.id.clone();
        self.rotate_location_for_effect(&id, actor)?;
        if !truthy(op.get("record").and_then(Value::as_bool)) {
            return Ok(());
        }
        let card = self.instance(&id)?;
        let record = json!({
            "kind": "forcedRotation",
            "seatId": card.controller_seat,
            "amount": 1,
            "targetInstanceId": card.id,
            "targetEntryGeneration": card.entry_generation,
            "effectSequence": card.rotation_sequence,
            "effectTurn": self.state.turn,
        });
        self.record_benefit(record)
    }

    // ts: Engine.applyApplicableOps, dealDamage
    /// Damage of an attack, which resistance reduces, is not translated.
    fn deal_effect_damage(
        &mut self,
        source_id: &str,
        op: &Value,
        targets: &[String],
        amount: f64,
    ) -> EngineResult<()> {
        guard(
            truthy(op.get("attack").and_then(Value::as_bool)),
            "dealDamage: an attack",
        )?;
        let Some(card) = targets.first().and_then(|id| self.state.instances.get(id)) else {
            return Err(EngineError::Rejected("Damage needs a target.".to_owned()));
        };
        let id = card.id.clone();
        let amount = if card.neutralized { 0.0 } else { amount };
        let before = card.normal_damage;
        self.add_damage_from(Some(source_id), &id, amount)?;
        let card = self.instance(&id)?;
        let record = json!({
            "kind": "damage",
            "seatId": card.controller_seat,
            "amount": card.normal_damage - before,
            "targetInstanceId": card.id,
            "targetEntryGeneration": card.entry_generation,
        });
        self.record_benefit(record)?;
        self.check_neutralization(&id)
    }

    // ts: Engine.applyApplicableOps, scheduleTemporaryInfluence
    fn schedule_temporary_influence(
        &mut self,
        actor: &str,
        op: &Value,
        amount: f64,
    ) -> EngineResult<()> {
        if amount <= 0.0 {
            return Ok(());
        }
        let amount = safe_integer(amount, "scheduled influence")?;
        let id = format!("scheduled-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let mut grant = serde_json::Map::new();
        grant.insert("id".to_owned(), Value::from(id.as_str()));
        grant.insert("turn".to_owned(), Value::from(self.state.turn + 1));
        grant.insert("amount".to_owned(), Value::from(amount));
        if op.get("countsForInitiative").and_then(Value::as_bool) == Some(false) {
            grant.insert("countsForInitiative".to_owned(), Value::from(false));
        }
        let grant = literal(Value::Object(grant))?;
        let index = self.seat_index(actor)?;
        self.state
            .factions
            .get_mut(index)
            .ok_or(EngineError::Invariant("a seat is missing"))?
            .scheduled_influence
            .get_or_insert_default()
            .push(grant);
        self.record_benefit(json!({
            "kind": "scheduledInfluence",
            "seatId": actor,
            "amount": amount,
            "ruleEffectId": id,
        }))
    }

    // ts: Engine.applyApplicableOps, discardEnhancementReversibly
    fn discard_enhancement_reversibly(
        &mut self,
        actor: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let missing = || {
            EngineError::Rejected("Choose a card in play or a stored contingency.".to_owned())
        };
        let id = targets.first().ok_or_else(missing)?;
        let target = self.state.instances.get(id).ok_or_else(missing)?;
        let stored_host = target
            .stored_on_instance_id
            .as_deref()
            .and_then(|id| self.state.instances.get(id));
        let stored = match stored_host {
            Some(host) => {
                target.zone == ZoneName::Outside
                    && self.in_play(host)
                    && self.behavior(host)?.is_some_and(|b| {
                        b.group.as_ref().is_some_and(|g| g.consultants == Some(true))
                    })
            }
            None => false,
        };
        if !self.in_play(target) && !stored {
            return Err(missing());
        }
        let stored_host = stored_host.map(|host| host.id.clone());
        let host = target.attached_to.clone().filter(|id| !id.is_empty()).or_else(|| stored_host.clone());
        let zone = target.zone;
        let mut written = serde_json::to_value(target)
            .map_err(|error| EngineError::Unrepresentable(format!("a card: {error}")))?;
        let mut discarded = serde_json::Map::new();
        if let Some(fields) = written.as_object_mut() {
            for name in DISCARDED_ENTRY_FIELDS {
                if let Some(value) = fields.remove(name) {
                    discarded.insert(name.to_owned(), value);
                }
            }
        }
        let mut children = Vec::new();
        for child in self.attached_descendants(id)? {
            let card = self.instance(&child)?;
            children.push(json!({
                "id": child,
                "zone": card.zone,
                "generation": card.entry_generation,
            }));
        }
        self.remove_instance(id, ZoneName::Discard)?;
        if self.in_play(self.instance(id)?) {
            return Ok(());
        }
        if let Some(store) = stored_host {
            self.instance_mut(&store)?.stored_instance_ids.retain(|held| held != id);
            let card = self.instance_mut(id)?;
            card.stored_on_instance_id = None;
            card.face_down = false;
        }
        let target = self.instance(id)?;
        let mut record = serde_json::Map::new();
        record.insert("kind".to_owned(), Value::from("eventZoneChange"));
        record.insert("seatId".to_owned(), Value::from(actor));
        record.insert("amount".to_owned(), Value::from(1));
        record.insert("targetInstanceId".to_owned(), Value::from(id.as_str()));
        record.insert(
            "targetEntryGeneration".to_owned(),
            Value::from(target.entry_generation),
        );
        record.insert("zoneChange".to_owned(), Value::from("discard"));
        record.insert("zoneBefore".to_owned(), json!(zone));
        record.insert(
            "priorController".to_owned(),
            Value::from(target.controller_seat.as_str()),
        );
        record.insert("discardedEnhancement".to_owned(), Value::Object(discarded));
        record.insert("discardedChildren".to_owned(), Value::from(children));
        if let Some(host) = host.and_then(|host| self.state.instances.get(&host)) {
            record.insert(
                "restoredHostGeneration".to_owned(),
                Value::from(host.entry_generation),
            );
        }
        self.record_benefit(Value::Object(record))
    }

    // ts: Engine.applyApplicableOps, promoteReversibly
    pub(super) fn promote_reversibly(&mut self, actor: &str, targets: &[String]) -> EngineResult<()> {
        let missing = || {
            EngineError::Rejected("Choose a card in play or a stored contingency.".to_owned())
        };
        let id = targets.first().ok_or_else(missing)?;
        let target = self.state.instances.get(id).ok_or_else(missing)?;
        if !self.in_play(target) {
            return Err(missing());
        }
        guard(
            js::truthy_str(target.stored_on_instance_id.as_deref()),
            "promoteReversibly: a stored card",
        )?;
        let host = target.attached_to.clone();
        let zone = target.zone;
        let mut children = Vec::new();
        for child in self.attached_descendants(id)? {
            let card = self.instance(&child)?;
            children.push(json!({
                "id": child,
                "zone": card.zone,
                "generation": card.entry_generation,
            }));
        }
        let fee = self.agenda_round_fee(actor)?;
        if let Some(error) = self.pay_influence(actor, fee)? {
            return Err(EngineError::Rejected(error));
        }
        let target = self.instance(id)?;
        if self.def(target)?.primary_type != CardType::Character
            || target.zone != ZoneName::Support
            || (self.promotion_restriction(target)? && !self.promotion_permission(target)?)
        {
            return Err(EngineError::Rejected(
                "That character cannot be promoted.".to_owned(),
            ));
        }
        self.move_zone(id, ZoneName::InnerCircle)?;
        self.instance_mut(id)?.face_down = false;
        let target = self.instance(id)?;
        let mut record = serde_json::Map::new();
        record.insert("kind".to_owned(), Value::from("eventZoneChange"));
        record.insert("seatId".to_owned(), Value::from(actor));
        record.insert("amount".to_owned(), Value::from(1));
        record.insert("targetInstanceId".to_owned(), Value::from(id.as_str()));
        record.insert(
            "targetEntryGeneration".to_owned(),
            Value::from(target.entry_generation),
        );
        record.insert("zoneChange".to_owned(), Value::from("promote"));
        record.insert("zoneBefore".to_owned(), json!(zone));
        record.insert(
            "priorController".to_owned(),
            Value::from(target.controller_seat.as_str()),
        );
        record.insert("discardedChildren".to_owned(), Value::from(children));
        if let Some(host) = host.and_then(|host| self.state.instances.get(&host)) {
            record.insert(
                "restoredHostGeneration".to_owned(),
                Value::from(host.entry_generation),
            );
        }
        self.record_benefit(Value::Object(record))
    }

    // ts: Engine.applyApplicableOps, a group source's targets
    pub(super) fn note_group_service_targets(
        &mut self,
        source_id: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let source_generation = self
            .state
            .instances
            .get(source_id)
            .ok_or(EngineError::Invariant("an effect source is missing"))?
            .entry_generation;
        let turn = self.state.turn;
        for id in targets {
            let target = self.state.instances.get(id);
            let conflict = self.state.conflicts.iter().any(|c| c.id == *id);
            if !conflict
                && target.is_none_or(|card| {
                    !self.in_play(card) || (card.face_down && !card.neutralized)
                })
            {
                continue;
            }
            let target_generation = target.map(|card| card.entry_generation);
            let records = self.state.group_service_targets.get_or_insert_default();
            if !records.iter().any(|record| {
                record.source_id == source_id
                    && record.source_generation == source_generation
                    && record.target_id == *id
                    && record.target_generation == target_generation
                    && record.turn == turn
            }) {
                records.push(GroupServiceTargets {
                    source_id: source_id.to_owned(),
                    source_generation,
                    target_id: id.clone(),
                    target_generation,
                    turn,
                });
            }
        }
        Ok(())
    }

    /// `applyOps` drops the card targets an effect does not apply to; a refusal is not
    /// translated.
    pub(super) fn card_targets_accept(
        &self,
        actor: &str,
        source_id: &str,
        card_targets: &[&str],
        targets: &[String],
    ) -> EngineResult<()> {
        let source = self
            .state
            .instances
            .get(source_id)
            .ok_or(EngineError::Invariant("an effect source is missing"))?;
        let seats: Vec<&str> = targets
            .iter()
            .filter_map(|target| target.strip_prefix("seat:"))
            .collect();
        for target in card_targets {
            let card = self
                .state
                .instances
                .get(*target)
                .ok_or(EngineError::Invariant("an effect target is missing"))?;
            guard(
                !self.effect_source_applies(source, card, Some(actor), &seats)?,
                "applyOps: a protected target",
            )?;
        }
        Ok(())
    }

    // ts: Engine.applyConditionAftermath (trap)
    fn apply_trap_aftermath(&mut self, actor: &str) -> EngineResult<()> {
        let conflict = self.current_resolving()?.ok_or_else(|| {
            EngineError::Rejected("A resolving conflict is required.".to_owned())
        })?;
        let initiator = conflict.initiator_seat.clone();
        let participants = self
            .resolution_participant_entries(conflict)
            .into_iter()
            .filter(|entry| entry.seat_id == initiator)
            .map(|entry| entry.instance_id.clone())
            .collect::<Vec<_>>();
        let turn = self.state.turn + 1;
        let mut targets = Vec::new();
        for participant in participants {
            let card = self.instance(&participant)?;
            let generation = card.entry_generation;
            let seat = card.controller_seat.clone();
            let fleet = self.def(card)?.primary_type == CardType::Fleet;
            let id = format!("trap-ready-{}", self.state.next_serial);
            self.state.next_serial += 1;
            self.instance_mut(&participant)?
                .ready_skips
                .get_or_insert_default()
                .push(CardInstanceReadySkips { id: id.clone(), turn, generation });
            self.record_benefit(json!({
                "kind": "readySkip",
                "seatId": seat,
                "amount": 1,
                "targetInstanceId": participant,
                "targetEntryGeneration": generation,
                "combatRestrictionId": id,
                "effectTurn": turn,
            }))?;
            if fleet {
                targets.push(IdGeneration { id: participant, generation });
            }
        }
        self.state.trap_attacks.get_or_insert_default().push(TrapAttacks {
            actor: actor.to_owned(),
            initiator,
            turn,
            targets,
            attackers: Vec::new(),
        });
        Ok(())
    }

    fn add_native_conflict_modifier(
        &mut self,
        actor: &str,
        source_id: &str,
        target_id: &str,
        kind: ConflictModifierKind,
    ) -> EngineResult<()> {
        let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == target_id);
        let Some(conflict) = conflict else {
            return Err(EngineError::Rejected("That conflict modifier is no longer legal.".to_owned()));
        };
        if !self.modifier_target_legal(actor, kind, conflict)? {
            return Err(EngineError::Rejected("That conflict modifier is no longer legal.".to_owned()));
        }
        let next = if kind == ConflictModifierKind::Strange {
            Some(match ability_named(&conflict.r#type) {
                Some(AbilityName::Diplomacy) => AbilityName::Intrigue,
                Some(AbilityName::Intrigue) => AbilityName::Psi,
                Some(AbilityName::Psi) => AbilityName::Leadership,
                Some(AbilityName::Leadership) => AbilityName::Military,
                Some(AbilityName::Military) => AbilityName::Diplomacy,
                None => return Err(EngineError::Invariant("Strange Happenings: target ability")),
            })
        } else {
            None
        };
        let generation = self.instance(source_id)?.entry_generation;
        let turn = self.state.turn;
        let id = format!("conflict-modifier-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let modifier = literal(json!({
            "id": id, "kind": kind, "actor": actor, "turn": turn,
            "sourceId": source_id, "sourceGeneration": generation,
        }))?;
        self.conflict_mut(target_id)?.modifiers.get_or_insert_default().push(modifier);
        if kind == ConflictModifierKind::Change {
            self.apply_change_plans(actor, source_id, target_id)?;
        }
        if let Some(next) = next {
            let loss = literal(json!({"op": "loseInfluence", "amount": 1, "who": "actor"}))?;
            self.apply_ops(actor, source_id, &[loss], &[])?;
            let conflict = self.conflict_mut(target_id)?;
            ability_text(next).clone_into(&mut conflict.r#type);
            let modifier = conflict.modifiers.iter_mut().flatten().find(|modifier| modifier.id == id)
                .ok_or(EngineError::Invariant("Strange Happenings: missing modifier after influence loss"))?;
            modifier.new_type = Some(next);
        }
        self.record_benefit(json!({
            "kind": "conflictModifier", "seatId": actor, "amount": 1,
            "ruleEffectId": id, "targetConflictId": target_id, "sourceInstanceId": source_id,
        }))
    }

    /// ts: Engine.addConflictModifier, the `change` branch (Change of Plans).
    fn apply_change_plans(&mut self, actor: &str, source_id: &str, target_id: &str) -> EngineResult<()> {
        let generation = self.instance(source_id)?.entry_generation;
        let turn = self.state.turn;
        let cards = self.change_plan_characters(actor, self.conflict(target_id)?)?;
        for card_id in cards {
            let card_generation = self.instance(&card_id)?.entry_generation;
            let queued = json!({"id": card_id, "generation": card_generation});
            if let Some(queue) = self.state.event_ready_queue.as_mut() {
                queue.entries.push(literal(queued)?);
            } else {
                self.state.event_ready_queue = Some(literal(json!({
                    "actor": actor, "sourceId": source_id, "sourceGeneration": generation,
                    "turn": turn, "entries": [queued],
                }))?);
            }
            let id = format!("change-plans-{}", self.state.next_serial);
            self.state.next_serial += 1;
            let block = literal(json!({
                "id": id, "sourceId": source_id, "sourceGeneration": generation,
                "kind": "block-entry", "turn": turn, "sourceSeat": actor,
                "targetId": card_id, "generation": card_generation, "conflictId": target_id,
            }))?;
            self.state.participation_effects.get_or_insert_default().push(block);
            self.record_benefit(json!({
                "kind": "participationEffect", "seatId": actor, "amount": 1, "ruleEffectId": id,
            }))?;
            let roles: Vec<CommitmentRole> = self.conflict(target_id)?.commitments.iter()
                .filter(|entry| entry.instance_id == card_id)
                .map(|entry| entry.role)
                .collect();
            for role in roles {
                let receipt = format!("change-strength-{}", self.state.next_serial);
                self.state.next_serial += 1;
                let kind = if role == CommitmentRole::Oppose { "suppress-opposition" } else { "suppress-support" };
                let effect = literal(json!({
                    "id": receipt, "sourceId": source_id, "sourceGeneration": generation,
                    "kind": kind, "immediate": true, "turn": turn, "sourceSeat": actor,
                    "targetId": card_id, "generation": card_generation, "conflictId": target_id,
                }))?;
                self.state.participation_effects.get_or_insert_default().push(effect);
                self.record_benefit(json!({
                    "kind": "participationEffect", "seatId": actor, "amount": 1, "ruleEffectId": receipt,
                }))?;
            }
        }
        Ok(())
    }

    fn apply_peacekeeping(&mut self, actor: &str, source: &str) -> EngineResult<()> {
        let id = self.context.conflict_reward_context_id.as_deref()
            .or(self.state.resolving_conflict_id.as_deref())
            .ok_or_else(|| EngineError::Rejected("Diplomacy requires its resolved conflict.".to_owned()))?;
        let conflict = self.conflict(id)?;
        let (first, second) = conflict.pair_targets.clone()
            .ok_or_else(|| EngineError::Rejected("That conflict has no faction pair.".to_owned()))?;
        let loss: EffectOp = literal(json!({ "op": "loseInfluence", "amount": 2 }))?;
        self.end_diplomatic_war(actor, [&first, &second])?;
        for target in [&first, &second] {
            self.apply_ops(target, source, std::slice::from_ref(&loss), &[])?;
        }
        Ok(())
    }

    fn apply_cease_fire(&mut self, actor: &str) -> EngineResult<()> {
        let id = self.context.conflict_reward_context_id.as_deref()
            .or(self.state.resolving_conflict_id.as_deref())
            .ok_or_else(|| EngineError::Rejected("Diplomacy requires its resolved conflict.".to_owned()))?;
        let conflict = self.conflict(id)?;
        let target = conflict.target_faction_seat.clone()
            .ok_or_else(|| EngineError::Rejected("That conflict has no faction pair.".to_owned()))?;
        let duration = safe_integer((((conflict.support as f64) - (conflict.opposition as f64)).max(0.0) / 10.0).floor(),
            "Cease-Fire margin")?;
        let id = format!("pair-rule-{}", self.state.next_serial);
        self.state.next_serial += 1;
        self.state.pair_conflict_rules.get_or_insert_default().push(crate::model::PairConflictRules {
            id: id.clone(), kind: crate::model::PairConflictRulesKind::CeaseFire,
            pair: (actor.to_owned(), target), start_turn: self.state.turn,
            until_turn: Some(self.state.turn + 1 + duration), war_ids: None, war_only: None,
        });
        self.record_benefit(json!({
            "kind": "pairRule", "seatId": actor, "amount": 1, "ruleEffectId": id,
        }))
    }

    fn apply_war_protesters(&mut self, actor: &str) -> EngineResult<()> {
        let id = self.context.conflict_reward_context_id.as_deref()
            .or(self.state.resolving_conflict_id.as_deref())
            .ok_or_else(|| EngineError::Rejected("Diplomacy requires its resolved conflict.".to_owned()))?;
        let conflict = self.conflict(id)?;
        let pair = conflict.pair_targets.as_ref()
            .ok_or_else(|| EngineError::Rejected("That conflict has no faction pair.".to_owned()))?
            .clone();
        let mut war_ids = Vec::new();
        for relation in &self.state.relations {
            if relation.kind == "war" && self.relation_matches_pair(relation, [&pair.0, &pair.1])? {
                war_ids.push(relation.id.clone());
            }
        }
        if war_ids.is_empty() {
            return Ok(());
        }
        let id = format!("pair-rule-{}", self.state.next_serial);
        self.state.next_serial += 1;
        self.state.pair_conflict_rules.get_or_insert_default().push(crate::model::PairConflictRules {
            id: id.clone(), kind: crate::model::PairConflictRulesKind::WarCost, pair,
            start_turn: self.state.turn, until_turn: None, war_ids: Some(war_ids), war_only: None,
        });
        self.record_benefit(json!({
            "kind": "pairRule", "seatId": actor, "amount": 1, "ruleEffectId": id,
        }))
    }

    /// `this.behavior(source)!.event!.conflictControl`, which every event with these ops has.
    fn source_conflict_control(&self, source: &str) -> EngineResult<crate::model::EventBehaviorConflictControl> {
        self.behavior(self.instance(source)?)?
            .and_then(|behavior| behavior.event.as_ref().and_then(|event| event.conflict_control))
            .ok_or(EngineError::Invariant("a conflict control event without conflictControl"))
    }

    fn apply_minds_that_matter(
        &mut self, actor: &str, source: &str, targets: &[String], amount: f64,
    ) -> EngineResult<()> {
        let control = self.source_conflict_control(source)?;
        let target = targets.first().ok_or_else(|| EngineError::Rejected("That Psi conflict changed.".to_owned()))?;
        let conflict = self.conflict(target)?;
        if !self.ordinary_conflict_control_target_legal(actor, control, conflict)? {
            return Err(EngineError::Rejected("That Psi conflict changed.".to_owned()));
        }
        let total = |seat: &str| {
            let mut value = 0.0;
            for card in controlled(&self.state.instances, seat).filter(|card| self.in_play(card)) {
                let definition = self.def(card)?;
                if definition.primary_type == CardType::Character {
                    value += self.reader().current_ability(card, &definition, AbilityName::Diplomacy)?;
                }
            }
            Ok::<_, EngineError>(value)
        };
        if total(actor)? > total(&conflict.initiator_seat)? {
            let amount = safe_integer(amount, "Minds That Matter opposition")?;
            self.add_conflict_strength(actor, source, &json!({"role": "oppose", "amount": amount}), targets)?;
        }
        Ok(())
    }

    fn apply_pointing_fingers(&mut self, actor: &str, source: &str, targets: &[String]) -> EngineResult<()> {
        let control = self.source_conflict_control(source)?;
        let card = self.instance(source)?;
        let target = targets.first().ok_or_else(|| EngineError::Rejected("That conflict changed.".to_owned()))?;
        let conflict = self.conflict(target)?;
        if !self.ordinary_conflict_control_target_legal(actor, control, conflict)? {
            return Err(EngineError::Rejected("That conflict changed.".to_owned()));
        }
        let destination = card.event_conflict_destination.clone()
            .filter(|_| !conflict.face_down)
            .ok_or_else(|| EngineError::Rejected("Choose a legal replacement faction.".to_owned()))?;
        if !self.conflict_retarget_candidates(conflict)?.contains(&destination) {
            return Err(EngineError::Rejected("Choose a legal replacement faction.".to_owned()));
        }
        let revision = conflict.control_revision.unwrap_or(0).checked_add(1)
            .ok_or(EngineError::Invariant("a conflict control revision overflowed"))?;
        let receipt = json!({
            "id": target, "revision": revision, "turn": self.state.turn, "status": conflict.status,
            "target": conflict.target_faction_seat, "afterTarget": destination, "mode": "retarget",
        });
        let conflict = self.conflict_mut(target)?;
        conflict.target_faction_seat = Some(destination);
        conflict.control_revision = Some(revision);
        self.instance_mut(source)?.event_conflict_destination = None;
        self.record_benefit(json!({
            "kind": "conflictControl", "seatId": actor, "amount": 1, "conflictControlReceipt": receipt,
        }))
    }

    fn apply_mistake_discard(&mut self, actor: &str, source: &str, targets: &[String]) -> EngineResult<()> {
        let control = self.source_conflict_control(source)?;
        let target = targets.first().ok_or_else(|| EngineError::Rejected("That conflict changed.".to_owned()))?;
        let conflict = self.conflict(target)?;
        if !self.ordinary_conflict_control_target_legal(actor, control, conflict)? {
            return Err(EngineError::Rejected("That conflict changed.".to_owned()));
        }
        let card = conflict.card_instance_id.as_deref().and_then(|id| self.state.instances.get(id))
            .ok_or(EngineError::Invariant("a live empty conflict has no card"))?;
        let id = card.id.clone();
        let revision = conflict.control_revision.unwrap_or(0).checked_add(1)
            .ok_or(EngineError::Invariant("a conflict control revision overflowed"))?;
        let mut receipt = json!({
            "id": target, "revision": revision, "turn": self.state.turn, "status": conflict.status,
            "target": conflict.target_faction_seat, "afterTarget": conflict.target_faction_seat,
            "mode": "discard-empty", "cardId": id, "generation": card.entry_generation,
            "zone": card.zone,
        });
        let negated = self.negate_initiation_operations(actor, source, target)?;
        if let Some(receipt) = receipt.as_object_mut() {
            receipt.insert("negated".to_owned(), negated);
        }
        self.move_zone(&id, ZoneName::Discard)?;
        self.instance_mut(&id)?.face_down = false;
        let conflict = self.conflict_mut(target)?;
        conflict.status = ConflictStateStatus::Canceled;
        conflict.won = None;
        conflict.control_revision = Some(revision);
        self.record_benefit(json!({
            "kind": "conflictControl", "seatId": actor, "amount": 1, "conflictControlReceipt": receipt,
        }))
    }

    /// The discard-empty part of TS controlConflict: undo the conflict's recorded initiation effects.
    fn negate_initiation_operations(&mut self, actor: &str, source: &str, target: &str) -> EngineResult<Value> {
        use crate::model::ConflictStateInitiationOperations as Effect;
        let effects = self.conflict(target)?.initiation_operations.clone().unwrap_or_default();
        let civil_start = effects.iter().find_map(|effect| match effect {
            Effect::CivilWar(start) => Some(start.race.clone()),
            _ => None,
        });
        let civil_still_active = civil_start.is_none_or(|race| {
            self.state.civil_war_races.contains(&race) && effects.iter().any(|effect| matches!(effect,
                Effect::War(war) if self.state.relations.iter().any(|relation| relation.id == war.relation_id)))
        });
        let mut negated = Vec::new();
        for effect in effects {
            if !civil_still_active && matches!(effect, Effect::CivilWar(_) | Effect::War(_) | Effect::Unrest(_)) {
                continue;
            }
            match effect {
                Effect::Mark(mut mark) => {
                    let Some(card) = self.state.instances.get(&mark.target_id)
                        .filter(|card| card.entry_generation == mark.generation) else { continue };
                    let current = super::declare_choices::mark_value(&card.marks, mark.mark).unwrap_or(0);
                    let amount = mark.amount.min(current);
                    let marks = &mut self.instance_mut(&mark.target_id)?.marks;
                    super::declare_choices::set_mark(marks, mark.mark, current - amount);
                    mark.amount = amount;
                    negated.push(Effect::Mark(mark));
                }
                Effect::Tension(mut tension) => {
                    let before = self.state.tensions.get(&tension.key).copied().unwrap_or(2);
                    let after = self.set_tension(&tension.key, (before - tension.amount) as f64, None)?;
                    self.record_tension_change(&tension.key, (after - before) as f64)?;
                    tension.amount = before - after;
                    negated.push(Effect::Tension(tension));
                }
                Effect::War(war) => {
                    if self.state.relations.iter().any(|relation| relation.id == war.relation_id) {
                        self.state.relations.retain(|relation| relation.id != war.relation_id);
                        negated.push(Effect::War(war));
                    }
                }
                Effect::Babylon(babylon) => {
                    self.state.babylon5_influence = (self.state.babylon5_influence - babylon.amount).max(0);
                    negated.push(Effect::Babylon(babylon));
                }
                Effect::CivilWar(civil) => {
                    if self.state.civil_war_races.contains(&civil.race) {
                        self.state.civil_war_races.retain(|race| *race != civil.race);
                        negated.push(Effect::CivilWar(civil));
                    }
                }
                Effect::Unrest(mut unrest) => {
                    let before = faction(&self.state, &unrest.seat_id)?.unrest;
                    self.set_unrest(&unrest.seat_id, (before - unrest.amount) as f64, source, actor)?;
                    let after = faction(&self.state, &unrest.seat_id)?.unrest;
                    self.record_unrest_change(&unrest.seat_id, after - before)?;
                    unrest.amount = before - after;
                    negated.push(Effect::Unrest(unrest));
                }
            }
        }
        serde_json::to_value(negated)
            .map_err(|error| EngineError::InvalidContent(format!("initiation operations: {error}")))
    }

    fn apply_conflict_control_cancel(
        &mut self,
        actor: &str,
        source: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let control = self.source_conflict_control(source)?;
        let target = targets.first().ok_or_else(|| EngineError::Rejected("That conflict changed.".to_owned()))?;
        let conflict = self.conflict(target)?;
        if !self.ordinary_conflict_control_target_legal(actor, control, conflict)? {
            return Err(EngineError::Rejected("That conflict changed.".to_owned()));
        }
        let revision = conflict.control_revision.unwrap_or(0).checked_add(1)
            .ok_or(EngineError::Invariant("a conflict control revision overflowed"))?;
        let receipt = json!({
            "id": target, "revision": revision, "turn": self.state.turn, "status": conflict.status,
            "target": conflict.target_faction_seat, "afterTarget": conflict.target_faction_seat, "mode": "cancel",
        });
        let conflict = self.conflict_mut(target)?;
        conflict.status = ConflictStateStatus::Canceled;
        conflict.won = None;
        conflict.control_revision = Some(revision);
        self.record_benefit(json!({
            "kind": "conflictControl", "seatId": actor, "amount": 1, "conflictControlReceipt": receipt,
        }))
    }

    fn install_conflict_entry_policy(
        &mut self,
        actor: &str,
        source: &str,
        targets: &[String],
        kind: crate::model::ConflictEntryPoliciesKind,
    ) -> EngineResult<()> {
        let source = self.instance(source)?.clone();
        let id = format!("entry-policy-{}", self.state.next_serial);
        self.state.next_serial += 1;
        self.state.conflict_entry_policies.get_or_insert_default().push(crate::model::ConflictEntryPolicies {
            id: id.clone(), kind, actor: actor.to_owned(), turn: self.state.turn,
            start_sequence: self.state.sequence, source, conflict_id: targets.first().cloned(),
            target_id: None, target_generation: None, seen: Vec::new(), done: None, canceled: None,
        });
        self.record_benefit(json!({
            "kind": "entryPolicy", "seatId": actor, "amount": 1, "entryPolicyId": id,
        }))
    }

    pub(super) fn record_conflict_entry_policy_effects(
        &mut self,
        policy_id: &str,
        apply: impl FnOnce(&mut Self) -> EngineResult<()>,
    ) -> EngineResult<()> {
        let start = self.state.operations.len();
        let previous = std::mem::replace(&mut self.context.recording_event_effects, true);
        let result = apply(self);
        self.context.recording_event_effects = previous;
        result?;
        let parent = self.state.operations.iter().find(|operation| {
            operation.kind == crate::model::OperationKind::EntryPolicy
                && operation.entry_policy_id.as_deref() == Some(policy_id)
        });
        if let Some(parent) = parent
            && let Some(play) = self.state.event_plays.iter_mut().find(|play| {
                !play.reversed && play.operation_ids.contains(&parent.id)
            })
        {
            for operation in self.state.operations.iter().skip(start) {
                if operation.causal_rule_id.as_ref().is_none_or(String::is_empty)
                    && !play.operation_ids.contains(&operation.id)
                {
                    play.operation_ids.push(operation.id.clone());
                }
            }
        }
        Ok(())
    }

    fn install_timed_conflict_policy(
        &mut self,
        actor: &str,
        source: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        use crate::model::{ConflictPolicyEffect, ConflictPolicyKind};
        let (kind, conflict_id) = match op.get("kind").and_then(Value::as_str) {
            Some("protect-aftermath") => (ConflictPolicyKind::ProtectAftermath, None),
            Some("neutral-sponsor-cost") => (ConflictPolicyKind::NeutralSponsorCost, None),
            Some("intrigue-opposition") => (ConflictPolicyKind::IntrigueOpposition, None),
            Some("insufficient-support") => {
                if let Some(target) = targets.first()
                    && !self.state.conflicts.iter().any(|conflict| {
                        conflict.id == *target && conflict.status == ConflictStateStatus::Initiated
                    })
                {
                    return Err(EngineError::Rejected("Choose an active conflict.".to_owned()));
                }
                (ConflictPolicyKind::InsufficientSupport, targets.first().cloned())
            }
            Some(kind @ ("stakes-marks" | "exclude-neutral" | "dangerous-game" | "no-conflict-gains")) => {
                if let Some(target) = targets.first()
                    && !self.state.conflicts.iter().any(|conflict| {
                        conflict.id == *target && conflict.status == ConflictStateStatus::Initiated
                    })
                {
                    return Err(EngineError::Rejected("Choose an active conflict.".to_owned()));
                }
                let kind = match kind {
                    "exclude-neutral" => ConflictPolicyKind::ExcludeNeutral,
                    "dangerous-game" => ConflictPolicyKind::DangerousGame,
                    "no-conflict-gains" => ConflictPolicyKind::NoConflictGains,
                    _ => ConflictPolicyKind::StakesMarks,
                };
                (kind, targets.first().cloned())
            }
            Some("forbid-lost-aftermaths") => (ConflictPolicyKind::ForbidLostAftermaths, None),
            _ => return Err(EngineError::Invariant("conflictPolicy: a kind outside ConflictPolicyKind")),
        };
        let id = format!("conflict-policy-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let through_next = op.get("throughNextTurn").and_then(Value::as_bool) == Some(true);
        let source_snapshot = if kind == ConflictPolicyKind::StakesMarks {
            Some(self.instance(source)?.clone())
        } else {
            None
        };
        self.state.conflict_policies.get_or_insert_default().push(ConflictPolicyEffect {
            id: id.clone(), source_id: source.to_owned(), kind,
            start_turn: self.state.turn, end_turn: self.state.turn + i64::from(through_next),
            seat_id: actor.to_owned(), conflict_id, outcome_applied: None, source_snapshot,
        });
        self.record_benefit(json!({
            "kind": "conflictPolicy", "ruleEffectId": id, "seatId": actor, "amount": 1,
        }))
    }

    pub(super) fn apply_current_ability_value(
        &mut self, actor: &str, source_id: &str, id: &str, ability: AbilityName, value: f64,
        reduce_only: bool,
    ) -> EngineResult<()> {
        let target = self.instance(id)?;
        let reader = self.reader();
        let definition = self.def(target)?;
        let ignores_damage = target.ignore_normal_damage_until_eot == Some(true)
            || reader.action_grant_amount(target, crate::model::ActionGrantKind::IgnoreDamage, None)? > 0
            || (!self.host_text_blanked(target)? && self.behavior(target)?.is_some_and(|behavior| {
                behavior.character.as_ref().is_some_and(|character| character.ignores_damage_ability_reduction == Some(true))
            }));
        let damage = if ignores_damage { 0.0 } else { target.normal_damage as f64 };
        let delta = value + damage - reader.pre_damage_ability(target, &definition, ability, &[])?;
        let change = literal(json!({
            "op": "continuousAbility", "ability": ability, "amount": safe_integer(if reduce_only { delta.min(0.0) } else { delta }, "current ability delta")?,
            "until": "endOfTurn", "afterModifiers": true, "requiresExistingPsi": true,
        }))?;
        self.apply_ops(actor, source_id, &[change], &[id.to_owned()])
    }

    fn change_effect_tension(
        &mut self,
        source_id: &str,
        from_race: &str,
        to_race: &str,
        proposed: impl FnOnce(f64) -> f64,
    ) -> EngineResult<()> {
        let key = super::sponsor_costs::tension_key(from_race, to_race);
        let before = self.state.tensions.get(&key).copied().unwrap_or(2) as f64;
        let causer = self.state.instances.get(source_id).map(|source| source.controller_seat.clone());
        self.set_tension(&key, proposed(before), causer.as_deref())?;
        let after = self.state.tensions.get(&key).copied().unwrap_or(2) as f64;
        self.record_tension_change(&key, after - before)
    }

    pub(super) fn withdraw_character(
        &mut self,
        actor: &str,
        id: &str,
        any_controller: bool,
    ) -> EngineResult<()> {
        let op = json!({"op": "withdrawParticipation", "anyController": any_controller});
        self.withdraw_participation(actor, &op, id)
    }

    // ts: Engine.applyApplicableOps withdrawParticipation
    fn withdraw_participation(&mut self, actor: &str, op: &Value, id: &str) -> EngineResult<()> {
        let flag = |key: &str| op.get(key).and_then(Value::as_bool) == Some(true);
        let (fleet, clear_contest) = (flag("fleet"), flag("clearContest"));
        let only = op.get("conflictId").and_then(Value::as_str).filter(|id| !id.is_empty()).map(str::to_owned);
        let card = self.state.instances.get(id)
            .ok_or_else(|| EngineError::Rejected("Choose an eligible card in play.".to_owned()))?;
        let kind = if fleet { CardType::Fleet } else { CardType::Character };
        if !flag("anyController") && card.controller_seat != actor || self.def(card)?.primary_type != kind
            || !self.in_play(card)
        {
            return Err(EngineError::Rejected("Choose an eligible card in play.".to_owned()));
        }
        let generation = card.entry_generation;
        let applies = |conflict: &ConflictState| {
            conflict.status == ConflictStateStatus::Initiated && only.as_ref().is_none_or(|only| *only == conflict.id)
        };
        let withdrawn_entry = |entry: &Commitment| {
            entry.instance_id == id || fleet && entry.leading_fleet_id.as_deref() == Some(id)
        };
        let mut withdrawn = Vec::new();
        for conflict in self.state.conflicts.iter().filter(|conflict| applies(conflict)) {
            for entry in conflict.commitments.iter().filter(|entry| withdrawn_entry(entry)) {
                withdrawn.push(json!({ "conflictId": conflict.id, "entry": entry }));
            }
        }
        let suppression = clear_contest.then(|| {
            let id = format!("withdraw-contest-{}", self.state.next_serial);
            self.state.next_serial += 1;
            id
        });
        let mut benefit = json!({
            "kind": "participationWithdrawal", "seatId": actor, "amount": withdrawn.len(),
            "targetInstanceId": id, "targetEntryGeneration": generation,
            "withdrawnCommitments": withdrawn, "effectTurn": self.state.turn,
        });
        if let (Some(suppression), Some(fields)) = (&suppression, benefit.as_object_mut()) {
            fields.insert("contestSuppressionId".to_owned(), json!(suppression));
        }
        self.record_benefit(benefit)?;
        let contesting = |entry: &Commitment| {
            truthy(entry.attacked_during_conflict) || matches!(entry.role, CommitmentRole::Attack | CommitmentRole::Oppose)
        };
        for index in 0..self.state.conflicts.len() {
            let conflict = at(&self.state.conflicts, index, "conflicts")?;
            if !applies(conflict) {
                continue;
            }
            let contested = clear_contest
                && conflict.commitments.iter().any(|entry| entry.instance_id == id && contesting(entry));
            let kept: Vec<Commitment> = conflict.commitments.iter().filter(|entry| !withdrawn_entry(entry)).cloned().collect();
            let mut fleet_contest = false;
            for entry in kept.iter().filter(|entry| contesting(entry)) {
                if let Some(card) = self.state.instances.get(&entry.instance_id)
                    && self.def(card)?.primary_type == CardType::Fleet
                {
                    fleet_contest = true;
                }
            }
            let conflict = at_mut(&mut self.state.conflicts, index, "conflicts")?;
            conflict.commitments = kept;
            if let Some(suppression) = suppression.as_ref().filter(|_| contested && !fleet_contest) {
                for entry in conflict.commitments.iter_mut().filter(|entry| contesting(entry)) {
                    entry.contest_suppressed_by.get_or_insert_default().push(suppression.clone());
                }
            }
        }
        if op.get("rotate") != Some(&Value::Bool(false)) && !self.instance(id)?.rotated {
            self.mark_rotated(id)?;
            let sequence = self.instance(id)?.rotation_sequence
                .ok_or(EngineError::Invariant("a forced rotation has no sequence"))?;
            self.record_benefit(json!({
                "kind": "forcedRotation", "seatId": actor, "amount": 1,
                "targetInstanceId": id, "targetEntryGeneration": generation,
                "effectSequence": sequence, "effectTurn": self.state.turn,
            }))?;
        }
        Ok(())
    }

    pub(super) fn apply_reward_op(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let kind = op
            .get("op")
            .and_then(Value::as_str)
            .ok_or(EngineError::Invariant("applyOps: an op without a name"))?;
        let amount = || {
            op.get("amount")
                .and_then(Value::as_f64)
                .ok_or(EngineError::Invariant(
                    "applyOps: an op without an amount",
                ))
        };
        let who = op.get("who").and_then(Value::as_str);
        match kind {
            "conflictBenefit" if op.get("kind").and_then(Value::as_str) == Some("aid") => {
                self.apply_aid_benefit(actor, source_id)
            }
            "conflictBenefit" if op.get("kind").and_then(Value::as_str) == Some("squeeze") => {
                self.prompt_squeeze_benefit(actor, source_id)
            }
            "conflictBenefit" => self.prompt_neutralization_benefit(
                actor,
                source_id,
                op.get("kind").and_then(Value::as_str),
            ),
            "repairPerBaseMilitary" => {
                let per = op
                    .get("per")
                    .and_then(Value::as_f64)
                    .ok_or(EngineError::Invariant("repairPerBaseMilitary: no step"))?;
                self.repair_per_base_military(actor, source_id, amount()?, per, targets)
            }
            "becomePsiCorps" => self.resolve_become_psi_corps(actor),
            "chrysalis" => self.apply_chrysalis(actor, source_id),
            "conditionAction" => {
                let kind = op.get("kind").and_then(Value::as_str)
                    .ok_or(EngineError::Invariant("conditionAction: a kind"))?;
                self.apply_condition_action(actor, source_id, kind, targets)
            }
            "fullyHealCharacter" => {
                let id = targets.first().ok_or(EngineError::Invariant("full healing target"))?;
                let target = self.instance(id)?;
                if !self.in_play(target) || self.def(target)?.primary_type != CardType::Character {
                    return Err(EngineError::Rejected("Choose a character in play.".to_owned()));
                }
                for kind in ["normal","severe"] {
                    let heal = literal(json!({
                        "op":"removeDamage","kind":kind,"amount":js::MAX_SAFE_INTEGER,
                    }))?;
                    self.apply_ops(actor,source_id,&[heal],std::slice::from_ref(id))?;
                }
                if super::zones::js_truthy(op.get("recordUnneutralize")) {
                    return self.set_direct_neutralization(actor, source_id, id, false);
                }
                let target = self.instance_mut(id)?;
                target.neutralized = false;
                if target.medical_treatment.is_some() {
                    self.check_neutralization(id)?;
                }
                Ok(())
            }
            "removeDamage" => self.remove_effect_damage(op, targets, amount()?),
            "recoveryEvent" if op.get("kind").and_then(Value::as_str) == Some("heroic") => {
                self.apply_heroic_aid(actor, source_id)
            }
            "recoveryEvent" if op.get("kind").and_then(Value::as_str) == Some("not-dead") => {
                self.apply_not_dead_yet_ready(actor, source_id)
            }
            "recoveryEvent" if op.get("kind").and_then(Value::as_str) == Some("triple") => {
                self.apply_triple_cross(actor, source_id)
            }
            "recoveryEvent" if op.get("kind").and_then(Value::as_str) == Some("position") => {
                self.apply_offer_a_position(actor, source_id)
            }
            "recoveryEvent" if op.get("kind").and_then(Value::as_str) == Some("ideals") => {
                self.apply_return_to_ideals(actor, source_id)
            }
            "conflictModifier" => {
                let modifier = match op.get("kind").and_then(Value::as_str) {
                    Some("strange") => ConflictModifierKind::Strange,
                    Some("accommodations") => ConflictModifierKind::Accommodations,
                    Some("right") => ConflictModifierKind::Right,
                    Some("momentum") => ConflictModifierKind::Momentum,
                    Some("demons") => ConflictModifierKind::Demons,
                    Some("duel") => ConflictModifierKind::Duel,
                    Some("change") => ConflictModifierKind::Change,
                    Some("allow") => ConflictModifierKind::Allow,
                    Some("cost") => ConflictModifierKind::Cost,
                    _ => return Err(EngineError::Invariant("a conflict modifier of an unknown kind")),
                };
                let target = targets.first().map_or("", String::as_str);
                self.add_native_conflict_modifier(actor, source_id, target, modifier)
            }
            "retrieveTopNamedDiscard" => self.retrieve_top_named(actor, source_id, op),
            "responseCard" => self.apply_response_card(actor, source_id, op, targets),
            "reduceAllFromSelectedPsi" => {
                self.apply_reduce_all_from_selected_psi(actor, source_id, targets)
            }
            "gestalt" => self.apply_gestalt(actor, source_id, targets),
            "moveEnhancement" => self.prompt_move_enhancement(actor, source_id, targets),
            "searchDeck" => {
                let count = op
                    .get("count")
                    .and_then(Value::as_u64)
                    .and_then(|count| usize::try_from(count).ok())
                    .ok_or(EngineError::Invariant("applyOps: a search count"))?;
                self.open_search(actor, count, source_id)
            }
            "scheduleEconomy" => self.apply_schedule_economy(actor, source_id, op, targets),
            "supplyWithoutParticipation" | "halfNextFleetSupport" => {
                self.apply_supply_without_participation(actor, source_id, targets, kind == "halfNextFleetSupport")
            }
            "grantAbilityAction" => self.apply_grant_ability_action(actor, source_id, op, targets),
            "racialEvent" => self.apply_racial_event(actor, source_id, op, targets),
            "grantAttackDamageResist" => self.apply_attack_damage_resist(op, targets),
            "unexpectedActivity" => self.apply_unexpected_activity(actor, source_id, targets),
            "feint" => self.apply_feint(actor, source_id),
            "hiddenAgent" => self.apply_hidden_agent(actor, source_id),
            "returnToPlayFromDiscard" => self.return_to_play_from_discard(),
            "remainingTactics" => self.apply_remaining_tactics(actor, source_id, op, targets),
            "conflictInfluenceChoice" => self.prompt_conflict_influence_choice(actor, source_id),
            "discardControlledCharacterOnFailure" => {
                self.prompt_character_penalty(actor, source_id, op)
            }
            "eventStateTreatment" => {
                self.apply_state_treatment(actor, source_id, op, targets)
            }
            "doomedExpedition" => self.apply_doomed_expedition(actor, source_id, targets),
            "selectiveConflictBenefit" => {
                self.apply_selective_conflict_benefit(actor, source_id, op)
            }
            "blankText" => self.apply_blank_text(targets),
            "removeNamedFromPlay" => self.apply_remove_named(op),
            "protectionExchange" => self.apply_protection_exchange(source_id, op, targets),
            "entryPromotionEvent" => self.entry_promotion_execute_event(actor, source_id),
            "roundEvent" => self.round_confusion(actor, source_id, op.get("amount").and_then(Value::as_f64).unwrap_or(0.0)),
            "pushedWar" => self.apply_pushed_war(actor, source_id, targets),
            "grantChaos" => self.apply_grant_chaos(source_id, op, targets),
            "resolutionDouble" => self.apply_resolution_double(targets),
            "raceDrink" => self.apply_race_drink(actor, source_id, op, targets),
            "ongoingCard" => self.apply_ongoing_card(actor, source_id, op, targets),
            "continuityCard" => self.apply_continuity_card(actor, source_id, op, targets),
            "reverseLastTensionChange" => self.reverse_last_tension_change(actor),
            "reverseLastUnrestChange" => {
                let race = op.get("race").and_then(Value::as_str);
                self.reverse_last_unrest_change(actor, source_id, race)
            }
            "grantParticipantHalfDamage" => {
                self.grant_participant_half_damage(actor, source_id, targets)
            }
            "cancelConflict" => self.cancel_effect_conflict(targets),
            "discardHalfTargetHand" => self.discard_half_target_hand(actor, source_id, targets),
            "readyWithdrawHost" => self.ready_withdraw_host(actor, source_id, targets),
            "grantSpecialAttack" => self.grant_special_attack(op, targets),
            "enhancementUltimatum" => self.begin_enhancement_ultimatum(actor, source_id, targets),
            "findFocusAgenda" => self.open_find_focus(actor, source_id),
            "cancelWarOrCardConflict" => self.begin_elder_cancel(actor, source_id),
            "controlConflict" if op.get("mode").and_then(Value::as_str) == Some("cancel") => {
                self.apply_conflict_control_cancel(actor, source_id, targets)
            }
            "controlConflict" if op.get("mode").and_then(Value::as_str) == Some("retarget") => {
                self.apply_pointing_fingers(actor, source_id, targets)
            }
            "controlConflict" if op.get("mode").and_then(Value::as_str) == Some("discard-empty") => {
                self.apply_mistake_discard(actor, source_id, targets)
            }
            "suppressTextUntilEot" => self.suppress_text(source_id, op, targets),
            "spotlightReplayAftermaths" => self.replay_crystal_aftermaths(actor, source_id),
            "stealInitiatorNonInfluenceBenefits" => self.steal_initiator_non_influence_benefits(actor),
            "orderedDistinctTraitSearch" => self.fifty_credits_ordered_search(actor, source_id, op),
            "reverseEventPlay" => {
                self.reverse_event_play(actor, targets.first().map(String::as_str), Some(source_id))
            }
            "conflictStrength" => self.add_conflict_strength(actor, source_id, op, targets),
            "playerIntervention" => {
                let kind = op
                    .get("kind")
                    .and_then(Value::as_str)
                    .ok_or(EngineError::Invariant("playerIntervention: no kind"))?;
                let target = targets
                    .first()
                    .ok_or(EngineError::Invariant("playerIntervention: no target"))?;
                self.begin_player_intervention(actor, source_id, kind, target)
            }
            "damageAttackingParticipantCharactersBeforeExchange" => {
                let amount = safe_integer(amount()?, "attack prelude amount")?;
                guard(amount != 1 || !self.behavior(self.instance(source_id)?)?
                    .is_some_and(|behavior| behavior.id == "enhancement.biased-reporting"),
                    "damageAttackingParticipantCharactersBeforeExchange: another effect")?;
                let card_action_id = self.ongoing_action_id(source_id)?;
                let conflict_id = targets.first().ok_or_else(|| {
                    EngineError::Rejected("Choose an active conflict.".to_owned())
                })?;
                let conflict = self.state.conflicts.iter_mut().find(|conflict| {
                    &conflict.id == conflict_id && conflict.status == ConflictStateStatus::Initiated
                }).ok_or_else(|| EngineError::Rejected("Choose an active conflict.".to_owned()))?;
                conflict.attack_prelude_grants.get_or_insert_default().push(
                    crate::model::ConflictStateAttackPreludeGrants {
                        amount, seat_id: actor.to_owned(), turn: self.state.turn, card_action_id,
                    },
                );
                Ok(())
            }
            "rotateTargetIfReady" => self.rotate_target_if_ready(actor, op, targets),
            // ts: Engine.applyApplicableOps, readyAction and monitoredDealContext
            "readyAction" => {
                let spec = op
                    .get("spec")
                    .cloned()
                    .ok_or(EngineError::Invariant("readyAction: no spec"))?;
                let target = targets
                    .first()
                    .ok_or(EngineError::Invariant("readyAction: no target"))?;
                self.begin_ready_action(actor, source_id, target, &literal(spec)?)
            }
            "monitoredDealContext" => self.begin_monitored_opening(
                actor,
                source_id,
                targets.first().map(String::as_str),
            ),
            "casualtyAftermath" => self.apply_casualty_aftermath(actor, source_id, op, targets),
            "aftermathResolution" => self.apply_aftermath_resolution(actor, op),
            "aftermathBenefit" => self.apply_aftermath_benefit(actor, source_id, op),
            "casualtyTreatment" => self.apply_casualty_treatment(actor, source_id, op, targets),
            "damageControlledFleetsAndLocations" => {
                let victim = self.target_seat(&borrowed(targets), actor);
                let free_trades: std::collections::HashSet<_> = self.state.relations.iter()
                    .filter(|relation| relation.kind == "free-trade"
                        && self.reader().diplomatic_state_active(relation) && relation.parties.contains(&victim))
                    .map(|relation| relation.treaty.as_ref().map_or(relation.id.as_str(), |treaty| treaty.id.as_str()))
                    .collect();
                let magnitude = |field: &str| op.get(field).and_then(Value::as_f64)
                    .ok_or(EngineError::Invariant("Punitive Sanctions is missing a damage term"));
                let damage_amount = magnitude("base")? + magnitude("perFreeTrade")? * free_trades.len() as f64;
                if damage_amount <= 0.0 { return Ok(()); }
                let mut cards = Vec::new();
                for card in controlled(&self.state.instances, &victim) {
                    if self.in_play(card) && !card.neutralized
                        && matches!(self.def(card)?.primary_type, CardType::Fleet | CardType::Location)
                    {
                        cards.push(card.id.clone());
                    }
                }
                let damage = literal(json!({"op":"dealDamage","amount":damage_amount,"attack":false}))?;
                for id in cards {
                    if self.effect_source_applies(self.instance(source_id)?, self.instance(&id)?, Some(actor), &[])? {
                        self.apply_ops(actor, source_id, std::slice::from_ref(&damage), std::slice::from_ref(&id))?;
                    }
                }
                Ok(())
            }
            "dealDamage" => self.deal_effect_damage(source_id, op, targets, amount()?),
            "scheduleFactionAllowances" => {
                let eligibility = op.get("eligibility").and_then(Value::as_str);
                let mut recipients = Vec::new();
                for seat in active_factions(&self.state) {
                    let eligible = match eligibility {
                        Some("vorlon") => self.faction_mark_total(seat, MarkName::Vorlon)? > 0.0,
                        Some("isa") => self.state.isa.exists && self.state.isa.members.contains(&seat.seat_id),
                        _ => return Err(EngineError::Unsupported("scheduleFactionAllowances: eligibility")),
                    };
                    if eligible {
                        recipients.push(seat.seat_id.clone());
                    }
                }
                let multiplier = if op.get("perRecipient").and_then(Value::as_bool) == Some(true) {
                    recipients.len() as f64
                } else {
                    1.0
                };
                let amount = amount()? * multiplier;
                let allowance = literal(json!({
                    "op": "scheduleTemporaryInfluence", "amount": amount,
                    "countsForInitiative": false,
                }))?;
                for recipient in recipients {
                    self.apply_ops(&recipient, source_id, std::slice::from_ref(&allowance), &[])?;
                }
                Ok(())
            }
            "scheduleTemporaryInfluence" => {
                self.schedule_temporary_influence(actor, op, amount()?)
            }
            "halveMutualTensionWithTarget" => {
                let target = self.target_seat(&borrowed(targets), actor);
                let from_race = faction(&self.state, actor)?.race.clone();
                let to_race = faction(&self.state, &target)?.race.clone();
                self.change_effect_tension(source_id, &from_race, &to_race, |before| (before / 2.0).floor())?;
                self.change_effect_tension(source_id, &to_race, &from_race, |before| (before / 2.0).floor())?;
                self.log("public", &format!("Tensions between {from_race} and {to_race} are halved."), None)
            }
            "adjustTensionFromTargetRace" => {
                let delta = amount()?;
                let from = faction(&self.state, &self.target_seat(&borrowed(targets), actor))?;
                let destination = targets.iter().find_map(|value| value.strip_prefix("race:"))
                    .filter(|race| !race.is_empty())
                    .ok_or_else(|| EngineError::Rejected("Choose a destination race.".to_owned()))?;
                let same_race = self.state.factions.iter()
                    .any(|seat| seat.faction_id == destination && seat.race == from.race);
                let key = super::sponsor_costs::tension_key(
                    if same_race { &from.faction_id } else { &from.race }, destination,
                );
                let before = self.state.tensions.get(&key).copied().unwrap_or(2) as f64;
                self.set_tension(&key, before + delta, None)?;
                let after = self.state.tensions.get(&key).copied().unwrap_or(2) as f64;
                self.record_tension_change(&key, after - before)
            }
            "adjustTensionBetweenFactions" => {
                let from_seat = self.target_seat(&[targets.first().map_or("", String::as_str)], actor);
                let to_raw = targets.get(1).map(String::as_str).filter(|raw| !raw.is_empty())
                    .ok_or_else(|| EngineError::Rejected("Choose a destination faction.".to_owned()))?;
                let to_seat = self.target_seat(&[to_raw], actor);
                let from = faction(&self.state, &from_seat)?;
                let to = faction(&self.state, &to_seat)?;
                let (from_id, to_id) = if from.race == to.race {
                    (from.faction_id.clone(), to.faction_id.clone())
                } else {
                    (self.political_race(from), self.political_race(to))
                };
                if from_id == to_id {
                    return Err(EngineError::Rejected("Choose two different factions.".to_owned()));
                }
                let key = super::sponsor_costs::tension_key(&from_id, &to_id);
                let before = self.state.tensions.get(&key).copied().unwrap_or(2) as f64;
                self.set_tension(&key, before + amount()?, None)?;
                let after = self.state.tensions.get(&key).copied().unwrap_or(2) as f64;
                self.record_tension_change(&key, after - before)
            }
            "adjustTension" => {
                let to = self.target_seat(&borrowed(targets), actor);
                let from_race = faction(&self.state, actor)?.race.clone();
                let to_race = faction(&self.state, &to)?.race.clone();
                let delta = amount()?;
                self.change_effect_tension(source_id, &from_race, &to_race, |before| before + delta)?;
                if op.get("mutual").and_then(Value::as_bool) == Some(true) {
                    self.change_effect_tension(source_id, &to_race, &from_race, |before| before + delta)?;
                }
                Ok(())
            }
            "discardOtherPlayersCardsWithTrait" => {
                let wanted = op.get("trait").and_then(Value::as_str).ok_or(EngineError::Invariant("discardOtherPlayersCardsWithTrait: no trait"))?.to_lowercase();
                let suppress = self
                    .behavior(self.instance(source_id)?)?
                    .is_some_and(|behavior| behavior.id == "conflict.suppress-the-media");
                self.with_discard_batch(|engine| {
                    for id in engine.instance_ids() {
                        let card = engine.instance(&id)?;
                        if card.controller_seat == actor
                            || !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda)
                            || suppress && engine.active_agenda(faction(&engine.state, &card.controller_seat)?)?
                                .is_some_and(|agenda| agenda.immune_suppress_media == Some(true))
                            || !engine.def(card)?.bold_traits.join(" ").to_lowercase().contains(&wanted)
                        {
                            continue;
                        }
                        engine.remove_instance(&id, ZoneName::Discard)?;
                        engine.instance_mut(&id)?.face_down = false;
                        let name = engine.def(engine.instance(&id)?)?.name.clone();
                        engine.log("public", &format!("{name} is discarded (Suppress the Media)."), None)?;
                    }
                    Ok(())
                })
            }
            "boostRaceCharacters" => {
                let race = op.get("race").and_then(Value::as_str).map(str::to_owned);
                let exclude = op.get("excludeTrait").and_then(Value::as_str).filter(|t| !t.is_empty()).map(str::to_owned);
                let abilities = op.get("abilities").and_then(Value::as_array).cloned().unwrap_or_default();
                let amount = amount()?;
                let ids = self.instance_ids();
                for id in ids {
                    let target = self.instance(&id)?;
                    if !self.in_play(target) {
                        continue;
                    }
                    let definition = self.def(target)?;
                    if definition.primary_type != CardType::Character || !self.loyal_to(target, race.as_deref())? {
                        continue;
                    }
                    if let Some(wanted) = exclude.as_deref()
                        && self.has_character_trait(Some(target), definition.as_ref(), wanted)?
                    {
                        continue;
                    }
                    for ability in &abilities {
                        let grant = literal(json!({
                            "op":"continuousAbility","ability":ability,"amount":JsNumber(amount),"until":"endOfTurn",
                        }))?;
                        self.apply_ops(actor, source_id, &[grant], std::slice::from_ref(&id))?;
                    }
                }
                Ok(())
            }
            "snapshotAbilityPenalty" => self.snapshot_shelah_penalty(actor, source_id, op, targets),
            "continuousAbility" => self.add_continuous_ability(source_id, op, targets),
            "printedAbility" => self.change_printed_ability(source_id, op, targets),
            "discardTarget" => self.discard_effect_target(targets),
            "callVote" => self.open_ordinary_council_vote(actor),
            "skipNextReady" => self.skip_next_ready(targets),
            "promoteTargetToInnerCircle" => {
                self.move_effect_character(actor, source_id, targets, true)
            }
            "demoteTargetToSupport" => {
                self.move_effect_character(actor, source_id, targets, false)
            }
            "gainShadowInfluence" | "gainVorlonInfluence" => {
                let amount = safe_integer(amount()?, "elder influence")?;
                self.gain_elder_influence(actor, amount, kind == "gainShadowInfluence")
            }
            "initiatorLoseInfluence" => self.initiator_loses_influence(amount()?, false),
            "initiatorLoseInfluenceIfSupportZero" => {
                self.initiator_loses_influence(amount()?, true)
            }
            "loseShadowInfluence" | "loseVorlonInfluence" => {
                let amount = safe_integer(amount()?, "elder influence")?;
                self.lose_elder_influence(actor, amount, kind == "loseShadowInfluence")
            }
            "restoreAppliedInfluence" => {
                let amount = safe_integer(amount()?, "restoreAppliedInfluence")?;
                let seat = self
                    .state
                    .factions
                    .iter_mut()
                    .find(|seat| seat.seat_id == actor)
                    .ok_or(EngineError::Invariant("a seat is missing"))?;
                seat.applied_influence -= amount.min(seat.applied_influence);
                Ok(())
            }
            "attachSelfAsFactionEnhancement" => {
                let source = self.instance(source_id)?;
                if self.behavior(source)?.is_some_and(|behavior| {
                    behavior.enhancement.as_ref().is_some_and(|effect| effect.cannot_become_faction_enhancement == Some(true))
                }) {
                    return Err(EngineError::Rejected("This enhancement cannot become a faction enhancement.".to_owned()));
                }
                let name = self.def(source)?.name.clone();
                self.instance_mut(source_id)?.enhanced_faction_seat = Some(actor.to_owned());
                self.move_zone(source_id, ZoneName::Support)?;
                let source = self.instance_mut(source_id)?;
                source.face_down = false;
                source.controller_seat = actor.to_owned();
                source.attached_to = None;
                self.log("public", &format!("{name} becomes a faction enhancement for {}.", self.name(actor)), None)
            }
            "shuffleHandIntoDeck" => {
                let seat = if who == Some("target") {
                    self.target_seat(&borrowed(targets), actor)
                } else {
                    actor.to_owned()
                };
                let hand = self.hand(&seat)?.into_iter().map(|card| card.id.clone()).collect::<Vec<_>>();
                let mut order = self.state.deck_order.get(&seat).cloned().unwrap_or_default();
                for id in hand {
                    self.move_zone(&id, ZoneName::Deck)?;
                    self.instance_mut(&id)?.face_down = true;
                    order.push(id);
                }
                let order = super::random::random_shuffle(&mut self.state, order, &format!("hand-into-deck:{seat}"))?;
                self.set_deck_order(&seat, order)?;
                let name = self.name(&seat);
                self.log("public", &format!("{name} shuffles their hand into their deck."), None)
            }
            "drawCards" => {
                let seat = if who == Some("target") {
                    self.target_seat(&borrowed(targets), actor)
                } else {
                    actor.to_owned()
                };
                if let Some(draws) = self.context.priority_draws.as_mut() {
                    draws.count(&seat, amount()?)?;
                    return Ok(());
                }
                self.draw_for_effect(&seat, source_id, amount()?)?;
                Ok(())
            }
            "rotateAmbassador" => {
                let ambassador = self.ambassador_card(faction(&self.state, actor)?)
                    .filter(|card| !card.rotated && !card.neutralized)
                    .map(|card| card.id.clone())
                    .ok_or_else(|| EngineError::Rejected("Your ambassador must be ready to rotate.".to_owned()))?;
                self.mark_rotated(&ambassador)
            }
            "joinIsa" => {
                if !self.state.isa.exists {
                    return Err(EngineError::Rejected("The ISA does not exist.".to_owned()));
                }
                if self.isa_membership_blocked(actor)? {
                    return Err(EngineError::Rejected(
                        "Expelled prevents this faction from rejoining the ISA.".to_owned(),
                    ));
                }
                if !self.state.isa.members.iter().any(|member| member == actor) {
                    self.state.isa.members.push(actor.to_owned());
                }
                let name = self.name(actor);
                self.log("public", &format!("{name} joins the ISA."), None)
            }
            "grantAbilityConversion" => self.grant_ability_conversion(source_id, op, targets),
            "participationPolicy" => self.add_participation_policy(actor, source_id, op, targets),
            "addMarksPerOutcomeMargin" => {
                let conflict_id = self.context.conflict_reward_context_id.as_deref()
                    .ok_or_else(|| EngineError::Rejected("Outcome marks need a resolving conflict.".to_owned()))?;
                let conflict = self.conflict(conflict_id)?;
                let margin = (conflict.support as f64 - conflict.opposition as f64).abs();
                let base = op.get("base").and_then(Value::as_f64)
                    .ok_or(EngineError::Invariant("an outcome-mark base is missing"))?;
                let divisor = op.get("per").and_then(Value::as_f64).filter(|value| *value > 0.0)
                    .ok_or(EngineError::Invariant("addMarksPerOutcomeMargin: invalid divisor"))?;
                let mark = op.get("mark").ok_or(EngineError::Invariant("an outcome mark is missing"))?;
                let amount = safe_integer(base + (margin / divisor).floor(), "outcome marks")?;
                let grant = literal(json!({ "op": "addMark", "mark": mark, "amount": amount }))?;
                self.apply_ops(actor, source_id, &[grant], targets)
            }
            "purgeOneOfEachRepeatedMark" => {
                let target = targets.first().and_then(|id| self.state.instances.get(id))
                    .ok_or_else(|| EngineError::Rejected("Choose an in-play character.".to_owned()))?;
                if !self.in_play(target) || self.def(target)?.primary_type != CardType::Character {
                    return Err(EngineError::Rejected("Choose an in-play character.".to_owned()));
                }
                let id = target.id.clone();
                let mut repeated = Vec::new();
                for mark in [MarkName::Destiny, MarkName::Doom, MarkName::Conspiracy, MarkName::Strife, MarkName::Shadow, MarkName::Vorlon] {
                    if self.mark_total(target, mark)? >= 2.0 && !self.purge_mark_blocked(mark)? {
                        repeated.push(mark);
                    }
                }
                for mark in repeated {
                    let purge = literal(json!({ "op": "purgeMark", "mark": mark, "amount": 1 }))?;
                    self.apply_ops(actor, source_id, &[purge], std::slice::from_ref(&id))?;
                }
                Ok(())
            }
            "repeatAmbassadorShadowVorlonMarks" => {
                let mut grants = Vec::new();
                for seat in active_factions(&self.state) {
                    let Some(host) = self.ambassador_card(seat) else {
                        continue;
                    };
                    for mark in [MarkName::Shadow, MarkName::Vorlon] {
                        if self.mark_total(host, mark)? > 0.0 {
                            grants.push((host.controller_seat.clone(), host.id.clone(), mark));
                        }
                    }
                }
                for (controller, host, mark) in grants {
                    let grant = literal(json!({ "op": "addMark", "mark": mark, "amount": 1 }))?;
                    self.apply_ops(&controller, source_id, &[grant], &[host])?;
                }
                Ok(())
            }
            "discardAllSoulHunters" => {
                for id in self.instance_ids() {
                        let card = self.instance(&id)?;
                        if self.in_play(card)
                            && self.def(card)?.primary_type == CardType::Character
                            && self.behavior(card)?.is_some_and(|behavior| {
                                behavior.character.as_ref().is_some_and(|character| character.soul_hunter == Some(true))
                            })
                            && !self.state.factions.iter().any(|seat| seat.ambassador_instance_id.as_deref() == Some(id.as_str()))
                        {
                            self.remove_instance(&id, ZoneName::Discard)?;
                        }
                    }
                Ok(())
            }
            "atLeastOutcomeMargin" => {
                let id = self.context.conflict_reward_context_id.as_deref()
                    .ok_or_else(|| EngineError::Rejected("An outcome is required.".to_owned()))?;
                let conflict = self.conflict(id)?;
                let margin = conflict.support as f64 - conflict.opposition as f64;
                let minimum = op.get("minimum").and_then(Value::as_f64)
                    .ok_or(EngineError::Invariant("an outcome threshold is missing"))?;
                if margin >= minimum {
                    let nested = literal::<Vec<EffectOp>>(op.get("ops").cloned()
                        .ok_or(EngineError::Invariant("threshold outcome effects are missing"))?)?;
                    self.apply_ops(actor, source_id, &nested, targets)?;
                }
                Ok(())
            }
            "reduceAllAbilities" => {
                let target = targets.first().and_then(|id| self.state.instances.get(id))
                    .ok_or_else(|| EngineError::Rejected("Choose a character.".to_owned()))?;
                let target_id = target.id.clone();
                let until = op.get("until").ok_or(EngineError::Invariant("an ability loss duration is missing"))?;
                let factor = match op.get("perTargetFactionMark") {
                    Some(mark) => self.faction_mark_total(faction(&self.state, &target.controller_seat)?, literal(mark.clone())?)?,
                    None => 1.0,
                };
                let delta = safe_integer(-amount()?.abs() * factor, "ability reduction")?;
                for ability in super::participation::ABILITIES {
                    let reduction = literal(json!({
                        "op": "continuousAbility", "ability": ability, "amount": delta, "until": until,
                        "createsPsi": ability == AbilityName::Psi,
                    }))?;
                    self.apply_ops(actor, source_id, &[reduction], std::slice::from_ref(&target_id))?;
                }
                self.check_neutralization(&target_id)
            }
            "wifeDestinyBoost" => {
                let Some(host) = targets.first().and_then(|id| self.state.instances.get(id)) else {
                    return Ok(());
                };
                let definition = self.def(host)?;
                let id = host.id.clone();
                let mut abilities = Vec::new();
                for ability in super::participation::ABILITIES {
                    if self.reader().current_ability(host, &definition, ability)? > 0.0 {
                        abilities.push(ability);
                    }
                }
                let mut destiny = 0.0;
                for card in self.state.instances.values().filter(|card| self.in_play(card)) {
                    let definition = self.def(card)?;
                    if definition.primary_type == CardType::Character && (
                        definition.personality_key.as_deref() == Some("londo-mollari")
                        || matches!(definition.name.as_str(), "Londo Mollari" | "Lord Mollari"
                            | "Prime Minister Mollari" | "Emperor Mollari" | "Emperor Mollari II")
                    ) {
                        destiny += self.mark_total(card, MarkName::Destiny)?;
                    }
                }
                let amount = safe_integer(destiny, "Londo-family Destiny")?;
                for ability in abilities {
                    let grant = literal(json!({
                        "op": "continuousAbility", "ability": ability, "amount": amount,
                        "until": "endOfTurn", "requiresExistingPsi": ability == AbilityName::Psi,
                    }))?;
                    self.apply_ops(actor, source_id, &[grant], std::slice::from_ref(&id))?;
                }
                Ok(())
            }
            "convertMark" => {
                let mark = |key: &str| -> EngineResult<MarkName> {
                    literal(op.get(key).cloned().ok_or(EngineError::Invariant("a mark conversion without its marks"))?)
                };
                let (from, to) = (mark("from")?, mark("to")?);
                let target = targets.first().and_then(|id| self.state.instances.get(id))
                    .ok_or(EngineError::Invariant("a mark conversion recipient is missing"))?;
                let id = target.id.clone();
                let amount = safe_integer(amount()?.min(self.mark_total(target, from)?), "converted mark")?;
                if amount > 0
                    && (!self.mark_gain_allowed(target, to)?
                        || !self.mark_compatible(faction(&self.state, &target.controller_seat)?, to)?)
                {
                    return Err(EngineError::Rejected("That converted mark is not compatible.".to_owned()));
                }
                let purge = literal(json!({ "op": "purgeMark", "mark": from, "amount": amount, "exactQuantity": true }))?;
                let grant = literal(json!({ "op": "addMark", "mark": to, "amount": amount, "suppressFirstNewBonus": true }))?;
                self.apply_ops(actor, source_id, &[purge], std::slice::from_ref(&id))?;
                self.apply_ops(actor, source_id, &[grant], &[id])
            }
            "grantAlternateOpposition" => {
                let ability: AbilityName = op.get("ability").cloned().map(serde_json::from_value).transpose()
                    .map_err(|error| EngineError::Unrepresentable(format!("grantAlternateOpposition: {error}")))?
                    .ok_or(EngineError::Invariant("grantAlternateOpposition: an ability"))?;
                let half = super::zones::js_truthy(op.get("half"));
                let conflict = targets.first().and_then(|id| self.state.conflicts.iter().find(|conflict| &conflict.id == id))
                    .or_else(|| self.state.conflicts.iter().find(|conflict| conflict.status == ConflictStateStatus::Initiated))
                    .ok_or_else(|| EngineError::Rejected("Choose a conflict.".to_owned()))?;
                let id = conflict.id.clone();
                if let Some(action_id) = self.ongoing_action_id(source_id)? {
                    let grant = literal(json!({
                        "actionId":action_id,"targetId":id,"generation":0,"turn":self.state.turn,
                        "kind":"oppositionAbility","ability":ability,
                    }))?;
                    self.state.action_grants.get_or_insert_default().push(grant);
                    return Ok(());
                }
                let prior = self.state.operations.iter().find(|entry| {
                    entry.kind == crate::model::OperationKind::OppositionPermission
                        && entry.target_conflict_id.as_deref() == Some(id.as_str())
                        && entry.ability == Some(ability) && !entry.reversed
                });
                let opposition = prior.and_then(|entry| entry.opposition_baseline)
                    .unwrap_or_else(|| conflict.alternate_opposition_abilities.as_ref().is_some_and(|abilities| abilities.contains(&ability)));
                let half_baseline = prior.and_then(|entry| entry.half_opposition_baseline)
                    .unwrap_or_else(|| conflict.half_alternate_opposition_abilities.as_ref().is_some_and(|abilities| abilities.contains(&ability)));
                self.conflict_mut(&id)?.alternate_opposition_abilities.get_or_insert_default();
                self.record_benefit(json!({
                    "kind": "oppositionPermission", "seatId": actor, "amount": 1,
                    "ability": ability, "targetConflictId": id, "halfOppositionGrant": half,
                    "oppositionBaseline": opposition, "halfOppositionBaseline": half_baseline,
                }))?;
                let conflict = self.conflict_mut(&id)?;
                let mut lists = vec![&mut conflict.alternate_opposition_abilities];
                if half {
                    lists.push(&mut conflict.half_alternate_opposition_abilities);
                }
                for abilities in lists {
                    let abilities = abilities.get_or_insert_default();
                    if !abilities.contains(&ability) {
                        abilities.push(ability);
                    }
                }
                Ok(())
            }
            // ts: Engine.applyOps, the reorderConflicts op
            "reorderConflicts" => {
                let order = self.instance(source_id)?.event_conflict_order.clone().unwrap_or_default();
                self.validate_conflict_order(&order)?;
                let id = format!("conflict-order-{}", self.state.next_serial);
                self.state.next_serial += 1;
                let turn = self.state.turn;
                self.state.conflict_order_effects.get_or_insert_with(Vec::new).push(
                    crate::model::ConflictOrderEffect { id: id.clone(), turn, conflict_ids: order },
                );
                self.record_benefit(json!({"kind": "conflictOrder", "seatId": actor, "amount": 1, "ruleEffectId": id}))?;
                self.instance_mut(source_id)?.event_conflict_order = None;
                Ok(())
            }
            "spreadUnrestFromShadowInfluence" => {
                let amount = safe_integer((self.play_shadow_influence(actor, self.instance(source_id)?)? / 10.0 + 0.5).floor(), "spread unrest")?;
                let mut recipients = Vec::new();
                for seat in active_factions(&self.state) {
                    if self.faction_mark_total(seat, MarkName::Shadow)? == 0.0
                        && self.faction_mark_total(seat, MarkName::Vorlon)? == 0.0
                    {
                        recipients.push(seat.seat_id.clone());
                    }
                }
                for recipient in recipients {
                    let start = self.state.change_log.len();
                    let adjustment = literal(json!({ "op": "adjustUnrest", "who": "target", "amount": amount }))?;
                    self.apply_ops(actor, source_id, &[adjustment], &[format!("seat:{recipient}")])?;
                    let entries: Vec<_> = self.state.change_log.iter().skip(start)
                        .map(|change| (change.id.clone(), change.amount)).collect();
                    for (id, amount) in entries {
                        self.record_benefit(json!({
                            "kind": "directedChange", "seatId": actor, "amount": amount, "ruleEffectId": id,
                        }))?;
                    }
                }
                Ok(())
            }
            "contextualAttackMark" => {
                let attacking = op.get("attacking").cloned().unwrap_or(Value::Null);
                self.apply_contextual_attack_mark(source_id, &attacking, targets)
            }
            "conflictParticipationMark" => {
                let mark: MarkName = literal(op.get("mark").cloned()
                    .ok_or(EngineError::Invariant("conflictParticipationMark: a mark"))?)?;
                let conflict_id = targets.first().filter(|id| {
                    self.state.conflicts.iter().any(|conflict| &conflict.id == *id
                        && conflict.status == ConflictStateStatus::Initiated)
                }).ok_or_else(|| EngineError::Rejected("Choose a current conflict.".to_owned()))?;
                let amount = safe_integer(amount()?, "conflict participation marks")?;
                if amount <= 0 {
                    return Err(EngineError::Rejected("A mark grant requires a positive integer amount.".to_owned()));
                }
                let mut recipients = Vec::new();
                for card in self.state.instances.values() {
                    if self.in_play(card) && self.def(card)?.primary_type == CardType::Character
                        && self.mark_gain_allowed(card, mark)?
                    {
                        recipients.push((card.id.clone(), card.entry_generation));
                    }
                }
                let id = format!("conflict-mark-{}", self.state.next_serial);
                self.state.next_serial += 1;
                self.conflict_mut(conflict_id)?.participation_mark_grants.get_or_insert_default()
                    .push(literal(json!({ "id": id, "mark": mark, "amount": amount }))?);
                for (host, generation) in recipients {
                    let grant = literal(json!({
                        "id": id, "mark": mark, "amount": amount, "purged": 0, "gainPending": true,
                        "recipientGeneration": generation, "participatingIn": conflict_id,
                    }))?;
                    let entries = self.instance_mut(&host)?.contextual_mark_grants.get_or_insert_default();
                    let index = entries.len();
                    entries.push(grant);
                    self.observe_contextual_mark_gain(&host, index)?;
                }
                self.record_benefit(json!({
                    "kind": "conflictParticipationMark", "seatId": actor, "amount": amount, "mark": mark,
                    "targetConflictId": conflict_id, "combatRestrictionId": id,
                }))
            }
            "rotateOwnMarkedCharacters" => {
                let mark: MarkName = literal(op.get("mark").cloned()
                    .ok_or(EngineError::Invariant("a rotation mark is missing"))?)?;
                let mut recipients = Vec::new();
                for card in controlled(&self.state.instances, actor) {
                    if self.in_play(card) && self.def(card)?.primary_type == CardType::Character
                        && self.mark_total(card, mark)? >= 1.0
                        && !card.rotated && !card.neutralized && card.neutralized_at_turn != Some(self.state.turn)
                    {
                        recipients.push(card.id.clone());
                    }
                }
                for id in recipients {
                    self.rotate_location_for_effect(&id, actor)?;
                    let card = self.instance(&id)?;
                    self.record_benefit(json!({
                        "kind": "forcedRotation", "seatId": card.controller_seat, "amount": 1,
                        "targetInstanceId": id, "targetEntryGeneration": card.entry_generation,
                        "effectSequence": card.rotation_sequence, "effectTurn": self.state.turn,
                    }))?;
                }
                Ok(())
            }
            "purgeEachFactionMarkHalfActor" => {
                let mark: MarkName = literal(op.get("mark").cloned()
                    .ok_or(EngineError::Invariant("a faction purge mark is missing"))?)?;
                let total = self.faction_mark_total(faction(&self.state, actor)?, mark)?;
                let amount = safe_integer((total / 2.0).ceil(), "half faction marks")?;
                if amount > 0 {
                    let recipients: Vec<_> = active_factions(&self.state)
                        .map(|seat| format!("seat:{}", seat.seat_id)).collect();
                    let purge = literal(json!({
                        "op": "purgeFactionMark", "mark": mark, "amount": amount,
                        "who": "target", "upTo": true,
                    }))?;
                    for recipient in recipients {
                        self.apply_ops(actor, source_id, std::slice::from_ref(&purge), &[recipient])?;
                    }
                }
                Ok(())
            }
            "boostCharactersPerDestiny" => {
                let mut recipients = Vec::new();
                for host in self.state.instances.values() {
                    if !self.in_play(host) {
                        continue;
                    }
                    let definition = self.def(host)?;
                    if definition.primary_type == CardType::Character {
                        let marks = self.mark_total(host, MarkName::Destiny)?;
                        if marks > 0.0 {
                            recipients.push((host.id.clone(), if marks == 1.0 { 3 } else { 5 },
                                definition.printed_abilities.get(AbilityName::Military).is_some()));
                        }
                    }
                }
                for (id, amount, military) in recipients {
                    for ability in [AbilityName::Diplomacy, AbilityName::Intrigue, AbilityName::Leadership, AbilityName::Psi, AbilityName::Military] {
                        if ability == AbilityName::Military && !military {
                            continue;
                        }
                        let grant = literal(json!({
                            "op": "continuousAbility", "ability": ability, "amount": amount,
                            "until": "endOfTurn", "requiresExistingPsi": ability == AbilityName::Psi,
                        }))?;
                        self.apply_ops(actor, source_id, &[grant], std::slice::from_ref(&id))?;
                    }
                }
                Ok(())
            }
            "halveTargetAbilities" => {
                let card = targets.first().and_then(|id| self.state.instances.get(id))
                    .ok_or_else(|| EngineError::Rejected("Choose an ambassador.".to_owned()))?;
                let id = card.id.clone();
                let definition = self.def(card)?;
                let mut reductions = Vec::new();
                for ability in super::participation::ABILITIES {
                    let value = self.reader().current_ability(card, &definition, ability)?;
                    reductions.push((ability, safe_integer(-(value / 2.0).floor(), "halved ability")?));
                }
                for (ability, amount) in reductions {
                    let change = literal(json!({
                        "op": "continuousAbility", "ability": ability, "amount": amount,
                        "until": "endOfTurn", "createsPsi": ability == AbilityName::Psi,
                    }))?;
                    self.apply_ops(actor, source_id, &[change], std::slice::from_ref(&id))?;
                }
                self.check_neutralization(&id)
            }
            "damageCharactersWithTrait" => {
                let trait_name = op.get("trait").and_then(Value::as_str)
                    .ok_or(EngineError::Invariant("a damage trait is missing"))?.to_lowercase();
                let amount = amount()?;
                let mut recipients = Vec::new();
                for card in self.state.instances.values() {
                    if self.in_play(card) && self.def(card)?.primary_type == CardType::Character
                        && self.effective_bold_traits(card)?.iter().any(|text| text.to_lowercase().contains(&trait_name))
                        && !card.suppressed_bold_traits.iter().any(|text| text.to_lowercase().contains(&trait_name))
                    {
                        recipients.push(card.id.clone());
                    }
                }
                for id in &recipients {
                    let card = self.instance(id)?;
                    if card.neutralized {
                        continue;
                    }
                    let before = card.normal_damage;
                    if self.effect_application_allows(id)?
                        && self.effect_source_applies(self.instance(source_id)?, card, None, &[])?
                    {
                        self.add_damage_from(Some(source_id), id, amount)?;
                    }
                    let card = self.instance(id)?;
                    self.record_benefit(json!({
                        "kind": "damage", "seatId": card.controller_seat,
                        "amount": card.normal_damage - before,
                        "targetInstanceId": id, "targetEntryGeneration": card.entry_generation,
                    }))?;
                }
                for id in recipients {
                    self.check_neutralization(&id)?;
                }
                Ok(())
            }
            "neutralizeParticipantFleetsMaxMilitary" => {
                let conflict = self.current_resolving()?
                    .ok_or_else(|| EngineError::Rejected("No resolving conflict.".to_owned()))?;
                let max = op.get("maxMilitary").and_then(Value::as_f64)
                    .ok_or(EngineError::Invariant("a fleet Military cap is missing"))?;
                let mut seen: Vec<String> = Vec::new();
                for entry in &conflict.commitments {
                    if matches!(entry.role, CommitmentRole::Support | CommitmentRole::Oppose | CommitmentRole::Attack)
                        && !seen.contains(&entry.instance_id)
                    {
                        seen.push(entry.instance_id.clone());
                    }
                }
                for id in seen {
                    let Some(fleet) = self.state.instances.get(&id) else { continue; };
                    let definition = self.def(fleet)?;
                    if definition.primary_type == CardType::Fleet
                        && self.reader().current_ability(fleet, &definition, AbilityName::Military)? <= max
                    {
                        self.mark_neutralized(&id)?;
                        let turn = self.state.turn;
                        self.instance_mut(&id)?.neutralized_at_turn = Some(turn);
                        self.neutralize_fleet_leaders(&id)?;
                    }
                }
                Ok(())
            }
            "filteredDeckSearch" => self.open_filtered_search(actor, source_id, op),
            "forceApplyInfluence" => {
                let recipient = self.target_seat(&borrowed(targets), actor);
                let event_payment = self.context.event_payment_source.take();
                let character_payment = self.context.character_payment_context.take();
                let result = (|| {
                    let seat = faction(&self.state, &recipient)?;
                    let requested = match op.get("basis").and_then(Value::as_str) {
                        Some("fixed") => op.get("amount").and_then(Value::as_f64).ok_or(EngineError::Invariant("a forced amount is missing"))?,
                        Some("twiceUnrest") => 2.0 * seat.unrest as f64,
                        // TypeScript's last branch: handThirds or any other basis.
                        _ => (self.hand(&recipient)?.iter().filter(|card| card.id != source_id).count() as f64 / 3.0).floor(),
                    };
                    let amount = self.payment_spendable(seat)?.max(0.0).min(requested);
                    let (ordinary, temporary) = (seat.applied_influence, seat.temporary_influence);
                    if let Some(error) = self.pay_influence(&recipient, amount)? {
                        return Err(EngineError::Rejected(error));
                    }
                    let seat = faction(&self.state, &recipient)?;
                    self.record_benefit(json!({
                        "kind": "forcedApplication", "seatId": recipient,
                        "amount": safe_integer(amount, "forced application")?,
                        "ordinaryApplied": seat.applied_influence - ordinary,
                        "temporaryApplied": temporary - seat.temporary_influence, "effectTurn": self.state.turn,
                    }))
                })();
                self.context.event_payment_source = event_payment;
                self.context.character_payment_context = character_payment;
                result
            }
            "setCurrentAbility" => {
                let target = targets.first().and_then(|id| self.state.instances.get(id))
                    .ok_or(EngineError::Invariant("a current ability target is missing"))?;
                let id = target.id.clone();
                let ability = op.get("ability").and_then(Value::as_str).and_then(ability_named)
                    .ok_or(EngineError::Invariant("a current ability is missing"))?;
                let value = op.get("value").and_then(Value::as_f64)
                    .ok_or(EngineError::Invariant("a current ability value is missing"))?;
                  self.apply_current_ability_value(actor, source_id, &id, ability, value, false)
            }
            "discardConflictCard" => {
                let conflict_id = targets.first()
                    .ok_or_else(|| EngineError::Rejected("Choose a conflict.".to_owned()))?;
                let conflict = self.conflict(conflict_id)?;
                let card = conflict.card_instance_id.as_deref().and_then(|id| self.state.instances.get(id))
                    .ok_or_else(|| EngineError::Rejected("Choose a conflict with a card.".to_owned()))?;
                let id = card.id.clone();
                self.record_benefit(json!({
                    "kind": "conflictDiscard", "seatId": actor, "amount": 1,
                    "targetInstanceId": id, "targetEntryGeneration": card.entry_generation,
                    "discardedConflict": { "id": conflict_id, "status": conflict.status,
                        "zone": card.zone, "faceDown": card.face_down },
                }))?;
                let conflict = self.conflict_mut(conflict_id)?;
                conflict.status = ConflictStateStatus::Canceled;
                conflict.won = None;
                self.move_zone(&id, ZoneName::Discard)?;
                self.instance_mut(&id)?.face_down = false;
                Ok(())
            }
            "grantChaosPerTargetMarks" => {
                let card = targets.first().and_then(|id| self.state.instances.get(id))
                    .ok_or(EngineError::Invariant("a Chaos recipient is missing"))?;
                let id = card.id.clone();
                let base = op.get("base").and_then(Value::as_f64)
                    .ok_or(EngineError::Invariant("a Chaos base is missing"))?;
                let mark: MarkName = literal(op.get("mark").cloned()
                    .ok_or(EngineError::Invariant("a Chaos mark is missing"))?)?;
                let amount = safe_integer(base + self.mark_total(card, mark)?, "target Chaos")?;
                let receipt = json!({
                    "kind": "chaos", "seatId": card.controller_seat, "amount": amount,
                    "targetInstanceId": id, "targetEntryGeneration": card.entry_generation,
                });
                self.instance_mut(&id)?.chaos += amount;
                self.record_benefit(receipt)
            }
            "addMark" => self.add_mark_op(actor, source_id, op, targets, amount()?),
            "addConstructionToken" => self.add_construction_token(source_id),
            "mercenaryBidBonus" => {
                let bonus = safe_integer(amount()?, "a mercenary bid bonus")?;
                let target = targets.first().and_then(|id| self.state.instances.get(id)).ok_or_else(|| {
                    EngineError::Rejected("Choose an in-play Mercenary.".to_owned())
                })?;
                if !self.in_play(target) || !self.effective_bold_traits(target)?.iter().any(|name| {
                    name.eq_ignore_ascii_case("Mercenary") || name.eq_ignore_ascii_case("Mercenary.")
                }) {
                    return Err(EngineError::Rejected("Choose an in-play Mercenary.".to_owned()));
                }
                let id = target.id.clone();
                let seat = self.faction_mut(actor)?;
                let bid = seat.mercenary_bids.get(&id).copied().unwrap_or(0).checked_add(bonus)
                    .ok_or_else(|| EngineError::Unrepresentable("mercenaryBidBonus: a bid outside native range".to_owned()))?;
                seat.mercenary_bids.insert(id, bid)?;
                Ok(())
            }
            "bankSponsorshipDiscount" => self.bank_sponsorship_discount(actor, op, amount()?),
            "grantCombatRestriction" => {
                self.grant_combat_restriction(actor, source_id, op, targets)
            }
            "medicalAssistance" => {
                let target = targets.first().and_then(|id| self.state.instances.get(id))
                    .filter(|target| target.zone == ZoneName::Support && target.neutralized)
                    .ok_or_else(|| EngineError::Rejected("Choose a neutralized supporting character.".to_owned()))?;
                if self.def(target)?.primary_type != CardType::Character {
                    return Err(EngineError::Rejected("Choose a neutralized supporting character.".to_owned()));
                }
                if !self.effect_source_applies(self.instance(source_id)?, target, Some(actor), &[])? {
                    return Ok(());
                }
                let id = target.id.clone();
                let generation = target.entry_generation;
                self.instance_mut(&id)?.medical_treatment = Some(Box::new(crate::model::CardInstanceMedicalTreatment {
                    generation, operation_id: None,
                }));
                self.move_zone(&id, ZoneName::InnerCircle)?;
                let target = self.instance(&id)?;
                self.record_benefit(json!({
                    "kind": "rowTransition", "seatId": target.controller_seat, "amount": 1,
                    "targetInstanceId": id, "targetEntryGeneration": generation,
                    "rowReceipt": {"before":"support","after":"innerCircle",
                        "revision":target.row_revision.unwrap_or(0),"controller":target.controller_seat},
                }))?;
                let operation_id = self.state.operations.last()
                    .filter(|op| op.kind == crate::model::OperationKind::RowTransition)
                    .map(|op| op.id.clone());
                self.instance_mut(&id)?.medical_treatment = Some(Box::new(crate::model::CardInstanceMedicalTreatment {
                    generation, operation_id,
                }));
                Ok(())
            }
            "becomeIsaGlobalAftermath" => self.become_isa_global_aftermath(source_id),
            "attachSelfAsEnhancementOnConflictTarget" => {
                let conflict = self.context.conflict_reward_context_id.as_deref()
                    .and_then(|id| self.state.conflicts.iter().find(|conflict| conflict.id == id))
                    .or(self.current_resolving()?)
                    .or_else(|| self.state.conflicts.iter().find(|conflict| conflict.status == ConflictStateStatus::Resolved))
                    .filter(|conflict| conflict.target_card_id.is_some())
                    .ok_or_else(|| EngineError::Rejected("That conflict has no card target.".to_owned()))?;
                let Some(host) = self.live_conflict_card_target(conflict) else { return Ok(()); };
                if !self.host_text_blanked(host)? && self.behavior(host)?.is_some_and(|behavior| {
                    behavior.fleet.as_ref().is_some_and(|fleet| fleet.cannot_be_enhanced == Some(true))
                        || behavior.character.as_ref().is_some_and(|card| card.cannot_be_enhanced == Some(true))
                }) {
                    return Ok(());
                }
                let host_name = self.def(host)?.name.clone();
                let host_id = host.id.clone();
                let host_type = serde_json::to_value(self.def(host)?.primary_type).map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
                let host_type = host_type.as_str().ok_or(EngineError::Invariant("a conversion target type"))?;
                let subtype = host_type.chars().take(1).flat_map(char::to_uppercase)
                    .chain(host_type.chars().skip(1)).collect();
                let name = self.def(self.instance(source_id)?)?.name.clone();
                self.move_zone(source_id, ZoneName::Support)?;
                let source = self.instance_mut(source_id)?;
                source.face_down = false;
                source.controller_seat = actor.to_owned();
                source.converted_card_type = Some(crate::model::EnhancementOrContingencyOrAftermath::Enhancement);
                source.converted_subtypes = Some(vec![subtype]);
                self.attach_with_mark_gain(source_id, &host_id)?;
                self.log("public", &format!("{name} becomes an enhancement on {host_name}."), None)
            }
            "convertConflict" => self.convert_conflict(actor, source_id, op),
            "recoveryService" if op.get("kind").and_then(Value::as_str) == Some("oblivion") => {
                self.begin_oblivion(actor, source_id)
            }
            "recoveryService" if op.get("kind").and_then(Value::as_str) == Some("retribution") => {
                self.apply_retribution(actor, source_id)
            }
            "recoveryService" if op.get("kind").and_then(Value::as_str) == Some("starfire") => {
                self.apply_starfire(actor, source_id)
            }
            "recoveryService" if op.get("kind").and_then(Value::as_str) == Some("reprisal") => {
                self.apply_reprisal(actor, source_id, targets)
            }
            "timeJumpWin" => self.time_jump_win(actor, source_id),
            "cosmicConflict" => {
                let kind = op.get("kind").and_then(Value::as_str).unwrap_or_default().to_owned();
                self.apply_cosmic_conflict(source_id, &kind)
            }
            "purgeMark" | "removeMark" => self.purge_mark(source_id, op, targets),
            "conflictPolicy" => self.install_timed_conflict_policy(actor, source_id, op, targets),
            "conflictEntryPolicy" => {
                match op.get("kind").and_then(Value::as_str) {
                    Some("gravity") => self.install_conflict_entry_policy(
                        actor, source_id, targets, crate::model::ConflictEntryPoliciesKind::Gravity,
                    ),
                    Some("intervention") => self.install_conflict_entry_policy(
                        actor, source_id, targets, crate::model::ConflictEntryPoliciesKind::Intervention,
                    ),
                    Some("retaliation") => self.install_conflict_entry_policy(
                        actor, source_id, targets, crate::model::ConflictEntryPoliciesKind::Retaliation,
                    ),
                    _ => {
                        let kind = serde_json::from_value(op.get("kind").cloned().unwrap_or(Value::Null))
                            .map_err(|error| EngineError::Unrepresentable(format!("conflictEntryPolicy: {error}")))?;
                        self.install_conflict_entry_policy(actor, source_id, targets, kind)
                    }
                }
            }
            "retrieveDiscardToHand" => {
                let picked = targets.first().and_then(|id| self.state.instances.get(id))
                    .filter(|card| card.zone == ZoneName::Discard && card.owner_seat == actor)
                    .ok_or_else(|| EngineError::Rejected("Choose a card in your discard pile.".to_owned()))?;
                let id = picked.id.clone();
                let card_name = self.def(picked)?.name.clone();
                self.log("public", &format!("{} reveals {card_name} from discard.", self.name(actor)), None)?;
                self.state.pending_discard_retrieval = Some(literal(json!({"cardId":id,"seatId":actor}))?);
                let serial = self.state.next_serial;
                self.state.next_serial += 1;
                self.state.operations.push(literal(json!({
                    "id":format!("op-{serial}"),"kind":"discardRetrieval","seatId":actor,"amount":1,
                    "reversible":true,"reversed":false,"targetInstanceId":id,"sourceInstanceId":source_id,
                }))?);
                Ok(())
            }
            "takeSupportingControl" => {
                let target = targets.first().and_then(|id| self.state.instances.get(id))
                    .ok_or_else(|| EngineError::Rejected("That card is no longer in play.".to_owned()))?;
                let (id, before, zone) = (target.id.clone(), target.controller_seat.clone(), target.zone);
                self.transfer_ordinary_character(&id, actor)?;
                self.move_zone(&id, ZoneName::Support)?;
                let target = self.instance(&id)?;
                self.record_benefit(json!({
                    "kind": "supportingControl", "seatId": actor, "amount": 1, "targetInstanceId": id,
                    "targetEntryGeneration": target.entry_generation,
                    "controlReceipt": {"before": before, "after": actor, "zone": zone,
                        "rowRevision": target.row_revision.unwrap_or(0)},
                }))
            }
            "turnRule" => self.add_turn_rule(actor, source_id, op, targets),
            "assemblyEvent" => {
                let kind = op.get("kind").and_then(Value::as_str).ok_or(EngineError::Invariant("an assembly kind is missing"))?;
                self.apply_assembly(actor, source_id, kind)
            }
            "entryEconomy" => self.apply_entry_economy(actor, source_id, op, targets),
            "schedulePowerBonus" => {
                let bonus = literal(json!({
                    "actor": actor, "turn": self.state.turn, "amount": safe_integer(amount()?, "a delayed power bonus")?,
                    "sourceId": source_id,
                }))?;
                self.state.delayed_power_bonuses.get_or_insert_default().push(bonus);
                Ok(())
            }
            "boostNonZeroAbilities" => self.boost_nonzero_abilities(actor, source_id, op, targets),
            "globalShadowPlayDiscount" => self.add_global_shadow_discount(source_id),
            "lowerRecentUnrest" => self.lower_recent_unrest(actor, source_id, targets),
            "grantTraitAttackResistance" => self.grant_trait_resistance(source_id, op),
            "recoverZathras" => self.recover_zathras(actor),
            "damagePerTargetDoomAndLostAftermath" => self.damage_per_doom_and_lost(actor, source_id, targets),
            "grantChaosPerRaceInfluence" => self.grant_chaos_per_race(source_id, op),
            "reduceConflictCharacterContribution" => self.reduce_character_contribution(source_id, amount()?, targets),
            "rotateTarget" => self.rotate_target_op(actor, targets),
            "rotateSpecies" => self.rotate_species(actor, targets),
            "sortieGrant" => self.sortie_grant(actor, source_id, targets),
            "ambassadorAttackDamage" => self.ambassador_attack_damage(actor, source_id, targets),
            "boostConflictParticipantCharacters" => self.boost_conflict_participants(actor, source_id, op, targets),
            "afterAttackParticipation" => self.after_attack_participation(actor, source_id, targets),
            "shuffleDeck" => {
                let seat = if who == Some("target") {
                    self.target_seat(&borrowed(targets), actor)
                } else {
                    actor.to_owned()
                };
                self.shuffle_owned_deck(&seat, "zathras-shuffle")
            }
            "zathrasEffect" => self.add_zathras_effect(actor, source_id, op, targets),
            "peaceTension" => self.apply_peace_tension(source_id),
            "grantAttackOutgoingBonus" => self.grant_outgoing_bonus(source_id, op, targets),
            "protectFleetLeader" => self.protect_fleet_leader(source_id, targets),
            "protectFactionParticipantsWhenAttacked" => self.protect_attacked_participants(actor, source_id, op, targets),
            "opposeConflictWithBabylon" => self.oppose_conflict_with_babylon(actor, source_id, targets),
            "transformerSearch" => self.transformer_search(actor, source_id),
            "growingDistrust" => self.add_growing_distrust(actor, source_id, targets),
            "drawCrusadeCards" => self.draw_crusade_cards(actor, amount()?),
            "reduceInfluencePerAttachedHostDestiny" => {
                self.reduce_influence_per_host_destiny(actor, source_id, op)
            }
            "modifyPendingAttack" => self.modify_pending_attack(actor, source_id, op),
            "scheduleDrawObligation" => {
                self.schedule_draw_obligation(actor, source_id, op, targets, amount()?)
            }
            "discardEnhancementReversibly" => {
                self.discard_enhancement_reversibly(actor, targets)
            }
            "generateConflict" => {
                let source = self.instance(source_id)?;
                let source_type = self.def(source)?.primary_type;
                let origin = if source_type == CardType::Conflict {
                    "card".to_owned()
                } else {
                    serde_json::to_value(source_type).map_err(|error| EngineError::Unrepresentable(error.to_string()))?
                        .as_str().ok_or(EngineError::Invariant("a generated conflict origin"))?.to_owned()
                };
                let cost = op.get("initiationCost").and_then(Value::as_f64).unwrap_or(0.0);
                if !cost.is_finite() || cost < 0.0 {
                    return Err(EngineError::Rejected(
                        "A generated conflict requires a defined nonnegative initiation cost.".to_owned(),
                    ));
                }
                let conflict_type = op.get("conflictType").cloned().ok_or(EngineError::Invariant("a generated conflict type"))?;
                let partial = json!({
                    "generatedSource":self.conflict_source(source)?,
                    "generatedByEvent":source_type == CardType::Event,
                    // The state keeps these as integers; the JSON value is passed on as written (default 0).
                    "initiationInfluenceCost":op.get("initiationCost").cloned().unwrap_or(json!(0)),"origin":origin,
                    "initiatingCardTraits":self.effective_bold_traits(source)?,
                    "initiatorSeat":actor,"type":conflict_type,"cardInstanceId":null,"faceDown":false,
                    "behaviorId":op.get("behaviorId").and_then(Value::as_str).unwrap_or("agenda.generate"),
                    "resolveFirst":op.get("resolveFirst").and_then(Value::as_bool).unwrap_or(false),
                    "rewardMargin":op.get("rewardMargin").cloned().unwrap_or(Value::Null),
                    "multiSide":op.get("multiSide").and_then(Value::as_bool).unwrap_or(false),
                    "war":false,"automaticOpposition":op.get("automaticOpposition").cloned().unwrap_or(json!(0)),
                    "status":"initiated",
                });
                let partial = partial.as_object().ok_or(EngineError::Invariant("a generated conflict description"))?;
                let mut generated = self.clone();
                if let Some(error) = generated.pay_influence(actor, cost)? {
                    return Err(EngineError::Rejected(error));
                }
                generated.add_effect_generated_conflict(partial)?;
                *self = generated;
                Ok(())
            }
            "promoteReversibly" => self.promote_reversibly(actor, targets),
            "factionEvent" => {
                let kind = literal(op.get("kind").cloned().unwrap_or(Value::Null))?;
                self.apply_faction_event(actor, source_id, kind, targets)
            }
            "gainInfluenceOtherFactionsOfTargetRace" => {
                let target = self.target_seat(&borrowed(targets), actor);
                let race = &faction(&self.state, &target)?.race;
                let recipients: Vec<_> = active_factions(&self.state)
                    .filter(|seat| seat.seat_id != target && &seat.race == race)
                    .map(|seat| seat.seat_id.clone())
                    .collect();
                let amount = amount()?;
                for recipient in recipients {
                    self.gain_from_source(source_id, &recipient, amount)?;
                }
                Ok(())
            }
            "emptyAllDiscardsToRemoved" => {
                for id in self.instance_ids() {
                    if self.instance(&id)?.zone == ZoneName::Discard {
                        self.remove_instance(&id, ZoneName::Removed)?;
                    }
                }
                self.log("public", "All discard piles are removed from the game.", None)
            }
            "grantDoomEqualToConspiracyOnTargetFactionCharacters" => {
                let recipient = self.target_seat(&borrowed(targets), actor);
                for id in self.instance_ids() {
                    let card = self.instance(&id)?;
                    if card.controller_seat != recipient
                        || !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                        || self.def(card)?.primary_type != CardType::Character
                    {
                        continue;
                    }
                    let conspiracy = self.mark_total(card, MarkName::Conspiracy)?;
                    if conspiracy > 0.0 && !self.faction_mark_gain_blocked(&recipient, MarkName::Doom)? {
                        let grant: EffectOp = literal(json!({ "op": "addMark", "mark": "doom", "amount": conspiracy }))?;
                        self.apply_ops(actor, source_id, &[grant], &[id])?;
                    }
                }
                self.log(
                    "public",
                    &format!("{}'s characters gain Doom equal to their Conspiracy Marks.", self.name(&recipient)),
                    None,
                )
            }
            "gainInfluence" => self.gain_from_source(source_id, actor, amount()?),
            "transferInfluenceFromTarget" => {
                let donor = self.target_seat(&borrowed(targets), actor);
                self.transfer_influence_from_target(actor, source_id, &donor, amount()?)
            }
            "transferInfluence" => {
                let recipient = match targets.first().filter(|id| !id.is_empty()) {
                    Some(id) => self.state.instances.get(id).map(|card| card.controller_seat.clone()),
                    None => self.turn_order().into_iter().find(|id| id != actor),
                }
                .ok_or_else(|| EngineError::Rejected("Choose a faction that can receive influence.".to_owned()))?;
                self.transfer_influence(actor, source_id, &recipient, amount()?)
            }
            "loseInfluencePerFactionDoomMarks" | "purgeAllFactionMarks" => {
                let recipient = if who == Some("actor") {
                    actor.to_owned()
                } else {
                    self.target_seat(&borrowed(targets), actor)
                };
                if kind == "loseInfluencePerFactionDoomMarks" {
                    let loss = self.faction_mark_total(faction(&self.state, &recipient)?, MarkName::Doom)?;
                    if loss > 0.0 {
                        self.lose_rating(&recipient, loss, 3.0)?;
                        self.log("public", &format!("{} loses {loss} influence (Doom marks).", self.name(&recipient)), None)?;
                    }
                } else {
                    let mark_value = op.get("mark").cloned().ok_or(EngineError::Invariant("purgeAllFactionMarks: a mark"))?;
                    let mark: MarkName = literal(mark_value.clone())?;
                    if self.purge_mark_blocked(mark)? {
                        let name = mark_value.as_str().unwrap_or_default();
                        return Err(EngineError::Rejected(format!("{name} marks cannot be purged while Ulkesh Kosh is in play.")));
                    }
                    for id in self.instance_ids() {
                        let card = self.instance(&id)?;
                        if card.controller_seat != recipient
                            || !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda)
                            || !matches!(self.def(card)?.primary_type, CardType::Character | CardType::Fleet | CardType::Location)
                        {
                            continue;
                        }
                        let amount = self.mark_total(card, mark)?;
                        let purge: EffectOp = literal(json!({
                            "op": "purgeMark", "mark": mark, "amount": amount, "upTo": true,
                        }))?;
                        self.apply_ops(actor, source_id, &[purge], &[id])?;
                    }
                }
                Ok(())
            }
            "loseInfluencePerFactionMarks" => {
                let recipient = if who == Some("actor") {
                    actor.to_owned()
                } else {
                    self.target_seat(&borrowed(targets), actor)
                };
                let names = op.get("marks").and_then(Value::as_array)
                    .ok_or(EngineError::Invariant("loseInfluencePerFactionMarks: missing marks"))?;
                let divisor = op.get("divisor").and_then(Value::as_f64)
                    .filter(|value| *value > 0.0 && value.is_finite())
                    .ok_or(EngineError::Invariant("loseInfluencePerFactionMarks: invalid divisor"))?;
                let mut total = 0.0;
                let mut labels = Vec::new();
                for name in names {
                    let mark: MarkName = literal(name.clone())?;
                    total += self.faction_mark_total(faction(&self.state, &recipient)?, mark)?;
                    if let Some(label) = name.as_str() {
                        labels.push(label);
                    }
                }
                let loss = (total / divisor).floor();
                if loss > 0.0 {
                    self.lose_rating(&recipient, loss, 3.0)?;
                    self.log(
                        "public",
                        &format!("{} loses {loss} influence ({}).", self.name(&recipient), labels.join("/")),
                        None,
                    )?;
                }
                Ok(())
            }
            "loseInfluence" => {
                let victim = if who == Some("actor") || targets.is_empty() {
                    actor.to_owned()
                } else {
                    self.target_seat(&borrowed(targets), actor)
                };
                let applied_before = faction(&self.state, &victim)?.applied_influence;
                let actual = self.lose_rating(&victim, amount()?, 3.0)?;
                if actual > 0 {
                    let applied = faction(&self.state, &victim)?.applied_influence;
                    self.record_benefit(json!({
                        "kind": "loseInfluence",
                        "seatId": victim,
                        "amount": actual,
                        "ordinaryApplied": applied_before - applied,
                    }))?;
                }
                Ok(())
            }
            "returnConflictToHand" => {
                let conflict = self
                    .current_resolving()?
                    .or_else(|| {
                        let context = self.context.conflict_reward_context_id.as_deref()?;
                        self.state.conflicts.iter().find(|row| row.id == context)
                    })
                    .or_else(|| {
                        self.state.conflicts.iter().find(|row| {
                            matches!(
                                row.status,
                                ConflictStateStatus::Resolved | ConflictStateStatus::Initiated
                            )
                        })
                    });
                let card_id = conflict
                    .and_then(|row| row.card_instance_id.as_deref())
                    .filter(|id| !id.is_empty())
                    .unwrap_or(source_id)
                    .to_owned();
                let card = self.state.instances.get(&card_id).ok_or_else(|| {
                    EngineError::Rejected("There is no conflict card to return.".to_owned())
                })?;
                let faction_targets: Vec<&str> = targets
                    .iter()
                    .filter_map(|target| target.strip_prefix("seat:"))
                    .collect();
                if self.effect_source_applies(
                    self.instance(source_id)?,
                    card,
                    Some(actor),
                    &faction_targets,
                )? {
                    self.move_zone(&card_id, ZoneName::Hand)?;
                }
                let card = self.instance_mut(&card_id)?;
                card.face_down = false;
                card.controller_seat = card.owner_seat.clone();
                card.attached_to = None;

                let card = self.instance(&card_id)?;
                let owner = self.name(&card.owner_seat);
                let name = &self.def(card)?.name;
                self.log("public", &format!("{name} returns to {owner}'s hand."), None)
            }
            "setBabylonInfluence" => {
                let proposed = amount()?;
                let next = if self.active_turn_rules(TurnRuleKind::ProtectBabylonLoss).is_empty() {
                    proposed
                } else {
                    js::max(self.state.babylon5_influence as f64, proposed)
                };
                self.state.babylon5_influence = safe_integer(next, "babylon5Influence")?;
                Ok(())
            }
            "gainBabylonInfluence" => {
                if self
                    .state
                    .babylon_destroyed_count
                    .is_some_and(|count| js::truthy_number(count.0))
                {
                    return Ok(());
                }
                let amount = amount()?;
                let protected = amount < 0.0
                    && !self
                        .active_turn_rules(TurnRuleKind::ProtectBabylonLoss)
                        .is_empty();
                let forbidden = amount > 0.0 && self.additional_conflict_income_forbidden()?;
                let requested = if protected || forbidden { 0.0 } else { amount };
                let before = self.state.babylon5_influence;
                self.state.babylon5_influence =
                    safe_integer(js::max(0.0, before as f64 + requested), "babylon5Influence")?;
                self.agenda_round_observe()?;
                let gained = self.state.babylon5_influence - before;
                self.record_benefit(json!({
                    "kind": "babylonInfluence",
                    "seatId": actor,
                    "amount": gained,
                }))
            }
            "loseBabylonInfluence" => {
                let actual = if self
                    .active_turn_rules(TurnRuleKind::ProtectBabylonLoss)
                    .is_empty()
                {
                    js::min(self.state.babylon5_influence as f64, amount()?)
                } else {
                    0.0
                };
                let actual = safe_integer(actual, "babylon5Influence")?;
                self.state.babylon5_influence -= actual;
                self.record_benefit(json!({
                    "kind": "babylonInfluence",
                    "seatId": actor,
                    "amount": -actual,
                }))
            }
            "adjustUnrestPerFactionMarks" => {
                let target = self.target_seat(&borrowed(targets), actor);
                let marks_id = if op.get("marksWho").and_then(Value::as_str) == Some("target") {
                    &target
                } else {
                    actor
                };
                let recipient = if op.get("who").and_then(Value::as_str).unwrap_or("target") == "target" {
                    &target
                } else {
                    actor
                };
                let mark = literal(op.get("mark").cloned().ok_or(EngineError::Invariant("unrest mark"))?)?;
                let divisor = op.get("divisor").and_then(Value::as_f64)
                    .filter(|value| *value > 0.0 && value.is_finite())
                    .ok_or(EngineError::Invariant("adjustUnrestPerFactionMarks: invalid divisor"))?;
                let total = self.faction_mark_total(faction(&self.state, marks_id)?, mark)?;
                let delta = (total / divisor).floor();
                if delta != 0.0 {
                    let before = faction(&self.state, recipient)?.unrest;
                    self.set_unrest(recipient, before as f64 + delta, source_id, actor)?;
                    let after = faction(&self.state, recipient)?.unrest;
                    self.record_unrest_change(recipient, after - before)?;
                }
                Ok(())
            }
            "adjustUnrest" => {
                let who = who.unwrap_or(if targets.is_empty() {
                    "actor"
                } else {
                    "target"
                });
                let target = if who == "target" {
                    self.target_seat(&borrowed(targets), actor)
                } else {
                    actor.to_owned()
                };
                let race = op
                    .get("race")
                    .and_then(Value::as_str)
                    .filter(|r| !r.is_empty());
                let recipients: Vec<String> = match race {
                    Some(race) => active_factions(&self.state)
                        .filter(|seat| seat.race == race)
                        .map(|seat| seat.seat_id.clone())
                        .collect(),
                    None => vec![faction(&self.state, &target)?.seat_id.clone()],
                };
                let amount = amount()?;
                let record = op.get("record").is_some_and(|r| r.as_bool() == Some(true));
                for seat in recipients {
                    let before = faction(&self.state, &seat)?.unrest;
                    self.set_unrest(&seat, before as f64 + amount, source_id, actor)?;
                    let after = faction(&self.state, &seat)?.unrest;
                    let start = self.state.change_log.len();
                    self.record_unrest_change(&seat, after - before)?;
                    if record {
                        let changes: Vec<(i64, String)> = self
                            .state
                            .change_log
                            .iter()
                            .skip(start)
                            .map(|change| (change.amount, change.id.clone()))
                            .collect();
                        for (changed, change_id) in changes {
                            self.record_benefit(json!({
                                "kind": "directedChange",
                                "seatId": actor,
                                "amount": changed,
                                "ruleEffectId": change_id,
                            }))?;
                        }
                    }
                }
                Ok(())
            }
            "politicalEvent" if matches!(op.get("kind").and_then(Value::as_str), Some("armistice" | "skip-ready")) => {
                let armistice = op.get("kind").and_then(Value::as_str) == Some("armistice");
                if armistice && let Some(ambassador) = self.ambassador_card(faction(&self.state, actor)?) {
                    self.record_benefit(json!({
                        "kind": "forcedRotation", "seatId": actor, "amount": 1,
                        "targetInstanceId": ambassador.id, "targetEntryGeneration": ambassador.entry_generation,
                        "effectSequence": ambassador.rotation_sequence, "effectTurn": self.state.turn,
                    }))?;
                }
                let id = format!("politics-{}", self.state.next_serial);
                self.state.next_serial += 1;
                self.state.deferred_political_rules.get_or_insert_with(Vec::new).push(
                    crate::model::DeferredPoliticalRules {
                        id: id.clone(),
                        kind: if armistice { crate::model::DeferredPoliticalRulesKind::Armistice }
                            else { crate::model::DeferredPoliticalRulesKind::SkipReady },
                        source_id: source_id.to_owned(),
                        actor: actor.to_owned(),
                        turn: self.state.turn + i64::from(!armistice),
                        settled: None,
                        event_play_id: None,
                    },
                );
                self.record_benefit(json!({
                    "kind": "politicalSchedule", "seatId": actor, "amount": 1, "ruleEffectId": id,
                }))
            }
            "politicalEvent" if op.get("kind").and_then(Value::as_str) == Some("popular-war") => {
                self.apply_popular_war(actor, source_id)
            }
            "politicalEvent" if op.get("kind").and_then(Value::as_str) == Some("truce") => {
                let source = self.instance(source_id)?;
                let choice = source.political_event_choice.as_ref().ok_or_else(|| {
                    EngineError::Rejected("Choose political targets first.".to_owned())
                })?;
                let duration = safe_integer((choice.amount.map_or(0.0, |amount| amount.0) / 5.0).floor(), "Truce duration")?;
                if duration > 0 {
                    let pair = choice.pair.clone();
                    let id = format!("truce-{}", self.state.next_serial);
                    self.state.next_serial += 1;
                    self.state.pair_conflict_rules.get_or_insert_default().push(crate::model::PairConflictRules {
                        id: id.clone(), kind: crate::model::PairConflictRulesKind::CeaseFire,
                        war_only: Some(true), pair, start_turn: self.state.turn - 1,
                        until_turn: Some(self.state.turn + duration - 1), war_ids: None,
                    });
                    self.record_benefit(json!({
                        "kind":"pairRule","seatId":actor,"amount":duration,"ruleEffectId":id,
                    }))?;
                }
                Ok(())
            }
            "controlNextCouncilVotes" => {
                let target = self.context.conflict_reward_context_id.as_deref()
                    .and_then(|id| self.state.conflicts.iter().find(|conflict| conflict.id == id))
                    .and_then(|conflict| conflict.target_faction_seat.clone())
                    .ok_or_else(|| EngineError::Rejected("Choose a faction for vote control.".to_owned()))?;
                let id = format!("vote-control-{}", self.state.next_serial);
                self.state.next_serial += 1;
                self.state.council_vote_controls.get_or_insert_default().push(crate::model::CouncilVoteControls {
                    id: id.clone(), actor: actor.to_owned(), target, round_id: None,
                });
                self.record_benefit(json!({
                    "kind": "councilVoteControl", "seatId": actor, "amount": 1, "ruleEffectId": id,
                }))
            }
            "councilOutcome" if op.get("kind").and_then(Value::as_str) == Some("allies") => {
                self.apply_allies_outcome(source_id)
            }
            "councilOutcome" if op.get("kind").and_then(Value::as_str) == Some("plague") => {
                self.apply_plague_outcome(source_id)
            }
            "councilOutcome" if op.get("kind").and_then(Value::as_str) == Some("league") => {
                if let Some(conflict) = self.current_resolving()?.filter(|conflict| {
                    conflict.behavior_id == "conflict.non-aligned-support"
                        && conflict.card_instance_id.as_deref() == Some(source_id)
                }) {
                    self.state.league_support_seat = Some(conflict.initiator_seat.clone());
                }
                Ok(())
            }
            "councilOutcome" if op.get("kind").and_then(Value::as_str) == Some("expelled") => {
                self.apply_expelled_outcome(source_id)
            }
            "conditionAftermath" if op.get("kind").and_then(Value::as_str) == Some("consumed") => {
                self.apply_consumed_by_shadows(actor, source_id, targets)
            }
            "conditionAftermath" if op.get("kind").and_then(Value::as_str) == Some("trap") => {
                self.apply_trap_aftermath(actor)
            }
            "conditionConflict" if op.get("kind").and_then(Value::as_str) == Some("blockade") => {
                let Some(target_id) = self
                    .current_resolving()?
                    .and_then(|conflict| conflict.target_faction_seat.as_deref())
                    .filter(|id| !id.is_empty())
                else {
                    return Ok(());
                };
                let target = faction(&self.state, target_id)?;
                let endpoint = self.political_race(target);
                let seats: Vec<String> = active_factions(&self.state)
                    .filter(|seat| self.political_race(seat) == endpoint)
                    .map(|seat| seat.seat_id.clone())
                    .collect();
                for seat_id in seats {
                    let seat = faction(&self.state, &seat_id)?;
                    let turn = self.state.turn;
                    let rating = self.reader().effective_influence_rating(seat)?;
                    let beginning = seat
                        .beginning_turn_rating
                        .as_ref()
                        .filter(|beginning| beginning.turn == turn)
                        .map_or(rating, |beginning| beginning.rating as f64);
                    let loss = js::max(0.0, rating - js::max(10.0, beginning));
                    if js::truthy_number(loss) {
                        let op = literal(json!({"op":"loseInfluence", "amount":loss}))?;
                        self.apply_ops(actor, source_id, &[op], &[format!("seat:{seat_id}")])?;
                    }
                    let serial = self.state.next_serial;
                    self.state.next_serial += 1;
                    let rule = literal(json!({
                        "id": format!("blockade-{serial}"),
                        "kind": "influence-gain-ban",
                        "sourceId": source_id,
                        "targetSeat": seat_id,
                        "startTurn": turn,
                        "endTurn": turn,
                        "passedSeats": [],
                    }))?;
                    self.state.turn_rules.get_or_insert_default().push(rule);
                }
                Ok(())
            }
            "conditionConflict" if op.get("kind").and_then(Value::as_str) == Some("virus") => {
                if self.current_resolving()?.is_none() {
                    return Ok(());
                }
                let ids: Vec<String> = self.state.instances.keys().cloned().collect();
                self.with_discard_batch(|engine| {
                    for id in &ids {
                        let Some(card) = engine.state.instances.get(id) else {
                            continue;
                        };
                        if engine.in_play(card)
                            && engine.def(card)?.primary_type == CardType::Character
                            && engine.is_teep(card)?
                        {
                            engine.mark_neutralized(id)?;
                        }
                    }
                    Ok(())
                })
            }
            "conditionConflict" if op.get("kind").and_then(Value::as_str) == Some("force-back") => {
                let Some(conflict) = self.current_resolving()? else {
                    return Ok(());
                };
                let Some(elder) = conflict.elder_target else {
                    return Ok(());
                };
                let seats: std::collections::BTreeSet<&str> = self
                    .resolution_participant_entries(conflict)
                    .into_iter()
                    .filter(|entry| entry.role == CommitmentRole::Support)
                    .map(|entry| entry.seat_id.as_str())
                    .collect();
                let count = seats.len();
                let kind = if elder == crate::model::ShadowOrVorlon::Shadow { "loseShadowInfluence" } else { "loseVorlonInfluence" };
                let op = literal(json!({"op": kind, "amount": count}))?;
                self.apply_ops(actor, source_id, &[op], &[])?;
                if self.state.shadow_influence < 20 && self.state.vorlon_influence < 20 {
                    self.state.shadow_war = false;
                    self.state.force_back_dormant = Some(true);
                }
                Ok(())
            }
            "conditionConflict" if op.get("kind").and_then(Value::as_str) == Some("out-sky") => {
                let Some(conflict) = self.current_resolving()? else {
                    return Ok(());
                };
                let Some(target_id) = conflict
                    .target_faction_seat
                    .as_deref()
                    .filter(|id| !id.is_empty())
                else {
                    return Ok(());
                };
                let target_id = faction(&self.state, target_id)?.seat_id.clone();
                guard(
                    self.context.aftermath_play_context_id.is_some()
                        && conflict
                            .aftermath_outcome
                            .as_ref()
                            .is_some_and(|outcome| outcome.margin.is_some()),
                    "conditionConflict: an aftermath-adjusted margin",
                )?;
                if conflict.support >= 60 {
                    let target = self.faction_mut(&target_id)?;
                    target.eliminated = true;
                    target.forfeit_cause = Some("out-of-my-sky".to_owned());
                    let name = self.name(&target_id);
                    self.log(
                        "public",
                        &format!("{name} is eliminated by Out of My Sky."),
                        None,
                    )?;
                }
                Ok(())
            }
            "massRioting" => {
                let power = match op.get("loss").and_then(Value::as_str) {
                    Some("power") => true,
                    // TypeScript: any loss but power is influence.
                    _ => false,
                };
                let recipients: Vec<_> = active_factions(&self.state)
                    .filter_map(|seat| {
                        let amount = match seat.unrest {
                            5 => 3,
                            4 => 1,
                            _ => return None,
                        };
                        Some((format!("seat:{}", seat.seat_id), amount))
                    })
                    .collect();
                for (target, amount) in recipients {
                    let loss: EffectOp = if power {
                        literal(json!({ "op": "powerBonus", "who": "target", "amount": -amount }))?
                    } else {
                        literal(json!({ "op": "loseInfluence", "amount": amount }))?
                    };
                    self.apply_ops(actor, source_id, &[loss], &[target])?;
                }
                Ok(())
            }
            "powerBonus" => {
                let seat_id = if who == Some("target") {
                    self.target_seat(&borrowed(targets), actor)
                } else {
                    actor.to_owned()
                };
                let amount = safe_integer(amount()?, "powerBonus")?;
                let seat = self
                    .state
                    .factions
                    .iter_mut()
                    .find(|seat| seat.seat_id == seat_id)
                    .ok_or(EngineError::Invariant("a seat is missing"))?;
                seat.power_bonus += amount;
                self.record_benefit(json!({
                    "kind": "powerBonus",
                    "seatId": seat_id,
                    "amount": amount,
                    "sourceInstanceId": source_id,
                }))
            }
            "immediateConflictDeclaration" => self.begin_immediate_declaration(actor, source_id, false, None),
            "loseInfluenceExceptActor" => {
                let amount = amount()?;
                let seats: Vec<String> = active_factions(&self.state)
                    .filter(|seat| seat.seat_id != actor)
                    .map(|seat| seat.seat_id.clone())
                    .collect();
                for seat in seats {
                    let actual = self.lose_rating(&seat, amount, 3.0)?;
                    if actual > 0 {
                        self.record_benefit(json!({"kind": "loseInfluence", "seatId": seat, "amount": actual}))?;
                    }
                }
                Ok(())
            }
            "adjustAllTensions" => {
                let toward = op.get("towardRace").and_then(Value::as_str).filter(|race| !race.is_empty());
                self.adjust_all_tensions(actor, toward, amount()?)
            }
            "offerDiscardedConflict" => self.offer_discarded_conflict(source_id),
            other => {
                if self.apply_simple_reward_op(actor, source_id, other, op, targets)?
                    || self.apply_combat_reward_op(actor, source_id, op, targets)?
                {
                    Ok(())
                } else {
                    Err(reward_op_unsupported(other))
                }
            }
        }
    }

    // ts: Engine.promptConflictBenefit (Night and Ghost Ship)
    fn prompt_neutralization_benefit(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: Option<&str>,
    ) -> EngineResult<()> {
        use serde_json::Map;

        // TypeScript's promptConflictBenefit: any kind but night and ghost is the squeeze.
        let Some(kind) = kind.filter(|kind| matches!(*kind, "night" | "ghost")) else {
            return self.prompt_squeeze_benefit(actor, source_id);
        };
        let ghost = kind == "ghost";
        let conflict_id = self.context.conflict_reward_context_id.as_deref()
            .ok_or(EngineError::Invariant("Conflict benefit context is missing."))?;
        let conflict = self.conflict(conflict_id)?;
        let Some(target_seat) = conflict.target_faction_seat.as_deref() else {
            return Ok(());
        };
        let maximum = if ghost {
            2
        } else {
            usize::try_from((conflict.support - conflict.opposition).max(0).div_euclid(5))
                .map_err(|_| EngineError::Invariant("a conflict benefit maximum"))?
        };
        if maximum == 0 {
            return Ok(());
        }

        let mut options = Vec::new();
        let mut entries = Map::new();
        for card in controlled(&self.state.instances, target_seat) {
            if !self.in_play(card) || card.neutralized {
                continue;
            }
            let definition = self.def(card)?;
            if definition.primary_type == CardType::Character
                || ghost && definition.primary_type == CardType::Fleet
            {
                options.push(json!({"id": card.id, "label": definition.name}));
                entries.insert(card.id.clone(), json!(card.entry_generation));
            }
        }
        if options.is_empty() {
            return Ok(());
        }

        let max = maximum.min(options.len());
        let prompt = if ghost {
            "Choose up to one character and one fleet to neutralize, or none."
        } else {
            "Choose characters to neutralize, or choose none."
        };
        let partial = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": prompt,
            "publicPrompt": format!("{} is selecting neutralization rewards.", self.name(actor)),
            "options": options,
            "min": 0,
            "max": max,
        });
        let resume = Map::from_iter([
            ("flow".to_owned(), json!("conflict-benefit")),
            ("kind".to_owned(), json!(kind)),
            ("actor".to_owned(), json!(actor)),
            ("sourceId".to_owned(), json!(source_id)),
            ("generation".to_owned(), json!(self.instance(source_id)?.entry_generation)),
            ("conflictId".to_owned(), json!(conflict_id)),
            ("maximum".to_owned(), json!(maximum)),
            ("entries".to_owned(), Value::Object(entries)),
        ]);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, conflict-benefit (Night and Ghost Ship)
    pub(super) fn finish_neutralization_benefit(
        &mut self,
        pending: &PendingChoice,
        option_ids: &[String],
    ) -> EngineResult<()> {
        let data = &pending.resume;
        let ghost = match data.get("kind").and_then(Value::as_str) {
            Some("ghost") => true,
            Some("night") => false,
            _ => return Err(EngineError::Invariant("conflict-benefit: the squeeze answer reached the Night path")),
        };
        let changed = || EngineError::Rejected("That conflict reward changed.".to_owned());
        let source_id = data.get("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let conflict_id = data.get("conflictId").and_then(Value::as_str).ok_or_else(changed)?;
        let actor = data.get("actor").and_then(Value::as_str).ok_or_else(changed)?;
        let source = self.state.instances.get(source_id).ok_or_else(changed)?;
        let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == conflict_id)
            .ok_or_else(changed)?;
        if Some(source.entry_generation) != data.get("generation").and_then(Value::as_i64)
            || conflict.won != Some(true)
            || conflict.reward_threshold_met != Some(true)
        {
            return Err(changed());
        }

        let invalid = || EngineError::Rejected("Choose current controlled characters.".to_owned());
        if data.get("maximum").and_then(Value::as_u64)
            .is_none_or(|maximum| option_ids.len() as u64 > maximum)
        {
            return Err(invalid());
        }
        let mut seen_types = Vec::new();
        for id in option_ids {
            let card = self.state.instances.get(id).ok_or_else(invalid)?;
            let generation = data.get("entries").and_then(|entries| entries.get(id))
                .and_then(Value::as_i64);
            let card_type = self.def(card)?.primary_type;
            if ghost && seen_types.contains(&card_type) {
                return Err(EngineError::Rejected(
                    "Choose at most one character and one fleet.".to_owned(),
                ));
            }
            if generation != Some(card.entry_generation)
                || conflict.target_faction_seat.as_deref() != Some(card.controller_seat.as_str())
                || !self.in_play(card)
                || card.neutralized
                || card_type != CardType::Character && !(ghost && card_type == CardType::Fleet)
            {
                return Err(invalid());
            }
            seen_types.push(card_type);
        }

        let op = EffectOp::Object210(EffectOpObject210 {
            op: EffectOpObject210Op::NeutralizeReversibly,
        });
        self.with_conflict_benefit(conflict_id, |engine| {
            for id in option_ids {
                engine.apply_ops(actor, source_id, std::slice::from_ref(&op), std::slice::from_ref(id))?;
            }
            Ok(())
        })?;
        self.continue_resolved_conflict(conflict_id)
    }

    // ts: Engine.applyCouncilOutcome, the Expelled branch
    fn apply_expelled_outcome(&mut self, source_id: &str) -> EngineResult<()> {
        self.record_babylon_milestone()?;
        let Some(conflict) = self
            .current_resolving()?
            .filter(|conflict| conflict.card_instance_id.as_deref() == Some(source_id))
        else {
            return Ok(());
        };
        let target = conflict
            .target_faction_seat
            .clone()
            .ok_or(EngineError::Unsupported(
                "councilOutcome: Expelled without a target faction",
            ))?;
        let actor = conflict.initiator_seat.clone();
        let conflict_id = conflict.id.clone();
        let target_race = faction(&self.state, &target)?.race.clone();
        let causer = self.instance(source_id)?.controller_seat.clone();
        self.state.isa.members.retain(|seat| seat != &target);
        let mut seen = Vec::new();
        for seat in self.active_isa_members() {
            let member = faction(&self.state, &seat)?;
            let endpoint = self.political_race(member);
            if seen.contains(&endpoint) {
                continue;
            }
            seen.push(endpoint);
            // Expelled deduplicates political endpoints, and adjustTension uses printed races.
            let key = super::sponsor_costs::tension_key(&member.race, &target_race);
            let before = self.state.tensions.get(&key).copied().unwrap_or(2);
            self.record_babylon_milestone()?;
            let after = self.set_tension(&key, before as f64 + 2.0, Some(&causer))?;
            self.record_tension_change(&key, (after - before) as f64)?;
            self.check_shadow_war_threshold()?;
            self.record_babylon_milestone()?;
        }
        let Some(ambassador) = self
            .ambassador_card(faction(&self.state, &target)?)
            .filter(|card| self.in_play(card))
        else {
            return Ok(());
        };
        let generation = ambassador.entry_generation;
        let ambassador_id = ambassador.id.clone();
        let conflict = self.conflict_mut(&conflict_id)?;
        conflict.target_card_id = Some(ambassador_id.clone());
        conflict.target_card_generation = Some(generation);
        let convert = literal(json!({
            "op": "convertConflict",
            "cardType": "aftermath",
            "target": "conflict-target",
            "subtypes": [],
        }))?;
        self.apply_ops(&actor, source_id, &[convert], &[ambassador_id])
    }

    // ts: the repairPerBaseMilitary op of Engine.applyApplicableOps, with repairBaseMilitary
    fn repair_per_base_military(
        &mut self,
        actor: &str,
        source_id: &str,
        amount: f64,
        per: f64,
        targets: &[String],
    ) -> EngineResult<()> {
        let Some(target) = targets
            .first()
            .filter(|id| self.state.instances.contains_key(*id))
        else {
            return Err(EngineError::Rejected("Choose a fleet to repair.".to_owned()));
        };
        let base = self.repair_base_military(target)?;
        let op = serde_json::from_value(json!({
            "op": "removeDamage",
            "kind": "normal",
            "amount": amount * (base / per).floor(),
            "repair": true,
        }))
        .map_err(|error| EngineError::Unrepresentable(format!("a repair op: {error}")))?;
        self.apply_ops(actor, source_id, &[op], targets)
    }

    // ts: Engine.repairBaseMilitary
    pub(crate) fn repair_base_military(&self, id: &str) -> EngineResult<f64> {
        self.resting_ability(self.instance(id)?, AbilityName::Military)
    }

    // ts: Engine.restingAbility
    pub(crate) fn resting_ability(
        &self,
        target: &CardInstance,
        ability: AbilityName,
    ) -> EngineResult<f64> {
        let mut resting = self.state.clone();
        let characters: Vec<String> = self
            .state
            .instances
            .values()
            .map(|card| Ok((card.id.clone(), self.def(card)?.primary_type)))
            .collect::<EngineResult<Vec<_>>>()?
            .into_iter()
            .filter(|(_, kind)| *kind == CardType::Character)
            .map(|(id, _)| id)
            .collect();
        let ids: Vec<String> = resting.instances.keys().cloned().collect();
        for id in ids {
            let card = resting
                .instances
                .get_mut(&id)
                .ok_or(EngineError::Invariant("a resting card"))?;
            card.rotated = false;
            card.leader_of = None;
            card.additional_leader_of = None;
            if characters.contains(&id) {
                card.neutralized = false;
                card.normal_damage = 0;
                card.severe_damage = 0;
            }
        }
        resting.conflicts = Vec::new();
        resting.attack_context = None;
        let definition = self.def(target)?;
        let reader = self.reader_over(&resting);
        let card = resting
            .instances
            .get(&target.id)
            .ok_or(EngineError::Invariant("a resting card"))?;
        reader.pre_damage_ability(card, &definition, ability, &[])
    }

    // ts: the removeDamage op of Engine.applyApplicableOps
    fn remove_effect_damage(
        &mut self,
        op: &Value,
        targets: &[String],
        amount: f64,
    ) -> EngineResult<()> {
        let repair = op.get("repair").and_then(Value::as_bool) == Some(true);
        let without_healing = op.get("withoutHealing").and_then(Value::as_bool) == Some(true);
        let Some(target) = targets
            .first()
            .and_then(|id| self.state.instances.get(id))
        else {
            return Err(EngineError::Rejected(
                "Choose a damage recipient.".to_owned(),
            ));
        };
        if self.fleet_damage_removal_blocked(target)?
            || (repair && self.fleet_repair_blocked(target)?)
        {
            return Ok(());
        }
        let severe = op.get("kind").and_then(Value::as_str) == Some("severe");
        let cap = if repair {
            self.host_repair_max_per_turn(target)?
        } else {
            0.0
        };
        let floor = if without_healing {
            0.0
        } else {
            self.normal_damage_floor(target)?
        };
        let mut removed = js::min(
            amount,
            if severe {
                target.severe_damage as f64
            } else {
                js::max(0.0, target.normal_damage as f64 - floor)
            },
        );
        if cap > 0.0 {
            let before = target.normal_damage_removed_this_turn.unwrap_or(0) as f64;
            removed = js::min(removed, js::max(0.0, cap - before));
        }
        if !without_healing && !repair {
            let cost = self.healing_influence_cost(target,removed)?;
            if cost != 0.0 {
                // ts: Engine.payHealingInfluence
                let payer = self.character_action_seat(target)?.to_owned();
                if let Some(error) = self.pay_influence(&payer,cost)? {
                    return Err(EngineError::Rejected(error));
                }
            }
        }
        let target = self.state.instances.get(targets.first().ok_or(EngineError::Invariant("a healing recipient"))?)
            .ok_or(EngineError::Invariant("a healing recipient"))?;
        let removed = safe_integer(removed, "removeDamage")?;
        let (id, generation, seat) = (
            target.id.clone(),
            target.entry_generation,
            target.controller_seat.clone(),
        );
        let card = self
            .state
            .instances
            .get_mut(&id)
            .ok_or(EngineError::Invariant("a repaired card"))?;
        if severe {
            card.severe_damage -= removed;
        } else {
            card.normal_damage -= removed;
        }
        if repair {
            card.normal_damage_removed_this_turn =
                Some(card.normal_damage_removed_this_turn.unwrap_or(0) + removed);
            self.discard_aftermaths_on_fully_repaired_fleet(&id)?;
        }
        let mut benefit = json!({
            "kind": "damageRemoval",
            "seatId": seat,
            "amount": removed,
            "targetInstanceId": id,
            "targetEntryGeneration": generation,
            "severeRemoval": severe,
            "effectTurn": self.state.turn,
        });
        // `repairRemoval: op.repair`
        if let Some(value) = op.get("repair")
            && let Some(fields) = benefit.as_object_mut()
        {
            fields.insert("repairRemoval".to_owned(), value.clone());
        }
        self.record_benefit(benefit)
    }

    // ts: the drawCards op of Engine.applyApplicableOps
    /// Priority draws are set only while a priority conflict collects them, which the port does
    /// not run. Returns the drawn cards.
    pub(crate) fn draw_for_effect(
        &mut self,
        seat: &str,
        source_id: &str,
        amount: f64,
    ) -> EngineResult<Vec<String>> {
        let generation = self
            .state
            .instances
            .get(source_id)
            .ok_or(EngineError::Invariant("an effect source is missing"))?
            .entry_generation;
        let mut cards = Vec::new();
        let mut attempts = 0.0;
        while attempts < amount {
            attempts += 1.0;
            let deck = self.deck(seat);
            if deck.is_empty() {
                break;
            }
            let before = self.state.draw_history.as_ref().map_or(0, Vec::len);
            let context = DrawKind {
                kind: DrawRecordKind::CardEffect,
                influence_paid: None,
            };
            if !self.draw_one(seat, &deck, context)? {
                continue;
            }
            if let Some(record) = self
                .state
                .draw_history
                .as_mut()
                .and_then(|history| history.get_mut(before))
            {
                record.source_id = Some(source_id.to_owned());
                record.source_generation = Some(generation);
            }
            cards.extend(deck.first().cloned());
        }
        Ok(cards)
    }

    // ts: Engine.ongoingActionId
    /// The current card action, when it is this source's.
    pub(crate) fn ongoing_action_id(&self, source_id: &str) -> EngineResult<Option<String>> {
        let generation = self
            .state
            .instances
            .get(source_id)
            .ok_or(EngineError::Invariant("an effect source is missing"))?
            .entry_generation;
        let current = self.context.current_source_action_id.as_deref();
        Ok(self
            .state
            .source_actions
            .iter()
            .flatten()
            .find(|action| Some(action.id.as_str()) == current)
            .filter(|action| action.source_id == source_id && action.generation == generation)
            .map(|action| action.id.clone()))
    }

    // ts: the grantAbilityConversion op of Engine.applyApplicableOps
    fn grant_ability_conversion(
        &mut self,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let mut fields = op
            .get("conversion")
            .and_then(Value::as_object)
            .cloned()
            .ok_or(EngineError::Invariant("applyOps: a conversion without fields"))?;
        fields.insert("untilTurn".to_owned(), json!(self.state.turn));
        if let Some(action_id) = self.ongoing_action_id(source_id)? {
            fields.insert("cardActionId".to_owned(), json!(action_id));
        }
        for id in targets {
            let Some(target) = self.state.instances.get(id) else {
                continue;
            };
            if !self.in_play(target) || self.def(target)?.primary_type != CardType::Character {
                continue;
            }
            let conversion = literal(Value::Object(fields.clone()))?;
            self.state
                .instances
                .get_mut(id)
                .ok_or(EngineError::Invariant("an effect target is missing"))?
                .ability_conversions
                .get_or_insert_default()
                .push(conversion);
        }
        Ok(())
    }

    // ts: the participationPolicy op of Engine.applyApplicableOps
    fn add_participation_policy(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let one_conflict = op.get("oneConflict").and_then(Value::as_bool);
        let kind = op
            .get("kind")
            .and_then(Value::as_str)
            .ok_or(EngineError::Invariant("applyOps: a participation policy without a kind"))?;
        let named: Vec<&str> = targets.iter().map(String::as_str).collect();
        let affected = self.target_seat(&named, actor);
        let require_initiated = op.get("requireInitiated").and_then(Value::as_bool) == Some(true);
        let turn = self.state.turn;
        let initiated: Vec<String> = self
            .state
            .conflicts
            .iter()
            .filter(|c| {
                c.initiator_seat == affected
                    && (c.initiated_turn == Some(turn)
                        || c.initiated_turn.is_none()
                            && c.declared_turn.is_none_or(|declared| declared == turn)
                            && matches!(
                                c.status,
                                ConflictStateStatus::Initiated | ConflictStateStatus::Resolved
                            ))
            })
            .map(|c| c.id.clone())
            .collect();
        if require_initiated && initiated.is_empty() {
            return Ok(());
        }
        let action_id = self.ongoing_action_id(source_id)?;
        let id = format!("participation-policy-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let mut fields = serde_json::Map::new();
        fields.insert("id".to_owned(), json!(id));
        fields.insert("kind".to_owned(), json!(kind));
        let actor_seat = if kind == "own-conflicts" { affected.as_str() } else { actor };
        fields.insert("actorSeat".to_owned(), json!(actor_seat));
        let conflict_id = match kind {
            "leadership-risk" | "racial-fleet-bonus" => targets.first(),
            "highest" if one_conflict != Some(true) => targets.get(1),
            _ => None,
        };
        if let Some(conflict_id) = conflict_id {
            fields.insert("conflictId".to_owned(), json!(conflict_id));
        }
        if require_initiated {
            fields.insert("allowedInitiatedConflictIds".to_owned(), json!(initiated));
        }
        fields.insert("turn".to_owned(), json!(self.state.turn));
        fields.insert("sourceId".to_owned(), json!(source_id));
        if let Some(target) = targets.first().and_then(|id| self.state.instances.get(id)) {
            fields.insert("targetId".to_owned(), json!(target.id));
            fields.insert("generation".to_owned(), json!(target.entry_generation));
        }
        if let Some(one_conflict) = one_conflict {
            fields.insert("oneConflict".to_owned(), json!(one_conflict));
        }
        if let Some(action_id) = action_id {
            fields.insert("cardActionId".to_owned(), json!(action_id));
        }
        let policy = literal(Value::Object(fields))?;
        self.state
            .participation_policies
            .get_or_insert_default()
            .push(policy);
        self.record_benefit(json!({
            "kind": "participationEffect",
            "seatId": actor,
            "amount": 1,
            "ruleEffectId": id,
        }))
    }

    // ts: the addMark op of Engine.applyApplicableOps, with markCompatible, markGainAllowed,
    // markGainAmount and aidMarkGained
    fn add_mark_op(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
        amount: f64,
    ) -> EngineResult<()> {
        let mark: MarkName = literal(
            op.get("mark")
                .cloned()
                .ok_or(EngineError::Invariant("applyOps: a mark op without a mark"))?,
        )?;
        let to_ambassador = op.get("toActorAmbassador").and_then(Value::as_bool) == Some(true);
        let host = match targets.first().filter(|_| !to_ambassador) {
            Some(id) => self.state.instances.get(id),
            None => self.ambassador_card(faction(&self.state, actor)?),
        };
        let host = host.ok_or_else(|| {
            EngineError::Rejected("There is no mark recipient.".to_owned())
        })?;
        let host_id = host.id.clone();
        let controller = host.controller_seat.clone();
        let seat = faction(&self.state, &controller)?;
        let mut allowed = !self.faction_mark_gain_blocked(&controller, mark)?
            && !(mark == MarkName::Shadow && self.faction_has_mark(seat, MarkName::Vorlon)?)
            && !(mark == MarkName::Vorlon && self.faction_has_mark(seat, MarkName::Shadow)?)
            && !super::blanking::unstuck_placeholder(Some(host));
        if allowed && mark == MarkName::Shadow {
            for card in controlled(&self.state.instances, &controller) {
                if self.in_play(card)
                    && self
                        .effective_bold_traits(card)?
                        .iter()
                        .any(|name| contains_word_ignore_ascii_case(name, "Ranger"))
                {
                    allowed = false;
                    break;
                }
            }
        }
        if allowed && !self.host_text_blanked(host)? {
            allowed = !self.behavior(host)?.is_some_and(|b| {
                b.character
                    .as_ref()
                    .and_then(|c| c.cannot_gain_marks.as_ref())
                    .is_some_and(|marks| marks.contains(&mark))
            });
        }
        if !allowed {
            return self.log("public", "The mark grant fails.", None);
        }
        let amount = safe_integer(amount, "addMark")?;
        let retained = self.unsung_route(actor, source_id, &host_id, mark, amount)?;
        let mut gained = retained;
        if op.get("suppressFirstNewBonus").and_then(Value::as_bool) != Some(true) {
            let total = self.mark_gain_amount(self.instance(&host_id)?, mark, retained as f64)?;
            let extra = safe_integer(total, "firstNewMarkExtra")? - retained;
            if extra > 0 {
                gained += self.unsung_route(actor, &host_id, &host_id, mark, extra)?;
            }
        }
        self.context.last_native_mark_retained = Some((host_id.clone(), mark, retained));
        let host = self
            .state
            .instances
            .get_mut(&host_id)
            .ok_or(EngineError::Invariant("a mark recipient"))?;
        let generation = host.entry_generation;
        let slot = match mark {
            MarkName::Conspiracy => &mut host.marks.conspiracy,
            MarkName::Destiny => &mut host.marks.destiny,
            MarkName::Doom => &mut host.marks.doom,
            MarkName::Shadow => &mut host.marks.shadow,
            MarkName::Strife => &mut host.marks.strife,
            MarkName::Vorlon => &mut host.marks.vorlon,
        };
        *slot = Some(slot.unwrap_or(0) + gained);
        if op.get("ongoing").and_then(Value::as_bool) == Some(true) && retained > 0 {
            self.state.grant_links.push(literal(json!({
                "sourceInstanceId": source_id, "mark": mark, "amount": retained, "recipientSeat": controller,
            }))?);
        }
        self.record_benefit(json!({
            "kind": "markGrant",
            "targetEntryGeneration": generation,
            "seatId": controller,
            "amount": gained,
            "mark": mark,
            "targetInstanceId": host_id,
            "sourceInstanceId": source_id,
        }))?;
        self.aid_mark_gained(&controller, mark, gained)?;
        if mark == MarkName::Shadow && gained > 0 {
            self.shadowwatch_gain(&host_id, gained)?;
        }
        Ok(())
    }

    // ts: the addConstructionToken op of Engine.applyApplicableOps
    fn add_construction_token(&mut self, source_id: &str) -> EngineResult<()> {
        let source = self
            .state
            .instances
            .get_mut(source_id)
            .ok_or(EngineError::Invariant("an effect source is missing"))?;
        let tokens = source.construction_tokens.unwrap_or(0) + 1;
        source.construction_tokens = Some(tokens);
        let source = self
            .state
            .instances
            .get(source_id)
            .ok_or(EngineError::Invariant("an effect source is missing"))?;
        let summary = format!(
            "{} has {tokens} construction tokens.",
            self.def(source)?.name
        );
        self.log("public", &summary, None)
    }

    // ts: the bankSponsorshipDiscount op of Engine.applyApplicableOps
    fn bank_sponsorship_discount(
        &mut self,
        actor: &str,
        op: &Value,
        amount: f64,
    ) -> EngineResult<()> {
        let amount = safe_integer(amount, "bankSponsorshipDiscount")?;
        let turn = self.state.turn;
        let named = |key: &str| {
            op.get(key)
                .and_then(Value::as_str)
                .filter(|value| !value.is_empty())
        };
        let typed = ["trait", "race", "cardType"]
            .iter()
            .any(|key| named(key).is_some());
        let entry = if typed {
            let mut fields = serde_json::Map::new();
            fields.insert("amount".to_owned(), json!(amount));
            for key in ["trait", "race", "cardType"] {
                if let Some(value) = op.get(key) {
                    fields.insert(key.to_owned(), value.clone());
                }
            }
            fields.insert("turn".to_owned(), json!(turn));
            Some(literal(Value::Object(fields))?)
        } else {
            None
        };
        let seat = self
            .state
            .factions
            .iter_mut()
            .find(|seat| seat.seat_id == actor)
            .ok_or(EngineError::Invariant("a seat is missing"))?;
        match entry {
            Some(entry) => seat
                .typed_sponsorship_discounts
                .get_or_insert_default()
                .push(entry),
            None => {
                seat.banked_sponsorship_discount =
                    Some(seat.banked_sponsorship_discount.unwrap_or(0) + amount);
            }
        }
        Ok(())
    }

    // ts: the grantCombatRestriction op of Engine.applyApplicableOps
    fn grant_combat_restriction(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let kind = op
            .get("restriction")
            .and_then(Value::as_str)
            .ok_or(EngineError::Invariant(
                "applyOps: a restriction without a kind",
            ))?;
        let list = op.get("recipients").and_then(Value::as_str);
        for recipient in self.combat_restriction_recipients(actor, list, targets)? {
            self.restrict_combat(actor, source_id, kind, &recipient)?;
        }
        Ok(())
    }

    fn restrict_combat(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: &str,
        recipient_id: &str,
    ) -> EngineResult<()> {
        let action_id = self.ongoing_action_id(source_id)?;
        let id = format!("combat-restriction-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let turn = self.state.turn;
        let recipient = self
            .state
            .instances
            .get_mut(recipient_id)
            .ok_or(EngineError::Invariant("an effect target is missing"))?;
        let generation = recipient.entry_generation;
        let controller = recipient.controller_seat.clone();
        let mut fields = serde_json::Map::new();
        if kind == "no-attacks-on-actor-characters" {
            fields.insert("protectedSeat".to_owned(), json!(actor));
        }
        fields.insert("id".to_owned(), json!(id));
        fields.insert("kind".to_owned(), json!(kind));
        fields.insert("generation".to_owned(), json!(generation));
        fields.insert("untilTurn".to_owned(), json!(turn));
        if let Some(action_id) = action_id {
            fields.insert("cardActionId".to_owned(), json!(action_id));
        }
        recipient
            .combat_restrictions
            .get_or_insert_default()
            .push(literal(Value::Object(fields))?);
        self.record_benefit(json!({
            "kind": "combatRestriction",
            "seatId": controller,
            "amount": 1,
            "targetInstanceId": recipient_id,
            "sourceInstanceId": source_id,
            "combatRestrictionId": id,
            "targetEntryGeneration": generation,
        }))?;
        if kind == "ignore-leader-military" {
            self.check_neutralization(recipient_id)?;
        }
        Ok(())
    }

    // ts: Engine.additionalConflictIncomeForbidden
    pub(crate) fn additional_conflict_income_forbidden(&self) -> EngineResult<bool> {
        let id = self.context.conflict_reward_context_id.as_deref().or_else(|| {
            self.context
                .aftermath_play_context_id
                .as_ref()
                .and(self.state.resolving_conflict_id.as_deref())
        });
        let Some(id) = id else {
            return Ok(false);
        };
        let Some(conflict) = self.state.conflicts.iter().find(|c| c.id == id) else {
            return Ok(false);
        };
        Ok(!truthy(conflict.declaration_blanked_at_reveal)
            && self.printed_conflict_is(id, |rule| truthy(rule.printed_influence_only))?)
    }

    // ts: Engine.gainFromSource
    pub(crate) fn gain_from_source(
        &mut self,
        source_id: &str,
        seat: &str,
        amount: f64,
    ) -> EngineResult<()> {
        let source = self
            .state
            .instances
            .get(source_id)
            .ok_or(EngineError::Invariant("an effect source is missing"))?;
        let source_type = self.def(source)?.primary_type;
        let context = self.context.conflict_reward_context_id.clone();
        let worth = self.ongoing_sources(OngoingCardPolicy::Worth)?;
        let aftermath = self.context.aftermath_play_context_id.clone();
        if !worth.is_empty()
            && (context.is_none()
                || aftermath.is_some()
                || matches!(source_type, CardType::Location | CardType::Event))
        {
            return Ok(());
        }
        if self.additional_conflict_income_forbidden()? {
            return Ok(());
        }
        let start = self.state.operations.len();
        self.gain_under_policies(seat, amount, context.as_deref(), Some(source_id))?;
        if let Some(id) = &aftermath {
            for operation in self.state.operations.iter_mut().skip(start) {
                operation.aftermath_play_id = Some(id.clone());
            }
        }
        if matches!(source_type, CardType::Event | CardType::Agenda) {
            let turn = self.state.turn;
            for operation in self.state.operations.iter_mut().skip(start) {
                if operation_kind(operation)? == "gainInfluence" {
                    operation.source_instance_id = Some(source_id.to_owned());
                    operation.effect_turn = Some(turn);
                }
            }
        }
        Ok(())
    }

    // ts: Engine.gainUnderPolicies
    pub(crate) fn gain_under_policies(
        &mut self,
        seat: &str,
        amount: f64,
        conflict_id: Option<&str>,
        source_id: Option<&str>,
    ) -> EngineResult<()> {
        self.gain_under_policies_with_printing(seat, amount, conflict_id, source_id, false)
    }

    // ts: Engine.gainUnderPolicies with rulesGain: a rules gain has no source.
    pub(crate) fn gain_under_rules(&mut self, seat: &str, amount: f64, conflict_id: Option<&str>) -> EngineResult<()> {
        self.gain_under_policies_inner(seat, amount, conflict_id, None, false, true)
    }

    pub(super) fn gain_printed_settlement_reward(&mut self, seat: &str, id: &str) -> EngineResult<()> {
        self.gain_under_policies_with_printing(seat, 1.0, Some(id), None, true)
    }

    fn gain_under_policies_with_printing(
        &mut self,
        seat: &str,
        amount: f64,
        conflict_id: Option<&str>,
        source_id: Option<&str>,
        printed_reward: bool,
    ) -> EngineResult<()> {
        self.gain_under_policies_inner(seat, amount, conflict_id, source_id, printed_reward, false)
    }

    fn gain_under_policies_inner(
        &mut self,
        seat: &str,
        amount: f64,
        conflict_id: Option<&str>,
        source_id: Option<&str>,
        printed_reward: bool,
        rules_gain: bool,
    ) -> EngineResult<()> {
        let source_id = source_id.map(str::to_owned).filter(|_| !rules_gain).or_else(|| {
            if rules_gain {
                return None;
            }
            conflict_id.and_then(|id| {
                self.state
                    .conflicts
                    .iter()
                    .find(|conflict| conflict.id == id)
                    .and_then(|conflict| conflict.card_instance_id.clone())
            })
        });
        let source_id = source_id.filter(|id| self.state.instances.contains_key(id));
        let amount = self.omen_accepted_gain(source_id.as_deref(), seat, amount, conflict_id, printed_reward)?;
        let start = self.state.operations.len();
        self.gain_influence(seat, amount, conflict_id, printed_reward)?;
        let turn = self.state.turn;
        // TypeScript walks the operations the gain made, not those its hooks add.
        let end = self.state.operations.len();
        for index in start..end {
            let operation = self.state.operations.get_mut(index)
                .ok_or(EngineError::Invariant("an influence gain operation"))?;
            if operation_kind(operation)? != "gainInfluence" || operation.amount <= 0 {
                continue;
            }
            if let Some(source) = &source_id {
                operation.source_instance_id = Some(source.clone());
            }
            operation.effect_turn = Some(turn);
            let recipient = operation.seat_id.clone();
            let (gained, occurrence, gain_conflict) = (operation.amount, operation.id.clone(), operation.conflict_id.clone());
            self.omen_after_gain(&recipient, gained, &occurrence)?;
            self.agenda_round_after_influence_gain(&recipient, source_id.as_deref(), gained, gain_conflict.as_deref())?;
        }
        Ok(())
    }

    // ts: Engine.omenAfterGain
    fn omen_after_gain(&mut self, recipient: &str, amount: i64, occurrence: &str) -> EngineResult<()> {
        if amount <= 0 {
            return Ok(());
        }
        for card_id in self.omen_sources(ContinuityCardPolicy::Begins)? {
            let card = self.instance(&card_id)?;
            let actor = card.controller_seat.clone();
            let seat = faction(&self.state, &actor)?;
            let host = self.contingency_host_live(card).map(|host| (host.id.clone(), host.entry_generation));
            let mut assistants = Vec::new();
            for other in self.state.instances.values() {
                if self.assistant_for(seat, other)? {
                    assistants.push((other.id.clone(), other.entry_generation, self.def(other)?.name.clone()));
                }
            }
            let reader = self.reader();
            let mut others_below = false;
            for other in active_factions(&self.state) {
                others_below |= other.seat_id != actor && reader.effective_influence_rating(other)? < 10.0;
            }
            let Some((host_id, host_generation)) = host else { continue };
            if actor == recipient
                || seat.ambassador_instance_id.as_deref() != Some(host_id.as_str())
                || reader.effective_influence_rating(seat)? >= 10.0
                || others_below
                || assistants.is_empty()
            {
                continue;
            }
            let assistant_id = if let [(only, _, _)] = assistants.as_slice() {
                Some(only.clone())
            } else {
                let options = assistants.iter()
                    .map(|(id, _, name)| json!({"id": id, "label": format!("Choose {name} as your current assistant")}))
                    .collect();
                let parts = vec![json!(occurrence), json!(host_id), json!(host_generation)];
                self.continuity_rule_decision(&actor, &card_id, "omen-begins-assistant", parts, options, true)?
            };
            let (assistant, assistant_generation, _) = assistants.iter()
                .find(|(id, _, _)| assistant_id.as_deref() == Some(id.as_str()))
                .or_else(|| assistants.first())
                .cloned()
                .ok_or(EngineError::Invariant("an omen assistant"))?;
            let key = vec![
                json!(occurrence), json!(recipient), json!(amount), json!(host_id), json!(host_generation),
                json!(assistant), json!(assistant_generation),
            ];
            let options = vec![
                json!({"id": "decline", "label": "Do not reveal And So It Begins"}),
                json!({"id": "reveal", "label": "Reveal and search for your ambassador and assistant"}),
            ];
            let answer = self.continuity_rule_decision(&actor, &card_id, "omen-begins", key.clone(), options, false)?;
            if answer.as_deref() != Some("reveal") {
                continue;
            }
            let people = [host_id, assistant];
            self.omen_secondary(|engine| {
                engine.omen_reveal(&card_id)?;
                let mut chosen: Vec<String> = Vec::new();
                for person in &people {
                    let person_definition = engine.def(engine.instance(person)?)?.into_owned();
                    let mut matches = Vec::new();
                    for id in engine.deck(&actor) {
                        let definition = engine.def(engine.instance(&id)?)?;
                        if definition.primary_type == CardType::Character
                            && engine.omen_same_version(&definition, &person_definition)?
                        {
                            matches.push(json!({"id": id, "label": definition.name}));
                        }
                    }
                    if !matches.is_empty() {
                        let mut parts = key.clone();
                        parts.push(json!(person));
                        parts.push(json!(chosen));
                        if let Some(id) = engine.continuity_rule_decision(&actor, &card_id, "omen-begins-search", parts, matches, true)? {
                            chosen.push(id);
                        }
                    }
                }
                let picked: Vec<&str> = chosen.iter().map(String::as_str).collect();
                engine.finish_search(&actor, &picked)?;
                for person in &people {
                    let mark: EffectOp = literal(json!({"op": "addMark", "mark": "destiny", "amount": 1}))?;
                    engine.apply_ops(&actor, &card_id, &[mark], std::slice::from_ref(person))?;
                }
                Ok(())
            })?;
        }
        Ok(())
    }

    // ts: Engine.omenSameVersion
    fn omen_same_version(&self, a: &crate::model::CardDefinition, b: &crate::model::CardDefinition) -> EngineResult<bool> {
        let replaces = |definition: &crate::model::CardDefinition, name: &str| -> EngineResult<bool> {
            Ok(self.definition_behavior(definition)?.is_some_and(|behavior| {
                behavior.character.as_ref()
                    .and_then(|character| character.must_replace_named.as_ref())
                    .is_some_and(|names| names.iter().any(|named| named == name))
            }))
        };
        Ok(a.identity_key == b.identity_key
            || self.other_character_version(a, b)?
            || replaces(a, &b.name)?
            || replaces(b, &a.name)?)
    }

    // ts: Engine.agendaRoundSecondary
    fn agenda_round_secondary(&mut self, source_id: &str, run: impl FnOnce(&mut Self) -> EngineResult<()>) -> EngineResult<()> {
        let start = self.state.operations.len();
        run(self)?;
        for operation in self.state.operations.iter_mut().skip(start) {
            operation.source_instance_id.get_or_insert_with(|| source_id.to_owned());
            operation.reversible = false;
            operation.conflict_id = None;
            operation.aftermath_play_id = None;
        }
        Ok(())
    }

    // ts: Engine.agendaRoundAfterInfluenceGain
    fn agenda_round_after_influence_gain(
        &mut self,
        actor: &str,
        source_id: Option<&str>,
        actual: i64,
        conflict_id: Option<&str>,
    ) -> EngineResult<()> {
        let (Some(conflict_id), Some(source_id)) = (conflict_id.filter(|id| !id.is_empty()), source_id) else {
            return Ok(());
        };
        if actual <= 0 {
            return Ok(());
        }
        let Some(conflict) = self.state.conflicts.iter().find(|conflict| conflict.id == conflict_id) else {
            return Ok(());
        };
        let generated = conflict.generated_source.as_ref().and_then(|generated| generated.entry.as_ref())
            .map(|entry| entry.id.as_str());
        if conflict.card_instance_id.as_deref() != Some(source_id) && generated != Some(source_id) {
            return Ok(());
        }
        let chosen: Vec<(String, Option<String>)> = self.agenda_round_sources(crate::model::AgendaBehaviorAgendaRoundPolicy::Chosen, Some(actor))?
            .into_iter()
            .map(|agenda| (agenda.id.clone(), agenda.agenda_round_data.as_ref().and_then(|data| data.species.clone())))
            .collect();
        for (agenda, species) in chosen {
            let Some(species) = species.filter(|species| !species.is_empty()) else { continue };
            let conflict = self.conflict(conflict_id)?;
            let mut any_character = false;
            let mut all_members = true;
            for entry in &conflict.commitments {
                let Some(card) = self.state.instances.get(&entry.instance_id) else { continue };
                if entry.seat_id != actor
                    || card.controller_seat != actor
                    || entry.entry_generation.is_some_and(|generation| generation != card.entry_generation)
                    || !super::helpers::action_active(&self.state, entry.card_action_id.as_deref())
                {
                    continue;
                }
                let member = self.is_species_member(card, &species)?;
                any_character |= member && self.def(card)?.primary_type == CardType::Character;
                all_members &= member;
            }
            if any_character && all_members {
                self.agenda_round_secondary(&agenda, |engine| engine.gain_from_source(&agenda, actor, 1.0))?;
            }
        }
        if faction(&self.state, actor)?.drakh {
            return Ok(());
        }
        let mobilization: Vec<String> = self.agenda_round_sources(crate::model::AgendaBehaviorAgendaRoundPolicy::Mobilization, Some(actor))?
            .into_iter().map(|agenda| agenda.id.clone()).collect();
        let source_generation = self.instance(source_id)?.entry_generation;
        for agenda in mobilization {
            let card = self.instance(&agenda)?;
            if card.rotated || !self.can_rotate_card(card, actor, super::sponsor_sources::RotationPurpose::Cost)? {
                continue;
            }
            let mut gains = 0;
            for operation in &self.state.operations {
                if operation_kind(operation)? == "gainInfluence"
                    && operation.seat_id == actor
                    && operation.conflict_id.as_deref() == Some(conflict_id)
                {
                    gains += 1;
                }
            }
            let parts = vec![json!(source_id), json!(source_generation), json!(conflict_id), json!(gains)];
            let options = vec![
                json!({"id": "decline", "label": "Decline"}),
                json!({"id": "rotate", "label": "Rotate Full Mobilization to gain 1 power"}),
            ];
            if self.continuity_rule_decision(actor, &agenda, "mobilization-income", parts, options, false)?.as_deref() == Some("rotate") {
                self.rotate_for_cost(&agenda, actor)?;
                let bonus: EffectOp = literal(json!({"op": "powerBonus", "amount": 1}))?;
                self.agenda_round_secondary(&agenda, |engine| engine.apply_ops(actor, &agenda, &[bonus], &[]))?;
            }
        }
        Ok(())
    }

    // ts: Engine.omenAcceptedGain
    /// The gain is previewed on a copy of the state to find its actual recipient and amount.
    /// Outfoxed only answers a gain outside a conflict, so the preview is skipped otherwise.
    fn omen_accepted_gain(
        &mut self,
        source_id: Option<&str>,
        seat: &str,
        amount: f64,
        conflict_id: Option<&str>,
        printed_reward: bool,
    ) -> EngineResult<f64> {
        if amount <= 0.0
            || conflict_id.is_some()
            || source_id.is_none()
            || self.omen_sources(ContinuityCardPolicy::Outfoxed)?.is_empty()
        {
            return Ok(amount);
        }
        let saved = self.state.clone();
        let start = self.state.operations.len();
        let preview = self.gain_influence(seat, amount, conflict_id, printed_reward);
        let actual = self.state.operations.iter().skip(start).find_map(|operation| {
            (operation_kind(operation).ok().as_deref() == Some("gainInfluence") && operation.amount > 0)
                .then(|| (operation.seat_id.clone(), operation.amount))
        });
        self.state = saved;
        preview?;
        let Some((recipient, actual)) = actual else {
            return Ok(amount);
        };
        let accepted = self.omen_before_gain(source_id, &recipient, actual as f64, false, conflict_id)?;
        Ok(if accepted == 0.0 { 0.0 } else { amount })
    }

    // ts: gainInfluence (stats.ts)
    fn gain_influence(
        &mut self,
        seat: &str,
        amount: f64,
        conflict_id: Option<&str>,
        printed_reward: bool,
    ) -> EngineResult<()> {
        self.gain_influence_with(seat, amount, conflict_id, printed_reward, true)
    }

    /// `gainInfluence` with or without `opts.catalog`: without it the table policies, Heavy and the
    /// continuity refresh are skipped, as in TypeScript.
    pub(crate) fn gain_influence_with(
        &mut self,
        seat: &str,
        amount: f64,
        conflict_id: Option<&str>,
        printed_reward: bool,
        catalog: bool,
    ) -> EngineResult<()> {
        let turn = self.state.turn;
        let gaining = amount > 0.0;
        guard(
            gaining
                && catalog
                && conflict_id.is_none()
                && !self.ongoing_sources(OngoingCardPolicy::Worth)?.is_empty(),
            "gainInfluence: a table policy",
        )?;
        if gaining
            && self.state.turn_rules.iter().flatten().any(|rule| {
                rule.kind == TurnRuleKind::InfluenceGainBan
                    && rule.target_seat.as_deref() == Some(seat)
                    && rule.start_turn <= turn
                    && rule.end_turn >= turn
            })
        {
            return Ok(());
        }
        if gaining
            && self.state.isa.exists
            && self.state.isa.members.iter().any(|member| member == seat)
            && self.state.turn_rules.iter().flatten().any(|rule| {
                rule.kind == TurnRuleKind::AlliesIncomeBan
                    && rule.actor_seat.as_deref() != Some(seat)
                    && rule.start_turn <= turn
                    && rule.end_turn >= turn
            })
        {
            return Ok(());
        }
        let mut seat = seat.to_owned();
        let conflict = conflict_id.and_then(|id| self.state.conflicts.iter().find(|c| c.id == id));
        if let Some(conflict) = conflict {
            if !printed_reward && !truthy(conflict.declaration_blanked_at_reveal)
                && get_behavior(Some(&conflict.behavior_id))?
                    .as_ref()
                    .and_then(|b| b.conflict.as_ref())
                    .is_some_and(|c| truthy(c.printed_influence_only))
            {
                return Ok(());
            }
            if truthy(conflict.income_veto) && seat == conflict.initiator_seat {
                return Ok(());
            }
            if seat == conflict.initiator_seat
                && self.state.conflict_policies.iter().flatten().any(|policy| {
                    policy.kind == crate::model::ConflictPolicyKind::InsufficientSupport
                        && policy.conflict_id.as_deref() == Some(conflict.id.as_str())
                        && policy.start_turn <= turn && turn <= policy.end_turn
                })
            {
                let supporters = match conflict.supporting_participant_count {
                    Some(count) => count,
                    None => self.conflict_supporter_count(conflict)?,
                };
                if supporters <= 3 {
                    return Ok(());
                }
            }
            if self.state.conflict_policies.iter().flatten().any(|policy| {
                policy.kind == crate::model::ConflictPolicyKind::NoConflictGains
                    && policy.conflict_id.as_deref() == Some(conflict.id.as_str())
                    && policy.start_turn <= turn && turn <= policy.end_turn
            }) {
                return Ok(());
            }
            guard(
                self.state.conflict_policies.iter().flatten().any(|policy| {
                    !matches!(policy.kind, crate::model::ConflictPolicyKind::NoConflictGains | crate::model::ConflictPolicyKind::ProtectAftermath | crate::model::ConflictPolicyKind::NeutralSponsorCost | crate::model::ConflictPolicyKind::InsufficientSupport | crate::model::ConflictPolicyKind::IntrigueOpposition)
                }),
                "gainInfluence: conflict policies",
            )?;
            let no_income = |engine: &Self, seat: &str| {
                engine.state.turn_rules.iter().flatten().any(|rule| {
                    rule.kind == TurnRuleKind::NoConflictIncome
                        && rule.target_seat.as_deref() == Some(seat)
                        && rule.start_turn <= turn
                        && rule.end_turn >= turn
                })
            };
            if no_income(self, &seat) {
                return Ok(());
            }
            if gaining {
                for redirect in self.state.conflict_income_redirects.iter().flatten() {
                    if redirect.canceled != Some(true)
                        && redirect.conflict_id == conflict.id
                        && redirect.turn.0 == turn as f64
                        && self
                            .state
                            .factions
                            .iter()
                            .any(|f| f.seat_id == redirect.actor && !f.eliminated)
                    {
                        seat = redirect.actor.clone();
                    }
                }
            }
            if no_income(self, &seat) {
                return Ok(());
            }
        }
        let intercepted = if gaining && self.state.phase == PhaseName::Action {
            self.intercepted_recipient(&seat)?
        } else {
            None
        };
        let seat = intercepted.unwrap_or(seat);
        let seat = seat.as_str();
        let mut amount = amount;
        if gaining && self.demonstrative_limited(seat, catalog)? {
            let gained: i64 = self
                .state
                .operations
                .iter()
                .filter(|op| {
                    op.kind == crate::model::OperationKind::GainInfluence
                        && op.seat_id == seat
                        && op.effect_turn == Some(turn)
                        && op.amount > 0
                })
                .map(|op| op.amount)
                .sum();
            amount = amount.min(js::max(0.0, 1.0 - gained as f64));
        }
        guard(
            amount > 0.0
                && catalog
                && conflict_id.is_some()
                && !self
                    .reader()
                    .continuity_cards(ContinuityCardPolicy::Heavy)?
                    .is_empty(),
            "gainInfluence: Heavy",
        )?;
        let whole = safe_integer(amount, "influenceRating")?;
        let serial = self.state.next_serial;
        let entry = self
            .state
            .factions
            .iter_mut()
            .find(|entry| entry.seat_id == seat)
            .ok_or(EngineError::Invariant("a seat is missing"))?;
        entry.influence_rating += whole;
        if catalog {
            self.refresh_continuity_applications()?;
        }
        self.state.next_serial += 1;
        let mut record = json!({
            "id": format!("op-{serial}"),
            "kind": "gainInfluence",
            "effectPhase": self.state.phase,
            "effectTurn": turn,
            "seatId": seat,
            "amount": whole,
            "reversible": true,
            "reversed": false,
        });
        if let (Some(id), Some(fields)) = (conflict_id, record.as_object_mut()) {
            fields.insert("conflictId".to_owned(), Value::from(id));
        }
        let record: OperationRecord = literal(record)?;
        self.state.operations.push(record);
        Ok(())
    }

    // ts: gainInfluence (stats.ts), Demonstrative's limit: a public victim card in play limits a
    // seat to 1 influence a turn, unless (with the catalog) a homeworld of its race is in play.
    fn demonstrative_limited(&self, seat: &str, catalog: bool) -> EngineResult<bool> {
        let race = faction(&self.state, seat)?.race.clone();
        let mut limited = false;
        for card in self.state.instances.values() {
            if matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                && !card.face_down
                && card.demonstrative_victims.as_ref().is_some_and(|v| v.iter().any(|v| v == seat))
                && !(if catalog { self.reader().card_text_blanked(card)? } else { card.suppressed })
            {
                limited = true;
                break;
            }
        }
        if !limited || !catalog {
            return Ok(limited);
        }
        for card in self.state.instances.values() {
            if !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle) {
                continue;
            }
            let home = match card.racial_homeworld_race.as_deref() {
                Some(own) => own == race && !own.is_empty(),
                None => {
                    let definition = self.def(card)?;
                    self.reader().effective_race(card, &definition)?.as_deref() == Some(race.as_str())
                        && self.definition_behavior(&definition)?.is_some_and(|b| {
                            b.location.as_ref().is_some_and(|l| l.racial_homeworld.unwrap_or(false))
                        })
                }
            };
            if home {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: gainInfluence (stats.ts), the intercept-influence chain of an Action round gain
    fn intercepted_recipient(&self, seat: &str) -> EngineResult<Option<String>> {
        let mut recipient = None::<String>;
        let order: Vec<&str> = if self.state.initiative.is_empty() {
            self.state.factions.iter().map(|f| f.seat_id.as_str()).collect()
        } else {
            self.state.initiative.iter().map(String::as_str).collect()
        };
        for actor in order {
            for effect in self.state.zathras_effects.iter().flatten() {
                if effect.kind != crate::model::NextCardCostOrRestoreTextOrInterceptInfluence::InterceptInfluence
                    || effect.actor != actor
                    || effect.target != recipient.as_deref().unwrap_or(seat)
                    || effect.turn != self.state.turn
                    || !super::helpers::action_active(&self.state, effect.card_action_id.as_deref())
                {
                    continue;
                }
                if self.state.factions.iter().any(|f| f.seat_id == actor && !f.eliminated) {
                    recipient = Some(actor.to_owned());
                }
            }
        }
        Ok(recipient)
    }

    // ts: Engine.applyOps, the adjustAllTensions op
    fn adjust_all_tensions(&mut self, actor: &str, toward: Option<&str>, amount: f64) -> EngineResult<()> {
        let start = self.state.change_log.len();
        let race = |engine: &Self, value: &str| {
            engine
                .state
                .factions
                .iter()
                .find(|seat| seat.faction_id == value)
                .map_or_else(|| value.to_owned(), |seat| seat.race.clone())
        };
        let entries: Vec<(String, i64)> =
            self.state.tensions.iter().map(|(key, before)| (key.clone(), *before)).collect();
        for (key, before) in entries {
            let (from, to) = key.split_once("->").unwrap_or((key.as_str(), ""));
            if let Some(toward) = toward
                && (race(self, to) != toward || race(self, from) == toward)
            {
                continue;
            }
            let after = self.set_tension(&key, before as f64 + amount, None)?;
            self.record_tension_change(&key, (after - before) as f64)?;
        }
        let changes: Vec<(String, i64)> = self
            .state
            .change_log
            .iter()
            .skip(start)
            .map(|change| (change.id.clone(), change.amount))
            .collect();
        for (id, amount) in changes {
            self.record_benefit(json!({
                "kind": "directedChange", "seatId": actor, "amount": amount, "ruleEffectId": id,
            }))?;
        }
        Ok(())
    }

    // ts: Engine.applyOps, the zathrasEffect op
    fn add_zathras_effect(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let kind = op
            .get("kind")
            .and_then(Value::as_str)
            .ok_or(EngineError::Invariant("a zathrasEffect without a kind"))?;
        let restore = kind == "restore-text";
        let target = if restore {
            targets
                .first()
                .cloned()
                .ok_or(EngineError::Invariant("a text restoration without a target"))?
        } else {
            let targets: Vec<&str> = targets.iter().map(String::as_str).collect();
            self.target_seat(&targets, actor)
        };
        let generation = self
            .state
            .instances
            .get(source_id)
            .ok_or(EngineError::Invariant("an effect source is missing"))?
            .entry_generation;
        let mut record = serde_json::Map::new();
        record.insert("kind".to_owned(), json!(kind));
        record.insert("sourceId".to_owned(), json!(source_id));
        record.insert("sourceGeneration".to_owned(), json!(generation));
        record.insert("actor".to_owned(), json!(actor));
        record.insert("target".to_owned(), json!(target));
        record.insert("turn".to_owned(), json!(self.state.turn));
        if restore && let Some(card) = self.state.instances.get(&target) {
            record.insert("targetGeneration".to_owned(), json!(card.entry_generation));
        }
        if let Some(id) = self.ongoing_action_id(source_id)? {
            record.insert("cardActionId".to_owned(), json!(id));
        }
        if kind == "next-card-cost" {
            record.insert("observedPlays".to_owned(), json!(self.zathras_play_count(&target)));
        }
        let record = literal(Value::Object(record))?;
        self.state.zathras_effects.get_or_insert_default().push(record);
        Ok(())
    }

    // ts: Engine.performTransformerSearch
    fn transformer_search(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let generation = source.entry_generation;
        if source.controller_seat != actor
            || !self.in_play(source)
            || self.host_text_blanked(source)?
            // ts: Engine.transformerSearchUsed
            || self.state.source_actions.iter().flatten().any(|action| {
                action.source_id == source_id
                    && action.game_use_key.as_deref() == Some("delenn-transformer-search")
            })
        {
            return Err(EngineError::Rejected(
                "That once-per-game search is unavailable.".to_owned(),
            ));
        }
        let action_id = self.ongoing_action_id(source_id)?;
        let action = self
            .state
            .source_actions
            .iter_mut()
            .flatten()
            .find(|action| Some(&action.id) == action_id.as_ref())
            .ok_or_else(|| {
                EngineError::Rejected("The search must be a native character action.".to_owned())
            })?;
        action.game_use_key = Some("delenn-transformer-search".to_owned());
        let deck = self.deck(actor);
        let mut ids: Vec<&str> = Vec::new();
        for name in ["Delenn Transformed", "Triluminary", "Chrysalis"] {
            for id in &deck {
                if self.def(self.instance(id)?)?.name == name {
                    ids.push(id);
                    break;
                }
            }
        }
        self.finish_search(actor, &ids)?;
        // ts: Engine.recordDoomedSearch
        if ids.is_empty() {
            return Ok(());
        }
        let mut cards = Vec::new();
        for id in ids {
            let card = self.instance(id)?;
            cards.push(json!({"id": id, "generation": card.entry_generation, "key": card.secret_key}));
        }
        let row = literal(json!({
            "sourceId": source_id,
            "sourceGeneration": generation,
            "actor": actor,
            "turn": self.state.turn,
            "sequence": self.state.sequence,
            "cards": cards,
        }))?;
        self.state.doomed_searches.get_or_insert_default().push(row);
        Ok(())
    }

    // ts: Engine.applyOps, the opposeConflictWithBabylon op
    fn oppose_conflict_with_babylon(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let amount = safe_integer(self.effective_babylon_influence()?.0, "babylon5Influence")?;
        let op = json!({"op": "conflictStrength", "role": "oppose", "amount": amount});
        self.add_conflict_strength(actor, source_id, &op, targets)
    }

    // ts: Engine.applyOps, the protectFactionParticipantsWhenAttacked op
    fn protect_attacked_participants(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let amount = op
            .get("amount")
            .and_then(Value::as_i64)
            .ok_or(EngineError::Invariant("a protection without an amount"))?;
        let mut reduction = serde_json::Map::new();
        reduction.insert("amount".to_owned(), json!(amount));
        reduction.insert("seatId".to_owned(), json!(actor));
        reduction.insert("turn".to_owned(), json!(self.state.turn));
        if let Some(id) = self.ongoing_action_id(source_id)? {
            reduction.insert("cardActionId".to_owned(), json!(id));
        }
        let reduction = literal(Value::Object(reduction))?;
        let conflict = self
            .state
            .conflicts
            .iter_mut()
            .find(|conflict| {
                Some(&conflict.id) == targets.first()
                    && conflict.status == ConflictStateStatus::Initiated
            })
            .ok_or_else(|| EngineError::Rejected("Choose an active conflict.".to_owned()))?;
        conflict.attacked_reductions.get_or_insert_default().push(reduction);
        Ok(())
    }

    // ts: Engine.applyOps, the rotateTarget op
    fn rotate_target_op(&mut self, actor: &str, targets: &[String]) -> EngineResult<()> {
        let Some(card) = targets.first().and_then(|id| self.state.instances.get(id)) else {
            return Err(EngineError::Rejected("Choose a character to rotate.".to_owned()));
        };
        if self.def(card)?.primary_type != CardType::Character {
            return Err(EngineError::Rejected("Target must be a character.".to_owned()));
        }
        if !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle) {
            return Err(EngineError::Rejected("Target must be in play.".to_owned()));
        }
        if card.rotated || card.neutralized {
            return Err(EngineError::Rejected("That character cannot be rotated.".to_owned()));
        }
        let id = card.id.clone();
        if !self.effect_application_allows(&id)? {
            return Ok(());
        }
        if !self.can_rotate_for_activation(self.instance(&id)?, actor)? {
            return Err(EngineError::Rejected("That card cannot rotate for this action.".to_owned()));
        }
        self.rotate_location_for_effect(&id, actor)
    }

    // ts: Engine.applyOps, the reduceConflictCharacterContribution op
    fn reduce_character_contribution(&mut self, source_id: &str, amount: f64, targets: &[String]) -> EngineResult<()> {
        let card_action_id = self.ongoing_action_id(source_id)?;
        let serial = self.state.next_serial;
        let turn = self.state.turn;
        let Some(conflict) = self.state.conflicts.iter_mut().find(|conflict| {
            targets.first() == Some(&conflict.id) && conflict.status == ConflictStateStatus::Initiated
        }) else {
            return Err(EngineError::Rejected("Choose an initiated conflict.".to_owned()));
        };
        let reduction = literal(json!({
            "id": format!("character-reduction-{serial}"), "amount": amount, "turn": turn,
        }))?;
        let mut reduction: crate::model::ConflictStateCharacterContributionReductions = reduction;
        reduction.card_action_id = card_action_id;
        conflict.character_contribution_reductions.get_or_insert_default().push(reduction);
        self.state.next_serial += 1;
        Ok(())
    }

    // ts: Engine.applyOps, the grantChaosPerRaceInfluence op
    fn grant_chaos_per_race(&mut self, source_id: &str, op: &Value) -> EngineResult<()> {
        let race = op.get("race").and_then(Value::as_str);
        let per = op.get("per").and_then(Value::as_f64).ok_or(EngineError::Invariant("a Chaos divisor is missing"))?;
        let mut members = 0.0;
        let mut total = 0.0;
        for seat in active_factions(&self.state) {
            if serde_json::to_value(&seat.race).is_ok_and(|value| value.as_str() == race) {
                members += 1.0;
                total += self.reader().effective_influence_rating(seat)?;
            }
        }
        let amount = if members > 0.0 { safe_integer((total / (members * per)).floor(), "race Chaos")? } else { 0 };
        if amount <= 0 || !self.effect_application_allows(source_id)? {
            return Ok(());
        }
        let card = self.instance(source_id)?;
        let receipt = json!({
            "kind": "chaos", "seatId": card.controller_seat, "amount": amount,
            "targetInstanceId": source_id, "targetEntryGeneration": card.entry_generation,
        });
        self.instance_mut(source_id)?.chaos += amount;
        self.record_benefit(receipt)
    }

    // ts: Engine.applyOps, the damagePerTargetDoomAndLostAftermath op
    fn damage_per_doom_and_lost(&mut self, actor: &str, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let Some(target) = targets.first().and_then(|id| self.state.instances.get(id)) else {
            return Err(EngineError::Rejected("Choose a character.".to_owned()));
        };
        let id = target.id.clone();
        let mut lost = 0.0;
        for card in self.state.instances.values() {
            if card.attached_to.as_deref() != Some(id.as_str()) || !self.in_play(card) {
                continue;
            }
            let definition = self.def(card)?;
            let subtypes = card.converted_subtypes.as_deref().unwrap_or(&definition.subtypes);
            if definition.primary_type == CardType::Aftermath
                && subtypes.iter().any(|subtype| subtype.to_lowercase().contains("lost"))
            {
                lost += 1.0;
            }
        }
        let amount = self.mark_total(target, MarkName::Doom)? + lost;
        self.recorded_effect_damage(actor, source_id, targets, &id, amount)
    }

    // ts: Engine.applyOps, the recoverZathras op
    fn recover_zathras(&mut self, actor: &str) -> EngineResult<()> {
        let mut ids = Vec::new();
        for card in self.state.instances.values() {
            if card.owner_seat == actor
                && card.zone == ZoneName::Discard
                && super::event_costs::is_zathras_family_card(&*self.def(card)?)?
            {
                ids.push(card.id.clone());
            }
        }
        for id in ids {
            self.move_zone(&id, ZoneName::Hand)?;
            let card = self.instance_mut(&id)?;
            card.controller_seat = card.owner_seat.clone();
            card.face_down = true;
        }
        Ok(())
    }

    // ts: Engine.applyOps, the grantTraitAttackResistance op
    fn grant_trait_resistance(&mut self, source_id: &str, op: &Value) -> EngineResult<()> {
        let amount = op.get("amount").and_then(Value::as_i64).ok_or(EngineError::Invariant("a resistance amount is missing"))?;
        let selectors = op.get("selectors").and_then(Value::as_array).ok_or(EngineError::Invariant("resistance selectors are missing"))?;
        let mut ids = Vec::new();
        for card in self.state.instances.values() {
            let definition = self.def(card)?;
            if !self.in_play(card) || definition.primary_type != CardType::Character {
                continue;
            }
            for selector in selectors {
                let race = selector.get("race").and_then(Value::as_str);
                let wanted = selector.get("trait").and_then(Value::as_str).unwrap_or_default();
                if (race.is_none() || self.loyal_to(card, race)?)
                    && self.has_character_trait(Some(card), &definition, wanted)?
                {
                    ids.push(card.id.clone());
                    break;
                }
            }
        }
        for id in ids {
            if !self.grant_action_effect(source_id, &id, crate::model::ActionGrantKind::Resistance, amount)? {
                return Err(EngineError::Rejected("Trait resistance requires an accepted source action.".to_owned()));
            }
        }
        Ok(())
    }

    // ts: Engine.applyOps, the lowerRecentUnrest op
    fn lower_recent_unrest(&mut self, actor: &str, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let seat_id = self.target_seat(&borrowed(targets), actor);
        if !self.unrest_increased_since_action(actor, &seat_id, true)? {
            return Err(EngineError::Rejected("No eligible unrest increase.".to_owned()));
        }
        let before = faction(&self.state, &seat_id)?.unrest;
        self.set_unrest(&seat_id, before as f64 - 1.0, source_id, actor)?;
        let delta = faction(&self.state, &seat_id)?.unrest - before;
        self.record_unrest_change(&seat_id, delta)
    }

    // ts: Engine.applyOps, the globalShadowPlayDiscount op
    fn add_global_shadow_discount(&mut self, source_id: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let amount = safe_integer(self.mark_total(source, MarkName::Shadow)?, "a Shadow discount")?;
        let mut entry: crate::model::GlobalShadowDiscounts = literal(json!({
            "amount": amount, "turn": self.state.turn, "sourceId": source_id,
            "generation": source.entry_generation,
        }))?;
        entry.card_action_id = self.context.current_source_action_id.clone();
        self.state.global_shadow_discounts.get_or_insert_default().push(entry);
        Ok(())
    }

    // ts: Engine.applyOps, the boostNonZeroAbilities op
    fn boost_nonzero_abilities(&mut self, actor: &str, source_id: &str, op: &Value, targets: &[String]) -> EngineResult<()> {
        let to_ambassador = op.get("toActorAmbassador").and_then(Value::as_bool) == Some(true);
        let target = if to_ambassador {
            self.ambassador_card(faction(&self.state, actor)?).map(|card| card.id.clone())
        } else {
            targets.first().filter(|id| self.state.instances.contains_key(*id)).cloned()
        };
        let Some(target_id) = target else {
            return Err(EngineError::Rejected("Choose a character.".to_owned()));
        };
        let amount = op.get("amount").and_then(Value::as_i64).ok_or(EngineError::Invariant("a boost amount is missing"))?;
        if amount > 0 && self.host_blocks_ability_increases(self.instance(&target_id)?)? {
            return Ok(());
        }
        for ability in super::participation::ABILITIES {
            let card = self.instance(&target_id)?;
            let definition = self.def(card)?;
            if self.reader().current_ability(card, &definition, ability)? <= 0.0 {
                continue;
            }
            let action = self.ongoing_action_id(source_id)?;
            let mut effect = json!({
                "ability": ability, "amount": amount, "until": op.get("until"),
                "sourceId": source_id, "createsPsi": ability == AbilityName::Psi,
            });
            if let (Some(action), Some(fields)) = (action, effect.as_object_mut()) {
                fields.insert("cardActionId".to_owned(), Value::String(action));
            }
            let effect = literal(effect)?;
            self.instance_mut(&target_id)?.continuous.push(effect);
        }
        Ok(())
    }

    // ts: Engine.matchesDeckSearch
    pub(crate) fn matches_deck_search(&self, card: &CardInstance, filter: &str) -> EngineResult<bool> {
        if filter == "shadow-requirement" {
            return Ok(card.definition_id == "owner:1732"
                || self.definition_played_mark(self.content.definition(&card.definition_id), MarkName::Shadow)?);
        }
        let definition = self.def(card)?;
        let text = definition.effective_text_by_ruleset.get(&self.state.manifest.ruleset_id);
        let traits = definition.bold_traits.join(" ").to_ascii_lowercase();
        let has_word = |haystack: &str, word: &str| {
            haystack.split(|c: char| !c.is_ascii_alphanumeric() && c != '_').any(|part| part == word)
        };
        let primary = |wanted: CardType| definition.primary_type == wanted;
        let enhances = |kind: &str| {
            primary(CardType::Enhancement) && definition.subtypes.iter().any(|name| name.to_lowercase() == kind)
        };
        Ok(match filter {
            // ts: directMilitaryLeadershipEvent (card-behaviors ability-search)
            "military-leadership-event" => {
                use crate::card_rules::CardRulePack;
                use std::sync::OnceLock;
                static RULE_PACK: OnceLock<Result<CardRulePack, String>> = OnceLock::new();
                let pack = RULE_PACK.get_or_init(|| CardRulePack::builtin().map_err(|error| error.to_string()))
                    .as_ref().map_err(|error| EngineError::Unrepresentable(error.clone()))?;
                let normalized = text.unwrap_or(&definition.printed_text).split(super::traits::js_whitespace)
                    .filter(|chunk| !chunk.is_empty()).collect::<Vec<_>>().join(" ");
                primary(CardType::Event) && pack.search_lists().direct_military_leadership.contains(&normalized)
            }
            "wife-text" => {
                let text = text.unwrap_or(&definition.printed_text).to_ascii_lowercase();
                format!("{text} {traits}").contains("wife of londo")
            }
            "ranger-text" => {
                matches!(card.definition_id.as_str(), "owner:36" | "owner:146" | "owner:489" | "owner:911" | "owner:1201")
                    || has_word(&traits, "ranger")
                    || self.behavior(card)?.is_some_and(|rule| {
                        rule.character.as_ref().and_then(|c| c.inherent_traits.as_ref()).is_some_and(|names| {
                            names.iter().any(|name| has_word(&name.to_ascii_lowercase(), "ranger"))
                        })
                    })
            }
            "fleet-enhancement" => enhances("fleet"),
            "character-enhancement" => enhances("character"),
            "location" => primary(CardType::Location),
            "contingency" => primary(CardType::Contingency),
            "character" => primary(CardType::Character),
            "vorlon-requirement-or-picture" => {
                let marks = serde_json::to_value(&definition.printed_marks)
                    .is_ok_and(|marks| marks.get("vorlon").and_then(Value::as_f64).is_some_and(|n| n > 0.0));
                marks || requires_marks(text.unwrap_or(&definition.printed_text), "vorlon", false)
            }
            "conspiracy-requirement" => requires_marks(text.map_or("", String::as_str), "conspiracy", true),
            "brakiri-ambassador" => primary(CardType::Character) && traits.contains("brakiri ambassador"),
            // brakiri-character-or-fleet, TypeScript's fallthrough
            _ => (primary(CardType::Character) || primary(CardType::Fleet)) && has_word(&traits, "brakiri"),
        })
    }

    // ts: Engine.openFilteredSearch
    fn open_filtered_search(&mut self, actor: &str, source_id: &str, op: &Value) -> EngineResult<()> {
        let filter = op.get("filter").and_then(Value::as_str).ok_or(EngineError::Invariant("a search filter is missing"))?;
        let source = self.instance(source_id)?;
        let generation = source.entry_generation;
        let trace = if self.def(source)?.primary_type == CardType::Event {
            (self.state.phase == PhaseName::Action && self.state.attack_context.is_none()
                && self.context.executing_command.is_some()
                && self.context.event_payment_source.as_ref().is_some_and(|payment| {
                    payment.id == source_id && payment.generation == generation
                }))
            .then(|| json!({"sourceId": source_id, "sourceGeneration": generation}))
        } else {
            self.doomed_search_source(actor, source_id)?
        };
        let mut matches = Vec::new();
        for id in self.deck(actor) {
            let card = self.instance(&id)?;
            if self.matches_deck_search(card, filter)? {
                if card.owner_seat != actor {
                    return Err(EngineError::Unsupported("filteredDeckSearch: non-owned deck custody"));
                }
                matches.push((id.clone(), card.entry_generation, self.def(card)?.name.clone()));
            }
        }
        if op.get("selection").and_then(Value::as_str) == Some("first") || matches.is_empty() {
            let count = op.get("count").and_then(Value::as_u64).and_then(|n| usize::try_from(n).ok())
                .ok_or(EngineError::Invariant("a search count is missing"))?;
            let selected: Vec<IdGeneration> = matches.iter().take(count)
                .map(|(id, generation, _)| IdGeneration { id: id.clone(), generation: *generation })
                .collect();
            if op.get("reveal").and_then(Value::as_bool) == Some(true) && !selected.is_empty() {
                let ids: Vec<String> = selected.iter().map(|entry| entry.id.clone()).collect();
                self.reveal_filtered_search(actor, &ids)?;
            }
            self.finish_recovery_deck_search(actor, &selected)?;
            if let Some(Value::Object(mut row)) = trace && !selected.is_empty() {
                let mut cards = Vec::new();
                for entry in &selected {
                    let card = self.instance(&entry.id)?;
                    cards.push(json!({"id": card.id, "generation": card.entry_generation, "key": card.secret_key}));
                }
                row.insert("actor".to_owned(), json!(actor));
                row.insert("turn".to_owned(), json!(self.state.turn));
                row.insert("sequence".to_owned(), json!(self.state.sequence));
                row.insert("cards".to_owned(), Value::Array(cards));
                self.state.doomed_searches.get_or_insert_default().push(literal(Value::Object(row))?);
            }
            return Ok(());
        }
        let ids: Vec<&str> = matches.iter().map(|(id, ..)| id.as_str()).collect();
        let options: Vec<Value> = matches.iter().map(|(id, _, name)| json!({"id": id, "label": name})).collect();
        let generations: serde_json::Map<String, Value> =
            matches.iter().map(|(id, generation, _)| (id.clone(), json!(generation))).collect();
        let mut resume = json!({"flow": "filtered-deck-search", "filter": filter, "generations": generations, "ids": ids});
        if let Some(fields) = resume.as_object_mut() {
            if let Some(trace) = trace {
                fields.insert("trace".to_owned(), trace);
            }
            if let Some(reveal) = op.get("reveal") {
                fields.insert("reveal".to_owned(), reveal.clone());
            }
        }
        let choice = self.choice(json!({
            "questionSourceId": source_id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": "chooser", "prompt": "Choose a matching card from your deck.",
            "publicPrompt": format!("{} is searching their deck.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), literal(resume)?)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.applyEntryEconomy
    fn apply_entry_economy(&mut self, actor: &str, source_id: &str, op: &Value, targets: &[String]) -> EngineResult<()> {
        match op.get("kind").and_then(Value::as_str) {
            Some("good") => self.apply_for_the_good(actor),
            Some("business") => self.apply_business_entry(actor, source_id, false),
            Some("visitor") => self.apply_business_entry(actor, source_id, true),
            Some("liberating") => {
                let seat = self.target_seat(&borrowed(targets), actor);
                let amount = self.liberating_amount(&seat)?;
                if amount <= 0 {
                    return Err(EngineError::Rejected("That influence source changed.".to_owned()));
                }
                let loss = literal(json!({"op": "loseInfluence", "who": "target", "amount": amount}))?;
                self.apply_ops(actor, source_id, &[loss], &[format!("seat:{seat}")])?;
                self.gain_from_source(source_id, actor, amount as f64)
            }
            Some("soul") => {
                let target_id = self.instance(source_id)?.entry_event_choice.as_ref()
                    .ok_or(EngineError::Invariant("a soul target"))?.target_id.clone();
                let target = self.instance(&target_id)?;
                let retrieval = literal(json!({
                    "cardId": target_id, "seatId": actor, "generation": target.entry_generation,
                    "ownerSeat": target.owner_seat, "soulReturn": {"sourceId": source_id},
                }))?;
                self.state.pending_discard_retrieval = Some(retrieval);
                Ok(())
            }
            _ => Err(EngineError::Invariant("entryEconomy: a kind outside its five")),
        }
    }

    // ts: Engine.borrowSoulCharacter
    pub(super) fn borrow_soul_character(&mut self, actor: &str, target_id: &str) -> EngineResult<()> {
        let target = self.instance(target_id)?;
        let (owner, definition, generation) =
            (target.owner_seat.clone(), target.definition_id.clone(), target.entry_generation);
        let fresh_id = self.make_instance(&owner, &definition, ZoneName::Hand)?;
        let mut fresh = self.state.instances.remove(&fresh_id)
            .ok_or(EngineError::Invariant("borrowSoulCharacter: the fresh card"))?;
        self.move_zone(target_id, ZoneName::Hand)?;
        fresh.id = target_id.to_owned();
        fresh.entry_generation = generation;
        *self.instance_mut(target_id)? = fresh;
        self.enter_play_by(target_id, ZoneName::Support, actor, actor, EntryMethod::ReturnReplacementOnly)?;
        let borrowed = literal(json!({
            "instanceId": target_id, "generation": self.instance(target_id)?.entry_generation,
            "turn": self.state.turn, "ownerSeat": owner,
        }))?;
        self.state.borrowed_discard_characters.get_or_insert_default().push(borrowed);
        Ok(())
    }

    // ts: Engine.borrowSoulLegal
    /// Tries the borrow on a copy of the engine.
    pub(super) fn borrow_soul_legal(&self, actor: &str, target: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(target)?;
        let replacement_only = self.behavior(target)?.is_some_and(|rule| {
            rule.character.as_ref().is_some_and(|c| c.must_replace_named.as_ref().is_some_and(|names| !names.is_empty()))
        });
        if target.zone != ZoneName::Discard
            || target.owner_seat == actor
            || definition.primary_type != CardType::Character
            || replacement_only
            || !self.identity_allows(&definition, Some(actor))?
            || self.state.instances.values().any(|other| {
                self.in_play(other) && self.def(other).is_ok_and(|found| found.identity_key == definition.identity_key)
            })
        {
            return Ok(false);
        }
        match self.clone().borrow_soul_character(actor, &target.id) {
            Ok(()) => Ok(true),
            Err(EngineError::Rejected(_)) => Ok(false),
            Err(error) => Err(error),
        }
    }

    // ts: Engine.liberatingAmount
    pub(super) fn liberating_amount(&self, seat_id: &str) -> EngineResult<i64> {
        let mut source: Option<&str> = None;
        let mut total = 0;
        for operation in &self.state.operations {
            let row = serde_json::to_value(operation)
                .map_err(|error| EngineError::Unrepresentable(format!("a gain record: {error}")))?;
            let amount = row.get("amount").and_then(Value::as_i64).unwrap_or(0);
            if row.get("kind").and_then(Value::as_str) != Some("gainInfluence")
                || row.get("seatId").and_then(Value::as_str) != Some(seat_id)
                || row.get("effectTurn").and_then(Value::as_i64) != Some(self.state.turn)
                || amount <= 0
                || row.get("reversed").and_then(Value::as_bool) == Some(true)
            {
                continue;
            }
            let Some(card) = row.get("sourceInstanceId").and_then(Value::as_str)
                .and_then(|id| self.state.instances.get(id))
            else {
                continue;
            };
            let kind = self.reader().effective_catalog_definition(card)?.map(|definition| definition.primary_type);
            if !matches!(kind, Some(CardType::Event | CardType::Agenda)) {
                continue;
            }
            if source.is_some_and(|id| id != card.id) {
                return Ok(0);
            }
            source = Some(card.id.as_str());
            total += amount;
        }
        Ok(total)
    }

    // ts: Engine.grantActionEffect
    /// `false` when the source has no card action to bind the grant to.
    fn grant_action_effect(
        &mut self,
        source_id: &str,
        target_id: &str,
        kind: crate::model::ActionGrantKind,
        amount: i64,
    ) -> EngineResult<bool> {
        let target = self.instance(target_id)?;
        if !self.effect_source_applies(self.instance(source_id)?, target, None, &[])? {
            return Ok(true);
        }
        let generation = target.entry_generation;
        let Some(action_id) = self.ongoing_action_id(source_id)? else {
            return Ok(false);
        };
        let grant = crate::model::ActionGrant {
            action_id,
            target_id: target_id.to_owned(),
            generation,
            turn: self.state.turn,
            kind,
            sustain_action_id: None,
            amount: Some(amount),
            ability: None,
            seat_id: None,
        };
        self.state.action_grants.get_or_insert_default().push(grant);
        Ok(true)
    }

    // ts: Engine.applyOps, the protectFleetLeader op
    fn protect_fleet_leader(&mut self, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let kind = crate::model::ActionGrantKind::ProtectLeader;
        if let Some(target) = targets.first()
            && self.state.instances.contains_key(target)
            && self.grant_action_effect(source_id, target, kind, 1)?
        {
            return Ok(());
        }
        Err(EngineError::Rejected(
            "Leader protection needs an accepted source action.".to_owned(),
        ))
    }

    // ts: Engine.applyApplicableOps, grantAttackOutgoingBonus
    fn grant_outgoing_bonus(
        &mut self,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let target = targets
            .first()
            .filter(|id| self.state.instances.contains_key(*id))
            .ok_or_else(|| EngineError::Rejected("Choose a target.".to_owned()))?;
        if op.get("until").and_then(Value::as_str) != Some("endOfTurn") {
            return Ok(());
        }
        let amount = op
            .get("amount")
            .and_then(Value::as_i64)
            .ok_or(EngineError::Invariant("an attack bonus without an amount"))?;
        let kind = crate::model::ActionGrantKind::Outgoing;
        if !self.grant_action_effect(source_id, target, kind, amount)? {
            let card = self.instance_mut(target)?;
            card.attack_outgoing_bonus_until_eot =
                Some(card.attack_outgoing_bonus_until_eot.unwrap_or(0) + amount);
        }
        Ok(())
    }

    // ts: Engine.loseRating
    /// The rating lost, for a loss attributed to the rewarding conflict.
    pub(crate) fn lose_rating(&mut self, seat: &str, amount: f64, floor: f64) -> EngineResult<i64> {
        self.lose_rating_from(seat, amount, floor, None)
    }

    // ts: Engine.applyConditionAction
    fn apply_condition_action(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let first = targets.first().ok_or(EngineError::Invariant("a condition action target"));
        match kind {
            "isabelle-deck" | "isabelle-crusade" => {
                let mut request = json!({"actor": actor, "sourceId": source_id, "filter": "isabelle"});
                let trace = if kind == "isabelle-deck" { self.doomed_search_source(actor, source_id)? } else { None };
                if let Some(fields) = request.as_object_mut() {
                    if let Some(trace) = trace {
                        fields.insert("doomedTrace".to_owned(), trace);
                    }
                    fields.insert("fromCrusade".to_owned(), json!(kind == "isabelle-crusade"));
                }
                let request = literal(request)?;
                self.state.character_searches.get_or_insert_default().push(request);
                Ok(())
            }
            "supremacy-tension" => {
                let borrowed: Vec<&str> = targets.iter().map(String::as_str).collect();
                let other = self.target_seat(&borrowed, actor);
                let own = self.political_race(faction(&self.state, actor)?);
                let other = self.political_race(faction(&self.state, &other)?);
                let key = super::sponsor_costs::tension_key(&own, &other);
                let before = self.state.tensions.get(&key).copied().unwrap_or(2);
                self.set_tension(&key, (before + 1) as f64, Some(actor))?;
                let after = self.state.tensions.get(&key).copied().unwrap_or(2);
                self.record_tension_change(&key, (after - before) as f64)
            }
            "supremacy-unrest" => {
                let op = literal(json!({"op":"adjustUnrest","amount":1}))?;
                self.apply_ops(actor, source_id, &[op], targets)
            }
            "trace" => {
                let action = self.context.current_source_action_id.clone()
                    .ok_or(EngineError::Invariant("trace: a source action"))?;
                let generation = self.instance(source_id)?.entry_generation;
                let entry = literal(json!({
                    "sourceId":source_id,"sourceGeneration":generation,"targetId":source_id,
                    "generation":generation,"turn":self.state.turn,"kind":"trace","actionId":action,
                }))?;
                self.state.ability_admissions.get_or_insert_default().push(entry);
                Ok(())
            }
            "psychopath-pay" => {
                let target = self.instance(first?)?;
                let seat = target.controller_seat.clone();
                let printed = self.def(target)?.printed_cost.unwrap_or(0) as f64;
                let amount = js::min(self.payment_spendable(faction(&self.state, &seat)?)?, printed);
                match self.pay_influence(&seat, amount)? {
                    Some(error) => Err(EngineError::Rejected(error)),
                    None => Ok(()),
                }
            }
            "krantz-return" => {
                let target = first?;
                let owner = self.instance(target)?.owner_seat.clone();
                self.return_ranked_character(&owner, target, source_id)
            }
            "kemmer" => {
                let mut options = Vec::new();
                let mut entries = serde_json::Map::new();
                for location in controlled(&self.state.instances, actor) {
                    if self.in_play(location)
                        && self.def(location)?.primary_type == CardType::Location
                        && self.loyal_to(location, Some("Human"))?
                        && !location.rotated
                        && !location.neutralized
                    {
                        options.push(json!({"id": location.id, "label": self.def(location)?.name}));
                        entries.insert(location.id.clone(), json!(location.entry_generation));
                    }
                }
                let mut resume = serde_json::Map::new();
                resume.insert("flow".to_owned(), json!("kemmer-location"));
                if let Some(conflict) = targets.first() {
                    resume.insert("conflictId".to_owned(), json!(conflict));
                }
                resume.insert("sourceId".to_owned(), json!(source_id));
                if let Some(action) = &self.context.current_source_action_id {
                    resume.insert("actionId".to_owned(), json!(action));
                }
                resume.insert("entries".to_owned(), Value::Object(entries));
                let resume = Value::Object(resume);
                let choice = self.choice(
                    json!({
                        "questionSourceId": source_id, "chooserSeat": actor, "kind": "target",
                        "optional": false, "visibility": "public",
                        "prompt": "Choose a Human location that may oppose with Military.",
                        "publicPrompt": format!("{} is designating a location.", self.name(actor)),
                        "options": options, "min": 1, "max": 1,
                    }),
                    literal(resume)?,
                )?;
                self.prompt(choice);
                Ok(())
            }
            // ts: any other kind (the quest) does nothing here.
            _ => Ok(()),
        }
    }

    // ts: Engine.resolveOptionNative, the kemmer-location answer
    pub(crate) fn answer_kemmer_location(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let text = |key: &str| match resume.get(key) {
            Some(Value::String(text)) => text.clone(),
            // ts: `String(r[key])`
            Some(other) => other.to_string(),
            None => "undefined".to_owned(),
        };
        let changed = || EngineError::Rejected("That location entry changed.".to_owned());
        let target = self.state.instances.get(option).ok_or_else(changed)?;
        let entry = resume.get("entries").and_then(|e| e.get(&target.id)).and_then(Value::as_i64);
        let conflict = self
            .state
            .conflicts
            .iter()
            .find(|c| Some(c.id.as_str()) == resume.get("conflictId").and_then(Value::as_str));
        let (Some(conflict), true) = (conflict, entry == Some(target.entry_generation)) else {
            return Err(changed());
        };
        if !self.in_play(target)
            || target.controller_seat != actor
            || !self.loyal_to(target, Some("Human"))?
            || self.def(target)?.primary_type != CardType::Location
            || conflict.status != ConflictStateStatus::Initiated
        {
            return Err(changed());
        }
        let admission = crate::model::KemmerAdmissions {
            source_id: text("sourceId"),
            target_id: target.id.clone(),
            generation: target.entry_generation,
            conflict_id: conflict.id.clone(),
            turn: self.state.turn,
            action_id: text("actionId"),
        };
        self.state.kemmer_admissions.get_or_insert_default().push(admission);
        Ok(())
    }

    // ts: Engine.ensureOutsideCard
    fn ensure_outside_card(&mut self, owner: &str, definition_id: &str) -> EngineResult<String> {
        let existing = self.state.instances.values().find(|card| {
            card.owner_seat == owner
                && card.zone == ZoneName::Outside
                && card.definition_id == definition_id
                && card.stored_on_instance_id.as_deref().is_none_or(str::is_empty)
        });
        match existing {
            Some(card) => Ok(card.id.clone()),
            None => self.make_instance(owner, definition_id, ZoneName::Outside),
        }
    }

    /// One replacement of `resolveBecomePsiCorps`: the outgoing card's marks and attachments move
    /// to an outside card, which enters in its place.
    fn psi_corps_replacement(
        &mut self,
        actor: &str,
        outgoing: &str,
        definition_id: &str,
        zone: ZoneName,
    ) -> EngineResult<String> {
        let marks = self.instance(outgoing)?.marks.clone();
        let attachments: Vec<String> = self
            .state
            .instances
            .values()
            .filter(|card| card.attached_to.as_deref() == Some(outgoing))
            .map(|card| card.id.clone())
            .collect();
        self.move_zone(outgoing, ZoneName::Removed)?;
        self.instance_mut(outgoing)?.attached_to = None;
        if zone == ZoneName::InnerCircle {
            let card = self.instance_mut(outgoing)?;
            card.leader_of = None;
            card.additional_leader_of = None;
        }
        let incoming = self.ensure_outside_card(actor, definition_id)?;
        self.enter_play_by(&incoming, zone, actor, actor, EntryMethod::Replace { explicit: false })?;
        self.instance_mut(&incoming)?.marks = marks;
        let generation = self.instance(&incoming)?.entry_generation;
        for attached in attachments {
            let card = self.instance_mut(&attached)?;
            card.attached_to = Some(incoming.clone());
            if let Some(provided) = card.provided_host_marks_state.as_mut().filter(|state| state.active) {
                provided.host_id.clone_from(&incoming);
                provided.host_generation = generation;
            }
            self.move_zone(&attached, ZoneName::Support)?;
        }
        Ok(incoming)
    }

    // ts: Engine.resolveBecomePsiCorps
    pub(super) fn resolve_become_psi_corps(&mut self, actor: &str) -> EngineResult<()> {
        if self.state.factions.iter().any(|seat| !seat.eliminated && seat.psi_corps) {
            return Err(EngineError::Rejected("A Psi Corps faction is already in the game.".to_owned()));
        }
        let bester = self
            .content
            .definitions()
            .find(|definition| definition.name.eq_ignore_ascii_case("Alfred Bester"))
            .map(|definition| definition.id.clone())
            .ok_or_else(|| EngineError::Rejected("Alfred Bester is not in the catalog.".to_owned()))?;
        let assistant_definition = self
            .content
            .definitions()
            .find(|definition| {
                definition.bold_traits.iter().any(|name| {
                    name.to_lowercase().contains("psi corps ambassador's assistant")
                })
            })
            .map(|definition| (definition.id.clone(), definition.name.clone()));
        let ambassador = self
            .ambassador_card(faction(&self.state, actor)?)
            .map(|card| card.id.clone())
            .ok_or_else(|| EngineError::Rejected("You have no ambassador to replace.".to_owned()))?;
        let bester = self.psi_corps_replacement(actor, &ambassador, &bester, ZoneName::InnerCircle)?;
        self.assign_ambassador(actor, &bester)?;
        let summary = format!("{} replaces their ambassador with Alfred Bester.", self.name(actor));
        self.log("public", &summary, None)?;

        let mut assistant = None;
        for card in controlled(&self.state.instances, actor) {
            // `/ambassador'?s assistant/i`
            if matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                && card.id != bester
                && self.effective_bold_traits(card)?.iter().any(|name| {
                    name.to_lowercase().replace('\'', "").contains("ambassadors assistant")
                })
            {
                assistant = Some((card.id.clone(), self.def(card)?.name.clone()));
                break;
            }
        }
        if let (Some((old, old_name)), Some((definition, name))) = (assistant, assistant_definition) {
            self.psi_corps_replacement(actor, &old, &definition, ZoneName::Support)?;
            let summary = format!("{} replaces {old_name} with {name}.", self.name(actor));
            self.log("public", &summary, None)?;
        }
        let index = self
            .state
            .factions
            .iter()
            .position(|seat| seat.seat_id == actor)
            .ok_or(EngineError::Invariant("becomePsiCorps: the faction"))?;
        let seat = at_mut(&mut self.state.factions, index, "factions")?;
        seat.psi_corps = true;
        if !seat.designations.iter().any(|name| name == "psi-corps") {
            seat.designations.push("psi-corps".to_owned());
        }
        let summary = format!("{} is now the Psi Corps faction.", self.name(actor));
        self.log("public", &summary, None)
    }

    // ts: Engine.createNonAggression, with Engine.addRelation for a non-war relation
    fn create_non_aggression(&mut self, conflict_id: &str) -> EngineResult<()> {
        let conflict = self.conflict(conflict_id)?;
        let Some((first, second)) = conflict.pair_targets.clone() else {
            return Ok(());
        };
        let source = conflict.card_instance_id.clone()
            .ok_or(EngineError::Invariant("createNonAggression: a source card"))?;
        let races = [
            faction(&self.state, &first)?.race.clone(),
            faction(&self.state, &second)?.race.clone(),
        ];
        if races[0] == races[1] || self.non_aggression_between_races(&races[0], &races[1]) {
            return Ok(());
        }
        let treaty = json!({
            "id":format!("treaty-{}", self.state.next_serial),"races":races,
            "partners":[first, second],"sourceId":source,
        });
        self.state.next_serial += 1;
        let seats = |race: &str| -> Vec<String> {
            active_factions(&self.state)
                .filter(|seat| seat.race == race)
                .map(|seat| seat.seat_id.clone())
                .collect()
        };
        let (lefts, rights) = (seats(&races[0]), seats(&races[1]));
        for left in &lefts {
            for right in &rights {
                let mut civil: Vec<&String> = Vec::new();
                for id in [left, right] {
                    let race = &faction(&self.state, id)?.race;
                    if self.state.civil_war_races.contains(race) && !civil.contains(&race) {
                        civil.push(race);
                    }
                }
                let relation = literal(json!({
                    "id":format!("rel-{}", self.state.next_serial),"kind":"non-aggression",
                    "parties":[left, right],"duringCivilWar":!civil.is_empty(),
                    "civilWarRacesAtCreation":civil,"treaty":treaty,
                }))?;
                self.state.next_serial += 1;
                self.state.relations.push(relation);
            }
        }
        Ok(())
    }

    /// `lose_rating` with TypeScript's `origin`: `Some` names the conflict (or none) in place of
    /// the rewarding one.
    pub(crate) fn lose_rating_from(
        &mut self,
        seat: &str,
        amount: f64,
        floor: f64,
        origin: Option<Option<String>>,
    ) -> EngineResult<i64> {
        let mut amount = amount;
        if amount > 0.0
            && self
                .response_sources(ResponseCardPolicy::Terror)?
                .iter()
                .any(|card| card.controller_seat == seat)
        {
            amount += 1.0;
        }
        let lost = self.lose_influence(seat, amount, floor)?;
        let explicit = origin.is_some();
        let conflict_id =
            origin.unwrap_or_else(|| self.context.conflict_reward_context_id.clone());
        if lost > 0 {
            self.queue_influence_loss_response(seat)?;
        }
        self.recurring_thirdspace_guard()?;
        if lost > 0
            && let Some(conflict_id) = conflict_id.filter(|id| !id.is_empty())
            && (explicit || self.context.aftermath_play_context_id.is_none())
        {
            self.note_conflict_loss(seat, &conflict_id)?;
            self.politics_forced_surrender(seat, lost, &conflict_id)?;
        }
        Ok(lost)
    }

    // ts: Engine.politicsForcedSurrender
    /// A war that drops the loser to 4 or less makes it surrender to a Path of Conquest initiator.
    fn politics_forced_surrender(&mut self, seat: &str, lost: i64, conflict_id: &str) -> EngineResult<()> {
        let Some(conflict) = self.state.conflicts.iter().find(|c| c.id == conflict_id) else { return Ok(()) };
        let initiator = conflict.initiator_seat.clone();
        let loser = faction(&self.state, seat)?;
        if lost <= 0 || !conflict.war || conflict.won != Some(true) || loser.influence_rating > 4 || loser.eliminated
            || !self.politics_sources(ContinuityCardPolicy::PathConquest)?.iter().any(|s| s.controller_seat == initiator)
        {
            return Ok(());
        }
        self.conference_irreversible("Unconditional surrender removes a faction.");
        self.apply_unconditional_surrender(seat, &initiator, false)
    }

    pub(super) fn lose_influence(&mut self, seat: &str, amount: f64, floor: f64) -> EngineResult<i64> {
        let entry = self
            .state
            .factions
            .iter_mut()
            .find(|entry| entry.seat_id == seat)
            .ok_or(EngineError::Invariant("a seat is missing"))?;
        // ts: loseInfluence (stats.ts)
        let actual = js::min(amount, js::max(0.0, entry.influence_rating as f64 - floor));
        let lost = safe_integer(actual, "influenceRating")?;
        let from_applied = entry.applied_influence.min(lost);
        entry.applied_influence -= from_applied;
        entry.influence_rating -= lost;
        reconcile_restricted_influence(entry);
        Ok(lost)
    }

    // ts: Engine.transferRating, before any calling operation records its provenance.
    pub(super) fn transfer_rating(
        &mut self, donor: &str, recipient: &str, amount: f64, source_id: Option<&str>,
    ) -> EngineResult<()> {
        let from = faction(&self.state, donor)?;
        if (from.influence_rating as f64) - amount < 3.0 {
            return Err(EngineError::Rejected(
                "That transfer would drop the donor below 3 influence.".to_owned(),
            ));
        }
        let context = self.context.conflict_reward_context_id.clone();
        let lost = self.lose_influence(donor, amount, 3.0)?;
        self.gain_under_policies(recipient, amount, context.as_deref(), source_id)?;
        if lost > 0 {
            if self.response_sources(ResponseCardPolicy::Terror)?.iter()
                .any(|card| card.controller_seat == donor)
            {
                self.lose_influence(donor, 1.0, 3.0)?;
            }
            self.queue_influence_loss_response(donor)?;
            if self.context.aftermath_play_context_id.is_none()
                && let Some(id) = context.as_deref()
            {
                self.note_conflict_loss(donor, id)?;
            }
        }
        self.recurring_thirdspace_guard()
    }

    // ts: Engine.applyApplicableOps, the inspectCards op
    fn inspect_cards(
        &mut self, actor: &str, source_id: &str, op: &crate::model::EffectOpObject120, targets: &[String],
    ) -> EngineResult<()> {
        use crate::model::{ActorOrTarget, DeckOrHand, EffectOpObject120DeckEnd};
        if op.optional_other_player == Some(true) {
            return self.prompt_conspiracy_inspection(actor, source_id, op.amount.map_or(1.0, |amount| amount.0));
        }
        let ids: Vec<String> = if op.zone == DeckOrHand::Deck {
            let deck_seat = if op.deck_owner == Some(ActorOrTarget::Target) {
                self.target_seat(&borrowed(targets), actor)
            } else {
                actor.to_owned()
            };
            let ordered: Vec<String> = self.state.deck_order.get(&deck_seat).into_iter().flatten()
                .filter(|id| self.state.instances.get(*id)
                    .is_some_and(|card| card.zone == ZoneName::Deck && card.owner_seat == deck_seat))
                .cloned().collect();
            let length = ordered.len() as f64;
            // Array.prototype.slice's integer and negative-index clamping
            let clamp = |index: f64| -> EngineResult<usize> {
                let index = if index < 0.0 { (length + index).max(0.0) } else { index.min(length) };
                usize::try_from(safe_integer(index, "inspectCards amount")?)
                    .map_err(|_| EngineError::Invariant("inspectCards: a slice index"))
            };
            match op.amount.map(|amount| amount.0.trunc()) {
                Some(amount) if op.deck_end == Some(EffectOpObject120DeckEnd::Bottom) => {
                    if amount > 0.0 { ordered.into_iter().skip(clamp(-amount)?).collect() } else { Vec::new() }
                }
                Some(amount) => ordered.into_iter().take(clamp(amount)?).collect(),
                None => ordered,
            }
        } else {
            let seat = self.target_seat(&borrowed(targets), actor);
            self.hand(&seat)?.into_iter().filter(|card| card.id != source_id).map(|card| card.id.clone()).collect()
        };
        let mut cards = Vec::new();
        let mut names = Vec::new();
        for id in ids {
            let card = self.instance(&id)?;
            names.push(self.def(card)?.name.clone());
            cards.push(crate::model::IdGenerationKey { id, key: card.secret_key.clone(), generation: card.entry_generation });
        }
        self.begin_inspection_review(actor, source_id, &cards, &names, op.zone)
    }

    // ts: Engine.applyApplicableOps, the transferInfluence op
    fn transfer_influence(&mut self, actor: &str, source_id: &str, recipient: &str, amount: f64) -> EngineResult<()> {
        let applied_before = faction(&self.state, actor)?.applied_influence;
        let rating_before = faction(&self.state, recipient)?.influence_rating;
        let operation_start = self.state.operations.len();
        self.transfer_rating(actor, recipient, amount, Some(source_id))?;
        if self.def(self.instance(source_id)?)?.primary_type != CardType::Event {
            return Ok(());
        }
        let previous = std::mem::replace(&mut self.context.recording_event_effects, true);
        let result: EngineResult<()> = (|| {
            let applied_after = faction(&self.state, actor)?.applied_influence;
            self.record_benefit(json!({
                "kind": "loseInfluence", "seatId": actor, "amount": safe_integer(amount, "transferInfluence.amount")?,
                "ordinaryApplied": applied_before - applied_after,
            }))?;
            let turn = self.state.turn;
            let mut has_gain = false;
            for gain in self.state.operations.iter_mut().skip(operation_start) {
                if gain.seat_id == recipient && operation_kind(gain)? == "gainInfluence" {
                    gain.source_instance_id = Some(source_id.to_owned());
                    gain.effect_turn = Some(turn);
                    has_gain = true;
                }
            }
            let rating_after = faction(&self.state, recipient)?.influence_rating;
            if !has_gain && rating_after > rating_before {
                self.record_benefit(json!({
                    "kind": "gainInfluence", "seatId": recipient, "amount": rating_after - rating_before,
                    "sourceInstanceId": source_id, "effectTurn": turn,
                }))?;
            }
            Ok(())
        })();
        self.context.recording_event_effects = previous;
        result
    }

    // ts: Engine.applyApplicableOps and Engine.transferRating, for transferInfluenceFromTarget
    fn transfer_influence_from_target(
        &mut self,
        actor: &str,
        source_id: &str,
        donor: &str,
        amount: f64,
    ) -> EngineResult<()> {
        let applied_before = faction(&self.state, donor)?.applied_influence;
        let rating_before = faction(&self.state, actor)?.influence_rating;
        let operation_start = self.state.operations.len();
        let context = self.context.conflict_reward_context_id.clone();
        self.transfer_rating(donor,actor,amount,Some(source_id))?;

        if self.def(self.instance(source_id)?)?.primary_type == CardType::Event || context.is_some() {
            let previous = std::mem::replace(&mut self.context.recording_event_effects, true);
            let result: EngineResult<()> = (|| {
                let applied_after = faction(&self.state, donor)?.applied_influence;
                self.record_benefit(json!({
                    "kind": "loseInfluence",
                    "seatId": donor,
                    "amount": safe_integer(amount, "transferInfluenceFromTarget.amount")?,
                    "ordinaryApplied": applied_before - applied_after,
                }))?;
                let turn = self.state.turn;
                let mut has_gain = false;
                for gain in self.state.operations.iter_mut().skip(operation_start) {
                    if gain.seat_id == actor
                        && operation_kind(gain)? == "gainInfluence"
                    {
                        gain.source_instance_id = Some(source_id.to_owned());
                        gain.effect_turn = Some(turn);
                        has_gain = true;
                    }
                }
                let rating_after = faction(&self.state, actor)?.influence_rating;
                if !has_gain && rating_after > rating_before {
                    self.record_benefit(json!({
                        "kind": "gainInfluence",
                        "seatId": actor,
                        "amount": rating_after - rating_before,
                        "sourceInstanceId": source_id,
                        "effectTurn": turn,
                    }))?;
                }
                Ok(())
            })();
            self.context.recording_event_effects = previous;
            result?;
        }
        let donor = self.name(donor);
        let recipient = self.name(actor);
        let amount = js::number_to_string(amount);
        self.log(
            "public",
            &format!("{donor} transfers {amount} influence to {recipient}."),
            None,
        )
    }

    // ts: Engine.queueInfluenceLossResponse
    /// The prompt that answers a queued entry stays guarded as `promptInfluenceLossResponse`.
    fn queue_influence_loss_response(&mut self, seat: &str) -> EngineResult<()> {
        if self.state.phase == PhaseName::Action {
            let order = self.turn_order();
            let cursor = usize::try_from(self.state.cursor).ok();
            if cursor
                .and_then(|cursor| order.get(cursor))
                .map(String::as_str)
                == Some(seat)
            {
                return Ok(());
            }
        }
        let mut entries: Vec<crate::model::InfluenceLossResponsesEntries> = Vec::new();
        for card in controlled(&self.state.instances, seat) {
            let Some(host) = self.contingency_host_live(card) else {
                continue;
            };
            if card.face_down
                && host.uncontrolled_global != Some(true)
                && !self.host_text_blanked(card)?
                && self.behavior(card)?.is_some_and(|behavior| {
                    behavior.contingency.as_ref().is_some_and(|contingency| {
                        super::sponsor_costs::js_name(&contingency.trigger).as_deref() == Some("loseInfluenceNotYourAction")
                    })
                })
            {
                entries.push(literal(json!({
                    "id": card.id, "generation": card.entry_generation,
                    "hostId": host.id, "hostGeneration": host.entry_generation,
                }))?);
            }
        }
        if entries.is_empty() {
            return Ok(());
        }
        let id = format!("influence-loss-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let event = literal(json!({
            "id": id, "seatId": seat, "turn": self.state.turn, "entries": entries, "revealed": [],
        }))?;
        self.state.influence_loss_responses.get_or_insert_default().push(event);
        Ok(())
    }

    // ts: Engine.noteConflictLoss
    fn note_conflict_loss(&mut self, seat: &str, conflict_id: &str) -> EngineResult<()> {
        let turn = self.state.turn;
        let mut history: Vec<LeadersWorldConflictLosses> = self
            .state
            .leaders_world_conflict_losses
            .iter()
            .flatten()
            .filter(|entry| entry.turn >= turn - 1)
            .cloned()
            .collect();
        let conflict = self.state.conflicts.iter().find(|c| c.id == conflict_id);
        if let Some(conflict) = conflict
            && !history.iter().any(|entry| {
                entry.turn == turn && entry.seat_id == seat && entry.conflict_id == conflict_id
            })
        {
            history.push(literal(json!({
                "turn": turn,
                "seatId": seat,
                "conflictId": conflict_id,
                "initiatorSeat": conflict.initiator_seat,
            }))?);
        }
        self.state.leaders_world_conflict_losses = Some(history);
        self.response_terror_transfer(seat, conflict_id)?;
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !source.neutralized
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|behavior| {
                    behavior.enhancement.as_ref().is_some_and(|enhancement| {
                        truthy(enhancement.conflict_loss_blocks_next_build)
                    })
                })
            {
                sources.push((source.id.clone(), source.entry_generation));
            }
        }
        let turn = JsNumber((self.state.turn + 1) as f64);
        let faction = self
            .state
            .factions
            .iter_mut()
            .find(|faction| faction.seat_id == seat)
            .ok_or(EngineError::Invariant("a seat is missing"))?;
        for (source_id, generation) in sources {
            let bans = faction.build_influence_bans.get_or_insert_with(Vec::new);
            if !bans.iter().any(|ban| {
                ban.turn == turn && ban.source_id == source_id && ban.source_generation.0 == generation as f64
            }) {
                bans.push(crate::model::FactionStateBuildInfluenceBans {
                    turn,
                    source_id,
                    source_generation: JsNumber(generation as f64),
                    conflict_id: conflict_id.to_owned(),
                });
            }
        }
        Ok(())
    }

    // ts: Engine.responseTerrorTransfer
    /// A seat that loses influence to a Terror Tactics conflict aimed at it transfers 1 more.
    fn response_terror_transfer(&mut self, seat: &str, conflict_id: &str) -> EngineResult<()> {
        let Some(conflict) = self.state.conflicts.iter().find(|c| c.id == conflict_id) else { return Ok(()) };
        if self.context.response_terror_loss
            || conflict.initiator_seat == seat
            || self.printed_conflict_is(conflict_id, |rule| truthy(rule.printed_influence_only))?
            || !self.active_turn_rules(TurnRuleKind::BlockTransfers).is_empty()
            || !self.conflict_targets_controller(conflict, seat)?
        {
            return Ok(());
        }
        let initiator = conflict.initiator_seat.clone();
        let sources: Vec<String> = self.response_sources(ResponseCardPolicy::Terror)?.into_iter()
            .filter(|source| source.controller_seat == initiator)
            .map(|source| source.id.clone())
            .collect();
        self.context.response_terror_loss = true;
        let result = (|| {
            for source in &sources {
                if faction(&self.state, seat)?.influence_rating > 3 {
                    let op = literal(json!({"op":"transferInfluenceFromTarget","amount":1}))?;
                    self.apply_ops(&initiator, source, &[op], &[format!("seat:{seat}")])?;
                }
            }
            Ok(())
        })();
        self.context.response_terror_loss = false;
        result
    }

    // ts: Engine.recordBenefit
    /// `partial` holds the operation's fields other than its ID, reversibility and contexts.
    pub(crate) fn record_benefit(&mut self, partial: Value) -> EngineResult<()> {
        self.record_benefit_with(partial, false)
    }

    /// `recordBenefit` with its `persist` flag, which keeps a record outside any context.
    pub(crate) fn record_benefit_with(
        &mut self,
        partial: Value,
        persist: bool,
    ) -> EngineResult<()> {
        let Value::Object(partial) = partial else {
            return Err(EngineError::Unrepresentable(
                "recordBenefit: the record is not an object".to_owned(),
            ));
        };
        // The record's own conflict and aftermath win over the context.
        let named = |key: &str| partial.get(key).and_then(Value::as_str).map(str::to_owned);
        let conflict_id = named("conflictId").or_else(|| self.context.conflict_reward_context_id.clone());
        let aftermath_id = named("aftermathPlayId").or_else(|| self.context.aftermath_play_context_id.clone());
        let power = partial.get("kind").and_then(Value::as_str) == Some("powerBonus");
        let recorded = persist || self.context.recording_event_effects || power;
        if conflict_id.is_none() && aftermath_id.is_none() && !recorded {
            return Ok(());
        }
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let mut record = serde_json::Map::new();
        record.insert("id".to_owned(), Value::from(format!("op-{serial}")));
        record.insert(
            "reversible".to_owned(),
            Value::from(
                conflict_id.is_some()
                    || aftermath_id.is_some()
                    || self.context.recording_event_effects,
            ),
        );
        record.insert("reversed".to_owned(), Value::from(false));
        if let Some(id) = conflict_id {
            record.insert("conflictId".to_owned(), Value::from(id));
        }
        if let Some(id) = aftermath_id {
            record.insert("aftermathPlayId".to_owned(), Value::from(id));
        }
        if let Some(source) = partial.get("sourceInstanceId").and_then(Value::as_str)
            && let Some(card) = self.state.instances.get(source)
        {
            record.insert(
                "sourceGeneration".to_owned(),
                Value::from(card.entry_generation),
            );
        }
        record.extend(partial);
        // A card rotated without a sequence: TypeScript's undefined, which the record leaves out.
        if record.get("effectSequence").is_some_and(Value::is_null) {
            record.shift_remove("effectSequence");
        }
        let record: OperationRecord = literal(Value::Object(record))?;
        self.state.operations.push(record);
        Ok(())
    }

    // ts: Engine.setUnrest
    pub(super) fn set_unrest(
        &mut self,
        seat: &str,
        proposed: f64,
        source_id: &str,
        actor: &str,
    ) -> EngineResult<()> {
        let entry = faction(&self.state, seat)?;
        let current = entry.unrest as f64;
        let raising = proposed > current;
        // ts: Engine.agendaRoundUnrestAttempt
        if raising {
            self.agenda_round_seeds_occurrence(seat)?;
        }
        // Unity: a face-down Unity on an inner-circle host may prevent the first raise.
        let unity_actor = self
            .context
            .conditional_effect_actor
            .clone()
            .or_else(|| self.context.executing_command.as_ref().map(|command| command.actor.clone()));
        if raising && current == 1.0 && self.state.phase == PhaseName::Action
            && let Some(unity_actor) = unity_actor.filter(|unity_actor| unity_actor != seat)
        {
            let mut unity = Vec::new();
            for card in self.state.instances.values() {
                if self.continuity_kind(card)? == Some(ContinuityCardPolicy::Unity)
                    && card.controller_seat == seat
                    && card.face_down
                    && self.in_play(card)
                    && !self.host_text_blanked(card)?
                {
                    unity.push(card.id.clone());
                }
            }
            for unity_id in unity {
                let Some(host) = self.contingency_host_live(self.instance(&unity_id)?) else {
                    continue;
                };
                if host.zone != ZoneName::InnerCircle {
                    continue;
                }
                let draw = self.loyal_to(host, Some("Drakh"))? || self.is_species_member(host, "Gaim")?;
                let mut options = vec![json!({"id": "decline", "label": "Allow the unrest increase"})];
                if self.payment_spendable(faction(&self.state, seat)?)? >= self.agenda_round_fee(seat)? {
                    options.push(json!({"id": "reveal", "label": "Reveal Unity to prevent the unrest increase"}));
                }
                let parts = vec![json!(seat), json!(safe_integer(proposed, "unrest")?), json!(self.state.turn)];
                let answer = self.continuity_rule_decision(seat, &unity_id, "unity", parts, options, false)?;
                if answer.as_deref() != Some("reveal") {
                    continue;
                }
                self.agenda_round_reveal(&unity_id, seat)?;
                self.instance_mut(&unity_id)?.face_down = false;
                self.remove_instance(&unity_id, ZoneName::Discard)?;
                // ts: the damage source; here the effect's source.
                let event = self.state.instances.get(source_id).map_or(Ok(false), |event| {
                    Ok::<_, EngineError>(self.def(event)?.primary_type == CardType::Event && event.converted_card_type.is_none())
                })?;
                if event {
                    let before = faction(&self.state, &unity_actor)?.unrest;
                    self.set_unrest(&unity_actor, before as f64 + 1.0, source_id, actor)?;
                    let after = faction(&self.state, &unity_actor)?.unrest;
                    self.record_unrest_change(&unity_actor, after - before)?;
                }
                if draw {
                    let op = literal(json!({"op": "drawCards", "amount": 2}))?;
                    self.apply_ops(seat, &unity_id, &[op], &[])?;
                }
                return Ok(());
            }
        }
        if raising && current < 5.0 {
            let connections = self
                .continuity_sources(ContinuityCardPolicy::Connections, false)?
                .into_iter()
                .find(|card| card.controller_seat == seat)
                .map(|card| card.id.clone());
            if let Some(connections) = connections {
                let mut options = vec![json!({"id": "decline", "label": "Allow the unrest increase"})];
                if self.payment_spendable(faction(&self.state, seat)?)? >= 7.0 {
                    options.push(json!({"id": "pay", "label": "Apply 7 influence to prevent the increase"}));
                }
                let parts = vec![json!(seat), json!(safe_integer(proposed, "unrest")?), json!(self.state.turn)];
                let answer = self.continuity_rule_decision(seat, &connections, "connections", parts, options, false)?;
                if answer.as_deref() == Some("pay") {
                    if let Some(error) = self.pay_influence(seat, 7.0)? {
                        return Err(EngineError::Rejected(error));
                    }
                    return Ok(());
                }
            }
        }
        let source = self.state.instances.get(source_id);
        if let Some(source) = source
            && self.def(source)?.primary_type == CardType::Event
            && source.converted_card_type.is_none()
            && actor != seat
        {
            for agenda in controlled(&self.state.instances, seat) {
                if agenda.zone == ZoneName::Agenda && !agenda.face_down && !self.host_text_blanked(agenda)?
                    && self.behavior(agenda)?.is_some_and(|behavior| {
                        behavior.agenda.as_ref().and_then(|agenda| agenda.faction_service)
                            == Some(crate::model::AgendaBehaviorFactionService::Eye)
                    })
                {
                    return Ok(());
                }
            }
        }
        if raising && proposed > 5.0 {
            // ts: Engine.pressureSources("insurrection")
            let mut sources = 0;
            for source in self.state.instances.values() {
                if self.in_play(source) && self.behavior(source)?.is_some_and(|behavior| {
                    behavior.enhancement.as_ref().is_some_and(|rule| rule.insurrection == Some(true))
                }) && !self.host_text_blanked(source)? {
                    sources += 1;
                }
            }
            for _ in 0..sources {
                let own = self.state.phase == PhaseName::Action && {
                    let order = self.turn_order();
                    let current_seat = match self.state.action_opportunity_seat.clone() {
                        Some(opportunity) => Some(opportunity),
                        None if order.is_empty() => None,
                        None => usize::try_from(self.state.cursor)
                            .ok()
                            .and_then(|cursor| order.get(cursor % order.len()))
                            .cloned(),
                    };
                    current_seat.as_deref() == Some(seat)
                };
                // The loss is caused by this enhancement, never by the unrest-producing conflict.
                self.lose_rating_from(seat, if own { 2.0 } else { 1.0 }, 3.0, Some(None))?;
            }
        }
        let entry = faction(&self.state, seat)?;
        let maximum = self.politics_maximum_unrest(entry)? as f64;
        let floor = js::min(5.0, 1.0 + self.continuity_culture_count(entry)?);
        // ts: clampTension
        let clamped = js::max(1.0, js::min(5.0, proposed));
        let next = safe_integer(js::min(maximum, js::max(floor, clamped)), "unrest")?;
        let entry = self
            .state
            .factions
            .iter_mut()
            .find(|entry| entry.seat_id == seat)
            .ok_or(EngineError::Invariant("a seat is missing"))?;
        entry.unrest = next;
        Ok(())
    }

    // ts: Engine.recordUnrestChange
    pub(super) fn record_unrest_change(&mut self, seat: &str, amount: i64) -> EngineResult<()> {
        if amount == 0 {
            return Ok(());
        }
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let unrest = faction(&self.state, seat)?.unrest;
        let record: DirectedChangeRecord = literal(json!({
            "id": format!("chg-{serial}"),
            "kind": "unrest",
            "actionOrdinals": self.state.action_ordinal,
            "before": unrest - amount,
            "unrestSeatId": seat,
            "turn": self.state.turn,
            "amount": amount,
            "sequence": self.state.sequence,
            "reversed": false,
        }))?;
        self.state.change_log.push(record);
        self.discard_unrest_aftermaths(seat)
    }

    pub(super) fn discard_unrest_aftermaths(&mut self, seat: &str) -> EngineResult<()> {
        // ts: Engine.discardAftermathsOnHostFactionUnrest
        self.with_discard_batch(|engine| {
            let unrest = faction(&engine.state, seat)?.unrest as f64;
            for id in engine.instance_ids() {
                let card = engine.instance(&id)?;
                if !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle) {
                    continue;
                }
                let threshold = engine.behavior(card)?.and_then(|behavior| {
                    behavior.aftermath.as_ref()?.discard_when_host_faction_unrest_below
                });
                let Some(threshold) = threshold else {
                    continue;
                };
                if unrest >= threshold.0 || !card.attached_to.as_deref()
                    .and_then(|host| engine.state.instances.get(host))
                    .is_some_and(|host| host.controller_seat == seat)
                {
                    continue;
                }
                engine.remove_instance(&id, ZoneName::Discard)?;
                engine.instance_mut(&id)?.face_down = false;
                let definition = engine.def(engine.instance(&id)?)?;
                let threshold = js::number_to_string(threshold.0);
                engine.log("public", &format!("{} is discarded (unrest below {threshold}).", definition.name), None)?;
            }
            Ok(())
        })
    }
}

/// The serialized name of an operation's kind.
pub(super) fn operation_kind(operation: &OperationRecord) -> EngineResult<String> {
    serde_json::to_value(operation.kind)
        .ok()
        .and_then(|value| value.as_str().map(str::to_owned))
        .ok_or(EngineError::Invariant(
            "an operation kind did not serialize",
        ))
}

/// The targets as the borrowed names `targetSeat` reads.
fn borrowed(targets: &[String]) -> Vec<&str> {
    targets.iter().map(String::as_str).collect()
}
