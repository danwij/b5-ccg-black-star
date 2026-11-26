//! `Engine.actionOptions` and the options it collects (gameplay spine, milestone 1).
//!
//! The options a starting board offers are translated: pass, sponsorship, event plays,
//! contingency placement, building influence, agenda reveal and mercenary bids. Every other option
//! family is a sound guard (see `declarations.rs`): it adds nothing only when a necessary condition
//! of the TypeScript predicate fails on the state, and returns `Unsupported` otherwise. The
//! TypeScript predicates are pure, so the order in which the guards test them cannot change an
//! answer. The command-scoped instance maps `nativeCharacterOffers` and `nativeNonCharacterOffers`
//! are read only by gameplay commands, which are not translated yet.

use super::{
    Engine, NativeOffer,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction},
    sponsor_costs::Price,
};
use crate::model::{
    ActivatedBehavior, Behavior, CardInstance, CardType, CommitmentRole,
    ConflictBehaviorLateConflictKind,
    ConflictEntryPoliciesKind, ConflictStateOrigin,
    ConflictStateStatus, ContinuityCardPolicy, EnhancementBehaviorAttachmentPolicy, EventBehavior,
    EventBehaviorSelection, EventBehaviorTarget, FactionState, JsNumber, NativeCharacterActionKind,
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
fn character_activated_choices(behavior: &Behavior) -> Vec<&ActivatedBehavior> {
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
fn activation_choices(behavior: &Behavior) -> Vec<&ActivatedBehavior> {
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
struct Collected {
    options: Vec<Value>,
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

    fn behaves(&self, card: &CardInstance, test: impl Fn(&Behavior) -> bool) -> EngineResult<bool> {
        Ok(self.behavior(card)?.is_some_and(|behavior| test(&behavior)))
    }

    fn has_initiated_conflict(&self) -> bool {
        self.state
            .conflicts
            .iter()
            .any(|conflict| conflict.status == ConflictStateStatus::Initiated)
    }

    /// The participation offers of each initiated conflict. `attackTargets` is a guard: an attack
    /// needs another participant that is not a leader.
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
            let attacker_ready = self.character_action_sources(actor, None)?.iter().any(|card| {
                matches!(card.zone, ZoneName::InnerCircle | ZoneName::Support)
                    && !card.neutralized
                    && card.neutralized_at_turn != Some(self.state.turn)
            });
            let target_present = conflict.commitments.iter().any(|entry| {
                entry.role != CommitmentRole::Leader
                    && self.state.instances.get(&entry.instance_id).is_some_and(|target| {
                        matches!(target.zone, ZoneName::Support | ZoneName::InnerCircle)
                            && !target.neutralized
                            && (target.controller_seat != actor
                                || target.uncontrolled_global == Some(true))
                    })
            });
            guard(attacker_ready && target_present, "attackTargets")?;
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
    fn action_option_banned(&self, option: &str) -> EngineResult<bool> {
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

    /// `withCharacterActionQuote` sets the payment context of a character action, which changes
    /// what `paymentSpendable` answers only through character chips, final-payment cards or a
    /// recorded character payment. Without those, quoting is the plain evaluation.
    pub(crate) fn character_quote_guard(&self) -> EngineResult<()> {
        guard(
            self.state
                .character_payments
                .as_ref()
                .is_some_and(|rows| !rows.is_empty()),
            "withCharacterActionQuote: a character payment",
        )?;
        for card in self.state.instances.values() {
            guard(
                self.in_play(card) && self.payment_hook_kind(card)?.is_some(),
                "withCharacterActionQuote: a final payment card",
            )?;
        }
        Ok(())
    }

    // ts: Engine.characterActionOffer
    fn character_action_offer(
        &self,
        collected: &mut Collected,
        card: &CardInstance,
        option: Value,
        kind: NativeCharacterActionKind,
        conflict_id: Option<&str>,
    ) -> EngineResult<()> {
        let character = match card.converted_card_type {
            Some(_) => false,
            None => self.def(card)?.primary_type == CardType::Character,
        };
        if character {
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

    // ts: Engine.actionOptions
    pub(crate) fn action_options(&mut self, actor: &str) -> EngineResult<Vec<Value>> {
        guard(
            self.context.native_character_selection.is_some(),
            "actionOptions: a native character selection",
        )?;
        let collected = self.action_options_uncached(actor)?;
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

    /// The end of `actionOptions`: replace this seat's performer records. The selection branch
    /// needs a native character selection, which `actionOptions` refuses.
    fn record_offers(&mut self, actor: &str, collected: &Collected) -> EngineResult<()> {
        let prefix = format!("{actor}|");
        self.offers.offers.retain(|key, _| !key.starts_with(&prefix));
        self.offers
            .non_character_offers
            .retain(|key| !key.starts_with(&prefix));
        let mut captured = std::collections::BTreeSet::new();
        for performer in &collected.performers {
            let card = self
                .state
                .instances
                .get(&performer.id)
                .ok_or(EngineError::Invariant("actionOptions: a performer"))?;
            captured.insert(performer.option.as_str());
            self.offers.offers.insert(
                format!("{actor}|{}", performer.option),
                NativeOffer {
                    actor: actor.to_owned(),
                    id: performer.id.clone(),
                    generation: card.entry_generation,
                    kind: performer.kind,
                    conflict_id: performer.conflict_id.clone(),
                    payment_key: None,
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
    fn action_options_uncached(&self, actor: &str) -> EngineResult<Collected> {
        let mut collected = self.collect_action_options(actor)?;
        self.action_opportunity_options_guard(actor, &collected.options)?;
        for (option, source) in &collected.event_sources {
            if collected.options.iter().any(|o| option_id(o) == option) {
                let source = self
                    .state
                    .instances
                    .get(source)
                    .ok_or(EngineError::Invariant("actionOptions: an event source"))?;
                self.event_opportunity_preview_guard(source)?;
            }
        }
        collected.event_sources.clear();
        Ok(collected)
    }

    // ts: Engine.actionOpportunityOptions
    /// The options are unchanged unless a Krantz duty restricts them or a lead or activation
    /// option can carry an opportunity preview.
    fn action_opportunity_options_guard(&self, actor: &str, options: &[Value]) -> EngineResult<()> {
        // krantzDuties
        guard(
            self.state.phase == PhaseName::Action
                && self.state.substep != "mercenary"
                && self.action_chance_ordinal(actor) == 0
                && self.any_live_behavior(|card, behavior| {
                    card.controller_seat == actor
                        && behavior
                            .character
                            .as_ref()
                            .and_then(|c| c.condition_character.as_ref())
                            .is_some_and(|kind| {
                                super::sponsor_costs::js_name(kind).as_deref() == Some("krantz")
                            })
                })?,
            "krantzDuties",
        )?;
        if !self.public_development_quote_safe() {
            return Ok(());
        }
        guard(
            options.iter().any(|option| {
                let id = option_id(option);
                id.starts_with("lead:") || id.starts_with("activate:")
            }),
            "actionOpportunityPreview",
        )
    }

    // ts: Engine.collectActionOptions, without the mercenary action
    fn collect_action_options(&self, actor: &str) -> EngineResult<Collected> {
        let seat = faction(&self.state, actor)?;
        let mut collected = Collected::default();
        // agendaVictoryWarCrimesDue
        let war_crimes = if self.bogged_down(actor) || self.state.phase != PhaseName::Action {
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
        };
        if let Some(conflict) = war_crimes {
            collected.push(
                format!("war-crimes-vote:{}", conflict.id),
                "Call the War Crimes Trial Babylon 5 vote (next action)".to_owned(),
            );
            return Ok(collected);
        }
        self.pass_duties_guard(actor)?;
        collected.push("pass".to_owned(), "Pass".to_owned());
        self.batch_and_foreign_actions_guard(actor)?;
        // messiahRemoval
        guard(
            !self.bogged_down(actor)
                && self.any_live_behavior(|card, behavior| {
                    !card.face_down && self.is_foreign_action(behavior, "messiah")
                })?,
            "messiahRemoval",
        )?;
        if self.bogged_down(actor) {
            return self.filtered_options(collected, &[]);
        }
        self.entry_and_special_actions_guard(actor)?;
        self.board_action_guards(actor)?;
        self.zone_action_guards(actor)?;
        self.character_recovery_plans_guard(actor)?;
        self.hand_options(actor, seat, &mut collected)?;
        self.promotion_options_guard(actor)?;
        self.build_options(seat, &mut collected)?;
        self.promotion_options(seat, &mut collected)?;
        self.character_action_options(actor, &mut collected)?;
        self.attachment_and_replacement_guards(actor)?;
        self.attack_and_assist_guards(actor)?;
        self.initiated_conflict_options(actor, &mut collected)?;
        self.mercenary_bid_options(seat, &mut collected)?;
        self.agenda_options(actor, seat, &mut collected)?;
        self.activation_guards(actor)?;
        self.control_bid_guards(actor)?;
        let feint: Vec<String> = Vec::new();
        guard(
            self.feint_duty_exists(actor)
                && self.state.phase == PhaseName::Action
                && self.state.substep != "mercenary",
            "feintSheridans",
        )?;
        self.filtered_options(collected, &feint)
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

    /// `hasTensionOppositionDuty` and `hasMarkedFleetDuty` hide Pass.
    fn pass_duties_guard(&self, actor: &str) -> EngineResult<()> {
        guard(
            !self.state.conflicts.is_empty()
                && self.any_live_behavior(|card, behavior| {
                    card.controller_seat == actor
                        && (behavior
                            .character
                            .as_ref()
                            .is_some_and(|c| c.must_oppose_tension_raising_conflict.is_some())
                            || behavior
                                .fleet
                                .as_ref()
                                .is_some_and(|f| f.marked_support_priority.is_some()))
                })?,
            "hasTensionOppositionDuty",
        )
    }

    fn is_foreign_action(&self, behavior: &Behavior, kind: &str) -> bool {
        let character = behavior
            .character
            .as_ref()
            .and_then(|c| c.foreign_action.as_ref())
            .and_then(super::sponsor_costs::js_name);
        let enhancement = behavior
            .enhancement
            .as_ref()
            .and_then(|e| e.foreign_action.as_ref())
            .and_then(super::sponsor_costs::js_name);
        character.as_deref() == Some(kind) || enhancement.as_deref() == Some(kind)
    }

    /// `drakhBatchActions`, `foreignFleetActions`, `copyEntryNetActions`, `copyEntryShadowActions`
    /// and `foreignCharacterActions`.
    fn batch_and_foreign_actions_guard(&self, actor: &str) -> EngineResult<()> {
        // drakhBatchActions: its sources, its pawns, and the two first-action conflicts.
        guard(
            self.any_live_behavior(|card, behavior| {
                card.controller_seat == actor
                    && (behavior
                        .group
                        .as_ref()
                        .is_some_and(|g| g.drakh_entire.is_some())
                        || behavior
                            .agenda
                            .as_ref()
                            .is_some_and(|a| a.secret_masters.is_some()))
            })?,
            "drakhBatchActions",
        )?;
        // pawnRotationLegal needs a live pawn permission.
        guard(
            self.state
                .pawn_permissions
                .iter()
                .flatten()
                .any(|grant| grant.actor == actor && !grant.canceled.unwrap_or(false)),
            "drakhBatchActions: a pawn",
        )?;
        if self.action_chance_ordinal(actor) == 0 {
            self.first_action_conflict_guard(actor)?;
        }
        // foreignFleetActions
        for fleet in self.state.instances.values() {
            if self.in_play(fleet) && fleet.controller_seat != actor {
                guard(
                    self.def(fleet)?.primary_type == CardType::Fleet,
                    "foreignFleetActions",
                )?;
            }
        }
        // copyEntryNetActions
        guard(
            self.any_live_behavior(|_, behavior| behavior.copy_entry_kind.is_some())?,
            "copyEntryNetActions",
        )?;
        // copyEntryShadowActions share the shadow copy-entry sources tested above.
        // foreignCharacterActions
        if self.state.foreign_character_action.is_none() && !self.bogged_down(actor) {
            guard(
                self.any_live_behavior(|card, behavior| {
                    !card.face_down
                        && (self.is_foreign_action(behavior, "draal")
                            || self.is_foreign_action(behavior, "racial")
                            || self.is_foreign_action(behavior, "sworn"))
                })?,
                "foreignCharacterActions",
            )?;
        }
        Ok(())
    }

    /// The families from Fast Transport to the Leaders' World options.
    fn entry_and_special_actions_guard(&self, actor: &str) -> EngineResult<()> {
        let turn = self.state.turn;
        for card in self.character_action_sources(actor, None)? {
            guard(card.fast_transport.is_some(), "fastTransportGrant")?;
        }
        // unstuckReplacementActions
        guard(
            self.state.instances.values().any(|card| {
                card.controller_seat == actor && super::blanking::unstuck_placeholder(Some(card))
            }),
            "unstuckReplacementActions",
        )?;
        // valariusSponsorshipActions
        guard(
            self.any_live_behavior(|card, behavior| {
                card.controller_seat == actor
                    && behavior
                        .enhancement
                        .as_ref()
                        .is_some_and(|e| e.valarius.is_some())
            })?,
            "valariusSponsorshipActions",
        )?;
        // entryPromotionActions
        guard(
            self.any_live_behavior(|card, behavior| {
                card.controller_seat == actor
                    && (behavior
                        .group
                        .as_ref()
                        .is_some_and(|g| g.entry_promotion_rumors.is_some())
                        || behavior
                            .character
                            .as_ref()
                            .is_some_and(|c| c.entry_promotion_delenn.is_some()))
            })?,
            "entryPromotionActions",
        )?;
        guard(
            self.state
                .entry_promotion_installments
                .iter()
                .flatten()
                .any(|due| due.actor == actor && due.due == turn),
            "entryPromotionActions: an installment",
        )?;
        // loyaltyBidOptions
        guard(
            self.state
                .loyalty_contests
                .iter()
                .flatten()
                .any(|contest| !contest.settled.unwrap_or(false) && contest.due_turn == turn),
            "loyaltyBidOptions",
        )?;
        // weaknessActions
        guard(
            self.any_live_behavior(|_, behavior| {
                behavior
                    .enhancement
                    .as_ref()
                    .and_then(|e| e.conflict_control.as_ref())
                    .and_then(super::sponsor_costs::js_name)
                    .as_deref()
                    == Some("weakness")
            })?,
            "weaknessActions",
        )?;
        self.late_conflict_machine_guard()?;
        self.leaders_world_options_guard(actor)
    }

    /// The two first-action conflicts of `drakhBatchActions`: Defuse the Situation needs an
    /// opposing Military conflict, and Taking Credit an initiated conflict and no card conflict
    /// of the seat's own this turn.
    fn first_action_conflict_guard(&self, actor: &str) -> EngineResult<()> {
        if !self.has_initiated_conflict() {
            return Ok(());
        }
        let defusable = self.state.conflicts.iter().any(|conflict| {
            conflict.status == ConflictStateStatus::Initiated
                && conflict.r#type == "military"
                && !conflict.multi_side
                && conflict.initiator_seat != actor
        });
        let turn = self.state.turn;
        let declared = self.state.conflicts.iter().any(|conflict| {
            conflict.initiator_seat == actor
                && conflict.origin == ConflictStateOrigin::Card
                && conflict.additional_declaration != Some(true)
                && conflict.declared_turn == Some(turn)
        });
        for card in self.hand(actor)? {
            guard(
                defusable && self.continuity_kind(card)? == Some(ContinuityCardPolicy::Defuse)
                    || !declared
                        && self.behaves(card, |b| {
                            b.conflict
                                .as_ref()
                                .is_some_and(|c| c.target_conflict_income.is_some())
                        })?,
                "drakhBatchActions: a first-action conflict",
            )?;
        }
        Ok(())
    }

    /// `lateConflictMachineActions`: only an initiated, unsacrificed Great Machine Diplomacy
    /// conflict offers a sacrifice.
    fn late_conflict_machine_guard(&self) -> EngineResult<()> {
        for conflict in &self.state.conflicts {
            if conflict.r#type != "diplomacy"
                || conflict.status != ConflictStateStatus::Initiated
                || conflict.declaration_blanked_at_reveal == Some(true)
                || conflict.late_conflict_machine_sacrifice_done == Some(true)
            {
                continue;
            }
            let Some(source) = conflict
                .card_instance_id
                .as_ref()
                .and_then(|id| self.state.instances.get(id))
            else {
                continue;
            };
            let definition = self.def(source)?;
            let machine = self
                .definition_behavior(&definition)?
                .and_then(|b| b.conflict.as_ref()?.late_conflict_kind)
                == Some(ConflictBehaviorLateConflictKind::Machine);
            guard(machine, "lateConflictMachineActions")?;
        }
        Ok(())
    }

    /// Leading needs one of the seat's supporting fleets, or another seat's under an officer
    /// exchange; Alyt needs an Alyt enhancement on the character and any fleet.
    fn leading_guard(&self, actor: &str, character: &CardInstance) -> EngineResult<()> {
        let exchange = self
            .state
            .relations
            .iter()
            .any(|relation| relation.kind == "officer-exchange");
        let mut alyt = false;
        for source in self.state.instances.values() {
            alyt |= source.attached_to.as_deref() == Some(character.id.as_str())
                && self.behaves(source, |b| {
                    b.enhancement.as_ref().is_some_and(|e| e.alyt == Some(true))
                })?;
        }
        for fleet in self.state.instances.values() {
            if !self.in_play(fleet) || fleet.neutralized {
                continue;
            }
            let own = fleet.controller_seat == actor && fleet.zone == ZoneName::Support;
            if !(own || exchange || alyt) {
                continue;
            }
            let fleet_type = self.def(fleet)?.primary_type == CardType::Fleet
                || self.continuity_kind(fleet)? == Some(ContinuityCardPolicy::Syria);
            guard(fleet_type, "fleetLeaderAllowed")?;
        }
        Ok(())
    }

    /// `freeRepairSources` and `canRepair`: repairs need a damaged, unrotated, standing fleet or
    /// location; a free repair also needs a Drakh fleet and a ready repairer.
    fn repair_guard(&self, card: &CardInstance) -> EngineResult<()> {
        if card.normal_damage <= 0 || card.neutralized || card.rotated {
            return Ok(());
        }
        let primary = self.def(card)?.primary_type;
        guard(
            matches!(primary, CardType::Fleet | CardType::Location),
            "canRepair",
        )
    }

    // ts: Engine.leadersWorldOptions
    fn leaders_world_options_guard(&self, actor: &str) -> EngineResult<()> {
        if self.state.phase != PhaseName::Action {
            return Ok(());
        }
        guard(
            self.any_live_behavior(|_, behavior| {
                behavior
                    .group
                    .as_ref()
                    .is_some_and(|g| g.leaders_world_hive.is_some())
                    || behavior.character.as_ref().is_some_and(|c| {
                        matches!(
                            c.leaders_world_character
                                .as_ref()
                                .and_then(super::sponsor_costs::js_name)
                                .as_deref(),
                            Some("theo" | "kosh")
                        )
                    })
            })?,
            "leadersWorldOptions",
        )?;
        // leadersWorldBurnSponsorLegal and leadersWorldBurnSources need the Burn agenda.
        let burn = self.any_behavior(|card, behavior| {
            card.zone == ZoneName::Agenda
                && card.controller_seat == actor
                && behavior
                    .agenda
                    .as_ref()
                    .is_some_and(|a| a.leaders_world_burn.is_some())
        })?;
        guard(burn, "leadersWorldOptions: Let the Galaxy Burn")
    }

    /// The families from `ongoingCounterActions` to `canReturnHostEnhancement`.
    fn board_action_guards(&self, actor: &str) -> EngineResult<()> {
        let turn = self.state.turn;
        // ongoingCounterActions
        guard(
            self.state
                .ongoing_duties
                .iter()
                .flatten()
                .any(|duty| duty.turn == turn && duty.actor != actor),
            "ongoingCounterActions",
        )?;
        // martialLawActions, shadowwatchActions and the reactionActions continuity sources
        guard(
            self.any_continuity_source(&[
                ContinuityCardPolicy::Martial,
                ContinuityCardPolicy::Shadowwatch,
                ContinuityCardPolicy::Surprising,
                ContinuityCardPolicy::MasterPlan,
                ContinuityCardPolicy::Misdirection,
                ContinuityCardPolicy::Mindwalkers,
            ])?,
            "continuity actions",
        )?;
        // reactionActions: Unity in the discard pile
        for card in self.state.instances.values() {
            if card.zone == ZoneName::Discard && card.owner_seat == actor {
                guard(
                    self.continuity_kind(card)? == Some(ContinuityCardPolicy::Unity),
                    "reactionActions: Unity",
                )?;
            }
        }
        // sanctityActions
        guard(
            self.state.condition_rules.iter().flatten().any(|rule| {
                super::sponsor_costs::js_name(&rule.kind).as_deref() == Some("sanctity")
                    && rule.turn == turn
            }),
            "sanctityActions",
        )?;
        // recoveryActions
        for source in self.character_action_sources(actor, None)? {
            guard(
                self.behaves(source, |b| {
                    b.character
                        .as_ref()
                        .is_some_and(|c| c.recovery_service.is_some())
                        || b.enhancement
                            .as_ref()
                            .is_some_and(|e| e.recovery_service.is_some())
                        || b.aftermath
                            .as_ref()
                            .is_some_and(|a| a.recovery_service.is_some())
                        || b.agenda
                            .as_ref()
                            .is_some_and(|a| a.faction_service.is_some())
                        || b.group
                            .as_ref()
                            .is_some_and(|g| g.recovery_service.is_some())
                })?,
                "recoveryActions",
            )?;
        }
        // oblivionActions
        guard(
            self.any_behavior(|card, behavior| {
                card.zone == ZoneName::Discard
                    && card
                        .recovery_data
                        .as_ref()
                        .is_some_and(|data| data.turn == Some(turn))
                    && behavior
                        .event
                        .as_ref()
                        .and_then(|e| e.recovery_service.as_ref())
                        .and_then(super::sponsor_costs::js_name)
                        .as_deref()
                        == Some("oblivion")
            })?,
            "oblivionActions",
        )?;
        // attachmentActionOptions
        guard(
            self.any_live_behavior(|_, behavior| {
                behavior.enhancement.as_ref().is_some_and(|e| {
                    matches!(
                        e.attachment_policy,
                        Some(
                            EnhancementBehaviorAttachmentPolicy::Knowledge
                                | EnhancementBehaviorAttachmentPolicy::Quarantine
                                | EnhancementBehaviorAttachmentPolicy::Seasons
                        )
                    )
                })
            })?,
            "attachmentActionOptions",
        )
    }

    /// The sortie, command, anti-Psi and per-source toggles.
    fn zone_action_guards(&self, actor: &str) -> EngineResult<()> {
        guard(
            !self
                .entry_policies(ConflictEntryPoliciesKind::Sortie)
                .is_empty(),
            "sortieLegal",
        )?;
        let turn = self.state.turn;
        // racialCommandOptions and antiPsiOptions come from this turn's event plays.
        if self.state.phase == PhaseName::Action && self.state.substep != "mercenary" {
            for play in &self.state.event_plays {
                if play.turn != Some(turn) || play.reversed {
                    continue;
                }
                let source = play
                    .source_instance_id
                    .as_deref()
                    .and_then(|id| self.state.instances.get(id));
                if let Some(source) = source {
                    guard(
                        self.behaves(source, |b| {
                            b.event.as_ref().is_some_and(|e| {
                                e.racial_command.is_some() || e.anti_psi_training.is_some()
                            })
                        })?,
                        "racialCommandOptions",
                    )?;
                }
            }
        }
        // canUseVulnerable, canUseGlobalDraw, canBankSourceChaos, canTransferToBabylon,
        // lowerTensionSupportOptions and canReturnHostEnhancement
        guard(
            self.any_live_behavior(|card, behavior| {
                behavior
                    .aftermath
                    .as_ref()
                    .is_some_and(|a| a.vulnerable_ambassador.is_some())
                    || behavior
                        .enhancement
                        .as_ref()
                        .is_some_and(|e| e.global_paid_draw_action.is_some())
                    || (card.chaos > 0
                        && behavior
                            .character
                            .as_ref()
                            .is_some_and(|c| c.own_chaos_enhancement_discount.is_some()))
                    || (card.zone == ZoneName::Agenda
                        && card.controller_seat == actor
                        && behavior
                            .agenda
                            .as_ref()
                            .is_some_and(|a| a.transfer_influence_to_babylon_per_turn.is_some()))
                    || behavior
                        .enhancement
                        .as_ref()
                        .is_some_and(|e| e.host_may_return_to_owner_hand.is_some())
            })?,
            "per-source actions",
        )?;
        guard(
            self.has_initiated_conflict()
                && self.any_live_behavior(|_, behavior| {
                    behavior
                        .fleet
                        .as_ref()
                        .is_some_and(|f| f.any_player_support_lower_tension.is_some())
                })?,
            "lowerTensionSupportOptions",
        )?;
        // duplicateDrakhSearchLegal
        for card in self.hand(actor)? {
            guard(
                self.behaves(card, |b| {
                    b.character
                        .as_ref()
                        .is_some_and(|c| c.duplicate_drakh_hand_search.is_some())
                })?,
                "duplicateDrakhSearchLegal",
            )?;
        }
        Ok(())
    }

    /// The character and enhancement plans from card retrieval to discard recovery actions.
    fn character_recovery_plans_guard(&self, actor: &str) -> EngineResult<()> {
        // characterRetrievalLegal, restoreRaceStatPlans and the disaffected or fixed price plans
        for source in self.character_action_sources(actor, None)? {
            guard(
                self.behaves(source, |b| {
                    b.character.as_ref().is_some_and(|c| {
                        c.retrieval_action.is_some()
                            || c.restore_race_turn_stats.is_some()
                            || (source.zone == ZoneName::InnerCircle
                                && c.disaffected_sponsor_race.is_some())
                    })
                })?,
                "characterRetrievalLegal",
            )?;
        }
        for card in controlled(&self.state.instances, actor) {
            guard(
                card.zone == ZoneName::Support
                    && self.behaves(card, |b| {
                        b.character
                            .as_ref()
                            .is_some_and(|c| c.fixed_promotion_with_psi_cop_ambassador.is_some())
                    })?,
                "alternatePricingPlans",
            )?;
        }
        // fleetRecoveryPlans, hostBoostPlans, hostToolPlans, abilityActionPlans
        guard(
            self.any_live_behavior(|card, behavior| {
                behavior
                    .fleet
                    .as_ref()
                    .is_some_and(|f| f.neutralized_fleet_recovery.is_some())
                    || (js::truthy_str(card.attached_to.as_deref())
                        && (behavior.enhancement.as_ref().is_some_and(|e| {
                            e.host_boost.is_some()
                                || e.host_tool.is_some()
                                || e.host_ability_action.is_some()
                        }) || behavior
                            .aftermath
                            .as_ref()
                            .is_some_and(|a| a.host_boost.is_some())))
            })?,
            "host plans",
        )?;
        guard(
            self.state
                .granted_ability_actions
                .iter()
                .flatten()
                .any(|grant| grant.seat_id == actor && grant.turn == self.state.turn),
            "abilityActionPlans",
        )?;
        // canIsaAmbassadorRepair needs the Isa and a damaged fleet the ambassador can repair.
        if self.state.isa.exists && self.state.isa.members.iter().any(|seat| seat == actor) {
            for card in self.state.instances.values() {
                guard(
                    self.in_play(card)
                        && card.normal_damage > 0
                        && self.behaves(card, |b| {
                            b.fleet
                                .as_ref()
                                .is_some_and(|f| f.isa_ambassador_repair.is_some())
                        })?,
                    "canIsaAmbassadorRepair",
                )?;
            }
        }
        // recoveryActionLegal
        guard(
            self.any_behavior(|card, behavior| {
                behavior
                    .discard_recovery_actions
                    .iter()
                    .flatten()
                    .any(|action| {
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
            {
                return unsupported("unitedFleetReady");
            }
            if let Some(option) = self.event_action_option(actor, card)? {
                collected
                    .event_sources
                    .push((option_id(&option).to_owned(), card.id.clone()));
                collected.options.push(option);
            }
            if let Some(contingency) = behavior.as_ref().and_then(|b| b.contingency.as_ref()) {
                guard(
                    contingency.first_action_only.unwrap_or(false),
                    "contingencyHosts",
                )?;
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
            guard(!seat.drakh && drakh_ambassador, "drakhSponsorshipPlan")?;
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
        for (source, price) in &quotes {
            if self.sponsor_affordable(seat, card, source, Some(*price))? {
                let Some(price) = price.cost() else {
                    return unsupported("sponsorshipQuotes: an illegal affordable price");
                };
                sponsorship_quotes
                    .push(json!({ "sponsorRef": source.id, "cost": JsNumber::from(price) }));
            }
        }
        if faction_may && let Price::Cost(price) = faction_quote {
            let definition = self.def(card)?;
            if self.sponsor_payable(seat, &definition, price)? <= self.payment_spendable(seat)? {
                sponsorship_quotes
                    .push(json!({ "sponsorRef": "faction", "cost": JsNumber::from(price) }));
            }
        }
        self.sponsor_previews_guard(actor, card)?;
        let rotation = if faction_may {
            " No character rotates."
        } else {
            " Sponsor rotates."
        };
        let label = format!(
            "Sponsor {name} for {} influence.{rotation}",
            number_to_string(cost)
        );
        Ok(json!({
            "id": format!("sponsor:{}", card.id),
            "sponsorshipQuotes": sponsorship_quotes,
            "label": label,
        }))
    }

    // ts: Engine.eventActionOption
    fn event_action_option(&self, actor: &str, card: &CardInstance) -> EngineResult<Option<Value>> {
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
        guard(
            event.target_turn_gain_cost.is_some() || event.conflict_control.is_some(),
            "eventActionOption: a variable target quote",
        )?;
        // The reversible target is rejected inside eventActionLegal.
        let reversible = event.target == EventBehaviorTarget::ReversibleEvent;
        guard(reversible, "eligibleReversiblePlays")?;
        let targets: Vec<&CardInstance> = if event.target_printed_cost_payment.is_some() {
            self.ordinary_event_targets(actor, event)?
        } else {
            let mut kept = Vec::new();
            for target in self.targets_for(actor, super::events::target_name(event.target))? {
                if self.event_character_target_legal(event, target)? {
                    kept.push(target);
                }
            }
            kept
        };
        let mut quoted = Vec::new();
        for target in targets {
            quoted.push(self.event_influence_cost(actor, card, Some(&target.id))?);
        }
        let high = if event.target_printed_cost_payment.is_some() && !quoted.is_empty() {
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
        self.event_previews_guard(actor, card, event)?;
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
        option.insert("influenceCost".to_owned(), json!(JsNumber::from(low)));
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
        guard(
            behavior_id == "event.you-are-not-ready",
            "eventActionOption: conflict target refs",
        )?;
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
        for target in self.ordinary_event_targets(actor, event)? {
            if !target.face_down
                && self.event_influence_cost(actor, card, Some(&target.id))?
                    <= self.payment_spendable(seat)?
            {
                refs.push(target.id.clone());
            }
        }
        Ok(Some(refs))
    }

    /// `actionDutySources`, `freePromotionLocations` and `responseCustomActions`.
    fn promotion_options_guard(&self, actor: &str) -> EngineResult<()> {
        guard(
            self.any_live_behavior(|_, behavior| {
                behavior
                    .enhancement
                    .as_ref()
                    .is_some_and(|e| e.action_influence_duty_cost.is_some())
            })?,
            "actionDutySources",
        )?;
        for card in controlled(&self.state.instances, actor) {
            if card.zone != ZoneName::Support {
                continue;
            }
            guard(
                self.behaves(card, |b| {
                    b.character
                        .as_ref()
                        .is_some_and(|c| c.free_promotion_by_location.is_some())
                })?,
                "freePromotionLocations",
            )?;
            guard(
                self.response_kind(Some(card))? == Some(ResponseCardPolicy::Lorien),
                "responseLorienPromotionOptions",
            )?;
        }
        Ok(())
    }

    // ts: Engine.canBuild
    fn can_build(&self, seat: &FactionState) -> EngineResult<bool> {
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
    fn builders(&self, seat: &FactionState) -> EngineResult<Vec<&CardInstance>> {
        self.character_quote_guard()?;
        let mut builders = Vec::new();
        for source in self.legal_sponsors(seat, Some("build"))? {
            if self.payment_spendable(seat)? >= 3.0 + self.host_rotate_influence_cost(source)? {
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
            self.promotion_fleet_candidates_guard(&seat.seat_id, card)?;
            collected.push(
                format!("promote:{}", card.id),
                format!(
                    "Promote {} for {} influence.",
                    definition.name,
                    number_to_string(cost)
                ),
            );
        }
        Ok(())
    }

    // ts: Engine.normalDamageFloor
    fn normal_damage_floor(&self, card: &CardInstance) -> EngineResult<f64> {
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
    fn healing_influence_cost(&self, card: &CardInstance, amount: f64) -> EngineResult<f64> {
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
        self.character_quote_guard()?;
        let floor = self.normal_damage_floor(card)?;
        let normal = card.normal_damage as f64;
        let amount = if card.neutralized && card.severe_damage > 0 {
            1.0
        } else {
            js::max(0.0, normal - floor)
        };
        let healing = self.healing_influence_cost(card, amount)?;
        let cost = self.host_rotate_influence_cost(card)? + healing;
        // characterActionSeat: only a foreign character action hands the card to another seat.
        guard(
            self.state.foreign_character_action.is_some(),
            "canHeal: a foreign character action",
        )?;
        let seat = faction(&self.state, &card.controller_seat)?;
        if cost > 0.0 && self.payment_spendable(seat)? < cost {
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
        // luxuryHealing: a neutralized supporting card with a healing Luxury recovery.
        guard(
            card.zone == ZoneName::Support
                && self
                    .state
                    .instances
                    .values()
                    .any(|source| source.recovery_data.is_some()),
            "luxurySources",
        )?;
        Ok(in_inner
            || organelle(card, "inner")
            || card.location_character_healing_generation == Some(card.entry_generation)
                && self.in_play(card))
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
            self.repair_guard(card)?;
            let definition = self.def(card)?;
            if definition.primary_type != CardType::Character
                || card.neutralized
                || card.neutralized_at_turn == Some(turn)
                || self.character_action_rotated(card)?
            {
                continue;
            }
            self.leading_guard(actor, card)?;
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

    /// Contingency actions, homeworld replacement, character replacement and the open Psi bid.
    fn attachment_and_replacement_guards(&self, actor: &str) -> EngineResult<()> {
        // contingencyActionLegal
        for card in self.character_action_sources(actor, None)? {
            guard(
                card.face_down
                    && self.behaves(card, |b| {
                        b.contingency
                            .as_ref()
                            .is_some_and(|c| c.action_reveal.is_some())
                    })?,
                "contingencyActionLegal",
            )?;
        }
        let hand = self.hand(actor)?;
        // homeworldReplacementLegal
        for card in &hand {
            guard(
                self.behaves(card, |b| {
                    b.location
                        .as_ref()
                        .is_some_and(|l| l.multiple_homeworld.is_some())
                })?,
                "homeworldReplacementLegal",
            )?;
        }
        self.character_replacement_guard(actor, &hand)?;
        guard(
            self.any_live_behavior(|card, behavior| {
                !card.neutralized
                    && behavior
                        .character
                        .as_ref()
                        .is_some_and(|c| c.open_psi_influence_bid.is_some())
            })?,
            "psi bid",
        )
    }

    /// `canFreeReplace` and `canNamedReplace`: neither holds without a naming route between the
    /// replacement and the target.
    fn character_replacement_guard(&self, actor: &str, hand: &[&CardInstance]) -> EngineResult<()> {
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
                    && !character.is_some_and(|c| c.replace_foreign_named.is_some())
                {
                    continue;
                }
                let definition = self.def(replacement)?;
                if definition.primary_type != CardType::Character {
                    continue;
                }
                let name = definition.name.to_lowercase();
                let free = target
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
                guard(free || named || by_target, "canNamedReplace")?;
            }
        }
        Ok(())
    }

    /// `outsideAttackTargets` and `canAssist` with `assistantTargets`.
    fn attack_and_assist_guards(&self, actor: &str) -> EngineResult<()> {
        let turn = self.state.turn;
        for attacker in self.character_action_sources(actor, None)? {
            if !self.in_play(attacker)
                || self.character_action_rotated(attacker)?
                || attacker.neutralized
                || attacker.neutralized_at_turn == Some(turn)
                || self.action_banned(attacker, "attack")?
            {
                continue;
            }
            self.outside_attack_guard(attacker)?;
        }
        for assistant in self.state.instances.values() {
            if !self.in_play(assistant)
                || assistant.neutralized
                || assistant.neutralized_at_turn == Some(turn)
                || self.def(assistant)?.primary_type != CardType::Character
                || self.character_action_rotated(assistant)?
                || self.action_banned(assistant, "assist")?
            {
                continue;
            }
            let ambassador = faction(&self.state, actor)?
                .ambassador_instance_id
                .as_deref()
                .and_then(|id| self.state.instances.get(id));
            let juphar = match ambassador {
                Some(ambassador) => self.behaves(ambassador, |b| {
                    b.character
                        .as_ref()
                        .and_then(|c| c.character_policy.as_ref())
                        .and_then(super::sponsor_costs::js_name)
                        .as_deref()
                        == Some("juphar")
                })?,
                None => false,
            };
            let conditional = self.behaves(assistant, |b| {
                b.character
                    .as_ref()
                    .is_some_and(|c| c.assistant_if_ambassador_trait.is_some())
            })?;
            let trait_assistant = self
                .effective_bold_traits(assistant)?
                .iter()
                .any(|t| t.to_lowercase().contains("assistant"));
            guard(juphar || conditional || trait_assistant, "assistantTargets")?;
        }
        Ok(())
    }

    // ts: Engine.calculateOutsideAttackTargets, as the emptiness of its three calls
    /// A ready attacker finds no target outside a conflict without an opposing fleet to attack as
    /// a fleet, a permission, or a granted or special attack.
    fn outside_attack_guard(&self, attacker: &CardInstance) -> EngineResult<()> {
        let definition = self.def(attacker)?;
        let kind = definition.primary_type;
        if kind != CardType::Character && kind != CardType::Fleet {
            return Ok(());
        }
        let mut opposing = Vec::new();
        for target in self.state.instances.values() {
            if self.in_play(target)
                && !target.neutralized
                && (target.controller_seat != attacker.controller_seat
                    || target.uncontrolled_global == Some(true))
            {
                opposing.push(target);
            }
        }
        if opposing.is_empty() {
            return Ok(());
        }
        for target in &opposing {
            guard(
                kind == CardType::Fleet && self.def(target)?.primary_type == CardType::Fleet,
                "outsideAttackAbility: fleets",
            )?;
            guard(
                target
                    .special_retaliations
                    .as_ref()
                    .is_some_and(|grants| !grants.is_empty()),
                "outsideAttackAbility: a retaliation grant",
            )?;
        }
        guard(
            self.any_live_behavior(|card, behavior| {
                js::truthy_str(card.attached_to.as_deref())
                    && (behavior
                        .enhancement
                        .as_ref()
                        .is_some_and(|e| e.host_intrigue_attack_next_turn.is_some())
                        || behavior.aftermath.as_ref().is_some_and(|a| {
                            a.condition_aftermath
                                .as_ref()
                                .and_then(super::sponsor_costs::js_name)
                                .as_deref()
                                == Some("universal")
                        }))
            })?,
            "outsideAttackAbility: an attached permission",
        )?;
        guard(
            self.any_continuity_source(&[ContinuityCardPolicy::Mindwalkers])?,
            "reactionMindwalkerRetaliation",
        )?;
        let character = self.behavior(attacker)?;
        let character = character.as_ref().and_then(|b| b.character.as_ref());
        guard(
            character.is_some_and(|c| c.outside_attack_race.is_some()),
            "outsideAttackAbility: a race permission",
        )?;
        guard(
            self.state.tactical_attack.is_some()
                || attacker.granted_special_attack.is_some()
                || character.is_some_and(|c| c.special_attack.is_some()),
            "specialAttackAbilities",
        )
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
        // canCycleHand
        guard(
            !agenda.face_down
                && !agenda.rotated
                && !agenda.neutralized
                && self.behaves(agenda, |b| {
                    b.agenda
                        .as_ref()
                        .is_some_and(|a| a.cycle_hand_card.is_some())
                })?,
            "canCycleHand",
        )?;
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

    /// The activation loop: every card whose activation could be offered needs the untranslated
    /// activation checks.
    fn activation_guards(&self, actor: &str) -> EngineResult<()> {
        for card in self.state.instances.values() {
            let own =
                card.controller_seat == actor && !super::blanking::unstuck_placeholder(Some(card));
            let shared = !own && self.in_play(card) && !card.face_down;
            if !own && !shared {
                continue;
            }
            let Some(behavior) = self.behavior(card)? else {
                continue;
            };
            let choices = activation_choices(&behavior);
            if shared && !choices.iter().any(|c| c.any_player.unwrap_or(false)) {
                continue;
            }
            let usable_zone = matches!(card.zone, ZoneName::InnerCircle | ZoneName::Support)
                || (card.zone == ZoneName::Agenda && !card.face_down && !choices.is_empty());
            if !usable_zone || self.host_text_blanked(card)? {
                continue;
            }
            guard(!choices.is_empty(), "activation options")?;
        }
        guard(
            self.state.foreign_character_action.is_some(),
            "characterActionAuthority: a foreign frame",
        )
    }

    /// Control bids, Consultants, the Crusade draw and council calls.
    fn control_bid_guards(&self, actor: &str) -> EngineResult<()> {
        guard(
            self.any_live_behavior(|card, behavior| {
                !card.neutralized
                    && (behavior
                        .fleet
                        .as_ref()
                        .is_some_and(|f| f.open_control_bid.is_some())
                        || behavior
                            .character
                            .as_ref()
                            .is_some_and(|c| c.open_control_bid.is_some())
                        || (js::truthy_str(card.attached_to.as_deref())
                            && behavior
                                .enhancement
                                .as_ref()
                                .is_some_and(|e| e.open_control_by_purge_mark.is_some())))
            })?,
            "control bids",
        )?;
        for card in controlled(&self.state.instances, actor) {
            guard(
                self.behaves(card, |b| {
                    b.group.as_ref().is_some_and(|g| g.consultants.is_some())
                })?,
                "consultants",
            )?;
        }
        let crusade = self
            .state
            .crusade_host_id
            .get(actor)
            .is_some_and(Option::is_some)
            && self
                .state
                .crusade_order
                .get(actor)
                .is_some_and(|order| !order.is_empty());
        guard(crusade, "crusade draw")?;
        guard(
            self.any_live_behavior(|_, behavior| {
                behavior
                    .enhancement
                    .as_ref()
                    .is_some_and(|e| e.council_action.is_some())
            })?,
            "councilActionLegal",
        )
    }

    // ts: Engine.recoveryReleaseOptions
    /// Only whether a recovery constraint can offer a release.
    pub(crate) fn recovery_release_options_guard(&self, actor: &str) -> EngineResult<()> {
        if self.state.phase != PhaseName::Action {
            return Ok(());
        }
        for source in self.state.instances.values() {
            let host = source
                .attached_to
                .as_deref()
                .and_then(|id| self.state.instances.get(id));
            let Some(host) = host else {
                continue;
            };
            if !self.in_play(source) || !self.in_play(host) || host.controller_seat != actor {
                continue;
            }
            guard(
                self.behaves(source, |b| {
                    b.aftermath
                        .as_ref()
                        .is_some_and(|a| a.recovery_constraint.is_some())
                })?,
                "recoveryReleaseOptions",
            )?;
        }
        Ok(())
    }

    // ts: Engine.promptAction, past the pass check: the action prompt itself
    pub(crate) fn offer_action(&mut self, seat_id: &str) -> EngineResult<()> {
        guard(
            self.state.status != Status::Playing,
            "promptAction: not playing",
        )?;
        let options = self.action_options(seat_id)?;
        self.recovery_release_options_guard(seat_id)?;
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
