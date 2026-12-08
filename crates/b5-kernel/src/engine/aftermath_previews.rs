//! The what-if previews an aftermath option carries: what playing the aftermath would change.

use super::{
    Engine,
    casualty_aftermath::CasualtyChoice,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, safe_integer},
    event_previews::{ConflictFilter, TransferQuery},
    participation::ABILITIES,
    protection_previews::integral,
};
use super::content::get_behavior;
use crate::model::{
    CardInstance, CardType, ConflictState, ConflictStateStatus, MarkName, PhaseName, ShadowOrVorlon, ZoneName,
};
use serde_json::{Map, Value, json};

/// A TypeScript `try { ... } catch { return; }`: a rejection is no preview; an untranslated path
/// still fails the read.
fn caught<T>(result: EngineResult<Option<T>>) -> EngineResult<Option<T>> {
    match result {
        Err(EngineError::Rejected(_)) => Ok(None),
        other => other,
    }
}

/// An own in-play card before the play: `{ref, damage, neutralized}`.
struct Asset {
    id: String,
    damage: i64,
    neutralized: bool,
}

impl Engine {
    fn preview_assets(&self, actor: &str) -> Vec<Asset> {
        controlled(&self.state.instances, actor)
            .filter(|card| self.in_play(card))
            .map(|card| Asset { id: card.id.clone(), damage: card.normal_damage, neutralized: card.neutralized })
            .collect()
    }

    fn preview_losses(&self, assets: &[Asset]) -> Vec<Value> {
        assets
            .iter()
            .filter_map(|before| {
                let card = self.state.instances.get(&before.id);
                let removed = card.is_none_or(|card| !self.in_play(card));
                let damage = (card.map_or(before.damage, |card| card.normal_damage) - before.damage).max(0);
                let neutralized = !before.neutralized && card.is_some_and(|card| card.neutralized);
                (removed || damage != 0 || neutralized).then(|| {
                    json!({"ref": before.id, "damage": damage, "neutralized": neutralized, "removed": removed})
                })
            })
            .collect()
    }

    /// Plays the aftermath on a copy of `initial` and settles it with only declined responses.
    /// `None` when no such settled world exists or a seat was eliminated.
    fn settled_aftermath(
        &self,
        actor: &str,
        initial: &Engine,
        source: &str,
        conflict: &str,
        targets: &[String],
    ) -> EngineResult<Option<Engine>> {
        // TypeScript builds a new planning engine over a copy of the base.
        let mut q = initial.what_if_world(actor);
        q.planned(|q| q.finish_aftermath_play(actor, source, conflict, targets, CasualtyChoice::default()))?;
        let mut done = None;
        q.replacement_followup_branches(actor, 1, &mut |settled, steps| {
            if steps.iter().all(|step| {
                step.get("flow").and_then(Value::as_str) == Some("response")
                    && step.get("optionId").and_then(Value::as_str) == Some("decline")
            }) {
                done = Some(settled.clone());
            }
            Ok(())
        })?;
        let Some(done) = done else { return Ok(None) };
        for seat in active_factions(&initial.state) {
            if faction(&done.state, &seat.seat_id)?.eliminated {
                return Ok(None);
            }
        }
        Ok(Some(done))
    }

    // ts: Engine.abilityAftermathPreview
    pub(crate) fn ability_aftermath_preview(
        &self,
        actor: &str,
        source: &CardInstance,
        conflict: &ConflictState,
    ) -> EngineResult<Option<Value>> {
        let behavior = self.behavior(source)?;
        if !behavior.as_ref().is_some_and(|behavior| matches!(behavior.id.as_str(),
                "aftermath.part-lead-1" | "aftermath.part-int-1" | "aftermath.part-dip-1"
                | "aftermath.part-psi-2" | "aftermath.part-assistant-dip-2"))
            || self.context.planning_actor.is_some()
            || !self.public_development_quote_safe()
            || !self.aftermath_legal(actor, &source.id, &conflict.id)?
        {
            return Ok(None);
        }
        let Some(effect) = behavior.as_ref().and_then(|behavior| behavior.aftermath.as_ref()) else {
            return Ok(None);
        };
        caught((|| {
            let target_kind = super::sponsor_costs::js_name(&effect.target).unwrap_or_else(|| "none".to_owned());
            let targets = self.aftermath_targets(actor, conflict, &target_kind, effect.require_bold_trait.as_deref(), Some(effect))?;
            let [target_ref] = targets.as_slice() else { return Ok(None) };
            if !self.state.instances.get(target_ref)
                .is_some_and(|target| self.in_play(target) && target.controller_seat == actor)
            {
                return Ok(None);
            }
            let initial = self.planning_world(actor)?;
            let power = initial.opportunity_power()?;
            let query = TransferQuery {
                transfers_only: false, public_actions: false, war_agenda: true, potential_contest: false, committed_only: true,
            };
            let before = initial.known_transfer_opportunities_with(actor, query)?;
            let before_winners = self.planning_winners(actor, &initial)?;
            let paid = initial.paid_influence(actor)?;
            let assets = initial.preview_assets(actor);
            let Some(settled) = self.settled_aftermath(actor, &initial, &source.id, &conflict.id, &targets)? else {
                return Ok(None);
            };
            let base_target = initial.instance(target_ref)?;
            let settled_target = settled.state.instances.get(target_ref);
            let mut gained_host_bonus = false;
            if (effect.host_ability_bonus.is_some() || effect.host_ability_bonuses.is_some())
                && let Some(after) = settled_target
            {
                for ability in ABILITIES {
                    if settled.resting_ability(after, ability)? > initial.resting_ability(base_target, ability)? {
                        gained_host_bonus = true;
                    }
                }
            }
            let printed_changed = ABILITIES.iter().any(|ability| {
                base_target.printed_delta.get(*ability).unwrap_or(0)
                    != settled_target.and_then(|after| after.printed_delta.get(*ability)).unwrap_or(0)
            });
            let mut future = None;
            if gained_host_bonus || printed_changed {
                future = self.ability_aftermath_future(actor, &initial, &settled, target_ref)?;
            }
            let mut out = Map::new();
            out.insert("targetRef".to_owned(), json!(target_ref));
            out.insert("influenceCost".to_owned(), json!((settled.paid_influence(actor)? - paid).max(0)));
            out.insert("power".to_owned(), json!(settled.opportunity_power_delta(&power)?));
            out.insert("rating".to_owned(), json!(settled.opportunity_rating_delta(&power)?));
            out.insert("before".to_owned(), json!(before));
            out.insert("after".to_owned(), json!(settled.known_transfer_opportunities_with(actor, query)?));
            out.insert("beforeWinners".to_owned(), json!(before_winners));
            out.insert("winners".to_owned(), json!(self.planning_winners(actor, &settled)?));
            out.insert("losses".to_owned(), json!(settled.preview_losses(&assets)));
            if let Some(future) = future {
                out.insert("future".to_owned(), future);
            }
            Ok(Some(Value::Object(out)))
        })())
    }

    /// `out.future` of `abilityAftermathPreview`: the actor's next-turn conflict plans for the
    /// target before and after the aftermath, and after each possible free draw.
    fn ability_aftermath_future(
        &self,
        actor: &str,
        initial: &Engine,
        settled: &Engine,
        target_ref: &str,
    ) -> EngineResult<Option<Value>> {
        let knowledge = self.imperial_quote_deck_knowledge(actor, initial)?;
        let total = knowledge.total_cards;
        let (Some((old, _)), Some((next, _))) =
            (initial.ability_aftermath_ready(actor, total, None)?, settled.ability_aftermath_ready(actor, total, None)?)
        else {
            return Ok(None);
        };
        let mut definitions = Vec::new();
        if knowledge.composition_exact {
            for entry in knowledge.remaining.iter().flatten() {
                if self.plan_conflict_definition(&entry.definition_id)? {
                    definitions.push(entry.definition_id.clone());
                }
            }
        }
        if definitions.len() > 8 {
            definitions.clear();
        }
        let before = old.ability_aftermath_plans(actor, target_ref, None)?;
        let after = next.ability_aftermath_plans(actor, target_ref, None)?;
        let mut draws = Vec::new();
        for definition in definitions {
            let a = initial.ability_aftermath_ready(actor, total, Some(&definition))?;
            let b = settled.ability_aftermath_ready(actor, total, Some(&definition))?;
            let (before, after) = match (a, b) {
                (Some((a, a_draw)), Some((b, b_draw))) => (
                    a.ability_aftermath_plans(actor, target_ref, a_draw.as_deref())?,
                    b.ability_aftermath_plans(actor, target_ref, b_draw.as_deref())?,
                ),
                _ => (Vec::new(), Vec::new()),
            };
            draws.push(json!({"definitionId": definition, "before": before, "after": after}));
        }
        let knowledge = serde_json::to_value(&knowledge)
            .map_err(|error| EngineError::Unrepresentable(format!("deck knowledge: {error}")))?;
        Ok(Some(json!({"knowledge": knowledge, "before": before, "after": after, "draws": draws})))
    }

    /// A remaining deck card whose conflict a next-turn plan can quote: a war or a win reward made
    /// only of known influence, power, mark and turn-rule operations.
    fn plan_conflict_definition(&self, id: &str) -> EngineResult<bool> {
        let Some(definition) = self.content.definition(id) else { return Ok(false) };
        let reference = definition.behavior_refs_by_ruleset.get(&self.state.manifest.ruleset_id).map(String::as_str);
        let Some(behavior) = get_behavior(reference)? else { return Ok(false) };
        let Some(rule) = behavior.conflict.as_ref() else { return Ok(false) };
        let on_win = rule.on_win.as_ref();
        Ok((rule.war || on_win.is_some_and(|ops| !ops.is_empty()))
            && on_win.is_none_or(|ops| ops.iter().all(|op| matches!(op.op(),
                "gainInfluence" | "powerBonus" | "transferInfluence" | "transferInfluenceFromTarget"
                | "purgeFactionMark" | "turnRule"))))
    }

    // ts: Engine.abilityAftermathReady
    /// This world's next turn up to its conflict round, with a card of `draw` put in the actor's
    /// hand first. `None` where the turn's end or Ready round is unknown or asks a choice.
    fn ability_aftermath_ready(
        &self,
        actor: &str,
        deck_count: i64,
        draw: Option<&str>,
    ) -> EngineResult<Option<(Engine, Option<String>)>> {
        let turn = self.state.turn;
        if self.state.conflicts.iter().any(|c| {
            matches!(c.status, ConflictStateStatus::Initiated | ConflictStateStatus::Declared)
        }) || !self.state.resume_stack.is_empty()
            || self.state.attack_context.is_some()
            || deck_count < 1
            || self.free_draw_counts(actor)?.1 != 1.0
            || self.forfeits_free_draw(actor)?
            || self.state.draw_obligations.iter().flatten().any(|obligation| obligation.turn == turn)
        {
            return Ok(None);
        }
        let mut q = self.what_if_world(actor);
        q.context.planning_ready_boundary = true;
        let ready = caught(q.planned(|q| {
            if q.offer_paid_recovery_returns()? {
                return Ok(None);
            }
            let drawn = draw.map(|id| q.make_instance(actor, id, ZoneName::Hand)).transpose()?;
            q.expire_end_of_turn()?;
            if q.state.pending.is_some() {
                return Ok(None);
            }
            q.state.turn += 1;
            q.begin_ready()?;
            if q.state.pending.is_some() || q.state.phase != PhaseName::Conflict {
                return Ok(None);
            }
            Ok(Some(drawn))
        }))?;
        q.context.planning_ready_boundary = false;
        Ok(ready.map(|drawn| (q, drawn)))
    }

    // ts: Engine.abilityAftermathPlans
    /// The actor's quotable conflicts next turn, alone and with the target leading one of its
    /// first two fleets.
    fn ability_aftermath_plans(&self, actor: &str, target_ref: &str, only_source: Option<&str>) -> EngineResult<Vec<Value>> {
        let mut out = Vec::new();
        let Some(host) = self.state.instances.get(target_ref) else { return Ok(out) };
        if host.controller_seat != actor || !self.in_play(host) {
            return Ok(out);
        }
        let mut fleets = vec![None];
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card) && self.def(card)?.primary_type == CardType::Fleet && !card.neutralized {
                fleets.push(Some(card.id.clone()));
            }
        }
        fleets.truncate(3);
        for fleet in fleets {
            let plan = caught((|| {
                let q = self.what_if_world(actor);
                let paid = q.paid_influence(actor)?;
                let filter = ConflictFilter {
                    only_source,
                    leader: fleet.as_deref().map(|fleet| (target_ref, fleet)),
                    ability_only: true,
                };
                let limit = if only_source.is_some() { 1 } else { 4 };
                let opportunities = q.known_conflict_opportunities_with(&[actor.to_owned()], limit, true, filter)?;
                if fleet.is_some() && opportunities.is_empty() {
                    return Ok(None);
                }
                let mut row = Map::new();
                row.insert("opportunities".to_owned(), json!(opportunities));
                row.insert("influenceCost".to_owned(), json!((q.paid_influence(actor)? - paid).max(0)));
                if let Some(fleet) = &fleet {
                    row.insert("fleetRef".to_owned(), json!(fleet));
                }
                Ok(Some(Value::Object(row)))
            })())?;
            out.extend(plan);
        }
        Ok(out)
    }

    // ts: Engine.currencyAftermathPreview
    pub(crate) fn currency_aftermath_preview(
        &self,
        actor: &str,
        source: &CardInstance,
        conflict: &ConflictState,
    ) -> EngineResult<Option<Value>> {
        if !self.behavior(source)?.is_some_and(|behavior| {
            matches!(
                behavior.id.as_str(),
                "aftermath.loss-of-face" | "aftermath.what-were-you-thinking" | "aftermath.twisting-the-knife"
            )
        }) || self.context.planning_actor.is_some()
            || !self.public_development_quote_safe()
            || !self.aftermath_legal(actor, &source.id, &conflict.id)?
        {
            return Ok(None);
        }
        caught((|| {
            let initial = self.planning_world(actor)?;
            let power = initial.opportunity_power()?;
            let before_winners = self.planning_winners(actor, &initial)?;
            let paid = initial.paid_influence(actor)?;
            let assets = initial.preview_assets(actor);
            let Some(settled) = self.settled_aftermath(actor, &initial, &source.id, &conflict.id, &[])? else {
                return Ok(None);
            };
            Ok(Some(json!({
                "influenceCost": (settled.paid_influence(actor)? - paid).max(0),
                "power": settled.opportunity_power_delta(&power)?,
                "rating": settled.opportunity_rating_delta(&power)?,
                "beforeWinners": before_winners,
                "winners": self.planning_winners(actor, &settled)?,
                "losses": settled.preview_losses(&assets),
            })))
        })())
    }

    /// `knownTransferOpportunities` with a current margin, quoted at that margin.
    fn elder_opportunities(&self, actor: &str) -> EngineResult<Vec<Value>> {
        Ok(self
            .known_transfer_opportunities(actor, false, false)?
            .into_iter()
            .filter_map(|row| {
                let Value::Object(mut row) = row else { return None };
                let margin = row.get("currentMargin").filter(|value| !value.is_null())?.clone();
                row.insert("margin".to_owned(), margin);
                row.shift_remove("contested");
                Some(Value::Object(row))
            })
            .collect())
    }

    // ts: Engine.elderDevelopmentPreviews
    pub(crate) fn elder_development_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        conflict: &ConflictState,
        selected: Option<&str>,
    ) -> EngineResult<Option<Value>> {
        let behavior = self.behavior(source)?;
        let (mark, elder, name) = match behavior.as_ref().map(|behavior| behavior.id.as_str()) {
            Some("aftermath.the-long-night") => (MarkName::Shadow, ShadowOrVorlon::Shadow, "shadow"),
            Some("aftermath.vorlons-ascendent") => (MarkName::Vorlon, ShadowOrVorlon::Vorlon, "vorlon"),
            _ => return Ok(None),
        };
        if self.context.planning_actor.is_some()
            || !self.public_development_quote_safe()
            || !self.aftermath_legal(actor, &source.id, &conflict.id)?
        {
            return Ok(None);
        }
        // shortcut: a selected target's quote comes back empty where TypeScript has one
        // (heuristic-elder-aftermaths, "keeps all native target options"); find why before lifting.
        if selected.is_some() {
            return Err(EngineError::Unsupported("elderDevelopmentPreviews: a selected target"));
        }
        let Some(effect) = behavior.as_ref().and_then(|behavior| behavior.aftermath.as_ref()) else {
            return Ok(None);
        };
        caught((|| {
            let target_kind = super::sponsor_costs::js_name(&effect.target).unwrap_or_else(|| "none".to_owned());
            let mut targets = Vec::new();
            for id in self.aftermath_targets(actor, conflict, &target_kind, effect.require_bold_trait.as_deref(), Some(effect))? {
                if self.state.instances.get(&id).is_some_and(|card| self.in_play(card))
                    && selected.is_none_or(|chosen| chosen == id)
                {
                    targets.push(id);
                }
            }
            if selected.is_none() {
                targets.truncate(8);
            }
            let initial = self.planning_world(actor)?;
            let power = initial.opportunity_power()?;
            let before = initial.elder_opportunities(actor)?;
            let assets = initial.preview_assets(actor);
            let marks_before = safe_integer(initial.faction_mark_total(faction(&initial.state, actor)?, mark)?, "elderDevelopment: marks")?;
            let elder_before = initial.permanent_elder(elder);
            let paid = initial.paid_influence(actor)?;
            let before_winners = self.planning_winners(actor, &initial)?;
            let mut out = Vec::new();
            for target in targets {
                if !initial.state.instances.contains_key(&source.id)
                    || !initial.state.conflicts.iter().any(|c| c.id == conflict.id)
                    || !initial.state.instances.contains_key(&target)
                {
                    continue;
                }
                let measured = caught((|| {
                    let Some(settled) =
                        self.settled_aftermath(actor, &initial, &source.id, &conflict.id, std::slice::from_ref(&target))?
                    else {
                        return Ok(None);
                    };
                    let seat = faction(&settled.state, actor)?;
                    let mut row = Map::new();
                    row.insert("targetRef".to_owned(), json!(target));
                    row.insert("mark".to_owned(), json!(name));
                    row.insert("influenceCost".to_owned(), json!((settled.paid_influence(actor)? - paid).max(0)));
                    row.insert("power".to_owned(), json!(settled.opportunity_power_delta(&power)?));
                    row.insert("rating".to_owned(), json!(settled.opportunity_rating_delta(&power)?));
                    row.insert("marksBefore".to_owned(), json!(marks_before));
                    row.insert("marksAfter".to_owned(), json!(safe_integer(settled.faction_mark_total(seat, mark)?, "elderDevelopment: marks")?));
                    row.insert("elderBefore".to_owned(), json!(elder_before));
                    row.insert("elderAfter".to_owned(), json!(settled.permanent_elder(elder)));
                    row.insert("before".to_owned(), json!(before));
                    row.insert("after".to_owned(), json!(settled.elder_opportunities(actor)?));
                    row.insert("losses".to_owned(), json!(settled.preview_losses(&assets)));
                    row.insert("beforeWinners".to_owned(), json!(before_winners));
                    row.insert("winners".to_owned(), json!(self.planning_winners(actor, &settled)?));
                    Ok(Some(Value::Object(row)))
                })())?;
                out.extend(measured);
            }
            Ok((!out.is_empty()).then(|| Value::Array(out)))
        })())
    }

    // ts: Engine.attachedMarkPreviews, for an aftermath (the conflict branch)
    pub(crate) fn aftermath_mark_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        selected: Option<&str>,
        conflict: &ConflictState,
    ) -> EngineResult<Option<Value>> {
        let behavior = self.behavior(source)?;
        if !behavior.as_ref().is_some_and(|behavior| {
            matches!(behavior.id.as_str(), "enhancement.badge-gloves" | "aftermath.be-seeing-you")
        }) || !self.public_development_quote_safe()
        {
            return Ok(None);
        }
        let effect = behavior.as_ref().and_then(|behavior| behavior.aftermath.as_ref());
        let target_kind = match effect {
            Some(effect) => super::sponsor_costs::js_name(&effect.target).unwrap_or_else(|| "none".to_owned()),
            None => "none".to_owned(),
        };
        let bold = effect.and_then(|effect| effect.require_bold_trait.as_deref());
        let seat = faction(&self.state, actor)?;
        let mut out = Vec::new();
        for id in self.aftermath_targets(actor, conflict, &target_kind, bold, effect)? {
            let Some(target) = self.state.instances.get(&id) else { continue };
            if target.controller_seat != actor || target.face_down || selected.is_some_and(|chosen| chosen != id) {
                continue;
            }
            let amount = i64::from(
                self.mark_compatible(seat, MarkName::Conspiracy)? && self.mark_gain_allowed(target, MarkName::Conspiracy)?,
            );
            out.push(json!({
                "targetRef": target.id, "mark": "conspiracy", "amount": amount, "influenceCost": 0,
                "factionTotal": safe_integer(self.faction_mark_total(seat, MarkName::Conspiracy)?, "markDevelopmentChoices: total")?,
            }));
        }
        Ok(Some(Value::Array(out)))
    }
}

impl Engine {
    /// `promotion` of `aftermathDevelopmentPreviews`: a support character's promotion price, if any.
    fn development_promotion(&self, card: &CardInstance) -> EngineResult<Option<i64>> {
        let definition = self.def(card)?;
        if card.zone != ZoneName::Support
            || definition.printed_cost.is_none()
            || definition.undefined_influence_cost == Some(true)
            || self.promotion_restriction(card)? && !self.promotion_permission(card)?
        {
            return Ok(None);
        }
        let seat = faction(&self.state, &card.controller_seat)?;
        let price = (self.promotion_cost(seat, card, None)?
            - self.optional_sponsor_savings(seat, card, crate::model::SponsorOrPromote::Promote)?).max(0.0);
        Ok(Some(safe_integer(price, "aftermathDevelopment: a promotion price")?))
    }

    // ts: Engine.aftermathDevelopmentPreviews
    pub(crate) fn aftermath_development_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        conflict: &ConflictState,
        selected: Option<&str>,
    ) -> EngineResult<Option<Value>> {
        let behavior = self.behavior(source)?;
        if !behavior.as_ref().is_some_and(|behavior| matches!(behavior.id.as_str(),
            "aftermath.amb-int-dip-1" | "aftermath.amb-int-2" | "aftermath.debt-of-gratitude" | "aftermath.approval-of-the-grey"))
            || !self.public_development_quote_safe()
            || !self.aftermath_legal(actor, &source.id, &conflict.id)?
        {
            return Ok(None);
        }
        let Some(effect) = behavior.as_ref().and_then(|behavior| behavior.aftermath.as_ref()) else {
            return Ok(None);
        };
        let target_kind = super::sponsor_costs::js_name(&effect.target).unwrap_or_else(|| "none".to_owned());
        let targets: Vec<String> = self.aftermath_targets(actor, conflict, &target_kind, effect.require_bold_trait.as_deref(), Some(effect))?
            .into_iter().filter(|id| selected.is_none_or(|chosen| chosen == id)).collect();
        let mut out = Vec::new();
        let measured = (|| -> EngineResult<()> {
            let mut initial = self.planning_world(actor)?;
            initial.context.planning_actor = None;
            let before = initial.replacement_features()?;
            for id in targets {
                let mut q = initial.what_if_world(actor);
                let Some(host) = q.state.instances.get(&id).filter(|host| !host.face_down) else { continue };
                let old_zone = host.zone;
                let old_promotion = q.development_promotion(host)?;
                let definition = q.def(host)?;
                let mut abilities = Vec::new();
                for ability in ABILITIES {
                    abilities.push((ability, q.reader().pre_damage_ability(host, &definition, ability, &[])?));
                }
                let spent = q.paid_influence(actor)?;
                let walked = q.planned(|q| q.finish_aftermath_play(actor, &source.id, &conflict.id, std::slice::from_ref(&id), CasualtyChoice::default()))
                    .and_then(|()| q.replacement_followup_branches(actor, 1, &mut |settled, _| {
                        let Some(target) = settled.state.instances.get(&id).filter(|card| settled.in_play(card)) else {
                            return Ok(());
                        };
                        let definition = settled.def(target)?;
                        let mut changes = Vec::new();
                        for (ability, value) in &abilities {
                            let after = settled.reader().pre_damage_ability(target, &definition, *ability, &[])?;
                            changes.push(json!({"ability": ability, "amount": after - value}));
                        }
                        let mut row = Map::new();
                        row.insert("targetRef".to_owned(), json!(id));
                        row.insert("recipientSeat".to_owned(), json!(target.controller_seat));
                        row.insert("influenceCost".to_owned(), json!((settled.paid_influence(actor)? - spent).max(0)));
                        row.insert("abilityChanges".to_owned(), json!(changes));
                        if let Some(price) = old_promotion {
                            row.insert("promotionBefore".to_owned(), json!(price));
                        }
                        if let Some(price) = settled.development_promotion(target)? {
                            row.insert("promotionAfter".to_owned(), json!(price));
                        }
                        row.insert("promoted".to_owned(), json!(old_zone == ZoneName::Support
                            && target.zone == ZoneName::InnerCircle));
                        row.insert("outcome".to_owned(), json!(settled.replacement_outcome(&before, &[], actor, None)?));
                        out.push(integral(Value::Object(row)));
                        Ok(())
                    }));
                match walked {
                    Ok(()) | Err(EngineError::Rejected(_)) => {}
                    Err(other) => return Err(other),
                }
            }
            Ok(())
        })();
        match measured {
            Ok(()) => Ok(Some(Value::Array(out))),
            Err(EngineError::Rejected(_)) => Ok(None),
            Err(other) => Err(other),
        }
    }
}
