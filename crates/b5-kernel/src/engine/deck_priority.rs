//! The modeled walk of `deckPriorityChoices`: each priority option is played out on a redacted
//! what-if world, and every settled branch becomes one plan of the option's quote.

use super::{
    Engine,
    action_options::activation_choices,
    activation_options::supported,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction},
    opportunity::{Control, PowerRow, control_delta},
    participation::number,
    what_if::PriorityDraws,
};
use crate::model::{
    ABILITIES, CardInstance, CardInstanceTeamPlayerDiscount, CardType, JsNumber, PendingChoice, PendingChoiceVisibility, PhaseName, ZoneName,
};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};

const ALLOWED: [&str; 18] = [
    "sponsor-enhancement-host", "sponsor-pick", "sponsor-destination", "attach-enhancement", "air-partner",
    "air-restore", "personal-protection", "activate-choice", "activate-target", "reprogram-host",
    "aftermath-target", "event-chosen-influence", "dark-legacy", "target", "repair-amount",
    "promotion-fleet-discount", "entry-mark-purge", "chaos",
];

/// ts: Engine.deck throws inside a planning world: a plan's reads that touched a deck fail it
/// (commands go through `Engine::planned`).
fn known_piles(world: &Engine) -> EngineResult<()> {
    if world.context.crossed_deck.get() {
        return Err(EngineError::Rejected("Replacement planning cannot cross an unknown deck boundary.".to_owned()));
    }
    Ok(())
}

/// A TypeScript `catch` that ends a branch: a rejection is `false`, anything untranslated fails.
fn caught(result: EngineResult<bool>) -> EngineResult<bool> {
    match result {
        Err(EngineError::Rejected(_)) => Ok(false),
        other => other,
    }
}

/// What one candidate's walk reads from the menu's baseline.
struct Walk<'a> {
    real: &'a Engine,
    base: &'a Engine,
    actor: &'a str,
    source: &'a CardInstance,
    transfer_boundary: bool,
    counts: &'a BTreeMap<String, i64>,
    control: &'a Control,
    power: &'a [PowerRow],
    before_ids: &'a BTreeSet<String>,
    declarations: &'a [Value],
    assets: &'a [Value],
    nodes: usize,
    plans: Vec<Value>,
}

impl Walk<'_> {
    fn fork(&self, world: &Engine) -> Engine {
        let mut q = Engine::new(world.state.clone(), world.content.clone());
        q.context.planning_actor = Some(self.actor.to_owned());
        q.context.priority_transfer_boundary = self.transfer_boundary;
        q.context.priority_draws = Some(world.context.priority_draws.clone().unwrap_or_else(|| PriorityDraws {
            remaining: self.counts.clone(),
            drawn: BTreeMap::new(),
        }));
        q.state.pending = None;
        q
    }

    fn behavior_id(engine: &Engine, card: Option<&CardInstance>) -> EngineResult<Option<String>> {
        let Some(card) = card else { return Ok(None) };
        Ok(engine.behavior(card)?.map(|behavior| behavior.id.clone()))
    }

    fn walk(&mut self, mut q: Engine, depth: usize, followup: bool) -> EngineResult<bool> {
        self.nodes += 1;
        if self.nodes > 96 || depth > 8 || self.plans.len() >= 24 {
            return Ok(false);
        }
        let actor = self.actor;
        if let Some(p) = q.state.pending.clone()
            && !matches!(p.flow(), Some("action" | "declare" | "aftermath"))
        {
            let flow = p.flow().unwrap_or("");
            if flow == "response"
                && p.visibility == PendingChoiceVisibility::Public
                && p.options.len() == 1
                && p.options.first().is_some_and(|option| option.id == "decline")
            {
                let mut child = self.fork(&q);
                let seat = p.chooser_seat.clone();
                child.planned(|child| child.resolve_option(&seat, p, &["decline".to_owned()]))?;
                return self.walk(child, depth + 1, followup);
            }
            if p.chooser_seat != actor || p.min != 1 || p.max != 1 || !ALLOWED.contains(&flow) {
                return Ok(false);
            }
            if flow == "target" && p.resume.get("mode").and_then(Value::as_str) != Some("event") {
                return Ok(false);
            }
            // More restricted restoration has no extra payment or loss: the zero and the maximum
            // stand for the equivalent intermediate budgets.
            let restore = flow == "event-chosen-influence" && p.options.len() > 2 && {
                let event = p.resume.get("instanceId").and_then(Value::as_str).and_then(|id| q.state.instances.get(id));
                match event {
                    Some(card) => q.behavior(card)?.is_some_and(|b| {
                        b.event.as_ref().and_then(|e| e.choose_influence.as_ref()).is_some_and(|kind| {
                            serde_json::to_value(kind).ok().as_ref().and_then(Value::as_str) == Some("restore-services")
                        })
                    }),
                    None => false,
                }
            };
            let picks: Vec<String> = if restore {
                [p.options.first(), p.options.last()].into_iter().flatten().map(|o| o.id.clone()).collect()
            } else {
                p.options.iter().map(|o| o.id.clone()).collect()
            };
            for pick in picks {
                let mut child = self.fork(&q);
                child.planned(|child| child.resolve_option(actor, p.clone(), &[pick]))?;
                if !self.walk(child, depth + 1, followup)? {
                    return Ok(false);
                }
            }
            return Ok(!p.options.is_empty());
        }
        q.state.pending = None;
        if let Some(next) = q.state.resume_stack.last().cloned() {
            if q.state.resume_stack.len() != 1
                || next.r#type != crate::model::PremonitionReplaysResumeStackType::AfterAction
                || next.actor != actor
            {
                return Ok(false);
            }
            q.state.resume_stack.pop();
            q.planned(|q| q.after_action(actor, next.substantive))?;
            if q.state.pending.is_some() {
                return self.walk(q, depth + 1, followup);
            }
        }
        if q.state.random_state != self.base.state.random_state
            || q.state.random_log.len() != self.base.state.random_log.len()
        {
            return Ok(false);
        }
        self.record(&q)?;
        known_piles(&q)?;
        if !followup {
            let actions = self.followups(&q)?;
            if actions.len() > 8 {
                return Ok(false);
            }
            for action in actions {
                let mut child = self.fork(&q);
                let team_player = action.starts_with("team-player:");
                child.state.phase = if team_player { PhaseName::Conflict } else { PhaseName::Action };
                child.state.substep = "actions".to_owned();
                let walked = caught((|| {
                    if team_player {
                        child.planned(|child| child.resolve_declare(actor, &action))?;
                    } else {
                        child.planned(|child| child.resolve_action(actor, &action))?;
                    }
                    self.walk(child, depth + 1, true)
                })())?;
                if !walked {
                    return Ok(false);
                }
            }
        }
        Ok(true)
    }

    /// One plan: what the settled world `q` changed since the baseline.
    fn record(&mut self, q: &Engine) -> EngineResult<()> {
        let actor = self.actor;
        let source = self.source;
        let active = q.state.instances.get(&source.id);
        let after = q.opportunity_control(actor, self.before_ids)?;
        let impact = control_delta(self.control, &after, &source.id)?;
        let next_declarations = q.priority_declarations(actor)?;
        let mut refs: Vec<String> = Vec::new();
        for row in self.declarations.iter().chain(&next_declarations) {
            if let Some(id) = row.get("ref").and_then(Value::as_str)
                && !refs.iter().any(|known| known == id)
            {
                refs.push(id.to_owned());
            }
        }
        let find = |rows: &[Value], id: &str| rows.iter().find(|row| row.get("ref").and_then(Value::as_str) == Some(id)).cloned();
        let declarations: Vec<Value> = refs
            .iter()
            .map(|id| {
                let mut row = Map::new();
                row.insert("ref".to_owned(), json!(id));
                if let Some(before) = find(self.declarations, id) {
                    row.insert("before".to_owned(), before);
                }
                if let Some(after) = find(&next_declarations, id) {
                    row.insert("after".to_owned(), after);
                }
                Value::Object(row)
            })
            .collect();
        let spendable_base = self.real.payment_spendable(faction(&self.base.state, actor)?)?;
        let spendable_now = self.real.payment_spendable(faction(&q.state, actor)?)?;
        let preserved = match active {
            Some(active) if q.in_play(active) => self.promotion_options(q, active)?,
            _ => 0,
        };
        let draws = q.context.priority_draws.as_ref().and_then(|d| d.drawn.get(actor).copied()).unwrap_or(0);
        self.plans.push(json!({
            "outcome": {
                "influenceCost": number((spendable_base - spendable_now).max(0.0))?,
                "power": q.opportunity_power_delta(self.power)?,
                "rating": q.opportunity_rating_delta(self.power)?,
                "after": q.known_transfers_with_war_agenda(actor)?,
                "impact": impact,
            },
            "assets": q.planning_asset_changes(self.assets)?,
            "draws": draws,
            "preservedPromotionOptions": preserved,
            "restored": number((spendable_now - spendable_base).max(0.0))?,
            "recovered": source.zone != ZoneName::Hand && active.is_some_and(|c| c.zone == ZoneName::Hand),
            "consumed": active.is_some_and(|c| matches!(c.zone, ZoneName::Removed | ZoneName::Discard)),
            "declarations": declarations,
        }));
        Ok(())
    }

    /// Rule by the Masses: the characters its first activated choice could promote.
    fn promotion_options(&self, world: &Engine, card: &CardInstance) -> EngineResult<usize> {
        let behavior = world.behavior(card)?;
        let Some(behavior) = behavior.filter(|b| b.id == "agenda.rule-by-the-masses") else { return Ok(0) };
        let Some(ability) = behavior.agenda.as_ref().and_then(|a| a.activated_choices.as_ref()).and_then(|c| c.first()) else {
            return Ok(0);
        };
        let mut count = 0;
        for target in world.targets_for(self.actor, "controlled-character")? {
            if world.activation_target_legal(self.actor, card, supported(ability)?, Some(target), Some(&target.id))? {
                count += 1;
            }
        }
        Ok(count)
    }

    /// One additional native use after sponsorship, or one development after Goods and Services.
    fn followups(&self, q: &Engine) -> EngineResult<Vec<String>> {
        let actor = self.actor;
        let source = self.source;
        let mut actions = Vec::new();
        let active = q.state.instances.get(&source.id);
        let active_behavior = match active {
            Some(card) => q.behavior(card)?,
            None => None,
        };
        let in_hand = source.zone == ZoneName::Hand;
        if in_hand && let Some(active) = active.filter(|card| q.in_play(card)) {
            let mut available = false;
            if let Some(behavior) = active_behavior.as_deref() {
                for choice in activation_choices(behavior) {
                    if q.shared_activation_available(actor, active, choice)? {
                        available = true;
                        break;
                    }
                }
            }
            if available {
                actions.push(format!("activate:{}", active.id));
            }
        }
        let enhancement = active_behavior.as_ref().and_then(|b| b.enhancement.as_ref());
        if enhancement.is_some_and(|e| e.alyt == Some(true))
            && let Some(host) = active.and_then(|card| card.attached_to.as_deref()).and_then(|id| q.state.instances.get(id))
        {
            for fleet in q.state.instances.values() {
                if q.alyt_legal(host, fleet, false)? {
                    actions.push(format!("alyt:{}:{}", host.id, fleet.id));
                }
            }
        }
        let original = self.real.behavior(source)?;
        if original.as_ref().is_some_and(|b| b.id == "event.goods-and-services") {
            let seat = faction(&q.state, actor)?;
            for card in controlled(&q.state.instances, actor) {
                if q.can_promote(seat, card, false)? {
                    actions.push(format!("promote:{}", card.id));
                }
                if q.def(card)?.primary_type == CardType::Fleet && q.can_repair(seat, card)? {
                    actions.push(format!("repair:{}", card.id));
                }
            }
        }
        if in_hand && original.as_ref().and_then(|b| b.enhancement.as_ref()).is_some_and(|e| e.dark_legacy == Some(true)) {
            for held in q.hand(actor)? {
                if Self::behavior_id(q, Some(held))?.as_deref() == Some("event.shadow-strike") && q.event_play_legal(actor, held)? {
                    actions.push(format!("play:{}", held.id));
                }
            }
        }
        if in_hand
            && let Some(active) = active
            && enhancement.is_some_and(|e| e.team_player == Some(true))
            && q.team_player_sources(actor)?.iter().any(|card| card.id == active.id)
        {
            actions.push(format!("team-player:{}:{}", active.id, active.entry_generation));
        }
        Ok(actions)
    }
}

impl Engine {
    // ts: Engine.teamPlayerSources
    /// The actor's in-play Team Player enhancements on a declaring agenda whose ambassador could
    /// rotate to reduce that conflict's cost.
    pub(crate) fn team_player_sources(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let ambassador = self.ambassador_card(faction(&self.state, actor)?);
        let mut out = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card)
                || self.host_text_blanked(card)?
                || !self.behavior(card)?.is_some_and(|b| b.enhancement.as_ref().is_some_and(|e| e.team_player == Some(true)))
            {
                continue;
            }
            let Some(host) = card.attached_to.as_deref().filter(|id| !id.is_empty()).and_then(|id| self.state.instances.get(id))
            else {
                continue;
            };
            if host.zone != ZoneName::Agenda
                || self.host_text_blanked(host)?
                || !self.behavior(host)?.is_some_and(|b| b.agenda.as_ref().is_some_and(|a| a.declaration_conflict.is_some()))
            {
                continue;
            }
            let Some(ambassador) = ambassador else { continue };
            if ambassador.rotated || ambassador.neutralized || ambassador.neutralized_at_turn == Some(self.state.turn) {
                continue;
            }
            if actor != ambassador.controller_seat {
                return Err(EngineError::Unsupported("teamPlayerSources: another seat's ambassador"));
            }
            if !self.can_rotate_card_for_cost(ambassador)? {
                continue;
            }
            let definition = self.def(ambassador)?;
            let mut positive = false;
            for ability in ABILITIES {
                if self.reader().current_ability(ambassador, &definition, ability)? > 0.0 {
                    positive = true;
                    break;
                }
            }
            if positive {
                out.push(card);
            }
        }
        Ok(out)
    }

    // ts: Engine.resolveDeclare, for a `team-player:` option
    /// Rotates the ambassador to reduce the host agenda's conflict cost by its highest ability.
    pub(crate) fn declare_team_player(&mut self, actor: &str, rest: &str) -> EngineResult<()> {
        let mut parts = rest.split(':');
        let id = parts.next().unwrap_or_default();
        let generation = parts.next().and_then(|g| g.parse::<i64>().ok());
        let found = self
            .team_player_sources(actor)?
            .into_iter()
            .find(|card| card.id == id && Some(card.entry_generation) == generation)
            .map(|card| (card.id.clone(), card.entry_generation, card.attached_to.clone()));
        let (true, Some((source_id, source_generation, Some(host_id)))) = (self.state.phase == PhaseName::Conflict, found) else {
            return Err(EngineError::Rejected("That Team Player rotation is no longer available.".to_owned()));
        };
        let ambassador = self
            .ambassador_card(faction(&self.state, actor)?)
            .ok_or(EngineError::Invariant("a Team Player source has an ambassador"))?;
        let definition = self.def(ambassador)?;
        let mut highest = f64::NEG_INFINITY;
        for ability in ABILITIES {
            highest = highest.max(self.reader().current_ability(ambassador, &definition, ability)?);
        }
        let amount = JsNumber(highest)
            .to_safe_integer()
            .ok_or(EngineError::Unsupported("declareTeamPlayer: a fractional ability"))?;
        let ambassador_id = ambassador.id.clone();
        let host_generation = self.instance(&host_id)?.entry_generation;
        self.rotate_for_cost(&ambassador_id, actor)?;
        let turn = self.state.turn;
        let source = self
            .state
            .instances
            .get_mut(&source_id)
            .ok_or(EngineError::Invariant("a Team Player source"))?;
        source.team_player_discount = Some(Box::new(CardInstanceTeamPlayerDiscount {
            generation: source_generation,
            host_id,
            host_generation,
            turn,
            amount,
        }));
        self.prompt_conflict()
    }
}

impl Engine {
    // ts: Engine.deckPriorityChoices, from the public-board check on
    /// The modeled quote of each candidate, or the unmodeled one where its walk does not settle.
    pub(super) fn deck_priority_walk(
        &self,
        actor: &str,
        pending: &PendingChoice,
        candidates: &[(&str, &CardInstance)],
        unmodeled: &dyn Fn(&CardInstance) -> Value,
    ) -> EngineResult<BTreeMap<String, Value>> {
        let flow = pending.flow().unwrap_or("");
        let all_unmodeled = || candidates.iter().map(|(id, source)| ((*id).to_owned(), unmodeled(source))).collect();
        let setup = (|| -> EngineResult<_> {
            let initial = self.planning_world(actor)?;
            let control = initial.opportunity_control(actor, &BTreeSet::new())?;
            let power = initial.opportunity_power()?;
            let before = initial.known_transfers_with_war_agenda(actor)?;
            let declarations = initial.priority_declarations(actor)?;
            let cards: Vec<&CardInstance> =
                initial.state.instances.values().filter(|c| initial.in_play(c) && !c.face_down).collect();
            let assets = initial.planning_card_views(&cards)?;
            Ok((initial, control, power, before, declarations, assets))
        })();
        let (initial, control, power, before, declarations, assets) = match setup {
            Ok(setup) => setup,
            Err(EngineError::Rejected(_)) => return Ok(all_unmodeled()),
            Err(error) => return Err(error),
        };
        let counts: BTreeMap<String, i64> = self
            .state
            .factions
            .iter()
            .map(|f| {
                let n = self.state.deck_order.get(&f.seat_id).map_or(0, Vec::len);
                (f.seat_id.clone(), i64::try_from(n).unwrap_or(i64::MAX))
            })
            .collect();
        let before_ids: BTreeSet<String> =
            before.iter().filter_map(|row| row.get("id").and_then(Value::as_str).map(str::to_owned)).collect();
        let mut out = BTreeMap::new();
        for (option_id, source) in candidates {
            let mut walk = Walk {
                real: self,
                base: &initial,
                actor,
                source,
                transfer_boundary: flow == "flagship-transfer",
                counts: &counts,
                control: &control,
                power: &power,
                before_ids: &before_ids,
                declarations: &declarations,
                assets: &assets,
                nodes: 0,
                plans: Vec::new(),
            };
            let promotion_before = match initial.state.instances.get(&source.id).map(|card| walk.promotion_options(&initial, card)) {
                None => 0,
                Some(Ok(count)) => count,
                Some(Err(EngineError::Rejected(_))) => return Ok(all_unmodeled()),
                Some(Err(error)) => return Err(error),
            };
            let settled = caught((|| {
                let mut q = walk.fork(&initial);
                if flow != "flagship-transfer" || *option_id != "done" {
                    q.planned(|q| q.resolve_option(actor, pending.clone(), &[(*option_id).to_owned()]))?;
                }
                walk.walk(q, 0, false)
            })())?;
            let quote = if !settled || walk.plans.is_empty() {
                unmodeled(source)
            } else {
                json!({
                    "sourceRef": source.id, "modeled": true,
                    "actionCost": if matches!(flow, "action" | "declare" | "aftermath") { 3 } else { 0 },
                    "promotionOptionsBefore": promotion_before, "before": before, "plans": walk.plans,
                })
            };
            out.insert((*option_id).to_owned(), quote);
        }
        Ok(out)
    }
}
