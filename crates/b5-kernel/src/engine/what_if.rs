//! The shared what-if layer: reads that previews take on a redacted planning world. Each helper is
//! the TypeScript method named in its `// ts:` locator; previews call these instead of keeping
//! their own copies.

use super::{
    Engine,
    action_options::activated_of,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, safe_integer},
    participation::number,
    sponsor_costs::Price,
};
use crate::model::{AbilityName, CardInstance, CardType, ConflictState, ConflictStateStatus, MarkName, PhaseName, ZoneName, js};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

/// ts: Engine.priorityDraws: a priority walk counts the draws a branch would make instead of
/// drawing hidden cards.
#[derive(Debug, Clone, Default)]
pub(crate) struct PriorityDraws {
    pub(crate) remaining: BTreeMap<String, i64>,
    pub(crate) drawn: BTreeMap<String, i64>,
}

impl PriorityDraws {
    /// ts: applyOps `drawCards` while `priorityDraws` is set.
    pub(crate) fn count(&mut self, seat: &str, amount: f64) -> EngineResult<()> {
        let left = self.remaining.get(seat).copied().unwrap_or(0);
        let n = safe_integer(amount, "a draw amount")?.min(left);
        self.remaining.insert(seat.to_owned(), left - n);
        *self.drawn.entry(seat.to_owned()).or_insert(0) += n;
        Ok(())
    }
}

/// One card of `planningRecruitments`: its view and the least it costs to sponsor now.
// shortcut: the nominal `price` and `future` fields are left out until a preview reads them.
#[derive(Debug, Clone)]
pub(crate) struct Recruit {
    pub(crate) card: Value,
    pub(crate) cost: Option<f64>,
}

fn least(values: &[f64]) -> Option<f64> {
    values.iter().copied().reduce(f64::min)
}

fn strength(options: &[(Value, String)], prefix: &str) -> f64 {
    options
        .iter()
        .filter(|(option, _)| option.get("id").and_then(Value::as_str).is_some_and(|id| id.starts_with(prefix)))
        .map(|(option, _)| option.get("participationStrength").and_then(Value::as_f64).unwrap_or(0.0))
        .sum()
}

impl Engine {
    // ts: Engine.agendaDeclarationCost
    fn agenda_declaration_cost(&self, source: &CardInstance) -> EngineResult<f64> {
        let base = self
            .behavior(source)?
            .and_then(|b| b.agenda.as_ref().and_then(|a| a.declaration_conflict.as_ref()).map(|d| d.cost.0))
            .unwrap_or(0.0);
        let mut discount = 0.0;
        for card in self.state.instances.values() {
            if !self.in_play(card)
                || card.attached_to.as_deref() != Some(source.id.as_str())
                || self.host_text_blanked(card)?
                || !self.behavior(card)?.is_some_and(|b| b.enhancement.as_ref().is_some_and(|e| e.team_player == Some(true)))
            {
                continue;
            }
            if let Some(payment) = card.team_player_discount.as_ref()
                && payment.generation == card.entry_generation
                && payment.host_id == source.id
                && payment.host_generation == source.entry_generation
                && payment.turn == self.state.turn
            {
                discount += payment.amount as f64;
            }
        }
        Ok(js::max(0.0, base - discount))
    }

    // ts: Engine.priorityDeclarations
    /// For Knowledge Is Power and Power Politics agendas the actor could still table this turn:
    /// the cost and the public support, opposition and margin of the conflict it would declare.
    pub(crate) fn priority_declarations(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut out = Vec::new();
        let agendas: Vec<CardInstance> = controlled(&self.state.instances, actor)
            .filter(|card| card.zone == ZoneName::Agenda)
            .cloned()
            .collect();
        for agenda in agendas {
            let behavior = self.behavior(&agenda)?;
            let Some(spec) = behavior.as_ref().and_then(|b| b.agenda.as_ref()).and_then(|a| a.declaration_conflict.as_ref()) else {
                continue;
            };
            if !["conflict.knowledge-is-power", "conflict.power-politics-generated"].contains(&spec.behavior_id.as_str()) {
                continue;
            }
            let mut q = Engine::new(self.state.clone(), self.content.clone());
            q.context.planning_actor = Some(actor.to_owned());
            q.context.opportunity_declaration_boundary = Some(actor.to_owned());
            q.state.pending = None;
            q.state.phase = PhaseName::Conflict;
            q.state.cursor = q
                .turn_order()
                .iter()
                .position(|id| id == actor)
                .map_or(-1, |index| i64::try_from(index).unwrap_or(-1));
            if faction(&self.state, actor)?.conflict_declared || !q.table_agenda_legal(actor, &agenda)? {
                continue;
            }
            let cost = q.agenda_declaration_cost(&agenda)?;
            let ids: BTreeSet<String> = self.state.conflicts.iter().map(|c| c.id.clone()).collect();
            let row = (|| -> EngineResult<Option<Value>> {
                q.resolve_declare(actor, &format!("declare-table-agenda:{}:{}", agenda.id, agenda.entry_generation))?;
                if let Some(offered) = q.state.pending.clone()
                    && offered.flow() == Some("requested-agenda-target")
                {
                    q.state.pending = None;
                    let first = offered
                        .options
                        .first()
                        .ok_or_else(|| EngineError::Rejected("No agenda target is offered.".to_owned()))?
                        .id
                        .clone();
                    q.resolve_option(actor, offered, &[first])?;
                }
                let Some(index) = q.state.conflicts.iter().position(|c| !ids.contains(&c.id)) else {
                    return Ok(None);
                };
                let conflict = super::helpers::at_mut(&mut q.state.conflicts, index, "conflicts")?;
                conflict.status = ConflictStateStatus::Initiated;
                conflict.face_down = false;
                let conflict: ConflictState = conflict.clone();
                q.state.phase = PhaseName::Action;
                q.state.pending = None;
                let support = strength(&q.participation_options(actor, &conflict)?, "support:");
                let mut opposition = 0.0_f64;
                for seat in active_factions(&q.state).filter(|f| f.seat_id != actor) {
                    let options = q.participation_options(&seat.seat_id, &conflict)?;
                    let side = if conflict.multi_side { strength(&options, "support:") } else { 0.0 };
                    opposition = opposition.max(strength(&options, "oppose:").max(side));
                }
                Ok(Some(json!({
                    "ref": agenda.id, "cost": number(cost)?, "support": number(support)?,
                    "opposition": number(opposition)?, "margin": conflict.reward_margin.unwrap_or(1),
                })))
            })();
            // An unsupported native declaration has no utility estimate (TypeScript's catch).
            match row {
                Ok(Some(row)) => out.push(row),
                Ok(None) | Err(EngineError::Rejected(_)) => {}
                Err(error) => return Err(error),
            }
        }
        Ok(out)
    }

    // ts: Engine.planningCardViews
    pub(crate) fn planning_card_views(&self, cards: &[&CardInstance]) -> EngineResult<Vec<Value>> {
        cards.iter().map(|card| self.planning_card_view(card)).collect()
    }

    // ts: Engine.planningAssetChanges
    /// Each card seen before with its view now, or no `after` once it has left play.
    pub(crate) fn planning_asset_changes(&self, before: &[Value]) -> EngineResult<Vec<Value>> {
        before
            .iter()
            .map(|card| {
                let id = card.get("viewRef").and_then(Value::as_str).unwrap_or("");
                let mut row = serde_json::Map::new();
                row.insert("before".to_owned(), card.clone());
                if let Some(now) = self.state.instances.get(id).filter(|now| self.in_play(now)) {
                    row.insert("after".to_owned(), self.planning_card_view(now)?);
                }
                Ok(Value::Object(row))
            })
            .collect()
    }

    // ts: Engine.knownTransferOpportunities(observer, false, false, true)
    /// The known conflict rewards with the war agenda read. A war agenda only changes the answer
    /// when an initiator controls one that adds war rewards or fixed support; that is a named stop.
    pub(crate) fn known_transfers_with_war_agenda(&self, observer: &str) -> EngineResult<Vec<Value>> {
        for conflict in self.state.conflicts.iter().filter(|c| {
            c.status == ConflictStateStatus::Initiated
                && !c.face_down
                && !c.multi_side
                && (c.declaration_blanked_at_reveal != Some(true) || c.war)
        }).take(8) {
            for agenda in controlled(&self.state.instances, &conflict.initiator_seat).filter(|c| c.zone == ZoneName::Agenda) {
                let Some(behavior) = self.behavior(agenda)? else { continue };
                let war = behavior
                    .agenda
                    .as_ref()
                    .is_some_and(|a| a.war_win_margin_influence.is_some() || a.total_war == Some(true));
                let support = activated_of(&behavior).is_some_and(|a| a.fixed_reward_support.is_some());
                if (war && conflict.war) || support {
                    return Err(EngineError::Unsupported("knownTransferOpportunities: a war agenda"));
                }
            }
        }
        self.known_transfer_opportunities(observer, false, false)
    }

    // ts: Engine.planningRecruitments, for characters and fleets with no extra definitions
    pub(crate) fn planning_recruitments(&self, actor: &str) -> EngineResult<Vec<Recruit>> {
        let seat = faction(&self.state, actor)?;
        let mut out = Vec::new();
        for card in self.hand(actor)? {
            let definition = self.def(card)?;
            if !matches!(definition.primary_type, CardType::Character | CardType::Fleet) {
                continue;
            }
            let mut costs = Vec::new();
            if self.can_sponsor(seat, card, false, true)? {
                if self.can_sponsor(seat, card, false, false)? {
                    for sponsor in self.sponsorship_sponsors(seat, card)? {
                        let quote = self.sponsor_instance_cost(seat, card, None, Some(&sponsor.id), 0.0)?;
                        if let Price::Cost(price) = quote
                            && self.sponsor_affordable(seat, card, sponsor, Some(quote))?
                        {
                            costs.push(self.sponsor_payable(seat, &definition, price)? + self.sponsor_rotation_cost(sponsor, card)?);
                        }
                    }
                }
                if let Price::Cost(price) = self.sponsor_instance_cost(seat, card, None, Some("faction"), 0.0)?
                    && self.faction_may_sponsor(seat, card)?
                {
                    let payable = self.sponsor_payable(seat, &definition, price)?;
                    if self.can_sponsor(seat, card, false, false)? && payable <= self.payment_spendable(seat)? {
                        costs.push(payable);
                    }
                }
            }
            out.push(Recruit { card: self.planning_card_view(card)?, cost: least(&costs) });
        }
        Ok(out)
    }

    /// The rotation influence a sponsor adds, or none for a named discount.
    fn sponsor_rotation_cost(&self, sponsor: &CardInstance, card: &CardInstance) -> EngineResult<f64> {
        let definition = self.def(card)?;
        if js::truthy_number(self.named_sponsor_discount(sponsor, &definition)?) {
            Ok(0.0)
        } else {
            self.host_rotate_influence_cost(sponsor)
        }
    }

    // ts: Engine.replacementFeatures
    /// Each active seat's power, victory block, total printed-and-modified abilities and marks.
    pub(crate) fn replacement_features(&self) -> EngineResult<Vec<Value>> {
        let mut out = Vec::new();
        for seat in active_factions(&self.state) {
            let mut abilities = 0.0;
            for card in controlled(&self.state.instances, &seat.seat_id).filter(|c| self.in_play(c)) {
                let definition = self.def(card)?;
                for ability in [AbilityName::Diplomacy, AbilityName::Intrigue, AbilityName::Psi, AbilityName::Military, AbilityName::Leadership] {
                    abilities += self.reader().current_ability(card, &definition, ability)?;
                }
            }
            let mut marks = serde_json::Map::new();
            for (name, mark) in [
                ("destiny", MarkName::Destiny), ("doom", MarkName::Doom), ("strife", MarkName::Strife),
                ("conspiracy", MarkName::Conspiracy), ("shadow", MarkName::Shadow), ("vorlon", MarkName::Vorlon),
            ] {
                marks.insert(name.to_owned(), number(self.faction_mark_total(seat, mark)?)?);
            }
            out.push(json!({
                "seatId": seat.seat_id, "power": number(self.power_of(seat)?)?,
                "blocked": self.standard_victory_blocked(seat)?, "abilities": number(abilities)?, "marks": marks,
            }));
        }
        Ok(out)
    }

    // ts: Engine.replacementOutcome, with no assets and no excluded card
    // shortcut: returned and removed cards are left out until a caller passes assets.
    /// How each seat's features changed since `before`.
    pub(crate) fn replacement_outcome(&self, before: &[Value], controller: &str) -> EngineResult<Value> {
        let after = self.replacement_features()?;
        let (mut power, mut abilities, mut marks) = (Vec::new(), Vec::new(), Vec::new());
        for row in before {
            let seat = row.get("seatId").cloned().unwrap_or(Value::Null);
            let now = after
                .iter()
                .find(|entry| entry.get("seatId") == Some(&seat))
                .ok_or(EngineError::Invariant("replacementOutcome: a seat left the match"))?;
            let field = |value: &Value, key: &str| value.get(key).cloned().unwrap_or(Value::Null);
            power.push(json!({"seatId": seat, "before": field(row, "power"), "after": field(now, "power"),
                "blockedBefore": field(row, "blocked"), "blockedAfter": field(now, "blocked")}));
            abilities.push(json!({"seatId": seat, "before": field(row, "abilities"), "after": field(now, "abilities")}));
            marks.push(json!({"seatId": seat, "before": field(row, "marks"), "after": field(now, "marks")}));
        }
        Ok(json!({"controllerSeat": controller, "power": power, "abilities": abilities, "marks": marks, "discardedRefs": []}))
    }
}
