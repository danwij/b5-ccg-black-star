//! Event influence costs: `eventInfluenceCost` and the surcharges, discounts and entry fees it
//! adds, as the event selection prompt quotes them.
//!
//! `activeTurnRules` checks `sourceAppliesToRecipientScope`, which reads the module-level effect
//! recipient. Engine methods run with no recipient (see [`Engine::reader`]), so every rule applies
//! to the scope, as in TypeScript between stat reads.

use super::content::BehaviorCow;
use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{action_active, active_factions, controlled, faction},
};
use crate::model::{CardType, EventBehavior, 
    AgendaBehaviorAgendaRoundPolicy, CardDefinition, CardInstance,
    CharacterBehaviorLeadersWorldCharacter, ConflictModifierKind, ConflictState,
    ConflictStateStatus, ContinuityCardPolicy, EntryPolicyEventKind, EventBehaviorConflictControl,
    EventBehaviorEffectTextCost, EventBehaviorEntryEconomy, EventBehaviorPoliticalIntervention,
    FactionState, MarkAmount, MarkName, NextCardCostOrRestoreTextOrInterceptInfluence,
    OngoingCardPolicy, OngoingSponsorships, ParticipantTacticKind, TurnRuleEffect, TurnRuleKind,
    js,
};

/// An array length as a JavaScript number.
fn length(count: usize) -> f64 {
    count as f64
}

// ts: isZathrasCharacter, isZathrasFamilyCard, isCurrentZathrasCharacter (zathras-family.ts)
const ZATHRAS_NAMES: &[&str] = &[
    "zathras",
    "z'athras",
    "za'thras",
    "zat'hras",
    "zath'ras",
    "zathr'as",
    "zathra's",
    "zathras'",
    "zathras who was",
];

/// JavaScript's `\s` (and `trim`'s) characters: WhiteSpace and LineTerminator.
fn js_space(character: char) -> bool {
    matches!(
        character,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
    )
}

/// ts: canonicalName (zathras-family.ts): trimmed, single-spaced, straight apostrophes, lower case
/// (`toLowerCase` is Unicode default lower casing in both languages, final sigma included).
fn canonical_name(name: &str) -> EngineResult<String> {
    let replaced: String = name
        .chars()
        .map(|character| match character {
            '\u{2018}' | '\u{2019}' => '\'',
            other => other,
        })
        .collect();
    Ok(replaced
        .split(js_space)
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase())
}

pub(crate) fn is_zathras_character(definition: &CardDefinition) -> EngineResult<bool> {
    Ok(definition.primary_type == CardType::Character
        && ZATHRAS_NAMES.contains(&canonical_name(&definition.name)?.as_str()))
}

pub(crate) fn is_zathras_family_card(definition: &CardDefinition) -> EngineResult<bool> {
    Ok(is_zathras_character(definition)?
        || (definition.primary_type == CardType::Group
            && canonical_name(&definition.name)? == "the family zathras"))
}

impl Engine {
    /// `getBehavior(definition.behaviorRefsByRuleset[rulesetId])`.
    pub(crate) fn definition_behavior(
        &self,
        definition: &CardDefinition,
    ) -> EngineResult<Option<BehaviorCow>> {
        get_behavior(
            definition
                .behavior_refs_by_ruleset
                .get(&self.state.manifest.ruleset_id)
                .map(String::as_str),
        )
    }

    // ts: Engine.isCurrentZathrasCharacter
    pub(super) fn is_current_zathras_character(&self, card: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(card)?;
        // A converted type is an enhancement, contingency or aftermath, never a character.
        let current = card.converted_card_type.is_none()
            && definition.primary_type == CardType::Character;
        Ok(current && is_zathras_family_card(&definition)?)
    }

    // ts: Engine.activeTurnRules
    /// This turn's live rules of one kind whose source applies to the current recipient scope.
    pub(crate) fn active_turn_rules(&self, kind: TurnRuleKind) -> Vec<&TurnRuleEffect> {
        self.state
            .turn_rules
            .iter()
            .flatten()
            .filter(|effect| {
                effect.kind == kind
                    && action_active(&self.state, effect.card_action_id.as_deref())
                    && effect.start_turn <= self.state.turn
                    && effect.end_turn >= self.state.turn
            })
            .collect()
    }

    // ts: Engine.actionChanceOrdinal
    pub(crate) fn action_chance_ordinal(&self, actor: &str) -> i64 {
        match self.state.action_chances.as_ref() {
            None => self.state.action_ordinal.get(actor).copied().unwrap_or(0),
            Some(chances) => chances
                .get(actor)
                .filter(|chance| chance.turn == self.state.turn)
                .map_or(0, |chance| chance.count),
        }
    }

    // ts: Engine.abilityTradeCharacters
    /// The actor's characters in play, each with whether it qualifies for the trade's boost.
    pub(crate) fn ability_trade_characters(
        &self,
        actor: &str,
        event: &EventBehavior,
    ) -> EngineResult<Vec<(String, bool)>> {
        let mut characters = Vec::new();
        let Some(spec) = &event.ability_trade else {
            return Ok(characters);
        };
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card) {
                continue;
            }
            let definition = self.def(card)?;
            if definition.primary_type != CardType::Character {
                continue;
            }
            let qualifies = if spec.teeps == Some(true) {
                self.is_teep(card)?
            } else {
                self.reader()
                    .current_ability(card, definition.as_ref(), spec.ability)?
                    > 0.0
            };
            characters.push((card.id.clone(), qualifies));
        }
        Ok(characters)
    }

    // ts: Engine.zathrasPlayCount
    pub(crate) fn zathras_play_count(&self, actor: &str) -> usize {
        let state = &self.state;
        state
            .event_plays
            .iter()
            .filter(|play| play.player_seat == actor)
            .count()
            + state
                .aftermath_plays
                .iter()
                .filter(|play| play.player_seat == actor)
                .count()
            + state
                .sponsored_card_history
                .iter()
                .flatten()
                .filter(|play| play.player_seat == actor)
                .count()
            + state
                .special_card_play_history
                .iter()
                .flatten()
                .filter(|play| play.player_seat == actor)
                .count()
            + state
                .conflicts
                .iter()
                .filter(|conflict| {
                    conflict.initiator_seat == actor
                        && js::truthy_str(conflict.card_instance_id.as_deref())
                })
                .count()
    }

    // ts: Engine.zathrasNextCardCost
    pub(crate) fn zathras_next_card_cost(&self, actor: &str, definition: Option<&CardDefinition>) -> f64 {
        if definition.is_some_and(|definition| {
            definition.printed_cost.is_none()
                || definition.undefined_influence_cost.unwrap_or(false)
        }) {
            return 0.0;
        }
        let plays = self.zathras_play_count(actor);
        length(
            self.state
                .zathras_effects
                .iter()
                .flatten()
                .filter(|effect| {
                    effect.kind == NextCardCostOrRestoreTextOrInterceptInfluence::NextCardCost
                        && effect.target == actor
                        && effect.turn == self.state.turn
                        && action_active(&self.state, effect.card_action_id.as_deref())
                        && effect.observed_plays.is_some_and(|observed| {
                            usize::try_from(observed).is_ok_and(|observed| observed == plays)
                        })
                })
                .count(),
        )
    }

    // ts: Engine.nextCardSaving
    pub(crate) fn next_card_saving(&self, actor: &str) -> f64 {
        let plays = self.zathras_play_count(actor);
        2.0 * length(
            self.active_turn_rules(TurnRuleKind::NextCardSaving)
                .into_iter()
                .filter(|rule| {
                    rule.actor_seat.as_deref() == Some(actor)
                        && rule.observed_plays.is_some_and(|observed| {
                            usize::try_from(observed).is_ok_and(|observed| observed == plays)
                        })
                })
                .count(),
        )
    }

    // ts: Engine.eventGlobalCostSurcharge
    pub(crate) fn event_global_cost_surcharge(&self) -> f64 {
        if self.context.event_cost_application_only.get() {
            return 0.0;
        }
        length(
            self.active_turn_rules(TurnRuleKind::EventCostSurcharge)
                .len(),
        )
    }

    // ts: Engine.unrestPlaySurcharge
    /// A persistent cost policy evaluates the target faction's current unrest at each payment.
    pub(crate) fn unrest_play_surcharge(&self, actor: &str) -> EngineResult<f64> {
        if self.context.event_cost_application_only.get() {
            return Ok(0.0);
        }
        let rules = self
            .active_turn_rules(TurnRuleKind::UnrestPlaySurcharge)
            .into_iter()
            .filter(|rule| rule.target_seat.as_deref() == Some(actor))
            .count();
        Ok(length(rules) * faction(&self.state, actor)?.unrest as f64)
    }

    /// `definitionPlayedMark(definitionId, mark)` with a definition ID: the printed catalog entry.
    pub(crate) fn definition_id_played_mark(&self, id: &str, mark: MarkName) -> EngineResult<bool> {
        match self.content.definition(id) {
            Some(definition) => self.definition_played_mark(Some(definition), mark),
            None => Ok(false),
        }
    }

    // ts: Engine.shadowCardSurcharge
    pub(crate) fn shadow_card_surcharge(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
    ) -> EngineResult<f64> {
        if self.context.event_cost_application_only.get() {
            return Ok(0.0);
        }
        let resolved = self.definition_behavior(definition)?;
        let resolved = resolved.as_deref();
        let gate = resolved.and_then(|b| {
            b.event
                .as_ref()
                .and_then(|e| e.require_faction_marks.as_ref())
                .or_else(|| {
                    b.conflict
                        .as_ref()
                        .and_then(|e| e.require_faction_marks.as_ref())
                })
                .or_else(|| {
                    b.character
                        .as_ref()
                        .and_then(|e| e.sponsor_marks_required.as_ref())
                })
                .or_else(|| {
                    b.fleet
                        .as_ref()
                        .and_then(|e| e.sponsor_marks_required.as_ref())
                })
                .or_else(|| {
                    b.group
                        .as_ref()
                        .and_then(|e| e.sponsor_marks_required.as_ref())
                })
                .or_else(|| {
                    b.enhancement
                        .as_ref()
                        .and_then(|e| e.sponsor_marks_required.as_ref())
                })
                .or_else(|| {
                    b.aftermath
                        .as_ref()
                        .and_then(|e| e.require_faction_marks.as_ref())
                })
        });
        let requires_shadow = gate
            .is_some_and(|gate| gate.mark == MarkName::Shadow && gate.amount > 0)
            || resolved.and_then(|b| b.event.as_ref()?.purge_mark_cost) == Some(MarkName::Shadow)
            || resolved
                .and_then(|b| b.played_mark_requirements.as_ref())
                .is_some_and(|marks| marks.contains(&MarkName::Shadow));
        let next = self.zathras_next_card_cost(&seat.seat_id, Some(definition));
        if !requires_shadow {
            return Ok(next);
        }
        let mut sources = 0usize;
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|behavior| {
                    behavior
                        .enhancement
                        .as_ref()
                        .is_some_and(|e| e.shadow_requirement_unrest_surcharge.unwrap_or(false))
                })
            {
                sources += 1;
            }
        }
        Ok(next + 2.0 * seat.unrest as f64 * length(sources))
    }

    // ts: Engine.factionEnhancementTargets
    /// `factionEnhancementSeats` (faction-enhancement-targets.ts) with the engine's context: live
    /// text is unblanked host text, identity the effective identity key, and a default target for
    /// enhancements that boost the controller's fleets.
    pub(crate) fn faction_enhancement_targets(
        &self,
        source: &CardInstance,
    ) -> EngineResult<Vec<String>> {
        let state = &self.state;
        if !self.in_play(source) {
            return Ok(Vec::new());
        }
        let live = |seat: &str| {
            state
                .factions
                .iter()
                .any(|entry| entry.seat_id == seat && !entry.eliminated)
        };
        if let Some(treaty) = source
            .defense_treaty
            .as_ref()
            .filter(|treaty| treaty.generation == source.entry_generation)
        {
            let (first, second) = treaty.beneficiaries.as_ref().unwrap_or(&treaty.seats);
            let mut seats: Vec<String> = Vec::new();
            for seat in [first, second] {
                if !seats.contains(seat) {
                    seats.push(seat.clone());
                }
            }
            return Ok(seats.into_iter().filter(|seat| live(seat)).collect());
        }
        if source.isa_enhancement_relay.is_some() {
            return self.relay_seat_targets(source);
        }
        let target = match source.enhanced_faction_seat.as_deref() {
            Some(seat) => Some(seat.to_owned()),
            None => self
                .behavior(source)?
                .is_some_and(|behavior| {
                    behavior
                        .enhancement
                        .as_ref()
                        .is_some_and(|e| e.controlled_fleets_military_while.is_some())
                })
                .then(|| source.controller_seat.clone()),
        };
        let Some(target) = target.filter(|target| !target.is_empty() && live(target)) else {
            return Ok(Vec::new());
        };
        let identity = self.def(source)?.identity_key.clone();
        for other in state.instances.values() {
            if other.id == source.id || other.isa_enhancement_relay.is_none() {
                continue;
            }
            if self.def(other)?.identity_key == identity
                && self.relay_seat_targets(other)?.contains(&target)
            {
                return Ok(Vec::new());
            }
        }
        Ok(vec![target])
    }

    // ts: relaySeats (faction-enhancement-targets.ts), with unblanked host text as live text
    fn relay_seat_targets(&self, source: &CardInstance) -> EngineResult<Vec<String>> {
        let state = &self.state;
        let Some(receipt) = source.isa_enhancement_relay.as_ref() else {
            return Ok(Vec::new());
        };
        if !self.in_play(source)
            || source.attached_to.as_deref() != Some(receipt.host_id.as_str())
            || !state.isa.exists
        {
            return Ok(Vec::new());
        }
        let Some(host) = state.instances.get(&receipt.host_id) else {
            return Ok(Vec::new());
        };
        if !self.in_play(host)
            || host.face_down
            || host.entry_generation != receipt.host_generation
            || self.host_text_blanked(host)?
        {
            return Ok(Vec::new());
        }
        let mut seats: Vec<String> = Vec::new();
        for seat in &state.isa.members {
            if !seats.contains(seat)
                && state
                    .factions
                    .iter()
                    .any(|entry| &entry.seat_id == seat && !entry.eliminated)
            {
                seats.push(seat.clone());
            }
        }
        Ok(seats)
    }

    // ts: Engine.markRequiredPlayDiscount
    pub(crate) fn mark_required_play_discount(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
    ) -> EngineResult<f64> {
        if definition.printed_cost.is_none() || definition.undefined_influence_cost.unwrap_or(false)
        {
            return Ok(0.0);
        }
        let requires = self.definition_played_mark(Some(definition), MarkName::Shadow)?
            || definition.id == "owner:1732";
        let provides = definition.marks_granted.shadow.unwrap_or(0) > 0
            || definition.printed_marks.shadow.unwrap_or(0) > 0;
        let mut discount = if requires
            && self
                .active_agenda(seat)?
                .is_some_and(|agenda| agenda.shadow_required_play_discount.unwrap_or(false))
        {
            self.faction_mark_total(seat, MarkName::Shadow)?
        } else {
            0.0
        };
        if requires {
            for source in self.state.instances.values() {
                if self.in_play(source)
                    && self
                        .faction_enhancement_targets(source)?
                        .contains(&seat.seat_id)
                    && !self.host_text_blanked(source)?
                {
                    discount += self
                        .behavior(source)?
                        .and_then(|behavior| {
                            behavior.enhancement.as_ref()?.shadow_required_play_discount
                        })
                        .map_or(0.0, f64::from);
                }
            }
        }
        if requires || provides {
            discount += self
                .state
                .global_shadow_discounts
                .iter()
                .flatten()
                .filter(|entry| {
                    entry.turn == self.state.turn
                        && action_active(&self.state, entry.card_action_id.as_deref())
                })
                .fold(0.0, |total, entry| total + entry.amount as f64);
        }
        Ok(discount + self.next_card_saving(&seat.seat_id))
    }

    // ts: Engine.ancientTargetDiscount
    pub(crate) fn ancient_target_discount(
        &self,
        definition: &CardDefinition,
        target_id: Option<&str>,
    ) -> EngineResult<f64> {
        let Some(target_id) = target_id.filter(|id| !id.is_empty()) else {
            return Ok(0.0);
        };
        if definition.printed_cost.is_none() || definition.undefined_influence_cost.unwrap_or(false)
        {
            return Ok(0.0);
        }
        let card = self.state.instances.get(target_id);
        let seat_id = match target_id.strip_prefix("seat:") {
            Some(seat) => Some(seat.to_owned()),
            None => card.and_then(|card| {
                card.enhanced_faction_seat
                    .clone()
                    .or_else(|| Some(card.controller_seat.clone()))
            }),
        };
        let Some(seat_id) = seat_id.filter(|seat| !seat.is_empty()) else {
            return Ok(0.0);
        };
        let seat = faction(&self.state, &seat_id)?;
        let shadow = self.definition_played_mark(Some(definition), MarkName::Shadow)?;
        let vorlon = self.definition_played_mark(Some(definition), MarkName::Vorlon)?;
        let sources = self
            .continuity_sources(ContinuityCardPolicy::Ancient, false)?
            .len();
        if sources == 0 {
            // The mark totals are pure reads multiplied by zero.
            return Ok(0.0);
        }
        let shadow_part = if shadow {
            js::floor(self.faction_mark_total(seat, MarkName::Vorlon)? / 2.0)
        } else {
            0.0
        };
        let vorlon_part = if vorlon {
            js::floor(self.faction_mark_total(seat, MarkName::Shadow)? / 2.0)
        } else {
            0.0
        };
        Ok(length(sources) * (shadow_part + vorlon_part))
    }

    // ts: Engine.aidActive
    pub(crate) fn aid_active(&self, actor: &str) -> EngineResult<bool> {
        let seat = faction(&self.state, actor)?;
        let granted = self
            .active_turn_rules(TurnRuleKind::TemporaryAid)
            .into_iter()
            .any(|rule| {
                rule.actor_seat.as_deref() == Some(actor) && !rule.aid_disabled.unwrap_or(false)
            });
        Ok(granted
            && self.faction_mark_total(seat, MarkName::Shadow)? == 0.0
            && self.faction_mark_total(seat, MarkName::Vorlon)? == 0.0)
    }

    // ts: Engine.aidRequirements
    fn aid_requirements(&self, definition: &CardDefinition) -> EngineResult<Vec<MarkAmount>> {
        let Some(b) = self.definition_behavior(definition)? else {
            return Ok(Vec::new());
        };
        let mut gates: Vec<Option<MarkAmount>> = vec![
            b.event
                .as_ref()
                .and_then(|x| x.require_faction_marks.clone()),
            b.conflict
                .as_ref()
                .and_then(|x| x.require_faction_marks.clone()),
            b.character
                .as_ref()
                .and_then(|x| x.sponsor_marks_required.clone()),
            b.character
                .as_ref()
                .and_then(|x| x.entry_faction_marks_required.clone()),
            b.fleet
                .as_ref()
                .and_then(|x| x.sponsor_marks_required.clone()),
            b.group
                .as_ref()
                .and_then(|x| x.sponsor_marks_required.clone()),
            b.enhancement
                .as_ref()
                .and_then(|x| x.sponsor_marks_required.clone()),
            b.agenda
                .as_ref()
                .and_then(|x| x.sponsor_marks_required.clone()),
            b.aftermath
                .as_ref()
                .and_then(|x| x.require_faction_marks.clone()),
            b.aftermath
                .as_ref()
                .and_then(|x| x.require_actor_faction_marks.clone()),
            b.location
                .as_ref()
                .and_then(|x| x.sponsor_marks_required.clone()),
        ];
        if b.character
            .as_ref()
            .is_some_and(|x| x.entilzha_entry_gate.unwrap_or(false))
        {
            gates.push(Some(MarkAmount {
                mark: MarkName::Vorlon,
                amount: 3,
            }));
        }
        Ok(gates
            .into_iter()
            .flatten()
            .filter(|gate| {
                gate.amount > 0 && matches!(gate.mark, MarkName::Shadow | MarkName::Vorlon)
            })
            .collect())
    }

    // ts: Engine.leadersWorldSources
    pub(super) fn leaders_world_sources(
        &self,
        kind: CharacterBehaviorLeadersWorldCharacter,
    ) -> EngineResult<Vec<&CardInstance>> {
        let mut sources = Vec::new();
        for card in self.state.instances.values() {
            if self.in_play(card)
                && !card.face_down
                && !self.host_text_blanked(card)?
                && self
                    .behavior(card)?
                    .and_then(|behavior| behavior.character.as_ref()?.leaders_world_character)
                    == Some(kind)
            {
                sources.push(card);
            }
        }
        Ok(sources)
    }

    // ts: Engine.readyVorlonRequirementIncrease
    pub(crate) fn ready_vorlon_requirement_increase(&self) -> EngineResult<f64> {
        let mut sum = 0.0;
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !source.face_down
                && !source.rotated
                && !source.neutralized
                && !self.host_text_blanked(source)?
            {
                sum += self
                    .behavior(source)?
                    .and_then(|behavior| {
                        behavior
                            .character
                            .as_ref()?
                            .ready_vorlon_requirement_increase
                    })
                    .map_or(0.0, |amount| amount.0);
            }
        }
        Ok(sum)
    }

    // ts: Engine.requiredPlayMarks
    pub(crate) fn required_play_marks(&self, need: &MarkAmount, extra: f64) -> EngineResult<f64> {
        let increase = if need.mark == MarkName::Vorlon && need.amount > 0 {
            self.ready_vorlon_requirement_increase()?
        } else {
            0.0
        };
        let amount = need.amount as f64 + extra + increase;
        if need.mark == MarkName::Vorlon
            && amount > 0.0
            && !self
                .leaders_world_sources(CharacterBehaviorLeadersWorldCharacter::Kosh)?
                .is_empty()
        {
            return Ok(js::max(1.0, amount - 2.0));
        }
        Ok(amount)
    }

    // ts: Engine.aidEntryFee
    /// Under Temporary Aid, the largest shadow and Vorlon mark requirements are paid in influence.
    /// The quote is recorded for `recordAidEntryPayment`.
    pub(crate) fn aid_entry_fee(
        &self,
        actor: &str,
        definition: &CardDefinition,
        target_id: Option<&str>,
    ) -> EngineResult<f64> {
        let mut amount = 0.0;
        if self.aid_active(actor)? {
            let key = target_id.unwrap_or("");
            let target_seat = match self.state.instances.get(key) {
                Some(card) => Some(card.controller_seat.clone()),
                None => self
                    .state
                    .factions
                    .iter()
                    .find(|entry| Some(entry.seat_id.as_str()) == target_id)
                    .map(|entry| entry.seat_id.clone()),
            };
            for mark in [MarkName::Shadow, MarkName::Vorlon] {
                let gates: Vec<MarkAmount> = self
                    .aid_requirements(definition)?
                    .into_iter()
                    .filter(|gate| gate.mark == mark)
                    .collect();
                if gates.is_empty() {
                    continue;
                }
                let mut extra = 0.0;
                if let Some(seat) = target_seat.as_deref().filter(|seat| !seat.is_empty()) {
                    for card in self.state.instances.values() {
                        if self.in_play(card)
                            && !self.host_text_blanked(card)?
                            && card.controller_seat == seat
                        {
                            let spec = self.behavior(card)?.and_then(|behavior| {
                                behavior
                                    .character
                                    .as_ref()?
                                    .targeted_mark_requirement_increase
                                    .clone()
                            });
                            if let Some(spec) = spec.filter(|spec| spec.mark == mark) {
                                extra += spec.amount as f64;
                            }
                        }
                    }
                }
                let mut largest = f64::NEG_INFINITY;
                for gate in &gates {
                    largest = js::max(largest, self.required_play_marks(gate, extra)?);
                }
                amount += largest;
            }
        }
        self.context
            .aid_quoted_fees
            .borrow_mut()
            .insert(format!("{actor}:{}", definition.id), amount);
        Ok(amount)
    }

    // ts: Engine.agendaRoundFee
    pub(crate) fn agenda_round_fee(&self, actor: &str) -> EngineResult<f64> {
        if self
            .agenda_round_sources(AgendaBehaviorAgendaRoundPolicy::Mobilization, Some(actor))?
            .is_empty()
        {
            return Ok(0.0);
        }
        Ok(faction(&self.state, actor)?.unrest as f64)
    }

    // ts: Engine.technoMageCount
    pub(crate) fn techno_mage_count(&self, actor: &str) -> EngineResult<f64> {
        let mut count = 0usize;
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card) {
                continue;
            }
            let kind = self.def(card)?.primary_type;
            if !matches!(
                kind,
                CardType::Character | CardType::Fleet
            ) {
                continue;
            }
            if self
                .effective_bold_traits(card)?
                .iter()
                .any(|trait_name| js::contains_word_ignore_ascii_case(trait_name, "Techno-mage"))
            {
                count += 1;
            }
        }
        Ok(length(count))
    }

    // ts: Engine.ongoingTauntsRecord
    pub(super) fn ongoing_taunts_record(
        &self,
        actor: &str,
        target: Option<&CardInstance>,
    ) -> Option<&OngoingSponsorships> {
        let target = target?;
        if !self.in_play(target) || target.face_down {
            return None;
        }
        let last = self
            .state
            .last_chance_sequence
            .get(actor)
            .copied()
            .unwrap_or(-1);
        self.state
            .ongoing_sponsorships
            .iter()
            .flatten()
            .rev()
            .find(|record| {
                record.target_id == target.id
                    && record.generation == target.entry_generation
                    && record.actor != actor
                    && record.sequence > last
            })
    }

    // ts: Engine.changePlanCharacters
    pub(crate) fn change_plan_characters(&self, actor: &str, conflict: &ConflictState) -> EngineResult<Vec<String>> {
        let mut ids: Vec<&str> = Vec::new();
        for entry in &conflict.commitments {
            if action_active(&self.state, entry.card_action_id.as_deref())
                && !ids.contains(&entry.instance_id.as_str())
            {
                ids.push(&entry.instance_id);
            }
        }
        let mut found = Vec::new();
        for id in ids {
            let Some(card) = self.state.instances.get(id) else {
                continue;
            };
            if self.in_play(card)
                && card.controller_seat == actor
                && self.def(card)?.primary_type == CardType::Character
                && conflict.commitments.iter().any(|entry| {
                    entry.instance_id == card.id
                        && entry
                            .entry_generation
                            .is_none_or(|generation| generation == card.entry_generation)
                })
            {
                found.push(card.id.clone());
            }
        }
        Ok(found)
    }

    // ts: Engine.turnInfluenceGains
    pub(crate) fn turn_influence_gains(&self, seat_id: &str) -> f64 {
        self.state
            .operations
            .iter()
            .filter(|operation| {
                operation.kind == crate::model::OperationKind::GainInfluence
                    && operation.seat_id == seat_id
                    && operation.effect_turn == Some(self.state.turn)
                    && !operation.reversed
            })
            .fold(0.0, |total, operation| total + operation.amount as f64)
    }

    // ts: Engine.turnOrder
    pub(crate) fn turn_order(&self) -> Vec<String> {
        let base: Vec<&String> = if self.state.initiative.is_empty() {
            self.state
                .factions
                .iter()
                .map(|seat| &seat.seat_id)
                .collect()
        } else {
            self.state.initiative.iter().collect()
        };
        let order: Vec<String> = base
            .into_iter()
            .filter(|seat_id| active_factions(&self.state).any(|seat| &seat.seat_id == *seat_id))
            .cloned()
            .collect();
        let first = if self.state.phase == crate::model::PhaseName::Action {
            self.state.action_first_seat.as_deref()
        } else {
            None
        };
        match first
            .filter(|first| js::truthy_str(Some(first)) && order.iter().any(|id| id == first))
        {
            Some(first) => std::iter::once(first.to_owned())
                .chain(order.iter().filter(|id| *id != first).cloned())
                .collect(),
            None => order,
        }
    }

    // ts: Engine.targetSeat
    pub(crate) fn target_seat(&self, targets: &[&str], actor: &str) -> String {
        let raw = targets.first().copied().unwrap_or("");
        if let Some(seat) = raw.strip_prefix("seat:") {
            return seat.to_owned();
        }
        let card = if raw.is_empty() {
            None
        } else {
            self.state.instances.get(raw)
        };
        if let Some(card) = card.filter(|card| !card.controller_seat.is_empty()) {
            return card.controller_seat.clone();
        }
        self.turn_order()
            .into_iter()
            .find(|seat| seat != actor)
            .unwrap_or_else(|| actor.to_owned())
    }

    // ts: Engine.nightwatchOrCorps
    pub(crate) fn nightwatch_or_corps(&self, card: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(card)?;
        for name in ["Nightwatch", "Psi Corps"] {
            if self.has_character_trait(Some(card), &definition, name)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.eventEffectTextCost
    /// The influence an event's effect text adds to its printed cost.
    pub(crate) fn event_effect_text_cost(
        &self,
        source: &CardInstance,
        target_id: Option<&str>,
        actor: &str,
    ) -> EngineResult<f64> {
        let behavior = self.behavior(source)?;
        let event = behavior
            .as_ref()
            .and_then(|behavior| behavior.event.as_ref());
        let target_given = target_id.is_some_and(|id| !id.is_empty());
        if let Some(event) = event {
            if let Some(recovery) = event.recovery_event {
                let ideals = recovery == crate::model::RecoveryEventKind::Ideals;
                let returned = source
                    .recovery_event_choice
                    .as_ref()
                    .is_some_and(|choice| choice.return_paid.unwrap_or(false));
                return Ok(if ideals { 10.0 } else { 0.0 } + if returned { 5.0 } else { 0.0 });
            }
            match event.effect_text_cost {
                Some(EventBehaviorEffectTextCost::Delegate) => {
                    return Ok(source
                        .faction_event_choice
                        .as_ref()
                        .map_or(0.0, |choice| length(choice.entries.len())));
                }
                Some(EventBehaviorEffectTextCost::Resigned) => {
                    return Ok(5.0 * source.resigned_turns.map_or(0.0, |turns| turns.0));
                }
                Some(EventBehaviorEffectTextCost::Destiny) => {
                    return Ok(event.destiny_mode.map_or(0.0, |mode| mode.0));
                }
                _ => {}
            }
            if event.participant_tactic == Some(ParticipantTacticKind::Predest)
                && let Some(choice) = source.participant_tactic_choice.as_ref()
            {
                return self.predest_half_cost(&choice.target_id);
            }
            if event.entry_economy == Some(EventBehaviorEntryEconomy::Liberating) && target_given {
                let seat = self.target_seat(&[target_id.unwrap_or_default()], actor);
                return Ok(5.0 * self.liberating_amount(&seat)? as f64);
            }
            if event.target_printed_military_payment.unwrap_or(false) && target_given {
                let id = target_id.unwrap_or("");
                let target = self
                    .state
                    .instances
                    .get(id)
                    .ok_or(EngineError::Unsupported(
                        "eventEffectTextCost: missing target",
                    ))?;
                let printed = self.def(target)?.printed_abilities.military.unwrap_or(0);
                let delta = target.printed_delta.military.unwrap_or(0);
                return Ok(js::max(0.0, (printed + delta) as f64));
            }
            if event.political_intervention == Some(EventBehaviorPoliticalIntervention::Truce) {
                return Ok(source
                    .political_event_choice
                    .as_ref()
                    .map_or(0.0, |choice| choice.amount.map_or(0.0, |amount| amount.0)));
            }
            if let Some(multiple) = event
                .target_turn_gain_cost
                .filter(|m| js::truthy_number(m.0))
                && target_given
            {
                let seat = self.target_seat(&[target_id.unwrap_or("")], actor);
                return Ok(multiple.0 * self.turn_influence_gains(&seat));
            }
            if event.effect_text_cost == Some(EventBehaviorEffectTextCost::FleetRecovery)
                && target_given
            {
                return Err(EngineError::Unsupported("repairBaseMilitary"));
            }
            let target = target_id
                .filter(|id| !id.is_empty())
                .and_then(|id| self.state.instances.get(id));
            if let (Some(ability), Some(target)) =
                (event.target_current_ability_payment, target)
            {
                let definition = self.def(target)?;
                return self
                    .reader()
                    .current_ability(target, definition.as_ref(), ability);
            }
            if event.ability_trade.is_some() {
                let characters = self.ability_trade_characters(actor, event)?;
                return Ok(characters.iter().filter(|(_, qualifies)| *qualifies).count() as f64);
            }
            if let (Some(spec), Some(target)) = (event.ready_action.as_ref(), target) {
                return self.ready_action_cost(spec, target);
            }
            if let (Some(payment), Some(target)) =
                (event.target_printed_cost_payment.as_ref(), target)
            {
                let definition = self.def(target)?;
                let cost = match definition.printed_cost {
                    Some(cost) if !definition.undefined_influence_cost.unwrap_or(false) => cost,
                    _ => {
                        return Err(EngineError::Rejected(
                            "A defined printed cost is required.".to_owned(),
                        ));
                    }
                };
                let vorlon = if payment.vorlon_requirement.unwrap_or(false) {
                    definition.printed_vorlon_requirement.unwrap_or(0) as f64
                } else {
                    0.0
                };
                return Ok(js::max(
                    payment.minimum.map_or(0.0, |minimum| minimum.0),
                    payment.multiplier.0 * cost as f64 + vorlon,
                ));
            }
            if let Some(
                control @ (EventBehaviorConflictControl::AgendaNoGain
                | EventBehaviorConflictControl::GeneratedCancel),
            ) = event.conflict_control
            {
                let conflict = self
                    .state
                    .conflicts
                    .iter()
                    .find(|conflict| Some(conflict.id.as_str()) == target_id);
                return Ok(match conflict.and_then(|c| c.initiation_influence_cost) {
                    Some(cost) => {
                        cost as f64
                            + if control == EventBehaviorConflictControl::GeneratedCancel {
                                3.0
                            } else {
                                0.0
                            }
                    }
                    None => 0.0,
                });
            }
            match event.effect_text_cost {
                Some(EventBehaviorEffectTextCost::IntrigueConflicts) => {
                    return Ok(5.0
                        * length(
                            self.state
                                .conflicts
                                .iter()
                                .filter(|conflict| {
                                    matches!(
                                        conflict.status,
                                        ConflictStateStatus::Initiated
                                            | ConflictStateStatus::Resolved
                                    ) && conflict.r#type == "intrigue"
                                })
                                .count(),
                        ));
                }
                Some(EventBehaviorEffectTextCost::ReadyNeutralCharacters) => {
                    let mut ready = 0.0;
                    for card in self.state.instances.values() {
                        if self.in_play(card)
                            && self.def(card)?.primary_type == CardType::Character
                            && (self.race(card)?.is_none_or(|race| race.is_empty())
                                || self.loyal_to(card, Some("Neutral"))?)
                            && !card.rotated
                            && !card.neutralized
                        {
                            ready += 1.0;
                        }
                    }
                    return Ok(ready);
                }
                Some(EventBehaviorEffectTextCost::NightwatchCorps) => {
                    let mut members = 0.0;
                    for card in controlled(&self.state.instances, actor) {
                        if self.in_play(card) && self.nightwatch_or_corps(card)? {
                            members += 1.0;
                        }
                    }
                    return Ok(2.0 * members);
                }
                Some(EventBehaviorEffectTextCost::PlayerCount) => {
                    return Ok(length(active_factions(&self.state).count()));
                }
                _ => {}
            }
        }
        Ok(0.0)
    }

    /// `Math.ceil(def(instances[targetId]).printedCost! / 2)`: a null cost divides as 0.
    fn predest_half_cost(&self, target_id: &str) -> EngineResult<f64> {
        let target = self
            .state
            .instances
            .get(target_id)
            .ok_or(EngineError::Unsupported("predest: missing target"))?;
        let cost = self.def(target)?.printed_cost.unwrap_or(0) as f64;
        Ok(js::ceil(cost / 2.0))
    }

    // ts: Engine.eventInfluenceCostBeforeAid
    pub(crate) fn event_influence_cost_before_aid(
        &self,
        actor: &str,
        source: &CardInstance,
        target_id: Option<&str>,
    ) -> EngineResult<f64> {
        if self.continuity_kind(source)? == Some(ContinuityCardPolicy::NotOne) {
            let mut count = 0usize;
            for card in controlled(&self.state.instances, actor) {
                if self.in_play(card) && self.is_current_zathras_character(card)? {
                    count += 1;
                }
            }
            return Ok(2.0 * length(count));
        }
        if self.ongoing_kind(source)? == Some(OngoingCardPolicy::Taunts) {
            let target = self.state.instances.get(target_id.unwrap_or(""));
            return Ok(self
                .ongoing_taunts_record(actor, target)
                .map_or(0.0, |record| record.paid as f64));
        }
        let behavior = self.behavior(source)?;
        let event = behavior
            .as_ref()
            .and_then(|behavior| behavior.event.as_ref());
        if event.and_then(|event| event.entry_policy_event) == Some(EntryPolicyEventKind::Circle) {
            return Ok(js::max(0.0, 13.0 - 2.0 * self.techno_mage_count(actor)?)
                + self.unrest_play_surcharge(actor)?
                + self.event_global_cost_surcharge());
        }
        if event.and_then(|event| event.participant_tactic) == Some(ParticipantTacticKind::Predest)
            && let Some(choice) = source.participant_tactic_choice.as_ref()
        {
            return Ok(self.predest_half_cost(&choice.target_id)?
                + self.unrest_play_surcharge(actor)?
                + self.event_global_cost_surcharge());
        }
        if event.and_then(|event| event.conflict_modifier) == Some(ConflictModifierKind::Change)
            && let Some(target_id) = target_id.filter(|id| !id.is_empty())
        {
            let conflict = self.state.conflicts.iter().find(|c| c.id == target_id);
            return match conflict {
                Some(conflict) => Ok(2.0 * length(self.change_plan_characters(actor, conflict)?.len())
                    + self.unrest_play_surcharge(actor)?
                    + self.event_global_cost_surcharge()),
                None => Ok(9_007_199_254_740_991.0),
            };
        }
        if event.is_some_and(|event| event.feint.unwrap_or(false)) {
            return Ok(3.0 * self.action_chance_ordinal(actor) as f64
                + self.unrest_play_surcharge(actor)?
                + self.event_global_cost_surcharge());
        }
        let reversal = if event
            .is_some_and(|event| event.ops.iter().any(|op| op.op() == "reverseEventPlay"))
        {
            self.state
                .event_plays
                .iter()
                .find(|play| Some(play.id.as_str()) == target_id)
        } else {
            None
        };
        let surcharge = self.event_global_cost_surcharge();
        if let Some(reversal) = reversal {
            return Ok(reversal.influence_paid as f64
                + 2.0 * reversal.marks_required as f64
                + self.unrest_play_surcharge(actor)?
                + surcharge);
        }
        let target = target_id
            .filter(|id| !id.is_empty())
            .and_then(|id| self.state.instances.get(id));
        let mut discount = 0.0;
        if !event.is_some_and(|event| event.target_printed_cost_payment.is_some())
            && !event.is_some_and(|event| {
                event
                    .target_turn_gain_cost
                    .is_some_and(|m| js::truthy_number(m.0))
            })
            && let Some(target) = target
            && target.controller_seat == actor
            && self.in_play(target)
            && !self.host_text_blanked(target)?
        {
            discount = self
                .behavior(target)?
                .and_then(|behavior| behavior.character.as_ref()?.own_event_on_self_discount)
                .map_or(0.0, |amount| amount.0);
        }
        let seat = faction(&self.state, actor)?;
        let definition = self.def(source)?;
        let printed = event.map_or(0.0, |event| event.influence_cost.0);
        let gathering = if seat.gathering_discount_until_turn == Some(self.state.turn) {
            4.0
        } else {
            0.0
        };
        Ok(js::max(
            0.0,
            printed
                + self.event_effect_text_cost(source, target_id, actor)?
                + surcharge
                + self.unrest_play_surcharge(actor)?
                + self.shadow_card_surcharge(seat, &definition)?
                - discount
                - gathering
                - self.mark_required_play_discount(seat, &definition)?
                - self.ancient_target_discount(&definition, target_id)?,
        ))
    }

    // ts: Engine.eventApplicationCost
    /// The cost quoted without the global surcharges, as a copied application pays it.
    fn event_application_cost(
        &self,
        actor: &str,
        source: &CardInstance,
        target_id: Option<&str>,
    ) -> EngineResult<f64> {
        let previous = self.context.event_cost_application_only.replace(true);
        let result = self.event_influence_cost_before_aid(actor, source, target_id);
        self.context.event_cost_application_only.set(previous);
        result
    }

    // ts: Engine.cardEntryApplication
    pub(crate) fn card_entry_application(
        &self,
        actor: &str,
        card: &CardInstance,
        target_id: Option<&str>,
    ) -> EngineResult<f64> {
        let definition = self.def(card)?;
        let event = definition.primary_type == CardType::Event;
        let mut total =
            self.aid_entry_fee(actor, &definition, target_id)? + self.agenda_round_fee(actor)?;
        if event {
            total += self.unrest_play_surcharge(actor)? + self.event_global_cost_surcharge();
        }
        Ok(total + self.shadow_card_surcharge(faction(&self.state, actor)?, &definition)?)
    }

    // ts: Engine.eventInfluenceCost
    /// The influence an event costs `actor` against a target: a live copied application pays
    /// its own cost and entry fees; otherwise the event's cost plus the aid and round fees.
    pub(crate) fn event_influence_cost(
        &self,
        actor: &str,
        source: &CardInstance,
        target_id: Option<&str>,
    ) -> EngineResult<f64> {
        if source
            .copied_application
            .as_ref()
            .is_some_and(|copy| copy.generation == source.entry_generation)
        {
            return Ok(self.event_application_cost(actor, source, target_id)?
                + self.card_entry_application(actor, source, target_id)?);
        }
        let cost = self.event_influence_cost_before_aid(actor, source, target_id)?;
        let definition = self.def(source)?;
        Ok(cost
            + self.aid_entry_fee(actor, &definition, target_id)?
            + self.agenda_round_fee(actor)?)
    }
}
