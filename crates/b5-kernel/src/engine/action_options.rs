//! `Engine.actionOptions` and the options it collects (gameplay spine, milestone 1).
//!
//! The options a starting board offers are translated: pass, sponsorship, event plays,
//! contingency placement, building influence, agenda reveal and mercenary bids. Every other option
//! family is a sound guard (see `declarations.rs`): it adds nothing only when a necessary condition
//! of the TypeScript predicate fails on the state, and returns `Unsupported` otherwise. The
//! TypeScript predicates are pure, so the order in which the guards test them cannot change an
//! answer. The command-scoped instance maps `nativeCharacterOffers` and `nativeNonCharacterOffers`
//! are read only by gameplay commands, which are not translated yet.

use super::error::guard_named;
use super::{
    Engine, NativeOffer,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction},
    sponsor_costs::Price,
};
use crate::model::{BehaviorCopyEntryKind, 
    ActivatedBehavior, Behavior, CardInstance, CardType, IdentityClass,
    ConflictEntryPoliciesKind, ConflictState,
    ConflictStateStatus, ContinuityCardPolicy, EnhancementBehaviorAttachmentPolicy, EventBehavior,
    EventBehaviorSelection, EventBehaviorTarget, FactionState, ForeignCharacterActionKind,
    JsNumber, NativeCharacterActionKind,
    PhaseName, ResponseCardPolicy, Status, TurnRuleKind, ZoneName,
    js::{self, number_to_string},
};
use serde_json::{Map, Value, json};

fn unsupported<T>(path: &'static str) -> EngineResult<T> {
    Err(EngineError::Unsupported(path))
}

/// A necessary condition of an untranslated predicate holds.
fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition { unsupported(path) } else { Ok(()) }
}

// ts: activatedOf (packages/card-behaviors/src/index.ts)
pub(crate) fn activated_of(behavior: &Behavior) -> Option<&ActivatedBehavior> {
    behavior
        .agenda
        .as_ref()
        .and_then(|b| b.activated.as_ref())
        .or_else(|| {
            behavior
                .character
                .as_ref()
                .and_then(|b| b.activated.as_ref())
        })
        .or_else(|| {
            behavior
                .enhancement
                .as_ref()
                .and_then(|b| b.activated.as_ref())
        })
        .or_else(|| behavior.group.as_ref().and_then(|b| b.activated.as_ref()))
        .or_else(|| behavior.fleet.as_ref().and_then(|b| b.activated.as_ref()))
        .or_else(|| {
            behavior
                .location
                .as_ref()
                .and_then(|b| b.activated.as_ref())
        })
        .or_else(|| {
            behavior
                .aftermath
                .as_ref()
                .and_then(|b| b.activated.as_ref())
        })
}

// ts: characterActivatedChoices (packages/card-behaviors/src/index.ts)
pub(crate) fn character_activated_choices(behavior: &Behavior) -> Vec<&ActivatedBehavior> {
    let lists = [
        behavior
            .agenda
            .as_ref()
            .and_then(|b| b.activated_choices.as_ref()),
        behavior
            .aftermath
            .as_ref()
            .and_then(|b| b.activated_choices.as_ref()),
        behavior
            .enhancement
            .as_ref()
            .and_then(|b| b.activated_choices.as_ref()),
        behavior
            .group
            .as_ref()
            .and_then(|b| b.activated_choices.as_ref()),
        behavior
            .character
            .as_ref()
            .and_then(|b| b.activated_choices.as_ref()),
    ];
    if let Some(list) = lists.into_iter().flatten().find(|list| !list.is_empty()) {
        return list.iter().collect();
    }
    behavior
        .character
        .as_ref()
        .and_then(|b| b.activated.as_ref())
        .into_iter()
        .collect()
}

// ts: Engine.activationChoices, over a behavior
pub(crate) fn activation_choices(behavior: &Behavior) -> Vec<&ActivatedBehavior> {
    let choices = character_activated_choices(behavior);
    if choices.is_empty() {
        activated_of(behavior).into_iter().collect()
    } else {
        choices
    }
}

/// A performer `characterActionOffer` registered for an option.
struct Performer {
    option: String,
    id: String,
    kind: NativeCharacterActionKind,
    conflict_id: Option<String>,
}

/// The collected options with the event cards that need an opportunity preview.
#[derive(Default)]
pub(crate) struct Collected {
    pub(crate) options: Vec<Value>,
    performers: Vec<Performer>,
    event_sources: Vec<(String, String)>,
}

impl Collected {
    fn push(&mut self, id: String, label: String) {
        self.options.push(json!({ "id": id, "label": label }));
    }
}

fn option_id(option: &Value) -> &str {
    option.get("id").and_then(Value::as_str).unwrap_or("")
}

impl Engine {
    /// Whether any card instance has a behavior satisfying `test`, wherever it is.
    fn any_behavior(&self, test: impl Fn(&CardInstance, &Behavior) -> bool) -> EngineResult<bool> {
        for card in self.state.instances.values() {
            if let Some(behavior) = self.behavior(card)?
                && test(card, &behavior)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Whether any card in play has a behavior satisfying `test`.
    pub(crate) fn any_live_behavior(
        &self,
        test: impl Fn(&CardInstance, &Behavior) -> bool,
    ) -> EngineResult<bool> {
        self.any_behavior(|card, behavior| self.in_play(card) && test(card, behavior))
    }

    pub(super) fn behaves(&self, card: &CardInstance, test: impl Fn(&Behavior) -> bool) -> EngineResult<bool> {
        Ok(self.behavior(card)?.is_some_and(|behavior| test(&behavior)))
    }

    fn has_initiated_conflict(&self) -> bool {
        self.state
            .conflicts
            .iter()
            .any(|conflict| conflict.status == ConflictStateStatus::Initiated)
    }

    /// The participation and attack offers of each initiated conflict.
    fn initiated_conflict_options(
        &self,
        actor: &str,
        collected: &mut Collected,
    ) -> EngineResult<()> {
        for conflict in &self.state.conflicts {
            if conflict.status != ConflictStateStatus::Initiated {
                continue;
            }
            for (option, id) in self.participation_options(actor, conflict)? {
                let card = self
                    .state
                    .instances
                    .get(&id)
                    .ok_or(EngineError::Invariant("participationOptions: a card"))?;
                self.character_action_offer(
                    collected,
                    card,
                    option,
                    NativeCharacterActionKind::Participate,
                    Some(&conflict.id),
                )?;
            }
            for card in self.character_action_sources(actor, None)? {
                if !matches!(card.zone, ZoneName::InnerCircle | ZoneName::Support) {
                    continue;
                }
                for target in self.attack_targets(card, conflict, actor)? {
                    let option = json!({
                        "id": format!("attack:{}:{}:{}", card.id, target.id, conflict.id),
                        "label": format!(
                            "Attack {} with {}.",
                            self.def(target)?.name,
                            self.def(card)?.name
                        ),
                    });
                    self.character_action_offer(
                        collected,
                        card,
                        option,
                        NativeCharacterActionKind::Attack,
                        Some(&conflict.id),
                    )?;
                }
            }
        }
        Ok(())
    }

    // ts: Engine.boggedDown
    pub(crate) fn bogged_down(&self, actor: &str) -> bool {
        self.active_turn_rules(TurnRuleKind::BoggedDown)
            .iter()
            .any(|effect| effect.passed_seats.iter().any(|seat| seat == actor))
    }

    // ts: Engine.actionOptionBanned
    pub(crate) fn action_option_banned(&self, option: &str) -> EngineResult<bool> {
        let Some((key, reference)) = option.split_once(':') else {
            return Ok(false);
        };
        if key == "activate" {
            return match self.state.instances.get(reference) {
                Some(card) => self.action_banned(card, "activate:default"),
                None => Ok(false),
            };
        }
        if !matches!(
            key,
            "support"
                | "oppose"
                | "attack"
                | "lead"
                | "heal"
                | "repair"
                | "build"
                | "sponsor"
                | "promote"
        ) {
            return Ok(false);
        }
        // Every prefix of the reference that names an instance.
        let ends = reference
            .char_indices()
            .map(|(index, _)| index)
            .chain(std::iter::once(reference.len()));
        for end in ends {
            let id = reference.get(..end).unwrap_or("");
            if let Some(card) = self.state.instances.get(id)
                && self.action_banned(card, key)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.characterActionOffer
    pub(crate) fn character_action_offer(
        &self,
        collected: &mut Collected,
        card: &CardInstance,
        option: Value,
        kind: NativeCharacterActionKind,
        conflict_id: Option<&str>,
    ) -> EngineResult<()> {
        let definition = self.def(card)?;
        let is_type = |kind: CardType, name: &str| {
            card.converted_card_type.map_or(definition.primary_type == kind, |converted| {
                serde_json::to_value(converted).is_ok_and(|value| value == name)
            })
        };
        let draal_group = self
            .context
            .native_character_selection
            .as_ref()
            .is_some_and(|selection| selection.id == card.id)
            && self
                .state
                .foreign_character_action
                .as_ref()
                .is_some_and(|frame| frame.kind == ForeignCharacterActionKind::Draal)
            && is_type(CardType::Group, "group")
            && self.draal_target(card)?;
        if is_type(CardType::Character, "character") || draal_group {
            collected.performers.push(Performer {
                option: option_id(&option).to_owned(),
                id: card.id.clone(),
                kind,
                conflict_id: conflict_id.map(str::to_owned),
            });
        }
        collected.options.push(option);
        Ok(())
    }

    // ts: Engine.mercenaryOptions
    pub(crate) fn mercenary_options(&mut self, actor: &str) -> EngineResult<Vec<Value>> {
        let previous = std::mem::replace(&mut self.context.mercenary_options, true);
        let options = self.action_options(actor);
        self.context.mercenary_options = previous;
        let mut options = options?;
        options.retain(|option| {
            let id = option_id(option);
            id != "bid" && !id.starts_with("bid:")
        });
        Ok(options)
    }

    // ts: Engine.actionOptions
    pub(crate) fn action_options(&mut self, actor: &str) -> EngineResult<Vec<Value>> {
        // Collected first: these options test other characters' actions, which records their
        // offers before this seat's own replace them.
        let mercenary = self.context.mercenary_options;
        if !mercenary && let Some(options) = self.sandbox_action_options(actor)? {
            return Ok(options);
        }
        let foreign = if mercenary || self.war_crimes_conflict(actor).is_some() {
            Vec::new()
        } else {
            self.foreign_character_actions(actor)?
        };
        let collected = self.action_options_uncached(actor, foreign)?;
        self.record_offers(actor, &collected)?;
        let mut options = Vec::new();
        for option in collected.options {
            let id = option_id(&option);
            // The last registration of an option wins, as in TypeScript's map.
            let performer = collected.performers.iter().rev().find(|p| p.option == id);
            let allowed = match performer
                .and_then(|p| self.state.instances.get(&p.id).map(|card| (card, p)))
            {
                Some((card, p)) => {
                    self.messiah_action_allowed(card, p.kind, p.conflict_id.as_deref())?
                }
                None => true,
            };
            if allowed {
                options.push(option);
            }
        }
        Ok(options)
    }

    /// The planner's participation-only menu: no draws, recruitment or foreign abilities.
    /// A mandatory duty is a named stop, never an invented pass.
    fn sandbox_action_options(&mut self, actor: &str) -> EngineResult<Option<Vec<Value>>> {
        let Some(sandbox) = &self.context.sandbox else {
            return Ok(None);
        };
        let foreign = sandbox.viewer != actor;
        if !foreign && !sandbox.participation_only {
            return Ok(None);
        }
        let mut options = if self.has_pass_duty(actor)? {
            Vec::new()
        } else {
            vec![serde_json::json!({"id": "pass", "label": "Pass"})]
        };
        if !foreign && !self.bogged_down(actor) {
            for conflict in &self.state.conflicts {
                if conflict.status == ConflictStateStatus::Initiated {
                    let offered = self.participation_options(actor, conflict)?;
                    options.extend(offered.into_iter().map(|(option, _)| option));
                }
            }
        }
        let mut allowed = Vec::new();
        for option in options {
            if !self.action_option_banned(option_id(&option))? {
                allowed.push(option);
            }
        }
        Ok(Some(allowed))
    }

    /// The end of `actionOptions`: replace this seat's performer records.
    fn record_offers(&mut self, actor: &str, collected: &Collected) -> EngineResult<()> {
        let prefix = format!("{actor}|");
        self.offers.offers.retain(|key, _| !key.starts_with(&prefix));
        self.offers
            .non_character_offers
            .retain(|key| !key.starts_with(&prefix));
        // A selected character's sponsorships and promotions are its actions too.
        let mut selected = Vec::new();
        if let Some(selection) = self.context.native_character_selection.as_ref()
            && let Some(card) = self.state.instances.get(&selection.id)
            && card.entry_generation == selection.generation
        {
            let seat = faction(&self.state, actor)?;
            for option in &collected.options {
                let id = option_id(option);
                let kind = if id.starts_with("sponsor:") {
                    ("sponsor", NativeCharacterActionKind::Sponsor)
                } else if id.starts_with("promote:") {
                    ("promote", NativeCharacterActionKind::Promote)
                } else {
                    continue;
                };
                if self
                    .legal_sponsors(seat, Some(kind.0))?
                    .iter()
                    .any(|source| source.id == card.id)
                {
                    selected.push(Performer {
                        option: id.to_owned(),
                        id: card.id.clone(),
                        kind: kind.1,
                        conflict_id: None,
                    });
                }
            }
        }
        let mut captured = std::collections::BTreeSet::new();
        for performer in collected.performers.iter().chain(&selected) {
            let card = self
                .state
                .instances
                .get(&performer.id)
                .ok_or(EngineError::Invariant("actionOptions: a performer"))?;
            let payment_key = self
                .foreign_character_frames()
                .iter()
                .find(|frame| {
                    frame.target_id == performer.id
                        && frame.target_generation == card.entry_generation
                })
                .and_then(|frame| frame.payment_key.clone());
            captured.insert(performer.option.as_str());
            self.offers.offers.insert(
                format!("{actor}|{}", performer.option),
                NativeOffer {
                    actor: actor.to_owned(),
                    id: performer.id.clone(),
                    generation: card.entry_generation,
                    kind: performer.kind,
                    conflict_id: performer.conflict_id.clone(),
                    payment_key,
                },
            );
        }
        for option in &collected.options {
            let id = option_id(option);
            if !captured.contains(id) {
                self.offers
                    .non_character_offers
                    .insert(format!("{actor}|{id}"));
            }
        }
        self.offers.actors.insert(actor.to_owned());
        Ok(())
    }

    // ts: Engine.actionOptionsUncached, with the action opportunities
    fn action_options_uncached(
        &self,
        actor: &str,
        foreign: Vec<Value>,
    ) -> EngineResult<Collected> {
        // One card-behavior memo for the whole read, as TypeScript's stat cache scope.
        self.read_cache.enter(|| self.with_behavior_scope(|| self.scoped_action_options(actor, foreign)))
    }

    /// `actionOptionsUncached` without `includeActionOpportunities`.
    pub(super) fn action_options_without_opportunities(
        &self,
        actor: &str,
        foreign: Vec<Value>,
    ) -> EngineResult<Vec<Value>> {
        self.read_cache.enter(|| self.with_behavior_scope(|| {
            let mut collected = self.collect_action_options(actor, foreign)?;
            self.preview_event_opportunities(actor, &mut collected)?;
            Ok(collected.options)
        }))
    }

    fn scoped_action_options(&self, actor: &str, foreign: Vec<Value>) -> EngineResult<Collected> {
        let mut collected = self.collect_action_options(actor, foreign)?;
        self.action_opportunity_options(actor, &mut collected.options)?;
        self.preview_event_opportunities(actor, &mut collected)?;
        Ok(collected)
    }

    fn preview_event_opportunities(&self, actor: &str, collected: &mut Collected) -> EngineResult<()> {
        for (option, source) in &collected.event_sources {
            if let Some(entry) = collected.options.iter_mut().find(|o| option_id(o) == option) {
                let source = self
                    .state
                    .instances
                    .get(source)
                    .ok_or(EngineError::Invariant("actionOptions: an event source"))?;
                if let Some(preview) = self.event_opportunity_preview(actor, source)?
                    && let Some(fields) = entry.as_object_mut()
                {
                    fields.insert("eventOpportunity".to_owned(), preview);
                }
            }
        }
        collected.event_sources.clear();
        Ok(())
    }

    // ts: Engine.krantzDuties
    pub(super) fn krantz_duties(&self, actor: &str) -> EngineResult<Vec<String>> {
        let mut duties = Vec::new();
        if self.state.phase != PhaseName::Action
            || self.state.substep == "mercenary"
            || self.action_chance_ordinal(actor) != 0
        {
            return Ok(duties);
        }
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card) || self.host_text_blanked(card)?
                || !self.behavior(card)?.is_some_and(|behavior| {
                    behavior.character.as_ref().and_then(|character| {
                        super::sponsor_costs::js_name(&character.condition_character)
                    }).as_deref() == Some("krantz")
                })
            {
                continue;
            }
            for conflict in &self.state.conflicts {
                if self.conflict_is_babylon4(conflict)?
                    && self.can_participate(card, conflict, crate::model::SupportOrOppose::Oppose, actor)?
                {
                    duties.push(format!("oppose:{}:{}", card.id, conflict.id));
                }
            }
        }
        Ok(duties)
    }

    /// `agendaVictoryWarCrimesDue`, as the action options ask it
    pub(super) fn war_crimes_conflict(&self, actor: &str) -> Option<&ConflictState> {
        self.war_crimes_due(actor).filter(|_| !self.bogged_down(actor))
    }

    // ts: Engine.agendaVictoryWarCrimesDue
    pub(super) fn war_crimes_due(&self, actor: &str) -> Option<&ConflictState> {
        if self.state.phase != PhaseName::Action {
            None
        } else {
            self.state.conflicts.iter().find(|c| {
                c.initiator_seat == actor
                    && c.status == ConflictStateStatus::Initiated
                    && !c.declaration_blanked_at_reveal.unwrap_or(false)
                    && c.agenda_victory_war_vote
                        .as_ref()
                        .is_some_and(|vote| vote.turn == self.state.turn && !vote.called)
            })
        }
    }

    // ts: Engine.collectActionOptions, without the mercenary action
    fn collect_action_options(&self, actor: &str, foreign: Vec<Value>) -> EngineResult<Collected> {
        let seat = faction(&self.state, actor)?;
        let mut collected = Collected::default();
        let mercenary = self.context.mercenary_options;
        if let Some(conflict) = self.war_crimes_conflict(actor).filter(|_| !mercenary) {
            collected.push(
                format!("war-crimes-vote:{}", conflict.id),
                "Call the War Crimes Trial Babylon 5 vote (next action)".to_owned(),
            );
            return Ok(collected);
        }
        if mercenary || !self.has_pass_duty(actor)? {
            collected.push("pass".to_owned(), "Pass".to_owned());
        }
        if !mercenary {
            self.batch_and_foreign_actions(actor, &mut collected)?;
        }
        collected.options.extend(foreign);
        if !mercenary && !self.bogged_down(actor) {
            for source in self.state.instances.values() {
                if self.messiah_removal(actor, source)?.is_some() {
                    collected.options.push(json!({
                        "id": format!("messiah-remove:{}:{}", source.id, source.entry_generation),
                        "label": format!("Purge non-Doom marks to discard {}", self.def(source)?.name),
                    }));
                }
            }
        }
        if !mercenary && self.bogged_down(actor) {
            return self.filtered_options(collected, &[]);
        }
        self.entry_and_special_actions_guard(actor)?;
        self.fast_transport_options(actor, &mut collected)?;
        if !mercenary {
            collected.options.extend(self.unstuck_replacement_actions(actor)?);
            collected.options.extend(self.valarius_sponsorship_options(actor)?);
        }
        if !mercenary && self.state.substep != "mercenary" {
            collected.options.extend(self.delenn_entry_promotion_options(actor)?);
        }
        if !mercenary {
            collected.options.extend(self.loyalty_bid_options(actor)?);
        }
        if !mercenary {
            collected.options.extend(self.weakness_actions(actor)?);
            collected.options.extend(self.late_conflict_machine_actions(actor)?);
        }
        if !mercenary && self.state.phase == PhaseName::Action && self.state.substep != "mercenary" {
            collected.options.extend(self.inspection_declaration_options(actor)?);
        }
        if !mercenary {
            self.leaders_world_options(actor, &mut collected)?;
        }
        collected.options.extend(self.ongoing_counter_actions(actor)?);
        collected.options.extend(self.martial_law_actions(actor)?);
        self.reaction_actions(actor, mercenary, &mut collected)?;
        self.shadowwatch_actions(actor, &mut collected)?;
        collected.options.extend(self.sanctity_actions(actor)?);
        collected.options.extend(self.attachment_action_options(actor)?);
        self.zone_actions(actor, &mut collected)?;
        collected.options.extend(self.oblivion_options(actor)?);
        self.character_retrieval_options(actor, &mut collected)?;
        self.host_boost_options(actor, &mut collected)?;
        self.host_tool_options(actor, &mut collected)?;
        self.ability_action_options(actor, &mut collected)?;
        self.character_recovery_plans_guard(actor, &mut collected)?;
        let recovery_start = collected.options.len();
        self.recovery_actions(actor, &mut collected)?;
        collected.options.extend(self.self_discard_recovery_options(actor)?);
        collected.options.extend(self.empire_builder_options(actor)?);
        collected.options.extend(self.mother_ship_options(actor)?);
        collected.options.extend(self.mark_discard_recovery_options(actor)?);
        collected.options.get_mut(recovery_start..)
            .ok_or(EngineError::Invariant("action options: recovery start"))?.sort_by_key(|option| {
            option_id(option).split(':').nth(1)
                .and_then(|id| self.state.instances.get_index_of(id))
                .unwrap_or(usize::MAX)
        });
        self.hand_options(actor, seat, &mut collected)?;
        self.duty_options(actor, &mut collected)?;
        self.build_options(seat, &mut collected)?;
        self.promotion_options(seat, &mut collected)?;
        for card in self.state.instances.values() {
            if self.can_isa_ambassador_repair(actor, card)? {
                let maximum = self.isa_repair_maximum(card)?;
                let definition = self.def(card)?;
                let name = &definition.name;
                collected.push(format!("isa-repair:{}", card.id),
                    format!("Rotate your ambassador to repair up to {maximum} damage from {name}."));
            }
        }
        self.character_action_options(actor, &mut collected)?;
        self.attachment_and_replacement_guards(actor, &mut collected)?;
        self.attack_and_assist_options(actor, &mut collected)?;
        self.initiated_conflict_options(actor, &mut collected)?;
        self.mercenary_bid_options(seat, &mut collected)?;
        self.agenda_options(actor, seat, &mut collected)?;
        if self.selection_may_activate()? {
            self.activation_options(actor, &mut collected)?;
        }
        self.control_bid_guards(actor, &mut collected)?;
        let feint = if mercenary { Vec::new() } else { self.feint_sheridans(actor)? };
        self.filtered_options(collected, &feint)
    }

    // ts: Engine.controlConverted("weakness"), the ones whose faction target is the actor
    pub(crate) fn weakness_sources(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut sources = Vec::new();
        for card in self.state.instances.values() {
            let matches = self.behavior(card)?.is_some_and(|behavior| {
                behavior.enhancement.as_ref().and_then(|e| e.conflict_control)
                    == Some(crate::model::EnhancementBehaviorConflictControl::Weakness)
            });
            if self.in_play(card)
                && !card.face_down
                && !self.host_text_blanked(card)?
                && matches
                && match card.converted_card_type {
                    Some(kind) => kind == crate::model::EnhancementOrContingencyOrAftermath::Enhancement,
                    None => self.def(card)?.primary_type == CardType::Enhancement,
                }
                && self.faction_enhancement_targets(card)?.iter().any(|seat| seat == actor)
            {
                sources.push(card);
            }
        }
        Ok(sources)
    }

    // ts: Engine.lowerTensionSupportOptions
    /// Each `(id, conflict index, side)` a fleet that may support any player's tension-lowering conflict can join.
    pub(crate) fn lower_tension_support_options(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<Vec<(String, usize, String)>> {
        if !self.in_play(source)
            || !self.behavior(source)?.is_some_and(|behavior| {
                behavior.fleet.as_ref().and_then(|fleet| fleet.any_player_support_lower_tension) == Some(true)
            })
            || self.host_text_blanked(source)?
        {
            return Ok(Vec::new());
        }
        let mut options = Vec::new();
        for (index, conflict) in self.state.conflicts.iter().enumerate() {
            if !super::stat_reads::conflict_can_lower_tensions(conflict)?
                || !self.can_participate(source, conflict, crate::model::SupportOrOppose::Support, actor)?
                || !self.ability_use_allowed(
                    source,
                    crate::model::AbilityName::Military,
                    crate::model::SupportOrOppose::Support,
                    conflict,
                    crate::model::AbilityName::Military,
                )?
            {
                continue;
            }
            let sides = if conflict.multi_side { self.turn_order() } else { vec![conflict.initiator_seat.clone()] };
            for side in sides {
                options.push((format!("{}|{side}", conflict.id), index, side));
            }
        }
        Ok(options)
    }

    // ts: Engine.sortieLegal
    pub(crate) fn sortie_legal(&self, actor: &str, policy: &crate::model::ConflictEntryPolicies) -> EngineResult<bool> {
        let Some(card) = policy.target_id.as_deref().and_then(|id| self.state.instances.get(id)) else {
            return Ok(false);
        };
        if policy.canceled.unwrap_or(false)
            || policy.turn != self.state.turn
            || Some(card.entry_generation) != policy.target_generation
            || card.controller_seat != actor
            || self.action_banned(card, "sortie")?
            || card.rotated
            || card.neutralized
            || card.neutralized_at_turn == Some(self.state.turn)
        {
            return Ok(false);
        }
        let Some(conflict_id) = policy.conflict_id.as_ref() else {
            return Ok(false);
        };
        Ok(self.sortie_conflicts(card)?.contains(conflict_id)
            && self.can_rotate_card(card, actor, super::sponsor_sources::RotationPurpose::Cost)?)
    }

    // ts: Engine.weaknessActions
    pub(crate) fn weakness_actions(&self, actor: &str) -> EngineResult<Vec<Value>> {
        if self.weakness_sources(actor)?.is_empty() {
            return Ok(Vec::new());
        }
        let mut fleets = Vec::new();
        for card in self.state.instances.values() {
            if self.in_play(card) && self.def(card)?.primary_type == CardType::Fleet {
                fleets.push(card);
            }
        }
        let seat = faction(&self.state, actor)?;
        let mut options = Vec::new();
        for character in controlled(&self.state.instances, actor) {
            let definition = self.def(character)?;
            if !(self.in_play(character)
                && definition.primary_type == CardType::Character
                && !character.rotated
                && !character.neutralized
                && character.neutralized_at_turn != Some(self.state.turn)
                && !self.action_banned(character, "weakness-aid")?
                && self.can_rotate_card(character, actor, super::sponsor_sources::RotationPurpose::Cost)?
                && self.reader().current_ability(character, &definition, crate::model::AbilityName::Psi)? > 0.0
                && self.payment_spendable(seat)? >= self.host_rotate_influence_cost(character)?)
            {
                continue;
            }
            for fleet in &fleets {
                options.push(json!({
                    "id": format!("weakness-aid:{}:{}:{}:{}", character.id, character.entry_generation, fleet.id, fleet.entry_generation),
                    "label": format!("Rotate {} to aid {}", definition.name, self.def(fleet)?.name),
                }));
            }
        }
        Ok(options)
    }

    /// Under a native character selection only the selected card's activations can be offered, so
    /// a card without any skips the activation loop.
    fn selection_may_activate(&self) -> EngineResult<bool> {
        let Some(selection) = self.context.native_character_selection.as_ref() else {
            return Ok(true);
        };
        let card = self.instance(&selection.id)?;
        Ok(self.behavior(card)?.is_some_and(|behavior| {
            activated_of(&behavior).is_some() || !activation_choices(&behavior).is_empty()
        }))
    }

    /// `options.filter(option => !this.actionOptionBanned(option.id) && (!feint.length || …))`
    fn filtered_options(
        &self,
        mut collected: Collected,
        feint: &[String],
    ) -> EngineResult<Collected> {
        let mut kept = Vec::new();
        for option in std::mem::take(&mut collected.options) {
            let id = option_id(&option).to_owned();
            if !self.action_option_banned(&id)? && (feint.is_empty() || feint.contains(&id)) {
                kept.push(option);
            }
        }
        collected.options = kept;
        Ok(collected)
    }

    // ts: Engine.hasMarkedFleetDuty
    pub(crate) fn has_marked_fleet_duty(&self, actor: &str) -> EngineResult<bool> {
        for card in controlled(&self.state.instances, actor) {
            // ts: Engine.markedFleetDuty
            let Some(behavior) = self.behavior(card)? else {
                continue;
            };
            let Some(fleet) = behavior.fleet.as_ref() else {
                continue;
            };
            if fleet.marked_support_priority != Some(true) || self.host_text_blanked(card)? {
                continue;
            }
            for conflict in &self.state.conflicts {
                // ts: Engine.markedFleetSupport
                let marked = match (fleet.support_military_mark, conflict.r#type.as_str()) {
                    (Some(mark), "military") => self
                        .conflict_behavior_for(conflict, card)?
                        .and_then(|b| b.conflict.as_ref().and_then(|c| c.require_faction_marks.clone()))
                        .is_some_and(|req| req.mark == mark && req.amount > 0),
                    _ => false,
                };
                if marked
                    && self.can_participate(
                        card,
                        conflict,
                        crate::model::SupportOrOppose::Support,
                        &card.controller_seat,
                    )?
                {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    /// `hasTensionOppositionDuty` or `hasMarkedFleetDuty`: either hides Pass.
    pub(crate) fn has_pass_duty(&self, actor: &str) -> EngineResult<bool> {
        Ok(self.has_marked_fleet_duty(actor)? || self.has_tension_opposition_duty(actor)?)
    }

    /// `drakhBatchActions`, `foreignFleetActions`, `copyEntryNetActions` and
    /// `copyEntryShadowActions`.
    fn batch_and_foreign_actions(
        &self,
        actor: &str,
        collected: &mut Collected,
    ) -> EngineResult<()> {
        collected.options.extend(self.drakh_batch_actions(actor, true)?);
        collected.options.extend(self.foreign_fleet_actions(actor)?);
        self.copy_entry_net_actions(actor, collected)?;
        self.copy_entry_shadow_actions(actor, collected)?;
        Ok(())
    }

    // ts: Engine.copyEntryShadowActions
    fn copy_entry_shadow_actions(&self, actor: &str, collected: &mut Collected) -> EngineResult<()> {
        for card in self.hand(actor)? {
            let definition = self.def(card)?;
            if definition.primary_type == CardType::Conflict {
                continue;
            }
            let sources = self.copy_entry_shadow_sources(actor, card)?;
            if sources.is_empty()
                || !self.can_sponsor(faction(&self.state, actor)?, card, false, false)?
            {
                continue;
            }
            for source in sources {
                collected.options.push(json!({
                    "id": format!("shadow-entry:{}:{}", source.id, card.id),
                    "label": format!("Remove 10 Chaos from Shadow of a Shadow to sponsor {}", definition.name),
                }));
            }
        }
        Ok(())
    }

    // ts: Engine.copyEntryNetActions
    // ts: Engine.copyEntryNetHost
    pub(super) fn copy_entry_net_actions(&self, actor: &str, collected: &mut Collected) -> EngineResult<()> {
        for source in self.state.instances.values() {
            if !self.in_play(source) || source.neutralized || self.host_text_blanked(source)? {
                continue;
            }
            // ts: Engine.copyEntryPhysicalKind
            let physical = match self.content.definition(&source.definition_id) {
                Some(definition) => self
                    .definition_behavior(definition)?
                    .and_then(|b| b.copy_entry_kind),
                None => None,
            };
            if physical != Some(BehaviorCopyEntryKind::Changeling) {
                continue;
            }
            let Some(host) = self
                .state
                .instances
                .get(source.attached_to.as_deref().unwrap_or(""))
            else {
                continue;
            };
            if !self.in_play(host)
                || self.def(host)?.primary_type != CardType::Character
                || (host.neutralized || host.neutralized_at_turn == Some(self.state.turn))
                    && !self.leaders_world_theo_allowed(host)?
                || !self.character_action_authority(actor, host)?
                || source.rotated
                || self.action_banned(host, "copy-entry:changeling")?
                || self.action_banned(source, "copy-entry:changeling")?
                || !self.can_rotate_card_for_cost(source)?
            {
                continue;
            }
            self.character_action_offer(
                collected,
                host,
                json!({
                    "id": format!("copy-net:{}", source.id),
                    "label": format!("Rotate Changeling Net on {}", self.def(host)?.name),
                }),
                NativeCharacterActionKind::Effect,
                None,
            )?;
        }
        Ok(())
    }

    /// The leads a Fast Transport grant lets a rotated character make.
    fn fast_transport_options(&self, actor: &str, collected: &mut Collected) -> EngineResult<()> {
        for card in self.character_action_sources(actor, None)? {
            let Some(fleet) = card.fast_transport.as_ref().and_then(|grant| self.state.instances.get(&grant.fleet_id))
            else {
                continue;
            };
            if !self.fast_transport_grant(card, fleet)? {
                continue;
            }
            match self.leadership_legal(actor, &card.id, &fleet.id) {
                Ok(()) => {}
                Err(EngineError::Rejected(_)) => continue,
                Err(error) => return Err(error),
            }
            let option = json!({
                "id": format!("lead:{}:{}", card.id, fleet.id),
                "label": format!("Fast Transport: lead {} with {}", self.def(fleet)?.name, self.def(card)?.name),
            });
            self.character_action_offer(collected, card, option, NativeCharacterActionKind::Lead, None)?;
        }
        Ok(())
    }

    /// The families after Fast Transport, up to the Leaders' World options.
    fn entry_and_special_actions_guard(&self, actor: &str) -> EngineResult<()> {
        let turn = self.state.turn;
        guard(
            self.state.phase == PhaseName::Action
                && self.state.substep != "mercenary"
                && self.any_live_behavior(|card, behavior| {
                    card.controller_seat == actor
                        && !card.rotated
                        && !card.neutralized
                        && card.neutralized_at_turn != Some(turn)
                        && !matches!(behavior.id.as_str(),
                            "group.psi-corps-intelligence" | "group.psi-corps-intelligence-original")
                        && behavior
                            .group
                            .as_ref()
                            .is_some_and(|group| group.additional_psi_inspection == Some(true))
                })?,
            "Psi Corps Intelligence action conflict",
        )?;
        Ok(())
    }

    // ts: Engine.unstuckReplacementActions
    pub(crate) fn unstuck_replacement_actions(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut options = Vec::new();
        for placeholder in self.state.instances.values() {
            if !super::blanking::unstuck_placeholder(Some(placeholder)) || placeholder.controller_seat != actor {
                continue;
            }
            for card in self.hand(actor)? {
                if self.unstuck_replacement_allowed(actor, &placeholder.id, &card.id)? {
                    options.push(json!({
                        "id": format!("unstuck-replace:{}:{}:{}:{}", placeholder.id, placeholder.entry_generation, card.id, card.entry_generation),
                        "label": format!("Replace Unstuck in Time with {}", self.def(card)?.name),
                    }));
                }
            }
        }
        Ok(options)
    }

    // ts: Engine.unstuckReplacementAllowed
    /// The ordinary entry checks run on an isolated copy.
    pub(crate) fn unstuck_replacement_allowed(&self, actor: &str, placeholder_id: &str, incoming_id: &str) -> EngineResult<bool> {
        let placeholder = self.instance(placeholder_id)?;
        let incoming = self.instance(incoming_id)?;
        let Some(receipt) = placeholder.unstuck_in_time.as_ref() else { return Ok(false) };
        if !super::blanking::unstuck_placeholder(Some(placeholder))
            || placeholder.controller_seat != actor
            || incoming.zone != ZoneName::Hand
            || self.zone_seat(incoming) != actor
            || incoming.definition_id != receipt.definition_id
        {
            return Ok(false);
        }
        if self.payment_spendable(faction(&self.state, actor)?)? < self.agenda_round_fee(actor)? {
            return Ok(false);
        }
        match self.clone().commit_unstuck_replacement(actor, placeholder_id, incoming_id) {
            Ok(()) => Ok(true),
            Err(EngineError::Rejected(_)) => Ok(false),
            Err(error) => Err(error),
        }
    }

    // ts: Engine.loyaltyBidOptions
    pub(crate) fn loyalty_bid_options(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let seat = faction(&self.state, actor)?;
        let turn = self.state.turn;
        let mut options = Vec::new();
        for contest in self.state.loyalty_contests.iter().flatten() {
            if contest.settled.unwrap_or(false) || contest.due_turn != turn || contest.bids.get(actor).is_some() {
                continue;
            }
            for entry in contest.entries.iter().filter(|entry| entry.seat == actor) {
                let Some(card) = self.state.instances.get(&entry.id) else { continue };
                let definition = self.def(card)?;
                if card.zone != ZoneName::Support
                    || card.entry_generation != entry.generation
                    || card.controller_seat != actor
                    || card.rotated
                    || card.neutralized
                    || card.neutralized_at_turn == Some(turn)
                    || definition.printed_cost.is_none()
                    || definition.undefined_influence_cost == Some(true)
                {
                    continue;
                }
                let spendable = self.payment_development_spendable(seat, &self.final_payment_hooks(), None)?;
                let mut affordable = false;
                for sponsor in self.legal_sponsors(seat, Some("promote"))? {
                    if self.promotion_cost(seat, card, Some(&sponsor.id))? <= spendable {
                        affordable = true;
                        break;
                    }
                }
                if affordable {
                    options.push(json!({
                        "id": format!("loyalty-bid:{}:{}:{}", contest.id, card.id, card.entry_generation),
                        "label": format!("Apply influence to promote {} for Conflicting Loyalties", definition.name),
                    }));
                }
            }
        }
        Ok(options)
    }

    // ts: Engine.martialLawActions
    pub(crate) fn martial_law_actions(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut options = Vec::new();
        for source in self.continuity_sources(ContinuityCardPolicy::Martial, false)? {
            if source.enhanced_faction_seat.as_deref() != Some(actor) {
                continue;
            }
            for card in controlled(&self.state.instances, actor) {
                if self.in_play(card)
                    && self.def(card)?.primary_type == CardType::Fleet
                    && !card.rotated
                    && !card.neutralized
                    && card.neutralized_at_turn != Some(self.state.turn)
                    && !self.action_banned(card, "martial-law")?
                    && self.can_rotate_card_for_cost(card)?
                    && self.payment_spendable(faction(&self.state, actor)?)? >= self.host_rotate_influence_cost(card)?
                {
                    options.push(json!({
                        "id": format!("martial-law:{}:{}:{}:{}", source.id, source.entry_generation, card.id, card.entry_generation),
                        "label": format!("Rotate {} to enforce Martial Law", self.def(card)?.name),
                    }));
                }
            }
        }
        Ok(options)
    }

    // ts: Engine.reactionRotators
    // ts: Engine.reactionMindwalkerActions
    pub(crate) fn reaction_mindwalker_actions(&self, actor: &str, collected: &mut Collected) -> EngineResult<()> {
        let rotators = self.reaction_rotators(actor, None)?;
        for provider in self.continuity_sources(ContinuityCardPolicy::Mindwalkers, false)? {
            for id in &rotators {
                let teep = self.instance(id)?;
                if !self.is_teep(teep)? || self.action_banned(teep, "mindwalkers")?
                    || !self.effect_source_applies(provider, teep, Some(actor), &[])?
                {
                    continue;
                }
                let mut any = false;
                for card in self.state.instances.values() {
                    if self.reaction_mindwalker_target(teep, card)? {
                        any = true;
                        break;
                    }
                }
                if any {
                    self.character_action_offer(collected, teep, json!({
                        "id": format!("reaction-action:mindwalkers:{}:{}:{}:{}", provider.id, provider.entry_generation, teep.id, teep.entry_generation),
                        "label": format!("Rotate {} to use Mindwalkers", self.def(teep)?.name),
                    }), NativeCharacterActionKind::Effect, None)?;
                }
            }
        }
        Ok(())
    }

    pub(crate) fn reaction_rotators(&self, actor: &str, mark: Option<&str>) -> EngineResult<Vec<String>> {
        let mut out = Vec::new();
        for card in self.character_action_sources(actor, None)? {
            if self.def(card)?.primary_type != CardType::Character
                || !self.in_play(card)
                || self.character_action_rotated(card)?
                || card.neutralized
                || card.neutralized_at_turn == Some(self.state.turn)
                || self.action_banned(card, "reaction-cost")?
                || !self.can_rotate_card_for_cost(card)?
                || self.payment_spendable(faction(&self.state, actor)?)? < self.host_rotate_influence_cost(card)?
            {
                continue;
            }
            let marked = match mark {
                None => true,
                Some(kind) => self.mark_total(card, crate::model::MarkName::Conspiracy)? > 0.0
                    || (kind == "either" && self.mark_total(card, crate::model::MarkName::Destiny)? > 0.0),
            };
            if marked {
                out.push(card.id.clone());
            }
        }
        Ok(out)
    }

    // ts: Engine.reactionActions (Mindwalkers and Misdirection keep their stops)
    pub(crate) fn reaction_actions(&self, actor: &str, mercenary: bool, collected: &mut Collected) -> EngineResult<()> {
        if mercenary {
            return Ok(());
        }
        self.reaction_mindwalker_actions(actor, collected)?;
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        for card in self.state.instances.values() {
            if self.continuity_kind(card)? == Some(ContinuityCardPolicy::Unity)
                && card.zone == ZoneName::Discard
                && card.owner_seat == actor
                && spendable >= 11.0
            {
                collected.options.push(json!({
                    "id": format!("reaction-action:unity:{}:{}", card.id, card.entry_generation),
                    "label": "Apply 11 influence to return Unity to your hand",
                }));
            }
        }
        for source in self.continuity_sources(ContinuityCardPolicy::Surprising, false)? {
            let Some(target) = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id)) else {
                continue;
            };
            if !self.in_play(target) {
                continue;
            }
            let source_name = self.def(source)?.name.clone();
            for id in self.reaction_rotators(actor, Some("either"))? {
                let card = self.instance(&id)?;
                if !self.action_banned(card, "surprising")? {
                    self.character_action_offer(collected, card, json!({
                        "id": format!("reaction-action:surprising:{}:{}:{}:{}", source.id, source.entry_generation, card.id, card.entry_generation),
                        "label": format!("Rotate {}: add a Covert token to {source_name}", self.def(card)?.name),
                    }), NativeCharacterActionKind::Effect, None)?;
                }
            }
        }
        if self.action_chance_ordinal(actor) == 0 {
            for source in self.continuity_sources(ContinuityCardPolicy::MasterPlan, false)? {
                if source.enhanced_faction_seat.as_deref() != Some(actor) {
                    continue;
                }
                let opposable = self.state.conflicts.iter()
                    .any(|c| c.status == ConflictStateStatus::Initiated && !c.multi_side);
                let mut teep = false;
                for id in self.reaction_rotators(actor, None)? {
                    let card = self.instance(&id)?;
                    if self.is_teep(card)? && !self.action_banned(card, "master-plan")? {
                        teep = true;
                        break;
                    }
                }
                if opposable && teep {
                    collected.options.push(json!({
                        "id": format!("reaction-action:master-plan:{}:{}", source.id, source.entry_generation),
                        "label": "Predict success or failure of every opposable conflict",
                    }));
                }
            }
            for source in self.continuity_sources(ContinuityCardPolicy::Misdirection, false)? {
                if source.controller_seat != actor {
                    continue;
                }
                let Some(host) = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id)) else {
                    continue;
                };
                if !self.in_play(host) || host.controller_seat != actor {
                    continue;
                }
                let mut marked = 0;
                for id in self.reaction_rotators(actor, Some("conspiracy"))? {
                    if self.instance(&id)?.zone == ZoneName::InnerCircle {
                        marked += 1;
                    }
                }
                if marked >= 3 && !self.reaction_retargets()?.is_empty() {
                    collected.options.push(json!({
                        "id": format!("reaction-action:misdirection:{}:{}", source.id, source.entry_generation),
                        "label": "Discard Misdirection and rotate three marked Inner Circle characters to change a conflict target",
                    }));
                }
            }
        }
        Ok(())
    }

    // ts: Engine.messiahRemoval
    /// The host, the number of purges (twice the actor's unrest) and the purgeable marks.
    pub(crate) fn messiah_removal(
        &self, actor: &str, source: &CardInstance,
    ) -> EngineResult<Option<(String, i64, Vec<crate::model::MarkName>)>> {
        if !self.in_play(source) || self.host_text_blanked(source)? || source.face_down
            || !self.behavior(source)?.is_some_and(|behavior| behavior.enhancement.as_ref()
                .and_then(|enhancement| enhancement.foreign_action.as_ref())
                .and_then(super::sponsor_costs::js_name).as_deref() == Some("messiah"))
        {
            return Ok(None);
        }
        let Some(target) = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id)) else {
            return Ok(None);
        };
        if !self.in_play(target) || target.controller_seat != actor || super::blanking::unstuck_placeholder(Some(target)) {
            return Ok(None);
        }
        let base = 2 * faction(&self.state, actor)?.unrest;
        let mut marks = Vec::new();
        for mark in [crate::model::MarkName::Destiny, crate::model::MarkName::Conspiracy, crate::model::MarkName::Strife,
            crate::model::MarkName::Shadow, crate::model::MarkName::Vorlon]
        {
            if !self.purge_mark_blocked(mark)? {
                marks.push(mark);
            }
        }
        let mut sum = 0.0;
        for mark in &marks {
            sum += (self.simple_purgeable_total(target, *mark)? / self.required_purge(actor, 1.0)?).floor();
        }
        if sum < base as f64 {
            return Ok(None);
        }
        Ok(Some((target.id.clone(), base, marks)))
    }

    // ts: Engine.shadowwatchActions
    pub(crate) fn shadowwatch_actions(&self, actor: &str, collected: &mut Collected) -> EngineResult<()> {
        for source in self.continuity_sources(ContinuityCardPolicy::Shadowwatch, false)? {
            for card in self.character_action_sources(actor, None)? {
                let definition = self.def(card)?;
                if self.effect_source_applies(source, card, Some(actor), &[])?
                    && self.in_play(card)
                    && definition.primary_type == CardType::Character
                    && self.has_character_trait(Some(card), &definition, "Ranger")?
                    && !self.character_action_rotated(card)?
                    && !card.neutralized
                    && card.neutralized_at_turn != Some(self.state.turn)
                    && !self.action_banned(card, "shadowwatch")?
                    && self.can_rotate_card_for_cost(card)?
                    && self.payment_spendable(faction(&self.state, actor)?)? >= self.host_rotate_influence_cost(card)?
                {
                    self.character_action_offer(collected, card, json!({
                        "id": format!("support-shadowwatch:{}:{}:{}:{}", source.id, source.entry_generation, card.id, card.entry_generation),
                        "label": format!("Rotate {} to support Shadowwatch", definition.name),
                    }), NativeCharacterActionKind::Effect, None)?;
                }
            }
        }
        Ok(())
    }

    // ts: Engine.resolveActionNative, support-shadowwatch
    pub(crate) fn resolve_shadowwatch(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let mut probe = Collected::default();
        self.shadowwatch_actions(actor, &mut probe)?;
        if !probe.options.iter().any(|o| o.get("id").and_then(Value::as_str) == Some(option)) {
            return Err(EngineError::Rejected("That Ranger support is no longer legal.".to_owned()));
        }
        let parts: Vec<&str> = option.split(':').collect();
        let (source_id, card_id) = match parts.as_slice() {
            [_, source, _, card, ..] => ((*source).to_owned(), (*card).to_owned()),
            _ => return Err(EngineError::Rejected("That Ranger support is no longer legal.".to_owned())),
        };
        self.rotate_for_cost(&card_id, actor)?;
        let action_id = self.begin_card_action(&card_id, "shadowwatch")?;
        let generation = self.instance(&card_id)?.entry_generation;
        let turn = self.state.turn;
        self.instance_mut(&source_id)?.shadowwatch_support.get_or_insert_default().push(
            crate::model::CardInstanceShadowwatchSupport {
                id: card_id, generation: JsNumber(generation as f64), action_id,
                turn: JsNumber(turn as f64),
            });
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.resolveActionNative, martial-law
    pub(crate) fn resolve_martial_law(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        if !self.martial_law_actions(actor)?.iter().any(|o| o.get("id").and_then(Value::as_str) == Some(option)) {
            return Err(EngineError::Rejected("That Martial Law action changed.".to_owned()));
        }
        let parts: Vec<&str> = option.split(':').collect();
        let (source_id, fleet_id) = match parts.as_slice() {
            [_, source, _, fleet, ..] => ((*source).to_owned(), (*fleet).to_owned()),
            _ => return Err(EngineError::Rejected("That Martial Law action changed.".to_owned())),
        };
        let source_generation = self.instance(&source_id)?.entry_generation;
        self.rotate_for_cost(&fleet_id, actor)?;
        let action_id = self.begin_card_action(&fleet_id, "martial-law")?;
        let action = self.state.source_actions.iter_mut().flatten()
            .find(|action| action.id == action_id)
            .ok_or(EngineError::Invariant("the Martial Law card action"))?;
        action.martial_law = Some(crate::model::CardActionRecordMartialLaw {
            source_id, source_generation, actor: actor.to_owned(),
        });
        self.reconcile_martial_law()?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.sanctityCandidates
    /// Ready Inner Circle characters with an ability, not yet admitted to this Psi conflict.
    fn sanctity_candidates(&self, actor: &str, id: &str) -> EngineResult<Vec<&CardInstance>> {
        let turn = self.state.turn;
        let live = self.state.conflicts.iter().any(|conflict| {
            conflict.id == id && conflict.r#type == "psi" && conflict.status == ConflictStateStatus::Initiated
        });
        if !live {
            return Ok(Vec::new());
        }
        let mut cards = Vec::new();
        for card in self.character_action_sources(actor, Some(ZoneName::InnerCircle))? {
            let definition = self.def(card)?;
            if definition.primary_type != CardType::Character
                || self.character_action_rotated(card)?
                || card.neutralized
                || card.neutralized_at_turn == Some(turn)
                || self.state.ability_admissions.iter().flatten().any(|entry| {
                    entry.kind == crate::model::AbilityAdmissionsKind::Sanctity && entry.turn == turn
                        && entry.target_id == card.id && entry.generation == card.entry_generation
                        && entry.conflict_id.as_deref() == Some(id)
                })
            {
                continue;
            }
            let mut able = false;
            for ability in super::participation::ABILITIES {
                if self.reader().current_ability(card, definition.as_ref(), ability)? > 0.0 {
                    able = true;
                    break;
                }
            }
            if able {
                cards.push(card);
            }
        }
        Ok(cards)
    }

    // ts: Engine.sanctityActions
    fn sanctity_actions(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut options = Vec::new();
        if self.payment_spendable(faction(&self.state, actor)?)? < 1.0 {
            return Ok(options);
        }
        for rule in self.state.condition_rules.iter().flatten() {
            if rule.kind != crate::model::ConditionRulesKind::Sanctity
                || rule.turn != self.state.turn
                || self.sanctity_candidates(actor, &rule.target)?.is_empty()
                || self.state.event_plays.iter().any(|play| Some(&play.id) == rule.play_id.as_ref() && play.reversed)
            {
                continue;
            }
            options.push(json!({
                "id": format!("sanctity:{}", rule.id),
                "label": "Apply 1 influence: allow an Inner Circle character to oppose with any ability",
            }));
        }
        Ok(options)
    }

    // ts: Engine.beginSanctity
    pub(crate) fn begin_sanctity(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        if !self.sanctity_actions(actor)?.iter().any(|offer| option_id(offer) == option) {
            return Err(EngineError::Rejected("That Sanctity action is unavailable.".to_owned()));
        }
        let rule = self.state.condition_rules.iter().flatten()
            .find(|rule| format!("sanctity:{}", rule.id) == option)
            .ok_or(EngineError::Invariant("beginSanctity: the rule"))?;
        let (rule_id, source_id, conflict_id) = (rule.id.clone(), rule.source_id.clone(), rule.target.clone());
        let mut options = Vec::new();
        let mut entries = Map::new();
        for card in self.sanctity_candidates(actor, &conflict_id)? {
            options.push(json!({"id": card.id, "label": self.def(card)?.name}));
            entries.insert(card.id.clone(), json!(card.entry_generation));
        }
        let generation = self.instance(&source_id)?.entry_generation;
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("condition-choice"));
        resume.insert("kind".to_owned(), json!("sanctity"));
        resume.insert("sourceId".to_owned(), json!(source_id));
        resume.insert("generation".to_owned(), json!(generation));
        resume.insert("ruleId".to_owned(), json!(rule_id));
        resume.insert("entries".to_owned(), Value::Object(entries));
        let choice = self.choice(json!({
            "questionSourceId": source_id, "chooserSeat": actor, "kind": "target", "optional": false,
            "visibility": "public", "prompt": "Choose your Inner Circle character (apply 1 influence).",
            "publicPrompt": format!("{} is buying opposition permission.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishConditionChoice, sanctity
    pub(crate) fn finish_sanctity(&mut self, actor: &str, pending: &crate::model::PendingChoice, ids: &[String]) -> EngineResult<()> {
        let resume = &pending.resume;
        let source_id = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let source_generation = match self.state.instances.get(&source_id) {
            Some(source) if resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation) => source.entry_generation,
            _ => return Err(EngineError::Rejected("The source entry changed.".to_owned())),
        };
        let rule_id = resume.get("ruleId").and_then(Value::as_str);
        let turn = self.state.turn;
        let rule = self.state.condition_rules.iter().flatten().find(|rule| {
            Some(rule.id.as_str()) == rule_id && rule.kind == crate::model::ConditionRulesKind::Sanctity && rule.turn == turn
        }).map(|rule| (rule.id.clone(), rule.target.clone()));
        let chosen = ids.first().map(String::as_str);
        let target_conflict = rule.as_ref().map_or("", |(_, target)| target.as_str());
        let target = self.sanctity_candidates(actor, target_conflict)?.into_iter().find(|card| {
            Some(card.id.as_str()) == chosen
                && resume.get("entries").and_then(|entries| entries.get(&card.id)).and_then(Value::as_i64) == Some(card.entry_generation)
        }).map(|card| (card.id.clone(), card.entry_generation));
        let (Some((rule_id, conflict_id)), Some((target_id, target_generation))) = (rule, target) else {
            return Err(EngineError::Rejected("That paid opposition permission changed.".to_owned()));
        };
        if self.payment_spendable(faction(&self.state, actor)?)? < 1.0 {
            return Err(EngineError::Rejected("That paid opposition permission changed.".to_owned()));
        }
        if let Some(error) = self.pay_influence(actor, 1.0)? {
            return Err(EngineError::Rejected(error));
        }
        let action_id = self.begin_card_action(&source_id, &format!("sanctity:{target_id}"))?;
        self.state.ability_admissions.get_or_insert_default().push(crate::model::AbilityAdmissions {
            rule_id: Some(rule_id), source_id, source_generation, target_id, generation: target_generation,
            conflict_id: Some(conflict_id), turn, kind: crate::model::AbilityAdmissionsKind::Sanctity, action_id,
        });
        self.after_action(actor, true)
    }

    // ts: Engine.attachmentActionOptions
    pub(crate) fn attachment_action_options(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut options = Vec::new();
        for source in self.state.instances.values() {
            let Some(kind) = self.attachment_action_kind(source)? else {
                continue;
            };
            if self.attachment_action_legal(actor, source, kind)? {
                options.push(json!({
                    "id": format!("attachment-action:{}:{}", source.id, source.entry_generation),
                    "label": format!("Use {}", self.def(source)?.name),
                }));
            }
        }
        Ok(options)
    }

    // ts: Engine.attachmentActionLegal, past the shared source checks
    pub(super) fn attachment_action_legal(
        &self,
        actor: &str,
        source: &CardInstance,
        kind: EnhancementBehaviorAttachmentPolicy,
    ) -> EngineResult<bool> {
        let turn = Some(self.state.turn);
        // The card that rotates to pay: the host for Knowledge, the source for Seasons.
        let payer = match kind {
            EnhancementBehaviorAttachmentPolicy::Quarantine => {
                return Ok(match self.quarantine_action_terms(actor, source)? {
                    Some((host, _)) => self.quarantine_has_destination(source, host)?,
                    None => false,
                });
            }
            EnhancementBehaviorAttachmentPolicy::Knowledge => {
                let host = source
                    .attached_to
                    .as_deref()
                    .and_then(|id| self.state.instances.get(id));
                match host {
                    Some(host) if self.in_play(host) && !self.action_banned(host, "knowledge")? => host,
                    _ => return Ok(false),
                }
            }
            EnhancementBehaviorAttachmentPolicy::Independence
            | EnhancementBehaviorAttachmentPolicy::Seasons
            | EnhancementBehaviorAttachmentPolicy::Preeminence => source,
        };
        Ok(payer.controller_seat == actor
            && !payer.rotated
            && !(kind == EnhancementBehaviorAttachmentPolicy::Knowledge && payer.neutralized)
            && payer.neutralized_at_turn != turn
            && self.can_rotate_card_for_cost(payer)?
            && self.payment_spendable(faction(&self.state, actor)?)?
                >= self.host_rotate_influence_cost(payer)?)
    }

    // ts: the shared source checks of Engine.attachmentActionLegal
    pub(super) fn attachment_action_kind(
        &self,
        source: &CardInstance,
    ) -> EngineResult<Option<EnhancementBehaviorAttachmentPolicy>> {
        use EnhancementBehaviorAttachmentPolicy::{Knowledge, Quarantine, Seasons};

        if !self.in_play(source) || source.neutralized {
            return Ok(None);
        }
        let kind = self.behavior(source)?.and_then(|behavior| {
            behavior.enhancement.as_ref()?.attachment_policy
        });
        if !matches!(kind, Some(Knowledge | Quarantine | Seasons))
            || self.host_text_blanked(source)?
            || self.action_banned(source, "attachment-action")?
        {
            return Ok(None);
        }
        Ok(kind)
    }

    // ts: the current host and payer checks in Engine.attachmentActionLegal
    pub(super) fn quarantine_action_terms<'a>(
        &'a self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<Option<(&'a CardInstance, f64)>> {
        let Some(host) = source
            .attached_to
            .as_deref()
            .and_then(|id| self.state.instances.get(id))
        else {
            return Ok(None);
        };
        if !self.in_play(host) || host.controller_seat != actor {
            return Ok(None);
        }
        let cost = js::max(0.0, 13.0 - self.def(host)?.printed_cost.unwrap_or(0) as f64);
        Ok((self.payment_spendable(faction(&self.state, actor)?)? >= cost).then_some((host, cost)))
    }

    pub(super) fn quarantine_has_destination(
        &self,
        source: &CardInstance,
        host: &CardInstance,
    ) -> EngineResult<bool> {
        for target in self.state.instances.values() {
            if target.id != host.id && self.enhancement_attachment_legal(source, target)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// The sortie, command and anti-Psi toggles, which are guarded, then the per-source toggles.
    fn zone_actions(&self, actor: &str, collected: &mut Collected) -> EngineResult<()> {
        for policy in self.entry_policies(ConflictEntryPoliciesKind::Sortie) {
            if self.sortie_legal(actor, policy)? {
                let target = self.instance(policy.target_id.as_deref().unwrap_or_default())?;
                collected.push(format!("sortie:{}", policy.id),
                    format!("Rotate {} to apply location opposition.", self.def(target)?.name));
            }
        }
        if !self.racial_command_options(actor)?.is_empty() {
            collected.push("racial-command".to_owned(),
                "Apply 5 influence: rotate a supporting character of your race to support or oppose a conflict.".to_owned());
        }
        if !self.anti_psi_options(actor)?.is_empty() {
            collected.push("anti-psi".to_owned(), "Rotate a character to apply +2 opposition without participating.".to_owned());
        }
        self.per_source_options(actor, collected)?;
        for card in self.hand(actor)? {
            guard(
                self.duplicate_drakh_search_legal(actor, card)?,
                "duplicateDrakhSearchLegal",
            )?;
        }
        Ok(())
    }

    // ts: Engine.collectActionOptions, from canUseVulnerable to canReturnHostEnhancement
    fn per_source_options(&self, actor: &str, collected: &mut Collected) -> EngineResult<()> {
        let mut draws = Vec::new();
        let mut own = Vec::new();
        for source in self.state.instances.values() {
            if self.discovery_skips(&source.id) {
                continue;
            }
            if self.can_use_vulnerable(actor, source)?
                && let Some(host) = self.attached_host(source)
            {
                let label = format!(
                    "Apply influence to lower {}'s ability",
                    self.def(host)?.name
                );
                collected.push(format!("vulnerable:{}", source.id), label);
            }
            if let Some(cost) = self.global_draw_cost(actor, source)? {
                let label = format!(
                    "Apply {} influence: any player draws a card ({})",
                    number_to_string(cost),
                    self.def(source)?.name
                );
                draws.push((format!("global-draw:{}", source.id), label));
            }
            if self.can_bank_source_chaos(actor, source)? {
                let label = format!(
                    "Remove Chaos Tokens from {} to discount the next Character Enhancement it sponsors.",
                    self.def(source)?.name
                );
                own.push((format!("bank-source-chaos:{}", source.id), label));
            }
            if self.can_transfer_to_babylon(actor, source)? {
                let label = format!("Transfer 1 influence to Babylon 5 ({}).", self.def(source)?.name);
                own.push((format!("babylon-transfer:{}", source.id), label));
            }
            if !self.lower_tension_support_options(actor, source)?.is_empty() {
                let label = format!("Rotate {} to support a tension-lowering conflict.", self.def(source)?.name);
                own.push((format!("tension-support:{}", source.id), label));
            }
            if self.can_return_host_enhancement(actor, source)? {
                let label = format!("Return {} to its owner's hand.", self.def(source)?.name);
                own.push((format!("return-enhancement:{}", source.id), label));
            }
        }
        for (id, label) in draws.into_iter().chain(own) {
            collected.push(id, label);
        }
        Ok(())
    }

    fn attached_host(&self, source: &CardInstance) -> Option<&CardInstance> {
        source
            .attached_to
            .as_deref()
            .and_then(|id| self.state.instances.get(id))
    }

    // ts: Engine.canUseVulnerable
    pub(crate) fn can_use_vulnerable(&self, actor: &str, source: &CardInstance) -> EngineResult<bool> {
        if self.state.phase != PhaseName::Action
            || !self.in_play(source)
            || self.host_text_blanked(source)?
            || !self.behaves(source, |b| {
                b.aftermath
                    .as_ref()
                    .is_some_and(|a| a.vulnerable_ambassador.is_some())
            })?
            || !self.attached_host(source).is_some_and(|host| self.in_play(host))
            || self.payment_spendable(faction(&self.state, actor)?)? < 3.0
        {
            return Ok(false);
        }
        let key = format!("vulnerable:{actor}");
        Ok(!self.state.source_actions.iter().flatten().any(|action| {
            action.source_id == source.id
                && action.generation == source.entry_generation
                && action.turn == self.state.turn
                && action.key == key
                && action.canceled
        }))
    }

    // ts: Engine.canUseGlobalDraw
    /// The cost of an available draw.
    pub(crate) fn global_draw_cost(&self, actor: &str, source: &CardInstance) -> EngineResult<Option<f64>> {
        let Some(cost) = self.behavior(source)?.and_then(|b| {
            b.enhancement
                .as_ref()?
                .global_paid_draw_action
                .as_ref()
                .map(|spec| spec.cost.0)
        }) else {
            return Ok(None);
        };
        let available = self.in_play(source)
            && !self.host_text_blanked(source)?
            && !source
                .global_draw_uses
                .iter()
                .flatten()
                .any(|used| used.turn == self.state.turn && used.seat_id == actor)
            && self.payment_spendable(faction(&self.state, actor)?)? >= cost;
        Ok(available.then_some(cost))
    }

    // ts: Engine.canBankSourceChaos
    pub(crate) fn can_bank_source_chaos(&self, actor: &str, source: &CardInstance) -> EngineResult<bool> {
        Ok(source.controller_seat == actor
            && self.in_play(source)
            && !source.neutralized
            && source.neutralized_at_turn != Some(self.state.turn)
            && !self.host_text_blanked(source)?
            && !self.action_banned(source, "bank-source-chaos")?
            && source.chaos > 0
            && self.behaves(source, |b| {
                b.character
                    .as_ref()
                    .is_some_and(|c| c.own_chaos_enhancement_discount.is_some())
            })?)
    }

    // ts: Engine.canTransferToBabylon
    pub(crate) fn can_transfer_to_babylon(&self, actor: &str, source: &CardInstance) -> EngineResult<bool> {
        let amount = self
            .behavior(source)?
            .and_then(|b| b.agenda.as_ref()?.transfer_influence_to_babylon_per_turn)
            .map_or(0.0, |amount| amount.0);
        if amount == 0.0
            || source.controller_seat != actor
            || source.zone != ZoneName::Agenda
            || source.face_down
            || source.neutralized
            || self.host_text_blanked(source)?
            || !self.active_turn_rules(TurnRuleKind::BlockTransfers).is_empty()
            || (faction(&self.state, actor)?.influence_rating as f64) - amount < 3.0
        {
            return Ok(false);
        }
        let definition = self.def(source)?;
        Ok(!self
            .state
            .babylon_transfer_usage
            .iter()
            .flatten()
            .any(|used| {
                used.seat_id == actor
                    && used.turn == self.state.turn
                    && used.identity_key == definition.identity_key
            }))
    }

    // ts: Engine.canReturnHostEnhancement
    pub(crate) fn can_return_host_enhancement(&self, actor: &str, source: &CardInstance) -> EngineResult<bool> {
        if !self.in_play(source)
            || source.neutralized
            || !self.behaves(source, |b| {
                b.enhancement
                    .as_ref()
                    .is_some_and(|e| e.host_may_return_to_owner_hand.is_some())
            })?
            || self.host_text_blanked(source)?
        {
            return Ok(false);
        }
        Ok(match source.valarius_faction.as_ref() {
            Some(grant) if grant.generation == source.entry_generation => grant.seat_id == actor,
            Some(_) | None => self
                .attached_host(source)
                .is_some_and(|host| self.in_play(host) && host.controller_seat == actor),
        })
    }

    // ts: Engine.collectActionOptions, the retrieval actions
    fn character_retrieval_options(
        &self,
        actor: &str,
        collected: &mut Collected,
    ) -> EngineResult<()> {
        for source in self.character_action_sources(actor, None)? {
            if !self.character_retrieval_legal(actor, source)? {
                continue;
            }
            let option = json!({
                "id": format!("retrieve-card:{}:{}", source.id, source.entry_generation),
                "label": format!("{}: {}", self.def(source)?.name, self.retrieval_label(source)?),
            });
            self.character_action_offer(
                collected,
                source,
                option,
                NativeCharacterActionKind::Effect,
                None,
            )?;
        }
        Ok(())
    }

    /// The character and enhancement plans from restored race stats to discard recovery actions.
    // shortcut: restoreRaceStatPlans stays guarded until its plans are translated.
    fn character_recovery_plans_guard(
        &self,
        actor: &str,
        collected: &mut Collected,
    ) -> EngineResult<()> {
        for plan in self.restore_race_stat_plans(actor)? {
            let source = self
                .state
                .instances
                .get(&plan.source)
                .ok_or(EngineError::Invariant("restoreRaceStatPlans: the source"))?;
            self.character_action_offer(
                collected,
                source,
                json!({"id": plan.id, "label": plan.label}),
                NativeCharacterActionKind::Effect,
                None,
            )?;
        }
        for plan in self.fleet_recovery_plans(actor)? {
            let name = self.def(self.instance(&plan.target)?)?.name.clone();
            collected.options.push(json!({"id": plan.id,
                "label": format!("Rotate a General and discard a card to return {name} to hand")}));
        }
        for plan in self.alternate_pricing_plans(actor)? {
            collected.options.push(json!({"id": plan.id, "label": plan.label}));
        }
        // fleetRecoveryPlans, hostBoostPlans, hostToolPlans
        let host_plan = std::cell::OnceCell::new();
        self.any_live_behavior(|card, behavior| {
            let hit = js::truthy_str(card.attached_to.as_deref())
                        && (behavior.enhancement.as_ref().is_some_and(|e| {
                            (e.host_boost.is_some() && behavior.id != "enhancement.pulling-strings")
                                || e.host_tool.is_some_and(|kind| {
                                    !super::host_tools::native_host_tool(kind)
                                })
                        }) || behavior
                            .aftermath
                            .as_ref()
                            .is_some_and(|a| a.host_boost.is_some() && behavior.id != "aftermath.pushing-limits"));
            if hit {
                // The first match names the guard.
                host_plan.get_or_init(|| behavior.id.clone());
            }
            hit
        })?;
        guard_named(host_plan.get().map(String::as_str), "host plans")?;
        // recoveryActionLegal
        guard(
            self.any_behavior(|card, behavior| {
                behavior
                    .discard_recovery_actions
                    .iter()
                    .flatten()
                    .any(|action| {
                        if super::discard_recovery::self_discard_recovery(&behavior.id, action)
                            || super::discard_recovery::empire_builder_action(&behavior.id, action)
                            || super::discard_recovery::mother_ship_action(&behavior.id, action)
                            || super::discard_recovery::mark_discard_recovery_action(&behavior.id, action)
                        {
                            return false;
                        }
                        if action.from_discard.unwrap_or(false) {
                            card.owner_seat == actor && card.zone == ZoneName::Discard
                        } else {
                            card.controller_seat == actor && self.in_play(card)
                        }
                    })
            })?,
            "recoveryActionLegal",
        )
    }

    /// The options of each hand card: sponsorship, United Fleet, event play, contingency
    /// placement and the Drakh method.
    fn hand_options(
        &self,
        actor: &str,
        seat: &FactionState,
        collected: &mut Collected,
    ) -> EngineResult<()> {
        for card in self.hand(actor)? {
            if self.discovery_skips(&card.id) {
                continue;
            }
            let definition = self.def(card)?;
            let behavior = self.behavior(card)?;
            if self.can_sponsor(seat, card, false, false)? {
                let option = self.sponsor_option(actor, seat, card, &definition.name)?;
                collected.options.push(option);
            }
            if behavior
                .as_ref()
                .and_then(|b| b.fleet.as_ref())
                .is_some_and(|f| f.united_fleet.is_some())
                && self.united_fleet_ready(actor, card)?
            {
                collected.options.push(json!({
                    "id": format!("united-fleet:{}", card.id),
                    "label": format!("Sponsor {} by discarding fleets. No influence. No character rotates.", definition.name),
                }));
            }
            if self.context.native_character_selection.is_none()
                && let Some(option) = self.event_action_option(actor, card, true)?
            {
                collected
                    .event_sources
                    .push((option_id(&option).to_owned(), card.id.clone()));
                collected.options.push(option);
            }
            if let Some(contingency) = behavior.as_ref().and_then(|b| b.contingency.as_ref())
                && (!contingency.first_action_only.unwrap_or(false)
                    || !self.contingency_hosts(actor, card, contingency)?.is_empty())
            {
                collected.push(
                    format!("place:{}", card.id),
                    format!("Place {} face down.", definition.name),
                );
            }
            let drakh_ambassador = behavior
                .as_ref()
                .and_then(|b| b.character.as_ref())
                .is_some_and(|c| c.drakh_ambassador.unwrap_or(false))
                || (definition.subtypes.iter().any(|s| s == "Drakh")
                    && definition.bold_traits.iter().any(|t| t == "Ambassador"));
            if !seat.drakh && drakh_ambassador
                && let Some((cost, sponsors)) = self.drakh_sponsorship_plan(actor, card)?
            {
                let mut quotes = Vec::new();
                for sponsor in sponsors {
                    quotes.push(json!({
                        "sponsorRef": sponsor.id,
                        "cost": JsNumber(cost + self.host_rotate_influence_cost(sponsor)?),
                    }));
                }
                collected.options.push(json!({
                    "id": format!("drakh:{}", card.id),
                    "sponsorshipQuotes": quotes,
                    "label": "Sponsor the Drakh ambassador by its special method.",
                }));
            }
        }
        Ok(())
    }

    /// The option `collectActionOptions` builds for a sponsorable hand card.
    fn sponsor_option(
        &self,
        actor: &str,
        seat: &FactionState,
        card: &CardInstance,
        name: &str,
    ) -> EngineResult<Value> {
        let host = card.sponsorship_host_id.as_deref();
        let mut quotes = Vec::new();
        for source in self.sponsorship_sponsors(seat, card)? {
            if self.enhancement_sponsor_legal(card, source)? {
                let cost = self.sponsor_instance_cost(seat, card, host, Some(&source.id), 0.0)?;
                quotes.push((source, cost));
            }
        }
        let faction_may = self.faction_may_sponsor(seat, card)?;
        let faction_quote = self.sponsor_instance_cost(seat, card, host, Some("faction"), 0.0)?;
        let faction_number = match faction_quote {
            Price::Cost(cost) => cost,
            Price::Illegal => f64::NAN,
        };
        let cost = js::min_of(
            quotes
                .iter()
                .filter_map(|(_, price)| price.cost())
                .chain(faction_may.then_some(faction_number)),
        );
        let mut sponsorship_quotes = Vec::new();
        // The affordable character quotes, for the assistant discount a fleet would lose.
        let mut affordable = Vec::new();
        for (source, price) in &quotes {
            if self.sponsor_affordable(seat, card, source, Some(*price))? {
                let Some(price) = price.cost() else {
                    return unsupported("sponsorshipQuotes: an illegal affordable price");
                };
                sponsorship_quotes
                    .push(json!({ "sponsorRef": source.id, "cost": JsNumber::from(price) }));
                affordable.push((*source, price));
            }
        }
        if faction_may && let Price::Cost(price) = faction_quote {
            let definition = self.def(card)?;
            if self.sponsor_payable(seat, &definition, price)? <= self.payment_spendable(seat)? {
                sponsorship_quotes
                    .push(json!({ "sponsorRef": "faction", "cost": JsNumber::from(price) }));
            }
        }
        // `discountedFleetSponsor`: a fleet's only quote, affordable without the assistant
        // discount's own amount added back.
        let mut discounted = None;
        if let [(ambassador, price)] = affordable.as_slice()
            && sponsorship_quotes.len() == 1
            && self.def(card)?.primary_type == CardType::Fleet
        {
            let grant = self.assistant_sponsorship_discount(seat, Some(&ambassador.id))?;
            if grant != 0.0
                && !self.sponsor_affordable(
                    seat,
                    card,
                    ambassador,
                    Some(Price::Cost(price + grant)),
                )?
            {
                discounted = Some(ambassador.id.clone());
            }
        }
        let rotation = if faction_may {
            " No character rotates."
        } else {
            " Sponsor rotates."
        };
        let label = format!(
            "Sponsor {name} for {} influence.{rotation}",
            number_to_string(cost)
        );
        let mut option = json!({
            "id": format!("sponsor:{}", card.id),
            "sponsorshipQuotes": sponsorship_quotes,
            "label": label,
        });
        if let Some(quotes) = self.imperial_sponsor_forecasts(actor, card)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("handFiltering".to_owned(), json!(quotes));
        }
        if !self.context.offers_only
            && let Some(quotes) = self.attached_mark_previews(actor, card, None, false)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("markDevelopmentChoices".to_owned(), json!(quotes));
        }
        if !self.context.offers_only
            && let Some(quotes) = self.economy_protection_previews(actor, card, None)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("economyProtection".to_owned(), json!(quotes));
        }
        if !self.context.offers_only
            && let Some(quotes) = self.personal_protection_previews(actor, card, None, false)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("protectionChoices".to_owned(), json!(quotes));
        }
        if !self.context.offers_only
            && let Some(preview) = self.board_development_preview(actor, card, Some(cost))?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("boardDevelopment".to_owned(), preview);
        }
        if !self.context.offers_only
            && let Some(assets) = self.asset_opportunity_previews(actor, card, None)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("assetOpportunity".to_owned(), json!(assets));
        }
        if !self.context.offers_only
            && let Some(quotes) = self.fixed_support_previews(actor, card, None, None)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("fixedSupport".to_owned(), json!(quotes));
        }
        if !self.context.offers_only
            && let Some(quotes) = self.contextual_control_previews(actor, card, None)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("contextualControl".to_owned(), json!(quotes));
        }
        if !self.context.offers_only
            && let Some(eye) = self.eye_development_previews(actor, card, None, false)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("eyeDevelopment".to_owned(), json!(eye));
        }
        if let Some(sponsor) = discounted
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("discountedFleetSponsor".to_owned(), Value::String(sponsor));
        }
        if !self.context.offers_only
            && let Some(quotes) = self.weapon_suppression_previews(actor, card, cost, None)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("weaponSuppression".to_owned(), json!(quotes));
        }
        if let Some(assets) = self.support_asset_previews(actor, card, None, false)?
            && let Some(fields) = option.as_object_mut()
        {
            fields.insert("supportAssets".to_owned(), Value::Array(assets));
        }
        Ok(option)
    }

    // ts: Engine.eventActionOption
    pub(crate) fn event_action_option(
        &self,
        actor: &str,
        card: &CardInstance,
        include_retrieval: bool,
    ) -> EngineResult<Option<Value>> {
        let Some(behavior) = self.behavior(card)? else {
            return Ok(None);
        };
        let Some(event) = behavior.event.as_ref() else {
            return Ok(None);
        };
        if !self.event_action_legal(actor, card)? {
            return Ok(None);
        }
        let seat = faction(&self.state, actor)?;
        let reversible = event.target == EventBehaviorTarget::ReversibleEvent;
        let variable = event.target_turn_gain_cost.is_some() || event.conflict_control.is_some();
        let spendable = self.payment_spendable(seat)?;
        let mut quoted = Vec::new();
        if event.target_turn_gain_cost.is_some() {
            for target in super::helpers::active_factions(&self.state) {
                let Some(ambassador) = target.ambassador_instance_id.as_deref().filter(|id| !id.is_empty()) else {
                    continue;
                };
                let ambassador = self.instance(ambassador)?;
                let seat_ref = format!("seat:{}", target.seat_id);
                if self.event_additional_target_legal(actor, event, ambassador, None)? {
                    let cost = self.event_influence_cost(actor, card, Some(&seat_ref))?;
                    if cost <= spendable {
                        quoted.push(cost);
                    }
                }
            }
        } else if let Some(control) = event.conflict_control {
            for conflict in &self.state.conflicts {
                if self.ordinary_conflict_control_target_legal(actor, control, conflict)?
                    && !self.event_host_protected(actor, Some(&conflict.id), Some("conflict"), None)?
                {
                    let cost = self.event_influence_cost(actor, card, Some(&conflict.id))?;
                    if cost <= spendable {
                        quoted.push(cost);
                    }
                }
            }
        }
        let targets: Vec<&CardInstance> = if reversible || variable {
            Vec::new()
        } else if event.target_printed_cost_payment.is_some() {
            self.ordinary_event_targets(actor, card, event)?
        } else {
            let mut kept = Vec::new();
            for target in self.targets_for(actor, super::events::target_name(event.target))? {
                if self.event_character_target_legal(event, target)? {
                    kept.push(target);
                }
            }
            kept
        };
        for target in targets {
            quoted.push(self.event_influence_cost(actor, card, Some(&target.id))?);
        }
        if reversible && !variable {
            for play in self.eligible_reversible_plays(actor)? {
                quoted.push(self.event_influence_cost(actor, card, Some(&play.id))?);
            }
        }
        let quotes_targets = reversible || variable || event.target_printed_cost_payment.is_some();
        let high = if quotes_targets && !quoted.is_empty() {
            js::max_of(quoted.iter().copied())
        } else {
            self.event_influence_cost(actor, card, None)?
        };
        let low = js::min_of(std::iter::once(high).chain(quoted.iter().copied()));
        let price = if low == high {
            number_to_string(low)
        } else {
            format!(
                "{}–{}, depending on target",
                number_to_string(low),
                number_to_string(high)
            )
        };
        let selection = match event.selection {
            Some(EventBehaviorSelection::NewlySponsored) => "Apply 4 influence per selected card.",
            Some(EventBehaviorSelection::Weapons) => "Apply the cost of each selected Weapon.",
            Some(EventBehaviorSelection::SevereDamage) => {
                "Choose influence and allocate severe damage removal."
            }
            _ => "",
        };
        let target_refs = self.event_target_refs(actor, card, &behavior.id, event, seat)?;
        let definition = self.def(card)?;
        let label = if event.variable_influence.is_some() {
            format!("Play {}. Choose influence to apply.", definition.name)
        } else if selection.is_empty() {
            format!("Play {}. Influence {price}.", definition.name)
        } else {
            format!("Play {}. Influence {price}. {selection}", definition.name)
        };
        let mut option = Map::new();
        option.insert("id".to_owned(), Value::from(format!("play:{}", card.id)));
        if !self.context.offers_only
            && let Some(quotes) = self.coordinated_fire_previews(actor, card, None, None, None)?
        {
            option.insert("coordinatedFire".to_owned(), Value::Array(quotes));
        }
        if !self.context.offers_only
            && let Some(offer) = self.ambassador_offer_previews(actor, card, None, None)?
        {
            option.insert("ambassadorOffer".to_owned(), offer);
        }
        if !self.context.offers_only
            && let Some(plan) = self.next_conflict_preview(actor, card)?
        {
            option.insert("nextConflictPlan".to_owned(), plan);
        }
        if !self.context.offers_only {
            let quotes = self.contextual_control_previews(actor, card, None)?;
            if let Some(quotes) = quotes {
                option.insert("contextualControl".to_owned(), json!(quotes));
            }
        }
        option.insert("influenceCost".to_owned(), json!(JsNumber::from(low)));
        if !self.context.offers_only
            && let Some(quotes) = self.event_recovery_choices(actor, card, event, None)?
        {
            option.insert("recoveryChoices".to_owned(), Value::Array(quotes));
        }
        if let Some(quotes) = self.reversal_previews(actor, card)? {
            option.insert("reversalChoices".to_owned(), Value::Array(quotes));
        }
        if !self.context.offers_only
            && let Some(quotes) = self.mark_development_previews(actor, card)?
        {
            option.insert("markDevelopmentChoices".to_owned(), Value::Array(quotes));
        }
        if !self.context.offers_only
            && let Some(preview) = self.board_development_preview(actor, card, None)?
        {
            option.insert("boardDevelopment".to_owned(), preview);
        }
        if !self.context.offers_only
            && let Some(quotes) = self.event_development_previews(actor, card, None)?
        {
            option.insert("developmentChoices".to_owned(), Value::Array(quotes));
        }
        if !self.context.offers_only
            && let Some(quotes) = self.shadow_strike_previews(actor, card, None)?
        {
            option.insert("shadowStrike".to_owned(), Value::Array(quotes));
        }
        if !self.context.offers_only
            && let Some(quotes) = self.discard_retrieval_previews(actor, card)?
        {
            option.insert("retrievalChoices".to_owned(), Value::Array(quotes));
        }
        if include_retrieval
            && !self.context.offers_only
            && let Some(quotes) = self.event_retrieval_previews(actor, card, None)?
        {
            option.insert("eventRetrieval".to_owned(), Value::Array(quotes));
        }
        if !self.context.offers_only
            && let Some(quotes) = self.participation_tactic_previews(actor, card, None, None, None)?
        {
            option.insert("participationTactics".to_owned(), Value::Array(quotes));
        }
        if let Some(refs) = target_refs {
            option.insert("targetRefs".to_owned(), json!(refs));
        }
        option.insert("label".to_owned(), Value::from(label));
        Ok(Some(Value::Object(option)))
    }

    /// The `targetRefs` of an event option; `None` leaves the field absent.
    fn event_target_refs(
        &self,
        actor: &str,
        card: &CardInstance,
        behavior_id: &str,
        event: &EventBehavior,
        seat: &FactionState,
    ) -> EngineResult<Option<Vec<String>>> {
        if behavior_id == "event.you-are-not-ready" {
            let spendable = self.payment_spendable(seat)?;
            let mut refs = Vec::new();
            for conflict in &self.state.conflicts {
                if !matches!(
                    conflict.status,
                    ConflictStateStatus::Initiated | ConflictStateStatus::Declared
                ) || conflict.face_down
                {
                    continue;
                }
                let Some(host) = conflict
                    .card_instance_id
                    .as_deref()
                    .filter(|id| !id.is_empty())
                    .and_then(|id| self.state.instances.get(id))
                else {
                    continue;
                };
                if self.in_play(host)
                    && !self.event_host_protected(actor, Some(&conflict.id), Some("conflict"), None)?
                    && self.event_influence_cost(actor, card, Some(&conflict.id))? <= spendable
                {
                    refs.push(conflict.id.clone());
                }
            }
            return Ok(Some(refs));
        }
        if !matches!(
            event.target,
            EventBehaviorTarget::Character | EventBehaviorTarget::ControlledCharacter
        ) {
            return Ok(None);
        }
        let written = serde_json::to_value(event)
            .map_err(|error| EngineError::Unrepresentable(format!("event behavior: {error}")))?;
        let plain = written.as_object().is_some_and(|fields| {
            fields
                .keys()
                .all(|key| matches!(key.as_str(), "target" | "influenceCost" | "ops"))
        });
        if !plain {
            return Ok(None);
        }
        let mut refs = Vec::new();
        for target in self.ordinary_event_targets(actor, card, event)? {
            if !target.face_down
                && self.event_influence_cost(actor, card, Some(&target.id))?
                    <= self.payment_spendable(seat)?
            {
                refs.push(target.id.clone());
            }
        }
        Ok(Some(refs))
    }

    /// The faction action duties, with the guards for `freePromotionLocations` and
    /// `responseCustomActions`.
    fn duty_options(&self, actor: &str, collected: &mut Collected) -> EngineResult<()> {
        for source in self.state.instances.values() {
            if let Some(cost) = self.payable_action_duty(actor, source)? {
                collected.push(
                    format!("action-duty:{}:{}", source.id, source.entry_generation),
                    format!(
                        "Apply {} influence for {}",
                        number_to_string(cost),
                        self.def(source)?.name
                    ),
                );
            }
        }
        for card in controlled(&self.state.instances, actor) {
            if card.zone != ZoneName::Support {
                continue;
            }
            for location in self.free_promotion_locations(actor, card)? {
                collected.push(format!("promote-location:{}:{}:{}:{}",card.id,card.entry_generation,location.id,location.entry_generation),
                    format!("Rotate {} to promote {} for free",self.def(location)?.name,self.def(card)?.name));
            }
            if !self.lorien_promotion_options(actor, card)?.is_empty() {
                collected.push(format!("promote-lorien:{}", card.id),
                    "Promote Lorien for free by demoting another Inner Circle character".to_owned());
            }
        }
        Ok(())
    }

    // ts: Engine.freePromotionLocations
    pub(crate) fn free_promotion_locations(&self, actor: &str, card: &CardInstance) -> EngineResult<Vec<&CardInstance>> {
        let behavior = self.behavior(card)?;
        let name = behavior.as_ref().and_then(|behavior| behavior.character.as_ref())
            .and_then(|character| character.free_promotion_by_location.as_deref());
        let Some(name) = name.filter(|name| !name.is_empty()) else { return Ok(Vec::new()); };
        guard(card.definition_id != "owner:801", "freePromotionLocations")?;
        if self.host_text_blanked(card)? || card.controller_seat != actor || card.zone != ZoneName::Support
            || card.rotated || card.neutralized || card.neutralized_at_turn == Some(self.state.turn)
            || self.action_banned(card,"promote")?
            || self.promotion_restriction(card)? && !self.promotion_permission(card)?
        {
            return Ok(Vec::new());
        }
        let available = self.payment_spendable(faction(&self.state,actor)?)?;
        let mut locations = Vec::new();
        for location in controlled(&self.state.instances,actor) {
            if !self.in_play(location) || location.rotated || location.neutralized
                || location.neutralized_at_turn == Some(self.state.turn)
            {
                continue;
            }
            let definition = self.def(location)?;
            if definition.primary_type == CardType::Location && definition.name == name
                && !self.action_banned(location,"promote")? && self.can_rotate_card_for_cost(location)?
                && available >= self.host_rotate_influence_cost(location)?
            {
                locations.push(location);
            }
        }
        Ok(locations)
    }

    // ts: Engine.responseLorienPromotionOptions
    pub(super) fn lorien_promotion_options(&self, actor: &str, card: &CardInstance)
        -> EngineResult<Vec<(&CardInstance, &CardInstance)>>
    {
        if self.response_kind(Some(card))? != Some(ResponseCardPolicy::Lorien)
            || !self.response_first_one(actor)?
            || card.controller_seat != actor
            || card.zone != ZoneName::Support
            || card.rotated
            || card.neutralized
            || card.neutralized_at_turn == Some(self.state.turn)
            || self.promotion_restriction(card)? && !self.promotion_permission(card)?
        {
            return Ok(Vec::new());
        }
        let seat = faction(&self.state, actor)?;
        let mut demotions = Vec::new();
        for other in controlled(&self.state.instances, actor) {
            if other.zone == ZoneName::InnerCircle
                && Some(other.id.as_str()) != seat.ambassador_instance_id.as_deref()
                && self.def(other)?.primary_type == CardType::Character
            {
                demotions.push(other);
            }
        }
        if demotions.is_empty() {
            return Ok(Vec::new());
        }
        let spendable = self.payment_spendable(seat)?;
        let mut options = Vec::new();
        for payer in self.legal_sponsors(seat, Some("promote"))? {
            if self.can_rotate_card_for_cost(payer)? && spendable >= self.host_rotate_influence_cost(payer)? {
                options.extend(demotions.iter().filter(|other| other.id != payer.id).map(|other| (payer, *other)));
            }
        }
        Ok(options)
    }

    // Read the installment choices independently of dispatching their costs or movement.
    pub(crate) fn delenn_entry_promotion_options(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let seat = faction(&self.state, actor)?;
        let mut out = Vec::new();
        for group in controlled(&self.state.instances, actor) {
            if !self.in_play(group) || group.face_down || group.rotated || group.neutralized
                || self.host_text_blanked(group)?
                || !self.behavior(group)?.is_some_and(|behavior| {
                    behavior.group.as_ref().is_some_and(|spec| spec.entry_promotion_rumors == Some(true))
                })
                || self.action_banned(group, "entry-promotion-rumor")?
                || !self.can_rotate_card(group, actor, super::sponsor_sources::RotationPurpose::Cost)?
                || self.payment_spendable(seat)?
                    < 1.0 + self.agenda_round_fee(actor)? + self.host_rotate_influence_cost(group)?
            {
                continue;
            }
            for target in self.hand(actor)? {
                let definition = self.def(target)?;
                if definition.primary_type == CardType::Character
                    && definition.identity_class == IdentityClass::Limited
                    && self.play_definition_allowed(&definition, Some(actor))?
                {
                    out.push(json!({
                        "id": format!("entry-promotion:rumor:{}:{}:{}:{}", group.id, group.entry_generation, target.id, target.entry_generation),
                        "label": format!("Rotate {}, apply 1 plus requirements: play {} as its enhancement",
                            self.def(group)?.name, definition.name),
                    }));
                }
            }
        }
        for source in controlled(&self.state.instances, actor) {
            if !self.in_play(source) || source.face_down || source.neutralized || self.host_text_blanked(source)?
                || !self.behavior(source)?.is_some_and(|behavior| {
                    behavior.character.as_ref().is_some_and(|effect| effect.entry_promotion_delenn == Some(true))
                })
            {
                continue;
            }
            for target in controlled(&self.state.instances, actor) {
                if !self.can_promote(seat, target, true)? {
                    continue;
                }
                for sponsor in self.legal_sponsors(seat, Some("promote"))? {
                    let cost = self.calculate_promotion_cost(
                        seat, target, Some(&sponsor.id), self.context.agenda_round_forging_pricing,
                    )?;
                    let first = (cost / 2.0).ceil();
                    if cost.is_finite() && self.payment_spendable(seat)? >= first + self.host_rotate_influence_cost(sponsor)? {
                        out.push(json!({
                            "id":format!("entry-promotion:start:{}:{}:{}:{}:{}:{}",
                                source.id,source.entry_generation,sponsor.id,sponsor.entry_generation,target.id,target.entry_generation),
                            "label":format!("Rotate {}: apply {} now, {} next turn to promote {}",
                                self.def(sponsor)?.name, number_to_string(first), number_to_string(cost-first), self.def(target)?.name),
                        }));
                    }
                }
            }
        }
        for due in self.state.entry_promotion_installments.iter().flatten() {
            let Some(target) = self.state.instances.get(&due.target_id) else { continue; };
            if due.actor == actor && due.due == self.state.turn
                && target.entry_generation == due.generation && target.controller_seat == actor
                && super::helpers::action_active(&self.state, Some(&due.card_action_id))
                && self.can_promote(seat, target, true)?
                && self.payment_development_spendable(seat, &self.final_payment_hooks(), None)?
                    >= due.remaining as f64 + self.agenda_round_fee(actor)?
            {
                out.push(json!({
                    "id":format!("entry-promotion:finish:{}",due.id),
                    "label":format!("Apply {} plus current requirements to promote {}", due.remaining,self.def(target)?.name),
                }));
            }
        }
        Ok(out)
    }

    // ts: Engine.canBuild
    pub(crate) fn can_build(&self, seat: &FactionState) -> EngineResult<bool> {
        for source in self.state.instances.values() {
            if self.in_play(source)
                && self.behaves(source, |b| {
                    b.enhancement
                        .as_ref()
                        .is_some_and(|e| e.global_build_ban.unwrap_or(false))
                })?
                && !self.host_text_blanked(source)?
            {
                return Ok(false);
            }
        }
        if seat
            .build_influence_bans
            .iter()
            .flatten()
            .any(|ban| ban.turn == self.state.turn)
        {
            return Ok(false);
        }
        let mut limit = 10.0;
        for source in self.state.instances.values() {
            if !self.in_play(source) || source.neutralized {
                continue;
            }
            let factor = self
                .behavior(source)?
                .and_then(|b| b.enhancement.as_ref().and_then(|e| e.faction_build_limit));
            if let Some(factor) = factor
                && !self.host_text_blanked(source)?
                && self
                    .faction_enhancement_targets(source)?
                    .contains(&seat.seat_id)
            {
                limit = js::min(limit, factor.0);
            }
        }
        if (seat.influence_rating as f64) >= limit {
            return Ok(false);
        }
        Ok(!self.builders(seat)?.is_empty())
    }

    /// `legalSponsors(seat, "build")` that can pay the build, under each one's action quote.
    pub(crate) fn builders(&self, seat: &FactionState) -> EngineResult<Vec<&CardInstance>> {
        let mut builders = Vec::new();
        for source in self.legal_sponsors(seat, Some("build"))? {
            let cost = 3.0 + self.host_rotate_influence_cost(source)?;
            if self.with_character_action_quote(&seat.seat_id, &source.id, NativeCharacterActionKind::Build, |quote| {
                Ok(quote.payment_spendable(faction(&quote.state, &seat.seat_id)?)? >= cost)
            })? {
                builders.push(source);
            }
        }
        Ok(builders)
    }

    fn build_options(&self, seat: &FactionState, collected: &mut Collected) -> EngineResult<()> {
        if !self.can_build(seat)? {
            return Ok(());
        }
        collected.push(
            "build".to_owned(),
            "Build influence. Apply 3, rating +1. The character rotates.".to_owned(),
        );
        for builder in self.builders(seat)? {
            let option = json!({
                "id": format!("build:{}", builder.id),
                "label": format!(
                    "Build influence with {}. Apply 3, rating +1; rotate this character.",
                    self.def(builder)?.name
                ),
            });
            self.character_action_offer(
                collected,
                builder,
                option,
                NativeCharacterActionKind::Build,
                None,
            )?;
        }
        Ok(())
    }

    // ts: Engine.collectActionOptions, the promotions of supporting characters
    fn promotion_options(
        &self,
        seat: &FactionState,
        collected: &mut Collected,
    ) -> EngineResult<()> {
        for card in controlled(&self.state.instances, &seat.seat_id) {
            if card.zone != ZoneName::Support {
                continue;
            }
            let definition = self.def(card)?;
            if (definition.primary_type != CardType::Character
                && self.response_kind(Some(card))? != Some(ResponseCardPolicy::GreyCouncil))
                || !self.can_promote(seat, card, false)?
            {
                continue;
            }
            let cost = self.promotion_cost(seat, card, None)?;
            // The label offers the optional fleet rotation when there is a candidate.
            let optional = !self.promotion_fleet_candidates(&seat.seat_id, card)?.is_empty();
            collected.push(
                format!("promote:{}", card.id),
                format!(
                    "Promote {} for {} influence{}.",
                    definition.name,
                    number_to_string(cost),
                    if optional { " with optional fleet rotation" } else { "" },
                ),
            );
        }
        Ok(())
    }

    // ts: Engine.normalDamageFloor
    pub(crate) fn normal_damage_floor(&self, card: &CardInstance) -> EngineResult<f64> {
        let mut floor = card.cyborg_damage.map_or(0.0, |damage| damage.0);
        for source in self.state.instances.values() {
            if self.in_play(source)
                && source.attached_to.as_deref() == Some(card.id.as_str())
                && !self.host_text_blanked(source)?
                && let Some(amount) = self
                    .behavior(source)?
                    .and_then(|b| b.aftermath.as_ref()?.host_normal_damage_floor)
            {
                floor = js::max(floor, amount.0);
            }
        }
        Ok(floor)
    }

    // ts: Engine.collectActionOptions, the heal option, with Engine.naturalRecoveryPreview
    fn heal_option(&self, card: &CardInstance, collected: &mut Collected) -> EngineResult<()> {
        let floor = self.normal_damage_floor(card)?;
        let normal = js::max(0.0, card.normal_damage as f64 - floor);
        let severe = card.neutralized && card.severe_damage > 0;
        let amount = if severe { 1.0 } else { normal };
        let healing = self.healing_influence_cost(card, amount)?;
        let number = |value: f64| super::helpers::safe_integer(value, "a recovery preview");
        let preview = json!({
            "sourceRef": card.id,
            "targetRef": card.id,
            "normalRemoved": if !card.neutralized || card.severe_damage == 0 {
                number(normal)?
            } else {
                0
            },
            "severeRemoved": i64::from(severe),
            "unneutralizes": card.neutralized && card.severe_damage == 0,
            "influenceCost": number(self.host_rotate_influence_cost(card)? + healing)?,
        });
        let cost = if healing == 0.0 {
            String::new()
        } else {
            format!(" ({} influence)", number(healing)?)
        };
        let option = json!({
            "id": format!("heal:{}", card.id),
            "recoveryChoices": [preview],
            "label": format!("Heal {}{cost}.", self.def(card)?.name),
        });
        self.character_action_offer(
            collected,
            card,
            option,
            NativeCharacterActionKind::Heal,
            None,
        )
    }

    // ts: Engine.healingInfluenceCost
    pub(crate) fn healing_influence_cost(&self, card: &CardInstance, amount: f64) -> EngineResult<f64> {
        let per_damage = self
            .behavior(card)?
            .and_then(|b| b.character.as_ref()?.healing_influence_per_damage)
            .map_or(0.0, |per| per.0);
        Ok(if per_damage != 0.0 && !self.host_text_blanked(card)? {
            js::max(0.0, amount) * per_damage
        } else {
            0.0
        })
    }

    // ts: Engine.canHeal
    /// Healing quoted in the character's action, with its own damage, its inner circle's or its
    /// neutralization to cure.
    pub(crate) fn can_heal(&self, card: &CardInstance) -> EngineResult<bool> {
        let turn = self.state.turn;
        if card.neutralized_at_turn == Some(turn)
            || self.character_action_rotated(card)?
            || card.cannot_heal_until_turn == Some(Some(turn))
        {
            return Ok(false);
        }
        let damaged = !card.neutralized
            && card.normal_damage > 0
            && matches!(card.zone, ZoneName::InnerCircle | ZoneName::Support);
        let in_inner = card.zone == ZoneName::InnerCircle;
        let tends_inner = !card.neutralized
            && in_inner
            && controlled(&self.state.instances, &card.controller_seat).any(|other| {
                other.zone == ZoneName::InnerCircle
                    && other.id != card.id
                    && (other.neutralized || other.normal_damage + other.severe_damage > 0)
            });
        if !damaged && !tends_inner && !card.neutralized {
            return Ok(false);
        }
        let floor = self.normal_damage_floor(card)?;
        let normal = card.normal_damage as f64;
        let amount = if card.neutralized && card.severe_damage > 0 {
            1.0
        } else {
            js::max(0.0, normal - floor)
        };
        let healing = self.healing_influence_cost(card, amount)?;
        let cost = self.host_rotate_influence_cost(card)? + healing;
        let payer = self.character_action_seat(card)?;
        let affordable = self.with_character_action_quote(payer, &card.id, NativeCharacterActionKind::Heal, |quote| {
            Ok(quote.payment_spendable(faction(&quote.state, payer)?)? >= cost)
        })?;
        if cost > 0.0 && !affordable {
            return Ok(false);
        }
        let organelle = |holder: &CardInstance, mode: &str| {
            self.state.organelle_healing.iter().flatten().any(|grant| {
                grant.id == holder.id
                    && grant.generation == holder.entry_generation
                    && grant.turn == turn
                    && serde_json::to_value(grant.mode).is_ok_and(|value| value == mode)
            })
        };
        if damaged
            && normal > floor
            && self.def(card)?.primary_type == CardType::Character
        {
            return Ok(true);
        }
        if tends_inner {
            let ambassador = faction(&self.state, &card.controller_seat)?
                .ambassador_instance_id
                .as_deref();
            if controlled(&self.state.instances, &card.controller_seat).any(|other| {
                other.zone == ZoneName::InnerCircle
                    && (ambassador == Some(other.id.as_str()) || organelle(other, "ambassador"))
                    && other.id != card.id
                    && (other.neutralized || other.normal_damage + other.severe_damage > 0)
            }) {
                return Ok(true);
            }
        }
        if !card.neutralized {
            return Ok(false);
        }
        Ok(in_inner
            || self.luxury_healing(card)?
            || organelle(card, "inner")
            || card.location_character_healing_generation == Some(card.entry_generation)
                && self.in_play(card))
    }

    // ts: Engine.collectActionOptions, the free repair and repair options
    fn repair_options(
        &self,
        actor: &str,
        card: &CardInstance,
        collected: &mut Collected,
    ) -> EngineResult<()> {
        let seat = faction(&self.state, actor)?;
        for source in self.free_repair_sources(actor, card)? {
            collected.options.push(json!({
                "id": format!("free-repair:{}:{}", card.id, source.id),
                "recoveryChoices": [self.free_repair_recovery_preview(card, source)?],
                "label": format!(
                    "Rotate {} to repair up to 2 damage for free ({}).",
                    self.def(card)?.name,
                    self.def(source)?.name
                ),
            }));
        }
        if self.can_repair(seat, card)? {
            collected.options.push(json!({
                "id": format!("repair:{}", card.id),
                "recoveryChoices": self.repair_recovery_choices(card)?,
                "label": format!("Repair {}.", self.def(card)?.name),
            }));
        }
        Ok(())
    }

    /// `canHeal`, `freeRepairSources`, `canRepair`, Alyt and leading over the character action
    /// sources.
    fn character_action_options(
        &self,
        actor: &str,
        collected: &mut Collected,
    ) -> EngineResult<()> {
        let turn = self.state.turn;
        for card in self.character_action_sources(actor, None)? {
            if !matches!(card.zone, ZoneName::InnerCircle | ZoneName::Support) {
                continue;
            }
            if self.can_heal(card)? {
                self.heal_option(card, collected)?;
            }
            self.repair_options(actor, card, collected)?;
            let definition = self.def(card)?;
            if definition.primary_type != CardType::Character
                || card.neutralized
                || card.neutralized_at_turn == Some(turn)
                || self.character_action_rotated(card)?
            {
                continue;
            }
            for option in self.lead_options(actor, card)? {
                if option_id(&option).starts_with("lead:") {
                    self.character_action_offer(
                        collected,
                        card,
                        option,
                        NativeCharacterActionKind::Lead,
                        None,
                    )?;
                } else {
                    collected.options.push(option);
                }
            }
        }
        // seat-oppose
        guard(
            self.has_initiated_conflict()
                && self.any_live_behavior(|_, behavior| {
                    behavior.enhancement.as_ref().is_some_and(|e| {
                        e.oppose_conflict_targeting_host_with_linked_military
                            .is_some()
                    })
                })?,
            "seat opposition",
        )
    }

    /// The contingency reveals and homeworld replacements, with the guards for character
    /// replacement and the open Psi bid.
    fn attachment_and_replacement_guards(
        &self,
        actor: &str,
        collected: &mut Collected,
    ) -> EngineResult<()> {
        for card in self.character_action_sources(actor, None)? {
            if self.contingency_action_legal(actor, card)?
                && let Some(host) = card
                    .attached_to
                    .as_deref()
                    .and_then(|id| self.state.instances.get(id))
            {
                collected.push(
                    format!(
                        "reveal-action:{}:{}:{}",
                        card.id, card.entry_generation, host.entry_generation
                    ),
                    format!("Reveal {}", self.def(card)?.name),
                );
            }
        }
        let hand = self.hand(actor)?;
        for replacement in &hand {
            if !self.behaves(replacement, |b| {
                b.location
                    .as_ref()
                    .is_some_and(|l| l.multiple_homeworld == Some(true))
            })? {
                continue;
            }
            for target in self.state.instances.values() {
                if self.homeworld_replacement_legal(actor, target, replacement)? {
                    collected.push(
                        format!("replace-homeworld:{}:{}", target.id, replacement.id),
                        format!(
                            "Replace {} with {} for free; transfer attached cards.",
                            self.def(target)?.name,
                            self.def(replacement)?.name
                        ),
                    );
                }
            }
        }
        self.character_replacement_options(actor, &hand, collected)?;
        collected.options.extend(self.psi_bid_options(actor)?);
        Ok(())
    }

    /// The probe `homeworldReplacementLegal`: the replacement in its owner's hand and the target
    /// in play as the owner's racial Homeworld.
    pub(crate) fn probe_homeworld_replacement(
        &mut self,
        replacement: &str,
        target: &str,
    ) -> EngineResult<bool> {
        let card = self.instance_mut(replacement)?;
        card.zone = ZoneName::Hand;
        let owner = card.owner_seat.clone();
        let race = faction(&self.state, &owner)?.race.clone();
        let card = self.instance_mut(target)?;
        card.zone = ZoneName::Support;
        card.controller_seat = owner.clone();
        card.racial_homeworld_race = Some(race);
        let card = |id: &str| {
            self.state
                .instances
                .get(id)
                .ok_or(EngineError::Invariant("a probed homeworld: a card"))
        };
        self.homeworld_replacement_legal(&owner, card(target)?, card(replacement)?)
    }

    // ts: Engine.homeworldReplacementLegal, for a Multiple Homeworld replacement from hand
    pub(crate) fn homeworld_replacement_legal(
        &self,
        actor: &str,
        target: &CardInstance,
        replacement: &CardInstance,
    ) -> EngineResult<bool> {
        if self.zone_seat(replacement) != actor
            || replacement.zone != ZoneName::Hand
            || !self.identity_allows(self.def(replacement)?.as_ref(), None)?
            || !self.in_play(target)
        {
            return Ok(false);
        }
        let definition = self.def(target)?;
        if definition.primary_type != CardType::Location
            || definition.identity_class == IdentityClass::Multiple
        {
            return Ok(false);
        }
        let own = &faction(&self.state, &target.controller_seat)?.race;
        if self.racial_homeworld_race(target)?.as_deref() != Some(own.as_str()) {
            return Ok(false);
        }
        // `homeworldEntryLegal` without the replaced card
        for card in self.state.instances.values() {
            if card.id != target.id
                && self.in_play(card)
                && self.racial_homeworld_race(card)?.as_deref() == Some(own.as_str())
            {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.collectActionOptions, ordinary paid character replacements
    fn character_replacement_options(
        &self,
        actor: &str,
        hand: &[&CardInstance],
        collected: &mut Collected,
    ) -> EngineResult<()> {
        for target in self.state.instances.values() {
            if !matches!(target.zone, ZoneName::Support | ZoneName::InnerCircle)
                || self.def(target)?.primary_type != CardType::Character
            {
                continue;
            }
            let target_behavior = self.behavior(target)?;
            let target_name = self.def(target)?.name.to_lowercase();
            for replacement in hand {
                let behavior = self.behavior(replacement)?;
                let character = behavior.as_ref().and_then(|b| b.character.as_ref());
                if target.controller_seat != actor
                    && !character.is_some_and(|c| c.replace_foreign_named == Some(true))
                {
                    continue;
                }
                let definition = self.def(replacement)?;
                if definition.primary_type != CardType::Character {
                    continue;
                }
                let name = definition.name.to_lowercase();
                let free = target.controller_seat == actor && target
                    .free_replace_with_name
                    .as_ref()
                    .is_some_and(|wanted| wanted.to_lowercase() == name);
                let named = character.is_some_and(|c| {
                    c.zathras_replacement.is_some()
                        || c.disillusioned_replacement.is_some()
                        || c.can_replace_named
                            .iter()
                            .flatten()
                            .any(|n| n.to_lowercase() == target_name)
                });
                let by_target = target_behavior
                    .as_ref()
                    .and_then(|b| b.character.as_ref())
                    .is_some_and(|c| {
                        c.replaceable_by_names
                            .iter()
                            .flatten()
                            .any(|n| n.to_lowercase() == name)
                            || c.named_successor
                                .as_ref()
                                .is_some_and(|terms| terms.name == definition.name)
                    });
                if !free && !named && !by_target {
                    continue;
                }
                if free && self.can_free_replace(target, replacement)? {
                    let id = format!("replace-free:{}:{}", target.id, replacement.id);
                    let label = format!("Replace {} with {} for free.", self.def(target)?.name, definition.name);
                    match self.menu_replacement_preview(actor, target, replacement, true)? {
                        Some(preview) => collected.options.push(json!({ "id": id, "replacement": preview, "label": label })),
                        None => collected.push(id, label),
                    }
                    continue;
                }
                if !self.can_named_replace(target, replacement)? {
                    continue;
                }
                let cost = self.replacement_influence_cost(target, replacement)?;
                let price = if js::truthy_number(cost) {
                    format!(" (apply {} influence)", number_to_string(cost))
                } else {
                    String::new()
                };
                let id = format!("replace:{}:{}", target.id, replacement.id);
                let label = format!(
                    "Replace {} with {}{price}.",
                    self.def(target)?.name,
                    definition.name
                );
                if let Some(preview) = self.menu_replacement_preview(actor, target, replacement, false)? {
                    collected
                        .options
                        .push(json!({ "id": id, "replacement": preview, "label": label }));
                } else {
                    collected.push(id, label);
                }
            }
        }
        Ok(())
    }

    // ts: Engine.collectActionOptions, the attacks outside a conflict and the assist options
    fn attack_and_assist_options(
        &self,
        actor: &str,
        collected: &mut Collected,
    ) -> EngineResult<()> {
        for attacker in self.character_action_sources(actor, None)? {
            for target in self.outside_attack_targets(attacker, actor)? {
                let option = json!({
                    "id": format!("attack:{}:{}:outside", attacker.id, target.id),
                    "label": format!(
                        "Attack {} with {} outside a conflict.",
                        self.def(target)?.name,
                        self.def(attacker)?.name
                    ),
                });
                self.character_action_offer(
                    collected,
                    attacker,
                    option,
                    NativeCharacterActionKind::Attack,
                    None,
                )?;
            }
            for target in self.outside_targets_of(attacker, actor, Some(false))? {
                let cost = self
                    .special_attack_spec(attacker, false)?
                    .and_then(|spec| spec.cost)
                    .map_or(0.0, |cost| cost.0);
                let option = json!({
                    "id": format!("attack:{}:{}:special", attacker.id, target.id),
                    "label": format!(
                        "Special attack {} with {} (apply {cost} influence).",
                        self.def(target)?.name,
                        self.def(attacker)?.name
                    ),
                });
                self.character_action_offer(
                    collected,
                    attacker,
                    option,
                    NativeCharacterActionKind::Attack,
                    None,
                )?;
            }
            let inherent = !self.host_text_blanked(attacker)?
                && self.behaves(attacker, |b| {
                    b.character
                        .as_ref()
                        .is_some_and(|c| c.special_attack.is_some())
                })?;
            if !inherent {
                continue;
            }
            for target in self.outside_targets_of(attacker, actor, Some(true))? {
                let option = json!({
                    "id": format!("attack:{}:{}:granted", attacker.id, target.id),
                    "label": format!(
                        "Granted special attack {} with {} (discard after attack).",
                        self.def(target)?.name,
                        self.def(attacker)?.name
                    ),
                });
                self.character_action_offer(
                    collected,
                    attacker,
                    option,
                    NativeCharacterActionKind::Attack,
                    None,
                )?;
            }
        }
        for assistant in self.state.instances.values() {
            for ambassador in self.assistable_targets(actor, assistant)? {
                for option in
                    self.assist_options(actor, assistant, ambassador, &collected.options)?
                {
                    self.character_action_offer(
                        collected,
                        assistant,
                        option,
                        NativeCharacterActionKind::Effect,
                        None,
                    )?;
                }
            }
        }
        Ok(())
    }

    /// The `Mercenary` bids.
    fn mercenary_bid_options(
        &self,
        seat: &FactionState,
        collected: &mut Collected,
    ) -> EngineResult<()> {
        for card in self.state.instances.values() {
            if !self.in_play(card) {
                continue;
            }
            let mercenary = self.effective_bold_traits(card)?.iter().any(|t| {
                t.strip_suffix('.')
                    .unwrap_or(t)
                    .eq_ignore_ascii_case("mercenary")
            });
            if mercenary && self.payment_spendable(seat)? >= 1.0 {
                collected.push(
                    format!("bid:{}", card.id),
                    format!("Bid 1 influence on {}.", self.def(card)?.name),
                );
            }
        }
        Ok(())
    }

    /// Managed Growth and the face-down agenda reveal.
    fn agenda_options(
        &self,
        actor: &str,
        seat: &FactionState,
        collected: &mut Collected,
    ) -> EngineResult<()> {
        let Some(agenda) =
            controlled(&self.state.instances, actor).find(|card| card.zone == ZoneName::Agenda)
        else {
            return Ok(());
        };
        if self.can_cycle_hand(actor, agenda)? {
            self.character_action_offer(
                collected,
                agenda,
                json!({
                    "id": format!("activate:{}", agenda.id),
                    "label": "Rotate Managed Growth: put a hand card on the bottom of your deck, then draw.",
                }),
                NativeCharacterActionKind::Effect,
                None,
            )?;
        }
        if agenda.face_down {
            // agendaRoundRevealAffordable
            guard(agenda.plague_return.is_some(), "recurringFreeReveal")?;
            guard(
                self.state.card_play_window.is_some(),
                "roundNegationRemaining",
            )?;
            if self.payment_spendable(seat)? >= self.agenda_round_fee(&agenda.controller_seat)? {
                collected.push(
                    format!("reveal-agenda:{}", agenda.id),
                    "Reveal your agenda.".to_owned(),
                );
            }
        }
        Ok(())
    }

    /// Control bids and Consultants, the Crusade draw and council calls.
    fn control_bid_guards(&self, actor: &str, collected: &mut Collected) -> EngineResult<()> {
        // ts: Engine.actionOptions, the open control bids
        let seat = faction(&self.state, actor)?;
        let turn = self.state.turn as f64;
        for card in self.state.instances.values() {
            if !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle) || card.neutralized {
                continue;
            }
            let used = self.state.control_bid_used_turn.get(&card.id).map_or(-1.0, |turn| turn.0) == turn;
            let behavior = self.behavior(card)?;
            if let Some(bid) = behavior.as_ref().and_then(|b| b.fleet.as_ref()?.open_control_bid.as_ref())
                && !used
                && self.payment_spendable(seat)? >= bid.cost.0
            {
                collected.push(
                    format!("control-bid:{}", card.id),
                    format!("Pay {} to take control of {}.", number_to_string(bid.cost.0), self.def(card)?.name),
                );
            }
            if let Some(bid) = behavior.as_ref().and_then(|b| b.character.as_ref()?.open_control_bid.as_ref())
                && card.controller_seat != actor
                && !used
            {
                if let Some(cost) = bid.influence_cost
                    && self.payment_spendable(seat)? >= cost.0
                {
                    collected.push(
                        format!("char-control-bid:{}:pay", card.id),
                        format!("Pay {} to control {} until end of turn.", number_to_string(cost.0), self.def(card)?.name),
                    );
                }
                if bid.discard_copy_from_hand == Some(true) {
                    let name = self.def(card)?.name.clone();
                    let mut copy = None;
                    for entry in self.hand(actor)? {
                        if self.def(entry)?.name == name {
                            copy = Some(entry);
                            break;
                        }
                    }
                    if let Some(copy) = copy {
                        collected.push(
                            format!("char-control-bid:{}:discard:{}", card.id, copy.id),
                            format!("Discard {} to control {name} until end of turn.", self.def(copy)?.name),
                        );
                    }
                }
            }
            if let Some(bid) = behavior.as_ref().and_then(|b| b.enhancement.as_ref()?.open_control_by_purge_mark.as_ref())
                && let Some(host) = card
                    .attached_to
                    .as_deref()
                    .filter(|host| !host.is_empty())
                    .and_then(|host| self.state.instances.get(host))
                && host.controller_seat != actor
                && self.faction_mark_total(seat, bid.mark)? as f64 >= bid.amount.0
            {
                collected.push(
                    format!("purge-control:{}", card.id),
                    format!(
                        "Purge {} {} mark(s) to control {} until end of turn.",
                        number_to_string(bid.amount.0),
                        super::replacement::mark_key(bid.mark),
                        self.def(host)?.name
                    ),
                );
            }
        }
        for (id, label) in self.consultants_options(actor)? {
            collected.push(id, label);
        }
        if let Some(host) = self
            .state
            .crusade_host_id
            .get(actor)
            .and_then(|id| id.as_deref())
            .and_then(|id| self.state.instances.get(id))
            && self.crusade_protected(host)?
            && !host.rotated
            && !host.neutralized
            && self
                .state
                .crusade_order
                .get(actor)
                .is_some_and(|order| !order.is_empty())
        {
            collected.push(
                format!("crusade-draw:{}:{}", host.id, host.entry_generation),
                "Rotate A Crusade to draw from the Crusade pile.".to_owned(),
            );
        }
        for card in self.state.instances.values().filter(|card| self.in_play(card)) {
            let rule = self.behavior(card)?.and_then(|behavior| {
                behavior.enhancement.as_ref().and_then(|rule| rule.council_action)
            });
            match rule {
                Some(crate::model::EnhancementBehaviorCouncilAction::Recognition) => {
                    if self.recognition_legal(actor, card, None)? {
                        collected.push(format!("council-call:{}",card.id),
                            format!("Call a Babylon 5 vote ({})",self.def(card)?.name));
                    }
                }
                Some(crate::model::EnhancementBehaviorCouncilAction::NewEra) => {
                    if self.new_era_payer(actor,card)?.is_some() {
                        collected.push(format!("council-call:{}",card.id),
                            format!("Call a Babylon 5 vote ({})",self.def(card)?.name));
                    }
                }
                Some(crate::model::EnhancementBehaviorCouncilAction::PointOfNoReturn)
                    if self.point_of_no_return_payer(actor, card)?.is_some() => {
                        collected.push(format!("council-call:{}", card.id),
                            format!("Call a Babylon 5 vote ({})", self.def(card)?.name));
                    }
                Some(crate::model::EnhancementBehaviorCouncilAction::PointOfNoReturn) | None => {}
            }
        }
        Ok(())
    }

    // ts: Engine.recoveryReleaseOptions
    pub(crate) fn recovery_release_options(&self, actor: &str) -> EngineResult<Vec<Value>> {
        use crate::model::AftermathBehaviorRecoveryConstraint::{Fame, Incantation};

        let mut options = Vec::new();
        if self.state.phase != PhaseName::Action {
            return Ok(options);
        }
        for source in self.state.instances.values() {
            let Some(host) = source.attached_to.as_deref()
                .and_then(|id| self.state.instances.get(id))
            else {
                continue;
            };
            if !self.in_play(source) || !self.in_play(host) || host.controller_seat != actor
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let kind = self.behavior(source)?.and_then(|b| {
                b.aftermath.as_ref().and_then(|aftermath| aftermath.recovery_constraint)
            });
            if kind == Some(Incantation) {
                let Some(printed_cost) = self.def(host)?.printed_cost else {
                    continue;
                };
                let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
                let definition = self.def(source)?;
                let name = &definition.name;
                let cost = printed_cost as f64;
                for (method, price) in [("return", (cost / 2.0).ceil()), ("discard", cost + 3.0)] {
                    if spendable >= price {
                        let price = number_to_string(price);
                        options.push(json!({
                            "id": format!("release-recovery:{}:{}:{}:{}:{price}:{method}",
                                source.id, source.entry_generation, host.id, host.entry_generation),
                            "label": format!("Apply {price}: {method} {name}"),
                        }));
                    }
                }
            } else if kind == Some(Fame) {
                use crate::model::MarkName::Destiny;
                use super::sponsor_sources::AftermathFlag::HostCannotAct;

                if host.neutralized || host.neutralized_at_turn == Some(self.state.turn)
                    || self.host_has_aftermath_flag(host, HostCannotAct)?
                    || self.purge_mark_blocked(Destiny)?
                {
                    continue;
                }
                let marks = self.mark_total(host, Destiny)?;
                if marks <= 0.0 {
                    continue;
                }
                self.fate_awaits_guard()?;
                let price = (marks / 2.0).ceil();
                if self.simple_purgeable_total(host, Destiny)? >= price {
                    let price = number_to_string(price);
                    let definition = self.def(source)?;
                    let name = &definition.name;
                    options.push(json!({
                        "id": format!("release-recovery:{}:{}:{}:{}:{price}:purge",
                            source.id, source.entry_generation, host.id, host.entry_generation),
                        "label": format!("Purge {price} Destiny to discard {name}"),
                    }));
                }
            }
        }
        Ok(options)
    }

    // ts: Engine.promptAction, past the pass check: the action prompt itself
    pub(crate) fn offer_action(&mut self, seat_id: &str) -> EngineResult<()> {
        guard(
            self.state.status != Status::Playing,
            "promptAction: not playing",
        )?;
        let mut options = self.action_options(seat_id)?;
        options.extend(self.recovery_release_options(seat_id)?);
        let partial = json!({
            "chooserSeat": seat_id,
            "kind": "action",
            "optional": false,
            "visibility": "public",
            "prompt": "Take an action or pass.",
            "publicPrompt": format!("{} is acting.", self.name(seat_id)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("action"));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }
}
