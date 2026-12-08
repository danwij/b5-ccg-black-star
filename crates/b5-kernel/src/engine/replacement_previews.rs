//! The public replacement quote: what a replacement would change, measured on a what-if copy.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, length_i64, safe_integer},
    participation::ABILITIES,
    replacement::ReplaceOptions,
    stat_reads::led_fleet_ids,
};
use crate::model::{
    CardInstance, CardType, ChoiceOptionContextualControlOutcomeFollowups, ChoiceOptionReplacement, ConflictStateStatus,
    IdGeneration, MarkName, PublicCardMarks, PublicOpportunityPlanPower, ReplacementPlanPreview,
    ReplacementPlanPreviewMarks, ReplacementPlanPreviewReturnedCards, SeatIdBeforeAfter, ZoneName,
};
use serde_json::Value;

/// One seat's `replacementFeatures` row.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Features {
    seat_id: String,
    power: i64,
    blocked: bool,
    abilities: i64,
    marks: PublicCardMarks,
}

/// A card's place before the replacement, as `replacementOutcome` compares it.
pub(crate) struct AssetPlace {
    id: String,
    zone: ZoneName,
    owner_seat: String,
    controller_seat: String,
    definition_id: String,
}

impl Engine {
    // ts: Engine.replacementFeatures
    pub(crate) fn replacement_features(&self) -> EngineResult<Vec<Features>> {
        let mut rows = Vec::new();
        for seat in active_factions(&self.state) {
            let mut abilities = 0.0;
            for card in controlled(&self.state.instances, &seat.seat_id).filter(|card| self.in_play(card)) {
                let definition = self.def(card)?;
                for ability in ABILITIES {
                    abilities += self.reader().current_ability(card, &definition, ability)?;
                }
            }
            let total = |mark| -> EngineResult<Option<i64>> { Ok(Some(safe_integer(self.faction_mark_total(seat, mark)?, "replacementFeatures: marks")?)) };
            let marks = PublicCardMarks {
                destiny: total(MarkName::Destiny)?,
                doom: total(MarkName::Doom)?,
                strife: total(MarkName::Strife)?,
                conspiracy: total(MarkName::Conspiracy)?,
                shadow: total(MarkName::Shadow)?,
                vorlon: total(MarkName::Vorlon)?,
            };
            rows.push(Features {
                seat_id: seat.seat_id.clone(),
                power: safe_integer(self.power_of(seat)?, "replacementFeatures: power")?,
                blocked: self.standard_victory_blocked(seat)?,
                abilities: safe_integer(abilities, "replacementFeatures: abilities")?,
                marks,
            });
        }
        Ok(rows)
    }

    // ts: Engine.replacementOutcome
    pub(crate) fn replacement_outcome(
        &self,
        before: &[Features],
        assets: &[AssetPlace],
        controller_seat: &str,
        excluded: Option<&str>,
    ) -> EngineResult<ReplacementPlanPreview> {
        let after = self.replacement_features()?;
        let now = |seat: &str| {
            after.iter().find(|row| row.seat_id == seat)
                .ok_or(EngineError::Invariant("replacementOutcome: a seat left the match"))
        };
        let zone_now = |id: &str| self.state.instances.get(id).map(|card| card.zone);
        let returned: Vec<_> = assets.iter()
            .filter(|card| card.zone != ZoneName::Hand && zone_now(&card.id) == Some(ZoneName::Hand))
            .map(|card| ReplacementPlanPreviewReturnedCards {
                r#ref: card.id.clone(), seat_id: card.owner_seat.clone(), definition_id: card.definition_id.clone(),
            })
            .collect();
        let removed: Vec<_> = assets.iter()
            .filter(|card| Some(card.id.as_str()) != excluded
                && matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda)
                && zone_now(&card.id) == Some(ZoneName::Removed))
            .map(|card| ReplacementPlanPreviewReturnedCards {
                r#ref: card.id.clone(), seat_id: card.controller_seat.clone(), definition_id: card.definition_id.clone(),
            })
            .collect();
        let mut power = Vec::new();
        let mut abilities = Vec::new();
        let mut marks = Vec::new();
        for row in before {
            let next = now(&row.seat_id)?;
            power.push(PublicOpportunityPlanPower {
                seat_id: row.seat_id.clone(), before: row.power, after: next.power,
                blocked_before: row.blocked, blocked_after: next.blocked,
            });
            abilities.push(SeatIdBeforeAfter { seat_id: row.seat_id.clone(), before: row.abilities, after: next.abilities });
            marks.push(ReplacementPlanPreviewMarks {
                seat_id: row.seat_id.clone(), before: row.marks.clone(), after: next.marks.clone(),
            });
        }
        Ok(ReplacementPlanPreview {
            followups: None,
            additional_influence_cost: None,
            returned_cards: (!returned.is_empty()).then_some(returned),
            removed_cards: (!removed.is_empty()).then_some(removed),
            selection: None,
            aftermaths: None,
            controller_seat: controller_seat.to_owned(),
            power,
            abilities,
            marks,
            discarded_refs: Vec::new(),
        })
    }

    /// Where every card is now, for `replacementOutcome`.
    fn asset_places(&self) -> Vec<AssetPlace> {
        self.state.instances.values().map(|card| AssetPlace {
            id: card.id.clone(), zone: card.zone, owner_seat: card.owner_seat.clone(),
            controller_seat: card.controller_seat.clone(), definition_id: card.definition_id.clone(),
        }).collect()
    }

    // ts: Engine.replacementFollowupPreview
    /// The answers to an entry's own question. `None` is TypeScript's `undefined`.
    pub(crate) fn replacement_followup_preview(&self, actor: &str) -> EngineResult<Option<ChoiceOptionReplacement>> {
        if !self.public_development_quote_safe() {
            return Ok(None);
        }
        let mut plans = Vec::new();
        let measured = (|| -> EngineResult<()> {
            let mut query = self.planning_world(actor)?;
            let before = query.replacement_features()?;
            let assets = query.asset_places();
            query.replacement_followup_branches(actor, 16, &mut |settled, followups| {
                let mut plan = settled.replacement_outcome(&before, &assets, actor, None)?;
                set_followups(&mut plan, followups)?;
                plans.push(plan);
                Ok(())
            })
        })();
        match measured {
            Ok(()) => {}
            Err(EngineError::Rejected(_)) => return Ok(None),
            Err(other) => return Err(other),
        }
        Ok(Some(ChoiceOptionReplacement {
            controller_seat: None,
            target_ref: String::new(),
            incoming_ref: String::new(),
            influence_cost: 0,
            fully_modeled: !plans.is_empty(),
            lost_leadership: 0,
            lost_commitments: 0,
            discounted_definition_ids: Vec::new(),
            plans: Some(plans),
        }))
    }

    // ts: Engine.complexReplacementPreview
    pub(crate) fn complex_replacement_preview(
        &self,
        actor: &str,
        target: &CardInstance,
        incoming: &CardInstance,
        free: bool,
        transfer_marks: bool,
    ) -> EngineResult<ChoiceOptionReplacement> {
        let cost = if free { 0.0 } else { self.replacement_influence_cost(target, incoming)? };
        let lost_commitments = self.state.conflicts.iter().filter(|conflict| {
            conflict.status == ConflictStateStatus::Initiated
                && conflict.commitments.iter().any(|entry| entry.instance_id == target.id)
        }).count();
        let mut common = ChoiceOptionReplacement {
            plans: None,
            controller_seat: Some(target.controller_seat.clone()),
            target_ref: target.id.clone(),
            incoming_ref: incoming.id.clone(),
            influence_cost: safe_integer(cost, "replacementPreview: influence cost")?,
            fully_modeled: false,
            lost_leadership: length_i64(led_fleet_ids(&self.state, target).len(), "replacementPreview: lost leadership")?,
            lost_commitments: length_i64(lost_commitments, "replacementPreview: lost commitments")?,
            discounted_definition_ids: Vec::new(),
        };
        if !self.public_development_quote_safe() {
            return Ok(common);
        }
        let behavior = self.behavior(incoming)?;
        let rule = behavior.as_ref().and_then(|behavior| behavior.character.as_ref());
        let stage = rule.and_then(|rule| {
            if rule.choose_replacement_transfers == Some(true) {
                Some(true)
            } else if rule.choose_replacement_aftermaths == Some(true) {
                Some(false)
            } else {
                None
            }
        });
        let followup_entry = rule.is_some_and(|rule| {
            rule.purge_mark_on_entry.is_some()
                || rule.entry_purge_faction_mark.is_some()
                || rule.zathras_replacement == Some(true)
                || rule.entry_destiny_transfer == Some(true)
        });
        // The transfer selections to quote: none, all, and all but (or only) each group.
        let mut options: Vec<String> = Vec::new();
        if stage == Some(true) {
            options.extend(self.replacement_transfer_options(target)?.into_iter().map(|(id, _)| id));
        } else if stage == Some(false) {
            for card in self.reader().attached_cards(&target.id) {
                if self.def(card)?.primary_type == CardType::Aftermath {
                    options.push(card.id.clone());
                }
            }
        }
        let mut groups: Vec<(String, Vec<String>)> = Vec::new();
        for id in &options {
            let key = if stage == Some(true) { id.split(':').take(2).collect::<Vec<_>>().join(":") } else { id.clone() };
            match groups.iter_mut().find(|(group, _)| *group == key) {
                Some((_, ids)) => ids.push(id.clone()),
                None => groups.push((key, vec![id.clone()])),
            }
        }
        let mut candidates: Vec<Vec<String>> = if stage.is_some() { vec![Vec::new(), options.clone()] } else { vec![Vec::new()] };
        for (_, group) in &groups {
            if candidates.len() >= 16 {
                break;
            }
            candidates.push(options.iter().filter(|id| !group.contains(id)).cloned().collect());
            candidates.push(group.clone());
        }
        let mut unique: Vec<Vec<String>> = Vec::new();
        let mut keys: Vec<Vec<String>> = Vec::new();
        for ids in candidates {
            let mut key = ids.clone();
            key.sort();
            match keys.iter().position(|seen| *seen == key) {
                Some(index) => {
                    if let Some(slot) = unique.get_mut(index) {
                        *slot = ids;
                    }
                }
                None => {
                    keys.push(key);
                    unique.push(ids);
                }
            }
        }
        let mut plans = Vec::new();
        let measured = (|| -> EngineResult<()> {
            let base = self.planning_world(actor)?;
            let before = base.replacement_features()?;
            let assets = base.asset_places();
            let attached: Vec<String> = self.reader().attached_cards(&target.id).iter().map(|card| card.id.clone()).collect();
            let count = unique.len();
            for (index, ids) in unique.iter().enumerate() {
                let mut simulation = base.clone();
                // A plain engine over the public base; only a follow-up entry plans for the actor.
                simulation.context.planning_actor = None;
                simulation.state.pending = None;
                if !simulation.state.instances.contains_key(&target.id) || !simulation.state.instances.contains_key(&incoming.id) {
                    continue;
                }
                let selection = (stage == Some(true)).then(|| ids.clone());
                let aftermaths = (stage == Some(false)).then_some(ids);
                let left = 16usize.saturating_sub(plans.len()).checked_div(count - index).unwrap_or(1).max(1);
                let followup_budget = i64::try_from(left).unwrap_or(1);
                let mut collect = |settled: &mut Engine, followups: &[Value]| -> EngineResult<()> {
                    if plans.len() >= 16 {
                        return Ok(());
                    }
                    settled.reconcile_direct_rating()?;
                    let controller = settled.instance(&incoming.id)?.controller_seat.clone();
                    let mut plan = settled.replacement_outcome(&before, &assets, &controller, Some(&target.id))?;
                    if let Some(selection) = &selection {
                        plan.selection = Some(selection.clone());
                    }
                    plan.aftermaths = aftermaths.cloned();
                    if !followups.is_empty() {
                        set_followups(&mut plan, followups)?;
                    }
                    plan.discarded_refs = attached.iter()
                        .filter(|id| settled.state.instances.get(*id).is_some_and(|card| card.zone == ZoneName::Discard))
                        .cloned()
                        .collect();
                    plans.push(plan);
                    Ok(())
                };
                let walked = (|| -> EngineResult<()> {
                    if followup_entry {
                        simulation.context.planning_actor = Some(actor.to_owned());
                    }
                    let mut opts = ReplaceOptions::menu(free);
                    opts.transfer_marks = transfer_marks;
                    opts.selection = selection.clone();
                    if let Some(ids) = aftermaths {
                        let entries: EngineResult<Vec<_>> = ids.iter().map(|id| {
                            Ok(IdGeneration { id: id.clone(), generation: simulation.instance(id)?.entry_generation })
                        }).collect();
                        opts.aftermaths = Some(entries?);
                    }
                    simulation.planned(|simulation| simulation.finish_replace(actor, &target.id, &incoming.id, &opts))?;
                    if simulation.state.character_searches.as_ref().is_some_and(|searches| !searches.is_empty())
                        || simulation.state.damage_command_continuation.is_some()
                        || simulation.state.discard_command_continuation.is_some()
                    {
                        return Ok(());
                    }
                    if followup_entry {
                        simulation.replacement_followup_branches(actor, followup_budget, &mut collect)
                    } else if simulation.state.pending.is_none()
                        && simulation.state.zathras_replacement_returns.as_ref().is_none_or(Vec::is_empty)
                        && simulation.state.zathras_entry_transfers.as_ref().is_none_or(Vec::is_empty)
                        && simulation.state.entry_mark_purges.as_ref().is_none_or(Vec::is_empty)
                    {
                        collect(&mut simulation, &[])
                    } else {
                        Ok(())
                    }
                })();
                match walked {
                    Err(EngineError::Rejected(_)) | Ok(()) => {}
                    Err(other) => return Err(other),
                }
            }
            Ok(())
        })();
        match measured {
            Ok(()) => {}
            Err(EngineError::Rejected(_)) => return Ok(common),
            Err(other) => return Err(other),
        }
        common.fully_modeled = !plans.is_empty();
        common.plans = Some(plans);
        Ok(common)
    }
}

fn set_followups(plan: &mut ReplacementPlanPreview, followups: &[Value]) -> EngineResult<()> {
    let steps: Vec<ChoiceOptionContextualControlOutcomeFollowups> = followups.iter()
        .map(|step| serde_json::from_value(step.clone()))
        .collect::<Result<_, _>>()
        .map_err(|error| EngineError::Unrepresentable(format!("a replacement follow-up: {error}")))?;
    plan.additional_influence_cost = Some(steps.iter().map(|step| step.influence_cost).sum());
    plan.followups = Some(steps);
    Ok(())
}

impl Engine {
    // ts: Engine.replacementPreview
    /// `None` is TypeScript's `undefined`; the action menu of `offers_only` carries no preview.
    pub(crate) fn menu_replacement_preview(
        &self,
        actor: &str,
        target: &CardInstance,
        incoming: &CardInstance,
        free: bool,
    ) -> EngineResult<Option<ChoiceOptionReplacement>> {
        if self.context.offers_only || !self.public_development_quote_safe() {
            return Ok(None);
        }
        let behavior = self.behavior(incoming)?;
        if let Some(behavior) = behavior.as_deref().filter(|behavior| {
            matches!(behavior.id.as_str(), "character.alyt-neroon" | "character.prime-minister-refa")
        }) {
            let cost = if free { 0.0 } else { self.replacement_influence_cost(target, incoming)? };
            return self.automatic_replacement_preview(actor, target, incoming, behavior, cost).map(Some);
        }
        self.complex_replacement_preview(actor, target, incoming, free, free).map(Some)
    }
}
