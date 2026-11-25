//! Play surcharges and fees shared by sponsorship and event costs: unrest and Shadow surcharges,
//! Zathras next-card costs, mark-requirement discounts, temporary aid fees and the mobilization
//! round fee.
//!
//! The events port (branch `claude/rust-port-events-46f2e9`) translates some of these too; keep
//! one copy when the branches merge.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{action_active, faction},
};
use crate::model::{
    AgendaBehaviorAgendaRoundPolicy, CardDefinition, CharacterBehaviorLeadersWorldCharacter,
    FactionState, MarkName, NextCardCostOrRestoreTextOrInterceptInfluence, TurnRuleKind,
};

/// A sponsorship or play mark requirement (`{ mark, amount }`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct MarkNeed {
    pub(crate) mark: MarkName,
    pub(crate) amount: f64,
}

impl Engine {
    /// `getBehavior(definition.behaviorRefsByRuleset[rulesetId])`.
    pub(crate) fn definition_behavior(
        &self,
        definition: &CardDefinition,
    ) -> EngineResult<Option<std::borrow::Cow<'static, crate::model::Behavior>>> {
        super::content::get_behavior(
            definition
                .behavior_refs_by_ruleset
                .get(&self.state.manifest.ruleset_id)
                .map(String::as_str),
        )
    }

    // ts: Engine.unrestPlaySurcharge
    /// A persistent cost policy evaluates the target faction's current unrest at each payment.
    pub(crate) fn unrest_play_surcharge(&self, actor: &str) -> EngineResult<f64> {
        if self.context.event_cost_application_only {
            return Ok(0.0);
        }
        let rules = self
            .active_turn_rules(TurnRuleKind::UnrestPlaySurcharge)
            .into_iter()
            .filter(|rule| rule.target_seat.as_deref() == Some(actor))
            .count();
        Ok(rules as f64 * faction(&self.state, actor)?.unrest as f64)
    }

    // ts: Engine.zathrasPlayCount
    pub(crate) fn zathras_play_count(&self, actor: &str) -> i64 {
        let state = &self.state;
        let count = state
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
                        && conflict
                            .card_instance_id
                            .as_deref()
                            .is_some_and(|id| !id.is_empty())
                })
                .count();
        i64::try_from(count).unwrap_or(i64::MAX)
    }

    // ts: Engine.zathrasNextCardCost
    pub(crate) fn zathras_next_card_cost(
        &self,
        actor: &str,
        definition: Option<&CardDefinition>,
    ) -> f64 {
        if definition.is_some_and(|definition| {
            definition.printed_cost.is_none()
                || definition.undefined_influence_cost.unwrap_or(false)
        }) {
            return 0.0;
        }
        let state = &self.state;
        let plays = self.zathras_play_count(actor);
        state
            .zathras_effects
            .iter()
            .flatten()
            .filter(|effect| {
                effect.kind == NextCardCostOrRestoreTextOrInterceptInfluence::NextCardCost
                    && effect.target == actor
                    && effect.turn == state.turn
                    && action_active(state, effect.card_action_id.as_deref())
                    && effect.observed_plays == Some(plays)
            })
            .count() as f64
    }

    // ts: Engine.shadowCardSurcharge
    pub(crate) fn shadow_card_surcharge(
        &self,
        seat: &FactionState,
        definition: &CardDefinition,
    ) -> EngineResult<f64> {
        if self.context.event_cost_application_only {
            return Ok(0.0);
        }
        let resolved = self.definition_behavior(definition)?;
        let gate = resolved.as_ref().and_then(|b| {
            b.event
                .as_ref()
                .and_then(|e| e.require_faction_marks.clone())
                .or_else(|| {
                    b.conflict
                        .as_ref()
                        .and_then(|c| c.require_faction_marks.clone())
                })
                .or_else(|| {
                    b.character
                        .as_ref()
                        .and_then(|c| c.sponsor_marks_required.clone())
                })
                .or_else(|| {
                    b.fleet
                        .as_ref()
                        .and_then(|f| f.sponsor_marks_required.clone())
                })
                .or_else(|| {
                    b.group
                        .as_ref()
                        .and_then(|g| g.sponsor_marks_required.clone())
                })
                .or_else(|| {
                    b.enhancement
                        .as_ref()
                        .and_then(|e| e.sponsor_marks_required.clone())
                })
                .or_else(|| {
                    b.aftermath
                        .as_ref()
                        .and_then(|a| a.require_faction_marks.clone())
                })
        });
        let requires_shadow = gate
            .as_ref()
            .is_some_and(|gate| gate.mark == MarkName::Shadow && gate.amount > 0)
            || resolved.as_ref().is_some_and(|b| {
                b.event
                    .as_ref()
                    .is_some_and(|e| e.purge_mark_cost == Some(MarkName::Shadow))
                    || b.played_mark_requirements
                        .as_ref()
                        .is_some_and(|marks| marks.contains(&MarkName::Shadow))
            });
        let next = self.zathras_next_card_cost(&seat.seat_id, Some(definition));
        if !requires_shadow {
            return Ok(next);
        }
        let mut sources = 0.0;
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .and_then(|e| e.shadow_requirement_unrest_surcharge)
                        .unwrap_or(false)
                })
            {
                sources += 1.0;
            }
        }
        Ok(next + 2.0 * seat.unrest as f64 * sources)
    }

    // ts: Engine.definitionPlayedMark
    /// A definition's play or sponsorship requires the mark (R2:p108:e1 and p64:e9: a mandatory
    /// purge-to-play is a mark requirement).
    pub(crate) fn definition_played_mark(
        &self,
        definition: Option<&CardDefinition>,
        mark: MarkName,
    ) -> EngineResult<bool> {
        let behavior = match definition {
            Some(definition) => self.definition_behavior(definition)?,
            None => super::content::get_behavior(None)?,
        };
        let Some(b) = behavior else {
            return Ok(false);
        };
        if b.event.as_ref().and_then(|e| e.purge_mark_cost) == Some(mark) {
            return Ok(true);
        }
        if b.played_mark_requirements
            .as_ref()
            .is_some_and(|marks| marks.contains(&mark))
            || b.agenda.as_ref().and_then(|a| a.require_mark) == Some(mark)
        {
            return Ok(true);
        }
        let gates = [
            b.event
                .as_ref()
                .and_then(|e| e.require_faction_marks.clone()),
            b.conflict
                .as_ref()
                .and_then(|c| c.require_faction_marks.clone()),
            b.character
                .as_ref()
                .and_then(|c| c.sponsor_marks_required.clone()),
            b.fleet
                .as_ref()
                .and_then(|f| f.sponsor_marks_required.clone()),
            b.group
                .as_ref()
                .and_then(|g| g.sponsor_marks_required.clone()),
            b.enhancement
                .as_ref()
                .and_then(|e| e.sponsor_marks_required.clone()),
            b.aftermath
                .as_ref()
                .and_then(|a| a.require_faction_marks.clone()),
            b.location
                .as_ref()
                .and_then(|l| l.sponsor_marks_required.clone()),
            b.location
                .as_ref()
                .and_then(|l| l.sponsor_min_marks_in_play.clone()),
        ];
        Ok(gates
            .iter()
            .flatten()
            .any(|gate| gate.mark == mark && gate.amount > 0))
    }

    // ts: Engine.nextCardSaving
    pub(crate) fn next_card_saving(&self, actor: &str) -> f64 {
        let plays = self.zathras_play_count(actor);
        2.0 * self
            .active_turn_rules(TurnRuleKind::NextCardSaving)
            .into_iter()
            .filter(|rule| {
                rule.actor_seat.as_deref() == Some(actor) && rule.observed_plays == Some(plays)
            })
            .count() as f64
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
        let provides = definition.marks_granted.get(MarkName::Shadow).unwrap_or(0) > 0
            || definition.printed_marks.get(MarkName::Shadow).unwrap_or(0) > 0;
        let mut discount = 0.0;
        if requires
            && self.active_agenda(seat)?.is_some_and(|agenda| {
                agenda
                    .shadow_required_play_discount
                    .is_some_and(|flag| flag)
            })
        {
            discount = self.faction_mark_total(seat, MarkName::Shadow)?;
        }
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
                        .and_then(|b| {
                            b.enhancement
                                .as_ref()
                                .and_then(|e| e.shadow_required_play_discount)
                        })
                        .map_or(0.0, |amount| amount.0);
                }
            }
        }
        if requires || provides {
            discount += self
                .state
                .global_shadow_discounts
                .iter()
                .flatten()
                .filter(|grant| {
                    grant.turn == self.state.turn
                        && action_active(&self.state, grant.card_action_id.as_deref())
                })
                .map(|grant| grant.amount as f64)
                .sum::<f64>();
        }
        Ok(discount + self.next_card_saving(&seat.seat_id))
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

    // ts: Engine.aidActive
    pub(crate) fn aid_active(&self, actor: &str) -> EngineResult<bool> {
        let seat = faction(&self.state, actor)?;
        Ok(self
            .active_turn_rules(TurnRuleKind::TemporaryAid)
            .iter()
            .any(|rule| {
                rule.actor_seat.as_deref() == Some(actor) && !rule.aid_disabled.unwrap_or(false)
            })
            && self.faction_mark_total(seat, MarkName::Shadow)? == 0.0
            && self.faction_mark_total(seat, MarkName::Vorlon)? == 0.0)
    }

    // ts: Engine.aidRequirements
    /// The Shadow and Vorlon mark gates of a definition, in source order.
    pub(crate) fn aid_requirements(
        &self,
        definition: &CardDefinition,
    ) -> EngineResult<Vec<MarkNeed>> {
        let Some(b) = self.definition_behavior(definition)? else {
            return Ok(Vec::new());
        };
        let need = |gate: Option<&crate::model::MarkAmount>| {
            gate.map(|gate| MarkNeed {
                mark: gate.mark,
                amount: gate.amount as f64,
            })
        };
        let mut gates = vec![
            need(
                b.event
                    .as_ref()
                    .and_then(|e| e.require_faction_marks.as_ref()),
            ),
            need(
                b.conflict
                    .as_ref()
                    .and_then(|c| c.require_faction_marks.as_ref()),
            ),
            need(
                b.character
                    .as_ref()
                    .and_then(|c| c.sponsor_marks_required.as_ref()),
            ),
            need(
                b.character
                    .as_ref()
                    .and_then(|c| c.entry_faction_marks_required.as_ref()),
            ),
            need(
                b.fleet
                    .as_ref()
                    .and_then(|f| f.sponsor_marks_required.as_ref()),
            ),
            need(
                b.group
                    .as_ref()
                    .and_then(|g| g.sponsor_marks_required.as_ref()),
            ),
            need(
                b.enhancement
                    .as_ref()
                    .and_then(|e| e.sponsor_marks_required.as_ref()),
            ),
            need(
                b.agenda
                    .as_ref()
                    .and_then(|a| a.sponsor_marks_required.as_ref()),
            ),
            need(
                b.aftermath
                    .as_ref()
                    .and_then(|a| a.require_faction_marks.as_ref()),
            ),
            need(
                b.aftermath
                    .as_ref()
                    .and_then(|a| a.require_actor_faction_marks.as_ref()),
            ),
            need(
                b.location
                    .as_ref()
                    .and_then(|l| l.sponsor_marks_required.as_ref()),
            ),
        ];
        if b.character
            .as_ref()
            .and_then(|c| c.entilzha_entry_gate)
            .unwrap_or(false)
        {
            gates.push(Some(MarkNeed {
                mark: MarkName::Vorlon,
                amount: 3.0,
            }));
        }
        Ok(gates
            .into_iter()
            .flatten()
            .filter(|need| {
                need.amount > 0.0 && matches!(need.mark, MarkName::Shadow | MarkName::Vorlon)
            })
            .collect())
    }

    // ts: Engine.readyVorlonRequirementIncrease
    fn ready_vorlon_requirement_increase(&self) -> EngineResult<f64> {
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
                    .and_then(|b| {
                        b.character
                            .as_ref()
                            .and_then(|c| c.ready_vorlon_requirement_increase)
                    })
                    .map_or(0.0, |amount| amount.0);
            }
        }
        Ok(sum)
    }

    // ts: Engine.leadersWorldSources
    pub(crate) fn leaders_world_sources(
        &self,
        kind: CharacterBehaviorLeadersWorldCharacter,
    ) -> EngineResult<Vec<&crate::model::CardInstance>> {
        let mut result = Vec::new();
        for card in self.state.instances.values() {
            if self.in_play(card)
                && !card.face_down
                && !self.host_text_blanked(card)?
                && self.behavior(card)?.is_some_and(|b| {
                    b.character
                        .as_ref()
                        .is_some_and(|c| c.leaders_world_character == Some(kind))
                })
            {
                result.push(card);
            }
        }
        Ok(result)
    }

    // ts: Engine.requiredPlayMarks
    pub(crate) fn required_play_marks(&self, need: MarkNeed, extra: f64) -> EngineResult<f64> {
        let increase = if need.mark == MarkName::Vorlon && need.amount > 0.0 {
            self.ready_vorlon_requirement_increase()?
        } else {
            0.0
        };
        let amount = need.amount + extra + increase;
        if need.mark == MarkName::Vorlon
            && amount > 0.0
            && !self
                .leaders_world_sources(CharacterBehaviorLeadersWorldCharacter::Kosh)?
                .is_empty()
        {
            return Ok((amount - 2.0).max(1.0));
        }
        Ok(amount)
    }

    // ts: Engine.aidEntryFee
    /// The fee that temporary aid charges. TypeScript also records the quote in the engine map
    /// `aidQuotedFees` (outside the match state) for `recordAidEntryPayment`; that record is not
    /// translated yet, so this is the read only.
    pub(crate) fn aid_entry_fee(
        &self,
        actor: &str,
        definition: &CardDefinition,
        target_id: Option<&str>,
    ) -> EngineResult<f64> {
        let mut amount = 0.0;
        if !self.aid_active(actor)? {
            return Ok(amount);
        }
        let state = &self.state;
        let target_seat = state
            .instances
            .get(target_id.unwrap_or(""))
            .map(|card| card.controller_seat.as_str())
            .or_else(|| {
                state
                    .factions
                    .iter()
                    .find(|seat| Some(seat.seat_id.as_str()) == target_id)
                    .map(|seat| seat.seat_id.as_str())
            });
        for mark in [MarkName::Shadow, MarkName::Vorlon] {
            let gates: Vec<MarkNeed> = self
                .aid_requirements(definition)?
                .into_iter()
                .filter(|need| need.mark == mark)
                .collect();
            if gates.is_empty() {
                continue;
            }
            let mut extra = 0.0;
            if let Some(target_seat) = target_seat.filter(|seat| !seat.is_empty()) {
                for card in state.instances.values() {
                    if !self.in_play(card)
                        || self.host_text_blanked(card)?
                        || card.controller_seat != target_seat
                    {
                        continue;
                    }
                    let spec = self.behavior(card)?.and_then(|b| {
                        b.character
                            .as_ref()
                            .and_then(|c| c.targeted_mark_requirement_increase.clone())
                    });
                    if let Some(spec) = spec.filter(|spec| spec.mark == mark) {
                        extra += spec.amount as f64;
                    }
                }
            }
            let mut highest = f64::NEG_INFINITY;
            for need in gates {
                highest = crate::model::js::max(highest, self.required_play_marks(need, extra)?);
            }
            amount += highest;
        }
        Ok(amount)
    }

    // ts: Engine.entryMarkRequirementMet, with `actual` defaulted and `extra` 0
    pub(crate) fn entry_mark_requirement_met(
        &self,
        actor: &str,
        need: MarkNeed,
        actual: Option<f64>,
    ) -> EngineResult<bool> {
        let actual = match actual {
            Some(actual) => actual,
            None => self.faction_mark_total(faction(&self.state, actor)?, need.mark)?,
        };
        let required = self.required_play_marks(need, 0.0)?;
        if actual >= required {
            return Ok(true);
        }
        if matches!(need.mark, MarkName::Shadow | MarkName::Vorlon) && self.aid_active(actor)? {
            return Err(EngineError::Unsupported("aidCharacterMarks"));
        }
        Ok(false)
    }
}
