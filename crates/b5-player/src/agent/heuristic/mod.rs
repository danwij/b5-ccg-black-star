//! The heuristic computer player (ts: packages/engine-kernel/src/heuristic-agent.ts, 0.66.0).
//!
//! It ranks the options of the current decision from the seat observation alone. The TypeScript
//! `rank` is one function: its shared locals and closures are [`Ctx`] (fields and methods, the
//! methods split over `pre_*.rs` by source lines), and its per-option scorer is the `options_*`
//! methods (`opt_*.rs`), tried in source order until one returns a score. Values are JSON with
//! JavaScript semantics ([`js`]); scores are preferences, not rules.


mod helpers;
pub(crate) mod js;
mod opt_1;
mod opt_2;
mod opt_3;
mod opt_4;
mod opt_5;
mod opt_6;
mod opt_7;
mod opt_8;
mod opt_9;
mod pre_1;
mod pre_2;
mod pre_3;
mod pre_4;
mod pre_5;
mod pre_6;
mod pre_7;
mod pre_8;
mod pre_9;

use super::settings::PlayerSettings;
use super::{AgentError, AgentInput, DecisionAgent, LegalPassAgent, decision_command, monitored_controller_choice, monitored_negotiation_reply};
use b5_kernel::engine::content::{Content, get_behavior};
use js::{Js, n};
use serde_json::{Map, Value, json};
use std::{
    cell::RefCell,
    collections::HashMap,
    sync::Arc,
};

const RULESET: &str = "published-original-v1";

/// The reason given to an option no rule scores.
pub(crate) const UNSCORED: &str = "Unmodeled choice: deterministic legal fallback";

/// ts: ScoredAgentOption
#[derive(Debug, Clone, PartialEq)]
pub struct Scored {
    pub id: String,
    pub score: f64,
    pub reason: String,
    /// `Record<string, number>` as a JSON object, or absent.
    pub factors: Option<Value>,
    pub coverage: Option<&'static str>,
}

impl Scored {
    pub fn to_json(&self) -> Value {
        let mut out = Map::new();
        out.insert("id".into(), json!(self.id));
        out.insert("score".into(), n(self.score));
        out.insert("reason".into(), json!(self.reason));
        if let Some(factors) = &self.factors {
            out.insert("factors".into(), factors.clone());
        }
        if let Some(coverage) = self.coverage {
            out.insert("coverage".into(), json!(coverage));
        }
        Value::Object(out)
    }
}

/// The shared missing behavior or definition.
pub(crate) fn null() -> Arc<Value> {
    static NULL: std::sync::LazyLock<Arc<Value>> = std::sync::LazyLock::new(|| Arc::new(Value::Null));
    NULL.clone()
}

/// ts: HeuristicAgent. Holds only public card definitions, never match state.
pub struct HeuristicAgent {
    content: Arc<Content>,
    pub(crate) settings: PlayerSettings,
    /// The serialized behavior of each definition read so far (`getBehavior` as JSON).
    behaviors: RefCell<HashMap<String, Arc<Value>>>,
    /// The public fields of each card definition read so far.
    definitions: RefCell<HashMap<String, Arc<Value>>>,
    fallback: RefCell<LegalPassAgent>,
    /// The last deck list read and its entries: one seat's list does not change in a match.
    deck: RefCell<Option<(Value, Arc<Vec<Value>>)>>,
    /// The last deck entries and remaining counts, and the entries still in the deck.
    remaining: RefCell<Option<Remaining>>,
    /// This seat's standing with each rival; neutral until `observe` is given the views it is shown.
    pub(crate) relations: super::relations::Relations,
}

type Remaining = (Arc<Vec<Value>>, Value, Arc<Value>);

impl HeuristicAgent {
    /// The released player.
    pub fn new(content: Arc<Content>) -> Self {
        Self::with_settings(content, PlayerSettings::default())
    }

    pub fn with_settings(content: Arc<Content>, settings: PlayerSettings) -> Self {
        Self { content, settings, behaviors: RefCell::new(HashMap::new()), definitions: RefCell::new(HashMap::new()), fallback: RefCell::new(LegalPassAgent), deck: RefCell::new(None), remaining: RefCell::new(None), relations: super::relations::Relations::default() }
    }

    /// Notes what a view shows rivals doing to this seat. Call once per real decision, never from a search.
    pub fn observe(&mut self, view: &Value) {
        if !self.settings.relations.enabled {
            return;
        }
        let mut relations = std::mem::take(&mut self.relations);
        let cards = view.get("cards").and_then(Value::as_array);
        relations.observe(view, &self.settings.relations, |card| {
            let shown = cards.and_then(|all| all.iter().find(|entry| entry.get("viewRef").and_then(Value::as_str) == Some(card)));
            shown.is_some_and(|entry| self.behavior(entry).at("conflict").at("racialTreaty").truthy())
        });
        self.relations = relations;
    }

    /// How much this seat holds against a rival, times a weight; zero when relations are off or good.
    pub(crate) fn grudge(&self, seat: &str, weight: f64) -> f64 {
        if self.settings.relations.enabled { (-self.relations.with(seat)).max(0.0) * weight } else { 0.0 }
    }

    /// The behavior a behavior reference names, as JSON (null when none).
    pub(crate) fn behavior_by_ref(&self, reference: &str) -> Arc<Value> {
        if let Some(found) = self.behaviors.borrow().get(reference) {
            return found.clone();
        }
        let value = match get_behavior(Some(reference)) {
            Ok(Some(behavior)) => behavior.to_value().map(Arc::new).unwrap_or_else(|_| null()),
            Ok(None) | Err(_) => null(),
        };
        self.behaviors.borrow_mut().insert(reference.to_owned(), value.clone());
        value
    }

    /// ts: HeuristicAgent.behavior: the card's published behavior (null when none or hidden).
    pub(crate) fn behavior(&self, card: &Value) -> Arc<Value> {
        let id = card.at("definitionId").s();
        if id.is_empty() {
            return null();
        }
        match self.content.definition(id).and_then(|definition| definition.behavior_refs_by_ruleset.get(RULESET)) {
            Some(reference) => self.behavior_by_ref(reference),
            None => null(),
        }
    }

    /// ts: `this.definitions.get(id)`: the public fields the policy keeps, as JSON (null when unknown).
    pub(crate) fn definition(&self, id: &str) -> Arc<Value> {
        if let Some(found) = self.definitions.borrow().get(id) {
            return found.clone();
        }
        let Some(definition) = self.content.definition(id) else { return null() };
        let Ok(full) = definition.to_value() else { return null() };
        let mut out = Map::new();
        for key in ["behaviorRefsByRuleset", "printedAbilities", "printedCost", "printedRace", "primaryType", "boldTraits", "printedMarks"] {
            if let Some(value) = full.get(key) {
                out.insert(key.to_owned(), value.clone());
            }
        }
        let value = Arc::new(Value::Object(out));
        self.definitions.borrow_mut().insert(id.to_owned(), value.clone());
        value
    }

    pub(crate) fn content(&self) -> Arc<Content> {
        self.content.clone()
    }

    /// `{definitionId, count, definition, effect}` per entry of an own deck list.
    fn deck_entries(&self, list: &Value, rules: &str) -> Arc<Vec<Value>> {
        if let Some((read, entries)) = self.deck.borrow().as_ref()
            && read == list
        {
            return entries.clone();
        }
        let entries: Arc<Vec<Value>> = Arc::new(
            list.arr()
                .iter()
                .map(|entry| {
                    let definition = self.definition(entry.at("definitionId").s());
                    let reference = definition.at("behaviorRefsByRuleset").at(rules).s();
                    let effect = if reference.is_empty() { null() } else { self.behavior_by_ref(reference) };
                    let mut out = json!({"definitionId": entry.at("definitionId"), "count": entry.at("count")});
                    if let Some(fields) = out.as_object_mut() {
                        if definition.has() {
                            fields.insert("definition".into(), (*definition).clone());
                        }
                        if effect.has() {
                            fields.insert("effect".into(), (*effect).clone());
                        }
                    }
                    out
                })
                .collect(),
        );
        *self.deck.borrow_mut() = Some((list.clone(), entries.clone()));
        entries
    }

    /// The deck entries with a remaining count, carrying that count.
    fn remaining_entries(&self, entries: &Arc<Vec<Value>>, remaining: &Value) -> Arc<Value> {
        if let Some((of, read, left)) = self.remaining.borrow().as_ref()
            && Arc::ptr_eq(of, entries)
            && read == remaining
        {
            return left.clone();
        }
        let left: Vec<Value> = entries
            .iter()
            .filter_map(|entry| {
                let count = remaining
                    .arr()
                    .iter()
                    .find(|c| c.at("definitionId") == entry.at("definitionId"))
                    .map_or(0.0, |c| c.at("count").or(0.0));
                (count != 0.0 && !count.is_nan()).then(|| js::spread(entry, &json!({"count": n(count)})))
            })
            .collect();
        let left = Arc::new(Value::Array(left));
        *self.remaining.borrow_mut() = Some((entries.clone(), remaining.clone(), left.clone()));
        left
    }

    // ts: HeuristicAgent.choose, with the ranking already made
    pub(crate) fn choose_with(&self, input: &AgentInput, ranked: &[Scored]) -> Result<Value, AgentError> {
        if let Some(command) = monitored_controller_choice(&input.observation) {
            return Ok(command);
        }
        if let Some(command) = monitored_negotiation_reply(&input.observation)? {
            return Ok(command);
        }
        self.choose_ranked(input, ranked)
    }

    // ts: HeuristicAgent.rank
    pub fn rank(&self, input: &AgentInput) -> Result<Vec<Scored>, AgentError> {
        let raced = self.settings.ranking.race_aware.then(|| super::race::race_input(input)).flatten();
        let ctx = Ctx::new(self, raced.as_ref().unwrap_or(input))?;
        let options = ctx.decision.at("options").arr();
        let mut ranked = Vec::with_capacity(options.len());
        for option in options {
            let o = Opt::new(&ctx, option);
            let scored = ctx
                .options_1(&o)
                .or_else(|| ctx.options_2(&o))
                .or_else(|| ctx.options_3(&o))
                .or_else(|| ctx.options_4(&o))
                .or_else(|| ctx.options_5(&o))
                .or_else(|| ctx.options_6(&o))
                .or_else(|| ctx.options_7(&o))
                .or_else(|| ctx.options_8(&o))
                .or_else(|| ctx.options_9(&o))
                .unwrap_or_else(|| o.result(-20.0, UNSCORED));
            ranked.push(scored);
        }
        // ts: weightOption: a positive score changes by `factor * (weight - 1)` per factor, then by its
        // action's weight. A rejected option stays rejected (NaN stays NaN, as in TypeScript).
        let mut weighted: Vec<Scored> = ranked
            .into_iter()
            .map(|mut option| {
                if option.score > 0.0 {
                    let adjustment: f64 = option.factors.as_ref().and_then(Js::obj).map_or(0.0, |map| map.iter().map(|(name, v)| v.num() * (self.settings.factor(name) - 1.0)).sum());
                    option.score = (option.score + adjustment) * self.settings.action(&option.id);
                }
                option
            })
            .collect();
        let improvements = ctx.purchase_improvements.borrow();
        for at in 0..weighted.len() {
            let Some(routes) = weighted.get(at).and_then(|option| improvements.get(&option.id)) else { continue };
            for route in routes {
                let wanted = format!("sponsor:{}", route.at("cardRef").s());
                let direct = weighted.iter().find(|o| o.id == wanted).map(|o| o.score);
                if let (Some(direct), Some(option)) = (direct.filter(|score| *score > 0.0), weighted.get_mut(at)) {
                    let benefit = route.at("benefit").num();
                    let gain = if benefit > 0.0 { benefit * self.settings.action(&option.id) } else { benefit };
                    option.score = js::max(option.score, direct + gain);
                }
            }
        }
        // Score, then the first offered position of the id; sort the keys, not the options.
        let mut offered: HashMap<&str, usize> = HashMap::with_capacity(options.len());
        for (at, option) in options.iter().enumerate() {
            if let Some(id) = option.at("id").as_str() {
                offered.entry(id).or_insert(at);
            }
        }
        let mut order: Vec<(f64, f64, usize)> = weighted
            .iter()
            .enumerate()
            .map(|(at, o)| (o.score, offered.get(o.id.as_str()).map_or(-1.0, |&first| first as f64), at))
            .collect();
        js::sort_by(&mut order, |a, b| js::ord(b.0 - a.0).then_with(|| js::ord(a.1 - b.1)));
        let mut unsorted: Vec<Option<Scored>> = weighted.into_iter().map(Some).collect();
        Ok(order.iter().filter_map(|&(_, _, at)| unsorted.get_mut(at).and_then(Option::take)).collect())
    }

    // ts: HeuristicAgent.choose
    pub fn choose(&self, input: &AgentInput) -> Result<Value, AgentError> {
        if let Some(command) = monitored_controller_choice(&input.observation) {
            return Ok(command);
        }
        if let Some(command) = monitored_negotiation_reply(&input.observation)? {
            return Ok(command);
        }
        let ranked = self.rank(input)?;
        self.choose_ranked(input, &ranked)
    }
}

impl DecisionAgent for HeuristicAgent {
    fn agent_type(&self) -> &str {
        "heuristic"
    }

    fn decide(&mut self, input: &AgentInput) -> Result<Value, AgentError> {
        self.choose(input)
    }

    fn rank_json(&self, input: &AgentInput) -> Result<Option<Value>, AgentError> {
        Ok(Some(Value::Array(self.rank(input)?.iter().map(Scored::to_json).collect())))
    }
}

/// The current option inside `rank`'s per-option scorer: `const [action, ref, conflictId] =
/// option.id.split(":")` ("" for a missing part), `card = cardByRef.get(ref)`, `behavior =
/// this.behavior(card)`.
pub(crate) struct Opt<'a> {
    pub option: &'a Value,
    pub id: &'a str,
    pub action: &'a str,
    pub r#ref: &'a str,
    pub conflict_id: &'a str,
    pub card: Option<&'a Value>,
    pub behavior: Arc<Value>,
}

impl<'a> Opt<'a> {
    fn new(ctx: &Ctx<'a>, option: &'a Value) -> Self {
        let id = option.at("id").s();
        let mut parts = id.split(':');
        let action = parts.next().unwrap_or("");
        let r#ref = parts.next().unwrap_or("");
        let conflict_id = parts.next().unwrap_or("");
        let card = ctx.card(r#ref);
        let behavior = ctx.bh(card);
        Self { option, id, action, r#ref, conflict_id, card, behavior }
    }

    /// `result(score, reason)`.
    pub fn result(&self, score: f64, reason: impl Into<String>) -> Scored {
        Scored { id: self.id.to_owned(), score, reason: reason.into(), factors: None, coverage: None }
    }

    /// `result(score, reason, factors, coverage)`; `None` for an omitted or undefined argument.
    pub fn result_with(&self, score: f64, reason: impl Into<String>, factors: Option<Value>, coverage: Option<&'static str>) -> Scored {
        Scored { id: self.id.to_owned(), score, reason: reason.into(), factors: factors.filter(Value::has), coverage }
    }
}

/// `rank`'s shared locals (lines 122-843 of heuristic-agent.ts). Values TypeScript computes
/// once are fields, set in source order by [`Ctx::new`]; closures are methods in `pre_*.rs`.
pub(crate) struct Ctx<'a> {
    pub agent: &'a HeuristicAgent,
    pub input: &'a AgentInput,
    pub view: &'a Value,
    pub decision: &'a Value,
    pub own: &'a Value,
    /// `[...view.cards, ...view.hand]`
    pub visible: Vec<&'a Value>,
    card_by_ref: HashMap<&'a str, &'a Value>,
    pub mine: Vec<&'a Value>,
    pub ready: Vec<&'a Value>,
    pub agendas: Vec<&'a Value>,
    pub leader: f64,
    pub standard_eligible: bool,
    pub preserve_lead: bool,
    pub rivals: Vec<&'a Value>,
    pub our_military: f64,
    /// `{definitionId, count, definition, effect}` per own deck-list entry.
    pub deck_entries: Arc<Vec<Value>>,
    /// `deckKnowledgeFor(view)` (null when undefined).
    pub deck_knowledge: Value,
    /// An array, or null when undefined.
    pub remaining_entries: Arc<Value>,
    pub deck_size: f64,
    pub deck_fleets: f64,
    pub deck_war_plan: bool,
    pub deck_income_count: f64,
    pub income_rich_deck: bool,
    pub war_income_agenda: bool,
    pub can_follow_raid_with_war: bool,
    pub aftermath_plans: Vec<Value>,
    pub can_build: bool,
    /// `paymentPlan(decision.abilityPayment)` or null.
    pub staged_plan: Value,
    /// An array of `{entry, value, unmodeled}` (value null when undefined), or null.
    pub bottom_plan: Value,
    /// `purchaseImprovements`: option ID to `{cardRef, benefit}` routes, filled while scoring.
    pub purchase_improvements: RefCell<HashMap<String, Vec<Value>>>,
}

impl<'a> Ctx<'a> {
    fn new(agent: &'a HeuristicAgent, input: &'a AgentInput) -> Result<Self, AgentError> {
        let view = &input.observation;
        let decision = view.at("pending").at("decision");
        if !view.at("manifest").at("rulesetId").is(RULESET) {
            return Err(AgentError::Rejected("Heuristic player supports published-original-v1 only.".into()));
        }
        if !decision.has()
            || decision.at("chooserSeat") != view.at("recipient")
            || !decision.at("decisionId").has()
            || decision.at("decisionId") != input.decision.at("decisionId")
        {
            return Err(AgentError::Rejected("No current authorized heuristic decision.".into()));
        }
        let recipient = view.at("recipient");
        let Some(own) = view.at("factions").arr().iter().find(|faction| faction.at("seatId") == recipient) else {
            return Err(AgentError::Rejected("Heuristic player requires a seated observation.".into()));
        };
        let visible: Vec<&Value> = view.at("cards").arr().iter().chain(view.at("hand").arr()).collect();
        let card_by_ref = visible.iter().map(|card| (card.at("viewRef").s(), *card)).collect();
        let mine: Vec<&Value> = view
            .at("cards")
            .arr()
            .iter()
            .filter(|card| card.at("controllerSeat") == recipient && ["support", "innerCircle", "agenda"].contains(&card.at("zone").s()))
            .collect();
        let ready = mine.iter().copied().filter(|card| !card.at("rotated").truthy() && !card.at("neutralized").truthy()).collect();
        let agendas: Vec<&Value> = mine.iter().copied().filter(|card| card.at("zone").is("agenda")).collect();
        let rivals: Vec<&Value> = view
            .at("factions")
            .arr()
            .iter()
            .filter(|faction| faction.at("seatId") != recipient && !faction.at("eliminated").truthy() && !faction.at("partner").truthy())
            .collect();
        let leader = js::max_of(rivals.iter().map(|faction| faction.at("power").num()).chain([f64::NEG_INFINITY]));
        let drakh = own.at("designations").arr().iter().any(|d| d.is("drakh"));
        let standard_eligible = !drakh
            && !view.at("globals").at("shadowWar").truthy()
            && !agendas.iter().any(|card| agent.behavior(card).at("agenda").at("blocksStandardVictory").truthy());
        let power = own.at("power").num();
        let manifest = view.at("manifest");
        let preserve_lead = !drakh
            && power >= manifest.at("victoryPower").num()
            && if standard_eligible { power > leader } else { power >= leader + manifest.at("majorMargin").num() };
        let mut ctx = Self {
            agent, input, view, decision, own, visible, card_by_ref, mine, ready, agendas, leader, standard_eligible, preserve_lead, rivals,
            our_military: 0.0, deck_entries: Arc::default(), deck_knowledge: Value::Null, remaining_entries: Arc::default(), deck_size: 0.0,
            deck_fleets: 0.0, deck_war_plan: false, deck_income_count: 0.0, income_rich_deck: false, war_income_agenda: false,
            can_follow_raid_with_war: false, aftermath_plans: Vec::new(), can_build: false, staged_plan: Value::Null,
            bottom_plan: Value::Null, purchase_improvements: RefCell::new(HashMap::new()),
        };
        ctx.our_military = ctx.fleet_strength(recipient.s());
        let rules = manifest.at("rulesetId").s();
        ctx.deck_entries = agent.deck_entries(view.at("ownDeckList").at("cards"), rules);
        ctx.deck_knowledge = helpers::deck_knowledge_for(view, None);
        if ctx.deck_knowledge.at("compositionExact").truthy() {
            ctx.remaining_entries = agent.remaining_entries(&ctx.deck_entries, ctx.deck_knowledge.at("remaining"));
        }
        ctx.deck_size = ctx.deck_entries.iter().map(|e| e.at("count").num()).sum();
        ctx.deck_fleets = ctx
            .deck_entries
            .iter()
            .map(|e| if e.at("definition").at("primaryType").is("fleet") { e.at("count").num() } else { 0.0 })
            .sum();
        ctx.deck_war_plan = ctx.deck_fleets >= 6.0
            && ctx.deck_entries.iter().any(|e| {
                let agenda = e.at("effect").at("agenda");
                agenda.at("totalWar").truthy() || agenda.at("warWinMarginInfluence").truthy()
            })
            && ctx
                .deck_entries
                .iter()
                .any(|e| e.at("effect").at("event").at("ops").arr().iter().any(|op| op.at("op").is("declareWarState")));
        ctx.deck_income_count = ctx
            .deck_entries
            .iter()
            .map(|e| {
                let conflict = e.at("effect").at("conflict");
                if conflict.truthy() && agent.conflict_reward(conflict) > 0.0 { e.at("count").num() } else { 0.0 }
            })
            .sum();
        ctx.income_rich_deck = ctx.deck_size > 0.0 && ctx.deck_income_count >= 10.0 && ctx.deck_income_count / ctx.deck_size >= 1.0 / 6.0;
        ctx.war_income_agenda = ctx.agendas.iter().any(|c| {
            let effect = agent.behavior(c);
            let effect = effect.at("agenda");
            effect.at("totalWar").truthy() || effect.at("warWinMarginInfluence").truthy()
        });
        let available = ctx.own.at("availableInfluence").num();
        ctx.can_follow_raid_with_war = view.at("hand").arr().iter().any(|entry| {
            let event = ctx.war_event(entry);
            event.truthy() && event.at("influenceCost").or(0.0) <= available
        });
        ctx.aftermath_plans = decision
            .at("aftermathSetup")
            .arr()
            .iter()
            .filter(|plan| plan.at("extraFreeDraw").num() > 0.0 && view.at("hand").arr().iter().any(|c| c.at("viewRef") == plan.at("sourceRef")))
            .cloned()
            .collect();
        ctx.can_build = decision.at("options").arr().iter().any(|option| option.at("id").is("build"));
        let payment = decision.at("abilityPayment");
        ctx.staged_plan = if payment.truthy() { ctx.payment_plan(payment) } else { Value::Null };
        ctx.bottom_plan = ctx.compute_bottom_plan();
        Ok(ctx)
    }

    /// `cardByRef.get(ref)`.
    pub fn card(&self, r#ref: &str) -> Option<&'a Value> {
        self.card_by_ref.get(r#ref).copied()
    }

    /// `this.behavior(card)` for a card that may be undefined.
    pub fn bh(&self, card: Option<&Value>) -> Arc<Value> {
        card.map_or_else(null, |card| self.agent.behavior(card))
    }

    // ts: rank's `bottomPlan`
    fn compute_bottom_plan(&self) -> Value {
        let quote = self.decision.at("handFilteringBottom");
        if !quote.truthy() {
            return Value::Null;
        }
        let protected = quote.at("protectedRefs").arr();
        let mut entries: Vec<(Value, Option<f64>, bool)> = quote
            .at("cards")
            .arr()
            .iter()
            .map(|e| {
                let value = self.filtering_utility(e, &[], None);
                let shielded = protected.contains(e.at("card").at("viewRef"));
                let kept = if value.is_none() && !shielded { Some(0.0) } else { value };
                (e.clone(), kept, value.is_none())
            })
            .collect();
        let key = |value: Option<f64>| value.unwrap_or(f64::INFINITY);
        let reference = |e: &Value| e.at("card").at("viewRef").s().to_owned();
        let mut chosen: Vec<(Value, Option<f64>, bool)> = Vec::new();
        let remaining = quote.at("remaining").num();
        let mut count = 0.0;
        while count < remaining && !entries.is_empty() {
            let losses: Vec<f64> = entries
                .iter()
                .enumerate()
                .map(|(at, (entry, value, _))| {
                    let duplicate = value.is_some()
                        && entries.iter().enumerate().any(|(other_at, (other, _, _))| {
                            other_at != at && other.at("card").at("definitionId") == entry.at("card").at("definitionId")
                        });
                    if duplicate { 0.0 } else { key(*value) }
                })
                .collect();
            let mut paired: Vec<(Entry, f64)> = entries.into_iter().zip(losses).collect();
            js::sort_by(&mut paired, |a, b| js::ord(a.1 - b.1).then_with(|| js::lc(&reference(&a.0.0), &reference(&b.0.0))));
            entries = paired.into_iter().map(|(entry, _)| entry).collect();
            chosen.push(entries.remove(0));
            count += 1.0;
        }
        js::sort_by(&mut chosen, |a, b| js::ord(key(b.1) - key(a.1)).then_with(|| js::lc(&reference(&a.0), &reference(&b.0))));
        Value::Array(
            chosen
                .into_iter()
                .map(|(entry, value, unmodeled)| json!({"entry": entry, "value": value.map_or(Value::Null, n), "unmodeled": unmodeled}))
                .collect(),
        )
    }
}

impl HeuristicAgent {
    /// ts: HeuristicAgent.choose after `this.rank(input)`.
    fn choose_ranked(&self, input: &AgentInput, ranked: &[Scored]) -> Result<Value, AgentError> {
        let view = &input.observation;
        let decision = view.at("pending").at("decision");
        let (min, max) = (decision.at("min").num(), decision.at("max").num());
        let options = decision.at("options").arr();
        let has_option = |id: &str| options.iter().any(|o| o.at("id").is(id));
        let ids = |list: Vec<String>| decision_command(view, &list);
        if min == 2.0 && max == 2.0 && options.iter().any(|o| !o.at("coordinatedFire").arr().is_empty()) {
            let mut plans: Vec<(String, Value)> = Vec::new();
            for plan in options.iter().flat_map(|o| o.at("coordinatedFire").arr()) {
                let key = js::stringify(&json!([plan.at("selectionRefs"), plan.at("targetRef"), plan.at("conflictId")]));
                match plans.iter_mut().find(|(k, _)| *k == key) {
                    Some(entry) => entry.1 = plan.clone(),
                    None => plans.push((key, plan.clone())),
                }
            }
            let synthetic_options: Vec<Value> = plans
                .iter()
                .enumerate()
                .map(|(index, (_, plan))| json!({"id": index.to_string(), "label": "Joint attack plan", "coordinatedFire": [plan]}))
                .collect();
            let mut observation = view.clone();
            if let Some(d) = observation.pointer_mut("/pending/decision").and_then(Value::as_object_mut) {
                d.insert("min".into(), json!(1));
                d.insert("max".into(), json!(1));
                d.insert("options".into(), Value::Array(synthetic_options));
            }
            let synthetic = AgentInput { observation, decision: input.decision.clone(), remembered_events: input.remembered_events.clone() };
            if let Some(best) = self.rank(&synthetic)?.first() {
                let refs = best.id.parse::<usize>().ok().and_then(|at| plans.get(at)).map(|(_, plan)| plan.at("selectionRefs").clone());
                let refs: Vec<String> = refs.iter().flat_map(|r| r.arr()).map(|r| r.s().to_owned()).collect();
                return Ok(ids(refs));
            }
        }
        for key in ["replacementFollowup", "replacement"] {
            let quote = decision.at(key);
            if quote.at("plans").arr().is_empty() {
                continue;
            }
            let mut plans: Vec<&Value> = quote.at("plans").arr().iter().collect();
            js::sort_by(&mut plans, |a, b| {
                let order = js::ord(self.complex_replacement_score(input, quote, b) - self.complex_replacement_score(input, quote, a));
                // On equal value keep fewer aftermaths: some drawbacks have no price.
                if key == "replacement" { order.then(a.at("aftermaths").arr().len().cmp(&b.at("aftermaths").arr().len())) } else { order }
            });
            let Some(plan) = plans.first() else { continue };
            if key == "replacementFollowup" {
                let option = plan.at("followups").nth(0).at("optionId").s();
                if !option.is_empty() && has_option(option) {
                    return Ok(ids(vec![option.to_owned()]));
                }
                continue;
            }
            let selection = if plan.at("selection").has() { plan.at("selection") } else { plan.at("aftermaths") };
            let selected: Vec<String> = selection.arr().iter().map(|id| id.s().to_owned()).filter(|id| has_option(id)).collect();
            return Ok(ids(selected.into_iter().take(index(max)).collect()));
        }
        let resolution = decision.at("aftermathResolution");
        if resolution.truthy() {
            let plan = self.aftermath_resolution_plan(input, resolution);
            let take = index(js::max(min, js::min(max, plan.at("count").num())));
            let refs: Vec<String> = plan
                .at("payments")
                .arr()
                .iter()
                .map(|c| c.at("viewRef").s().to_owned())
                .filter(|id| has_option(id))
                .take(take)
                .collect();
            return Ok(ids(refs));
        }
        if decision.at("kind").is("action") {
            let recipient = view.at("recipient");
            let mother = view.at("cards").arr().iter().find(|c| {
                c.at("controllerSeat") == recipient && c.at("zone").is("agenda") && self.behavior(c).at("agenda").at("sponsorCorpsIncomeBelow").truthy()
            });
            if mother.is_some() {
                let entry = view.at("legalActions").arr().iter().find(|a| {
                    let id = a.at("id").s();
                    id.starts_with("anytime-free:sponsor:")
                        && view
                            .at("hand")
                            .arr()
                            .iter()
                            .find(|c| c.at("viewRef").s() == id.split(':').nth(2).unwrap_or(""))
                            .is_some_and(|card| helpers::activated_of(&self.behavior(card)).at("corpsFatherSearch").truthy())
                });
                if let Some(entry) = entry {
                    let mut command = decision_command(view, &[]);
                    if let Some(fields) = command.as_object_mut() {
                        fields.insert("kind".into(), json!("freeCharacterEntry"));
                        fields.insert("args".into(), json!({"decisionId": view.at("pending").at("decisionId"), "actionId": entry.at("id")}));
                    }
                    return Ok(command);
                }
            }
        }
        let positive: Vec<&Scored> = ranked.iter().filter(|option| option.score > 0.0).collect();
        if positive.is_empty() {
            // Mandatory development and search decisions still have opportunity costs.
            let developing = decision.at("handFilteringBottom").truthy()
                || decision.at("cardSearch").at("stage").is("select")
                || options.iter().any(|option| {
                    const PRESENT: [&str; 10] = [
                        "deckPriority", "actionOpportunity", "currencyAftermath", "abilityAftermath", "ambassadorOffer",
                        "characterOpportunity", "eventOpportunity", "damageAllocation", "nextConflictPlan", "development",
                    ];
                    const LISTED: [&str; 17] = [
                        "coordinatedFire", "elderDevelopment", "economyProtection", "handFiltering", "assetOpportunity",
                        "contextualControl", "fixedSupport", "aftermathDevelopment", "developmentChoices", "recoveryChoices",
                        "retrievalChoices", "eventRetrieval", "participationTactics", "eyeDevelopment", "shadowStrike",
                        "markDevelopmentChoices", "markSearch",
                    ];
                    PRESENT.iter().any(|key| option.at(key).truthy())
                        || LISTED.iter().any(|key| if *key == "markSearch" { option.at(key).truthy() } else { !option.at(key).arr().is_empty() })
                });
            if min > 0.0 && developing && !options.iter().any(|o| ["pass", "decline", "none", "abstain"].contains(&o.at("id").s())) {
                return Ok(ids(ranked.iter().take(index(min)).map(|o| o.id.clone()).collect()));
            }
            return self.fallback.borrow_mut().decide(input);
        }
        let count = index(js::max(min, js::min(max, positive.len() as f64)));
        Ok(ids(ranked.iter().take(count).map(|o| o.id.clone()).collect()))
    }
}

/// A `bottomPlan` entry: the filtering quote entry, its value (`None` when undefined), unmodeled.
type Entry = (Value, Option<f64>, bool);

/// A non-negative JavaScript count as an index.
pub(crate) fn index(value: f64) -> usize {
    b5_kernel::model::JsNumber(value.max(0.0).floor()).to_safe_integer().and_then(|n| usize::try_from(n).ok()).unwrap_or(0)
}
