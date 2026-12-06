//! `assetOpportunityPreviews`: what sponsoring War Footing, Total War or the Saboteurs would change,
//! measured on a redacted what-if world through the shared layer in `what_if.rs`.

use super::{
    Engine,
    action_options::activated_of,
    activation_options::supported,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction},
    opportunity::control_delta,
    participation::number,
    sponsor_costs::Price,
    what_if::Recruit,
};
use crate::model::{CardInstance, ZoneName, js};
use serde_json::{Map, Value, json};
use std::collections::BTreeSet;

/// Incumbent agenda mechanisms whose future value is outside this quote.
const PASSIVE: [&str; 18] = [
    "hidden", "major", "blocksStandardVictory", "warWinMarginInfluence", "limitedFleetCopies",
    "controlledFleetMilitary", "fleetMilitaryWhenControllerTargeted", "powerPerReadyFleetUnmodifiedAbove",
    "powerPerReadyCharacterAbilityTotal", "powerFromHighestOwnTension", "homeAmbassadorSponsorOnly",
    "vacantCouncilVote", "sponsorOwnRaceFactionCount", "homeCouncil", "ambassadorAbilityBonus",
    "ambassadorMarks", "totalWar", "activated",
];

/// One way to pay for the sponsorship: a sponsor (or the faction) and the card it rotates.
struct Payment {
    sponsor: Option<String>,
    rotation: Option<String>,
}

fn rejected_none<T>(result: EngineResult<Option<T>>) -> EngineResult<Option<T>> {
    match result {
        Err(EngineError::Rejected(_)) => Ok(None),
        other => other,
    }
}

impl Engine {
    // ts: Engine.assetOpportunityPreviews
    /// `None` is TypeScript's `undefined`: no preview for this card.
    pub(crate) fn asset_opportunity_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        target_id: Option<&str>,
    ) -> EngineResult<Option<Vec<Value>>> {
        let id = self.behavior(source)?.map(|b| b.id.clone());
        let kind = match id.as_deref() {
            Some("agenda.war-footing") => "war-footing",
            Some("agenda.total-war") => "total-war",
            Some("group.saboteurs") => "saboteurs",
            _ => return Ok(None),
        };
        if self.context.planning_actor.is_some() || !self.public_development_quote_safe() {
            return Ok(None);
        }
        let military = kind != "saboteurs";
        let hand = source.zone == ZoneName::Hand;
        if !hand && military {
            return Ok(None);
        }
        if hand && military {
            for agenda in controlled(&self.state.instances, actor).filter(|c| c.zone == ZoneName::Agenda) {
                let behavior = self.behavior(agenda)?;
                let Some(rule) = behavior.as_ref().and_then(|b| b.agenda.as_ref()) else { return Ok(None) };
                let rule_id = behavior.as_ref().map(|b| b.id.as_str());
                let value = serde_json::to_value(rule)
                    .map_err(|error| EngineError::Unrepresentable(format!("an agenda rule: {error}")))?;
                let fields = value.as_object().cloned().unwrap_or_default();
                let truthy = |key: &str| fields.get(key).is_some_and(|v| !v.is_null() && v != &Value::Bool(false));
                if truthy("hidden")
                    || truthy("major")
                    || fields.iter().any(|(key, v)| !v.is_null() && !PASSIVE.contains(&key.as_str()))
                    || (truthy("activated") && rule_id != Some("agenda.a-rising-power"))
                {
                    return Ok(None);
                }
            }
        }
        rejected_none(self.measure_asset_opportunity(actor, source, target_id, kind, hand))
    }

    /// `opportunities` in TypeScript: the known transfers, and for a military agenda the
    /// next turn's own declarations.
    fn asset_opportunities(world: &Engine, actor: &str, military: bool) -> EngineResult<Vec<Value>> {
        let mut out = world.known_transfers_with_war_agenda(actor)?;
        if military {
            out.extend(world.opportunity_next_turn(actor)?.known_conflict_opportunities(&[actor.to_owned()], 2, true)?);
        }
        Ok(out)
    }

    fn measure_asset_opportunity(
        &self,
        actor: &str,
        source: &CardInstance,
        target_id: Option<&str>,
        kind: &str,
        hand: bool,
    ) -> EngineResult<Option<Vec<Value>>> {
        let military = kind != "saboteurs";
        let initial = self.planning_world(actor)?;
        let payer = faction(&initial.state, actor)?;
        let card = initial.instance(&source.id)?;
        let power = initial.opportunity_power()?;
        let before = Self::asset_opportunities(&initial, actor, military)?;
        let control = if military { Some(initial.opportunity_control_with(actor, &BTreeSet::new(), true)?) } else { None };
        let mut payments = Vec::new();
        if hand {
            let definition = initial.def(card)?;
            for sponsor in initial.sponsorship_sponsors(payer, card)? {
                let cost = initial.sponsor_cost(payer, &definition, None, Some(&sponsor.id), 0.0)?;
                if initial.sponsor_affordable(payer, card, sponsor, Some(cost))? {
                    let named = js::truthy_number(initial.named_sponsor_discount(sponsor, &definition)?);
                    payments.push(Payment { sponsor: Some(sponsor.id.clone()), rotation: (!named).then(|| sponsor.id.clone()) });
                }
            }
            if let Price::Cost(cost) = initial.sponsor_cost(payer, &definition, None, Some("faction"), 0.0)?
                && initial.faction_may_sponsor(payer, card)?
                && initial.sponsor_payable(payer, &definition, cost)? <= self.payment_spendable(payer)?
            {
                payments.insert(0, Payment { sponsor: Some("faction".to_owned()), rotation: None });
            }
        } else {
            payments.push(Payment { sponsor: None, rotation: None });
        }
        let recruits = if military { initial.planning_recruitments(actor)? } else { Vec::new() };
        let spent = initial.paid_influence(actor)?;
        let mut out = Vec::new();
        for payment in payments.iter().take(8) {
            let mut q = initial.what_if_world(actor);
            if hand {
                let sponsor = payment.sponsor.as_deref().unwrap_or("faction");
                q.finish_sponsor(actor, &source.id, sponsor, actor)?;
            }
            let mut emit = |done: &mut Engine, target: Option<&str>| -> EngineResult<()> {
                let council = if military { initial.council_vote_comparisons(actor, done)? } else { Some(Vec::new()) };
                let Some(council) = council else { return Ok(()) };
                let after_fleet = if military { done.planning_recruitments(actor)? } else { Vec::new() };
                let mut row = Map::new();
                row.insert("councilVotes".to_owned(), json!(council));
                row.insert("kind".to_owned(), json!(kind));
                row.insert("sourceRef".to_owned(), json!(source.id));
                if let Some(sponsor) = &payment.sponsor {
                    row.insert("sponsorRef".to_owned(), json!(sponsor));
                }
                if let Some(rotation) = &payment.rotation {
                    row.insert("rotationRef".to_owned(), json!(rotation));
                }
                if let Some(target) = target {
                    row.insert("targetRef".to_owned(), json!(target));
                }
                row.insert("influenceCost".to_owned(), json!((done.paid_influence(actor)? - spent).max(0)));
                row.insert("recurring".to_owned(), json!(hand));
                row.insert("power".to_owned(), json!(done.opportunity_power_delta(&power)?));
                row.insert("rating".to_owned(), json!(done.opportunity_rating_delta(&power)?));
                row.insert("before".to_owned(), json!(before));
                row.insert("after".to_owned(), json!(Self::asset_opportunities(done, actor, military)?));
                if let Some(control) = &control {
                    let after = done.opportunity_control_with(actor, &BTreeSet::new(), true)?;
                    row.insert("impact".to_owned(), control_delta(control, &after, &source.id)?);
                }
                row.insert("recruits".to_owned(), json!(recruit_rows(&recruits, &after_fleet)?));
                out.push(Value::Object(row));
                Ok(())
            };
            q.replacement_followup_branches(actor, 1, &mut |settled, _| {
                if military {
                    return emit(settled, None);
                }
                let Some(live) = settled.state.instances.get(&source.id).cloned() else { return Ok(()) };
                let behavior = settled.behavior(&live)?;
                let Some(choice) = behavior.as_ref().and_then(|b| activated_of(b)).cloned() else { return Ok(()) };
                if !settled.shared_activation_available(actor, &live, &choice)? {
                    return Ok(());
                }
                let mut targets = Vec::new();
                for conflict in &settled.state.conflicts {
                    if !conflict.face_down
                        && target_id.is_none_or(|id| id == conflict.id)
                        && settled.activation_target_legal(actor, &live, supported(&choice)?, None, Some(&conflict.id))?
                    {
                        targets.push(conflict.id.clone());
                    }
                }
                // No public target means no demonstrated recruitment value; still price entry.
                if hand && targets.is_empty() {
                    return emit(settled, None);
                }
                for conflict in targets.into_iter().take(8) {
                    if !before.iter().any(|row| row.get("id").and_then(Value::as_str) == Some(conflict.as_str())) {
                        continue;
                    }
                    let mut native = settled.what_if_world(actor);
                    native.finish_activate(actor, &source.id, Some(&conflict), &choice, None)?;
                    native.replacement_followup_branches(actor, 1, &mut |done, _| emit(done, Some(&conflict)))?;
                }
                Ok(())
            })?;
        }
        Ok(Some(out))
    }

    // ts: Engine.councilVoteComparisons, up to its council vote outcomes
    /// `None` is TypeScript's `undefined` (no quote); an unchanged council voter compares nothing.
    fn council_vote_comparisons(&self, actor: &str, after: &Engine) -> EngineResult<Option<Vec<Value>>> {
        if self.state.isa.exists
            || self.council_voter(faction(&self.state, actor)?)? == after.council_voter(faction(&after.state, actor)?)?
        {
            return Ok(Some(Vec::new()));
        }
        if self.state.council_vote_controls.iter().flatten().any(|c| c.round_id.is_none()) {
            return Ok(None);
        }
        for seat in active_factions(&self.state) {
            if !self.political_pull_sources(&seat.seat_id)?.is_empty() {
                return Ok(None);
            }
        }
        for card in self.state.instances.values() {
            if !self.in_play(card) || self.host_text_blanked(card)? {
                continue;
            }
            if self.behavior(card)?.is_some_and(|b| {
                b.enhancement.as_ref().is_some_and(|e| {
                    e.host_diplomacy_per_council_yes == Some(true) || e.host_diplomacy_per_council_no == Some(true)
                })
            }) {
                return Ok(None);
            }
        }
        Err(EngineError::Unsupported("councilVoteComparisons: a changed council voter"))
    }
}

/// Each recruit before, with its view and cost after.
fn recruit_rows(before: &[Recruit], after: &[Recruit]) -> EngineResult<Vec<Value>> {
    before
        .iter()
        .map(|recruit| {
            let reference = recruit.card.get("viewRef").cloned().unwrap_or(Value::Null);
            let next = after.iter().find(|a| a.card.get("viewRef") == Some(&reference));
            let mut row = Map::new();
            row.insert("cardRef".to_owned(), reference);
            row.insert("beforeCard".to_owned(), recruit.card.clone());
            if let Some(next) = next {
                row.insert("afterCard".to_owned(), next.card.clone());
            }
            if let Some(cost) = recruit.cost {
                row.insert("beforeCost".to_owned(), number(cost)?);
            }
            if let Some(cost) = next.and_then(|n| n.cost) {
                row.insert("afterCost".to_owned(), number(cost)?);
            }
            Ok(Value::Object(row))
        })
        .collect()
}
