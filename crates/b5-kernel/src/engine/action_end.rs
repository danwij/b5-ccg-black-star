//! The end of the Action Round (gameplay spine, milestone 2): `endAction`, a Resolution round
//! with no conflicts and the start of the Draw round up to the first discard prompt. Card-specific
//! steps are guarded as elsewhere in the spine: each is refused whenever a card or a queued entry
//! that could make TypeScript act is present.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::active_factions,
};
use crate::model::{
    AgendaBehaviorFactionService, Behavior, CardInstance, ConflictBehaviorResolutionPackage,
    ConflictState, ConflictStateStatus, ContinuityCardPolicy, DrawRoundStart, FreeDrawForfeits,
    JsRecord, OngoingCardPolicy, PhaseName, ProlongedTalksStage, TurnRuleKind, ZoneName,
};
use serde_json::{Map, Value, json};

fn unsupported<T>(path: &'static str) -> EngineResult<T> {
    Err(EngineError::Unsupported(path))
}

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition { unsupported(path) } else { Ok(()) }
}

/// Whether a model enum serializes to `text`.
fn named(value: impl serde::Serialize, text: &str) -> bool {
    serde_json::to_value(value).is_ok_and(|value| value == text)
}

impl Engine {
    /// Refuse when an in-play card's behavior satisfies `test`.
    fn refuse_in_play(
        &self,
        path: &'static str,
        test: impl Fn(&CardInstance, &Behavior) -> bool,
    ) -> EngineResult<()> {
        for card in self.state.instances.values() {
            if self.in_play(card)
                && self
                    .behavior(card)?
                    .is_some_and(|behavior| test(card, &behavior))
            {
                return unsupported(path);
            }
        }
        Ok(())
    }

    // ts: Engine.endAction
    pub(crate) fn end_action(&mut self) -> EngineResult<()> {
        self.round_end_healing_guards()?;
        let (winner, tie) = self.highest_bid()?;
        if tie {
            self.state.mercenary_tie = true;
            self.log(
                "public",
                "Mercenary bids tied. D06 leaves the mercenary unused.",
                None,
            )?;
        } else if winner.is_some() {
            return unsupported("endAction: a mercenary action");
        }
        self.begin_resolution()
    }

    // ts: Engine.afterMercenary
    pub(crate) fn after_mercenary(&mut self) -> EngineResult<()> {
        if self.state.pending.is_some() || !self.state.response_queue.is_empty() {
            return Ok(());
        }
        self.prompt_ngrath_guard()?;
        self.begin_resolution()
    }

    /// `promptNGrath`: only an N'Grath service in play prompts.
    fn prompt_ngrath_guard(&self) -> EngineResult<()> {
        self.refuse_in_play("promptNGrath", |_, behavior| {
            behavior
                .character
                .as_ref()
                .is_some_and(|character| named(character.recovery_service, "n-grath"))
        })
    }

    /// `settleOngoingDuties`, `collectiveHeal` and `promptNGrath`.
    fn round_end_healing_guards(&self) -> EngineResult<()> {
        let turn = self.state.turn;
        guard(
            self.state
                .ongoing_duties
                .iter()
                .flatten()
                .any(|rule| rule.turn == turn && rule.done != Some(true)),
            "settleOngoingDuties",
        )?;
        guard(
            self.state
                .organelle_healing
                .iter()
                .flatten()
                .any(|grant| grant.turn == turn && named(grant.mode, "ambassador")),
            "collectiveHeal: organelle healing",
        )?;
        for seat in &self.state.factions {
            let mut others = super::helpers::controlled(&self.state.instances, &seat.seat_id)
                .filter(|card| {
                    card.zone == ZoneName::InnerCircle
                        && seat.ambassador_instance_id.as_deref() != Some(card.id.as_str())
                })
                .peekable();
            guard(
                others.peek().is_some()
                    && others.all(|card| seat.heal_rotations.contains(&card.id)),
                "collectiveHeal: an ambassador to heal",
            )?;
        }
        self.prompt_ngrath_guard()
    }

    // ts: Engine.highestBid
    /// The seat with the single highest mercenary bid, and whether the top bid is tied.
    pub(crate) fn highest_bid(&self) -> EngineResult<(Option<String>, bool)> {
        let mut best = 0;
        let mut winner: Option<&str> = None;
        let mut tie = false;
        for seat in &self.state.factions {
            for (id, amount) in seat.mercenary_bids.iter() {
                let card = self
                    .state
                    .instances
                    .get(id)
                    .ok_or(EngineError::Unsupported("highestBid: a missing card"))?;
                let excluded = self.behavior(card)?.is_some_and(|behavior| {
                    behavior
                        .character
                        .as_ref()
                        .is_some_and(|character| named(character.recovery_service, "n-grath"))
                }) || self.ongoing_kind(card)? == Some(OngoingCardPolicy::Lobbyists);
                if excluded {
                    continue;
                }
                if *amount > best {
                    best = *amount;
                    winner = Some(&seat.seat_id);
                    tie = false;
                } else if *amount == best && *amount > 0 && winner != Some(seat.seat_id.as_str()) {
                    tie = true;
                }
            }
        }
        Ok((winner.filter(|_| !tie).map(str::to_owned), tie))
    }

    // ts: Engine.beginResolution
    /// With conflicts to resolve the round is not translated yet.
    fn begin_resolution(&mut self) -> EngineResult<()> {
        guard(
            self.state.phase == PhaseName::Action
                && !self.active_turn_rules(TurnRuleKind::FinalAction).is_empty(),
            "promptRoundFinalAction",
        )?;
        guard(
            self.state.monitored_deals.is_some(),
            "monitoredClosingAction",
        )?;
        self.state.phase = PhaseName::Resolution;
        let turn = self.state.turn;
        if self.state.mobilization_resolution_turn != Some(turn) {
            self.state.mobilization_resolution_turn = Some(turn);
            for card in self.state.instances.values() {
                guard(
                    card.face_down
                        && self.in_play(card)
                        && self.continuity_kind(card)? == Some(ContinuityCardPolicy::Mistaken),
                    "beginResolution: a Mistaken Identity contingency",
                )?;
            }
        }
        guard(
            !self
                .continuity_sources(ContinuityCardPolicy::Shadowwatch, false)?
                .is_empty(),
            "beginResolution: Shadow watch",
        )?;
        for card in self.state.instances.values() {
            guard(
                self.in_play(card)
                    && self.ongoing_kind(card)? == Some(OngoingCardPolicy::Lobbyists),
                "promptLobbyists",
            )?;
        }
        guard(
            self.state.favor_obligations.iter().flatten().any(|grant| {
                !crate::model::js::truthy_str(grant.conflict_id.as_deref())
            }),
            "bindFavorObligations",
        )?;
        self.conflict_resolution_guard()?;
        guard(
            !self
                .active_turn_rules(TurnRuleKind::LiquidationResolution)
                .is_empty(),
            "settleLiquidationGains",
        )?;
        guard(
            self.entry_policies(crate::model::ConflictEntryPoliciesKind::Intervention)
                .iter()
                .any(|policy| policy.done != Some(true)),
            "applyInterventionPolicies",
        )?;
        self.refuse_in_play("reconcileResolutionPsiDeparture", |_, behavior| {
            behavior
                .character
                .as_ref()
                .is_some_and(|c| c.resolution_discard_at_resting_psi.is_some())
        })?;
        "order".clone_into(&mut self.state.substep);
        self.state.resolution_queue = Vec::new();
        self.state.cursor = 0;
        self.resolve_next_conflict()
    }

    /// Conflict resolution is not translated past the checks before `scoreConflict`. With a
    /// conflict to resolve, this names the first untranslated step TypeScript would reach for the
    /// first conflict in resolution order, as `beginResolution` and `resolveNextConflict` run
    /// them. It changes nothing: the command is refused either way.
    fn conflict_resolution_guard(&self) -> EngineResult<()> {
        let pending: Vec<&ConflictState> = self
            .state
            .conflicts
            .iter()
            .filter(|conflict| {
                matches!(
                    conflict.status,
                    ConflictStateStatus::Initiated | ConflictStateStatus::Canceled
                )
            })
            .collect();
        if pending.is_empty() {
            return Ok(());
        }
        for conflict in &pending {
            let behavior = super::content::get_behavior(Some(&conflict.behavior_id))?;
            guard(
                conflict.target_conflict_id.is_some()
                    && behavior.is_some_and(|b| {
                        b.conflict
                            .as_ref()
                            .is_some_and(|c| c.continuity_policy.is_some())
                    }),
                "mobilizationStartResolution",
            )?;
        }
        guard(
            pending
                .iter()
                .any(|conflict| conflict.status == ConflictStateStatus::Canceled),
            "cleanupConflict: a canceled conflict",
        )?;
        let turn = self.state.turn;
        guard(
            self.state
                .conflict_order_effects
                .iter()
                .flatten()
                .any(|effect| effect.turn == turn),
            "conflictResolutionOrder: an ordering effect",
        )?;
        // ts: conflictResolutionOrder (conflict-order.ts), without an ordering effect
        let initiative = self.turn_order();
        let first = pending.into_iter().min_by_key(|conflict| {
            let group = if conflict.resolve_first {
                0
            } else if conflict.resolve_last.unwrap_or(false) {
                2
            } else {
                1
            };
            let rank = initiative
                .iter()
                .position(|seat| *seat == conflict.initiator_seat)
                .unwrap_or(initiative.len());
            (group, rank, conflict.declaration_order)
        });
        let Some(conflict) = first else {
            return Ok(());
        };
        self.pre_score_guard(conflict)?;
        unsupported("scoreConflict")
    }

    /// The prompts and effects `resolveNextConflict` runs before it scores `conflict`.
    fn pre_score_guard(&self, conflict: &ConflictState) -> EngineResult<()> {
        for other in &self.state.conflicts {
            let behavior = super::content::get_behavior(Some(&other.behavior_id))?;
            guard(
                behavior.is_some_and(|b| {
                    b.conflict.as_ref().is_some_and(|c| {
                        c.resolution_package
                            == Some(ConflictBehaviorResolutionPackage::CompleteSupport)
                    })
                }),
                "setResolutionContext: Complete Support",
            )?;
        }
        guard(
            self.state.homunculus_gains.iter().flatten().any(|grant| {
                grant.turn == self.state.turn && grant.conflict_id == conflict.id
            }),
            "applyHomunculusSupport",
        )?;
        for entry in &conflict.commitments {
            let optional = match self.state.instances.get(&entry.instance_id) {
                Some(fleet) => self.behavior(fleet)?.is_some_and(|b| {
                    b.fleet.as_ref().is_some_and(|f| {
                        f.resolution_support
                            .as_ref()
                            .is_some_and(|support| support.optional.unwrap_or(false))
                    })
                }),
                None => false,
            };
            guard(optional, "offerFleetResolutionSupport")?;
        }
        self.refuse_in_play("promptEyeResolution", |_, behavior| {
            behavior
                .agenda
                .as_ref()
                .is_some_and(|a| a.faction_service == Some(AgendaBehaviorFactionService::Eye))
        })?;
        self.refuse_in_play("promptResolutionCharacterOpposition", |_, behavior| {
            behavior
                .character
                .as_ref()
                .is_some_and(|c| c.resolution_opposition_per_location.unwrap_or(false))
        })?;
        if !conflict.pre_score_contingencies_done.unwrap_or(false) {
            self.refuse_in_play(
                "resolveNextConflict: a contingency before scoring",
                |card, behavior| card.face_down && behavior.contingency.is_some(),
            )?;
        }
        guard(
            self.state.prolonged_talks.iter().flatten().any(|record| {
                record.conflict_id == conflict.id
                    && record.revoked != Some(true)
                    && record.stage == ProlongedTalksStage::Waiting
            }),
            "postponeProlongedConflict",
        )?;
        self.refuse_in_play("promptIncomeVeto", |_, behavior| {
            behavior
                .aftermath
                .as_ref()
                .is_some_and(|a| a.conflict_income_veto.unwrap_or(false))
        })?;
        for card in self.state.instances.values() {
            guard(
                self.in_play(card) && self.ongoing_kind(card)? == Some(OngoingCardPolicy::Galen),
                "promptGalenBoost",
            )?;
        }
        let behavior = super::content::get_behavior(Some(&conflict.behavior_id))?;
        guard(
            behavior.is_some_and(|b| {
                b.conflict
                    .as_ref()
                    .is_some_and(|c| c.continuity_policy == Some(ContinuityCardPolicy::Subtle))
            }),
            "politicsSubtleBeforeScore",
        )
    }

    // ts: Engine.resolveNextConflict
    /// The empty queue: the end of the Resolution round.
    fn resolve_next_conflict(&mut self) -> EngineResult<()> {
        guard(
            self.state.pending.is_none()
                && self
                    .state
                    .holo_payment_queue
                    .as_ref()
                    .is_some_and(|queue| !queue.is_empty()),
            "promptQueuedHolo",
        )?;
        self.refuse_in_play("promptRetainedValensWar", |card, behavior| {
            !card.face_down
                && !card.neutralized
                && behavior
                    .aftermath
                    .as_ref()
                    .is_some_and(|a| a.valens_war == Some(true))
        })?;
        guard(
            self.state.resolving_conflict_id.is_some(),
            "setResolutionContext: a resolved conflict",
        )?;
        self.refuse_in_play("resolveNextConflict: resolution end damage", |_, behavior| {
            behavior
                .aftermath
                .as_ref()
                .is_some_and(|a| a.resolution_end_damage.is_some())
        })?;
        let turn = self.state.turn;
        guard(
            self.state
                .resolution_discards
                .iter()
                .flatten()
                .any(|entry| entry.done != Some(true) && entry.turn == turn),
            "resolveNextConflict: resolution discards",
        )?;
        guard(
            self.state
                .edgars_consequences
                .iter()
                .flatten()
                .any(|entry| entry.done != Some(true) && entry.turn == turn),
            "resolveNextConflict: Edgars consequences",
        )?;
        guard(
            !self
                .continuity_sources(ContinuityCardPolicy::Thomas, false)?
                .is_empty(),
            "reactionThomasEnd",
        )?;
        guard(
            self.state
                .reaction_predictions
                .iter()
                .flatten()
                .any(|entry| entry.settled != Some(true) && entry.turn == turn),
            "reactionResolutionEnd: predictions",
        )?;
        guard(
            self.state
                .exposed_deadlines
                .iter()
                .flatten()
                .any(|due| due.done != Some(true) && due.due_turn <= turn),
            "applyExposedDeadlines",
        )?;
        guard(
            self.state
                .instances
                .values()
                .any(|card| card.consultant_deployment.is_some()),
            "returnDeployedConsultants",
        )?;
        self.begin_draw()
    }

    // ts: Engine.beginDraw
    fn begin_draw(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        if self.state.phase == PhaseName::Resolution
            && self.state.resolution_search_turn != Some(turn)
        {
            self.state.resolution_search_turn = Some(turn);
            self.refuse_in_play("beginDraw: retained aftermath searches", |_, behavior| {
                behavior
                    .character
                    .as_ref()
                    .is_some_and(|c| c.search_retained_aftermath_copies == Some(true))
            })?;
            guard(
                self.state
                    .character_searches
                    .as_ref()
                    .is_some_and(|searches| !searches.is_empty()),
                "beginDraw: character searches",
            )?;
        }
        guard(
            self.state
                .deferred_political_rules
                .iter()
                .flatten()
                .any(|effect| {
                    named(effect.kind, "armistice")
                        && effect.settled != Some(true)
                        && effect.turn <= turn
                }),
            "settleArmistices",
        )?;
        let seats: Vec<String> = active_factions(&self.state)
            .map(|seat| seat.seat_id.clone())
            .collect();
        let mut hand_sizes = JsRecord::new();
        for seat in seats {
            let count = super::helpers::length_i64(self.hand(&seat)?.len(), "a hand size")?;
            hand_sizes.insert(seat, count)?;
        }
        self.state.draw_round_start = Some(DrawRoundStart { turn, hand_sizes });
        for source in self.continuity_sources(ContinuityCardPolicy::Maintain, false)? {
            guard(
                self.def(source)?.primary_type == crate::model::CardType::Agenda,
                "mobilizationPeaceRound",
            )?;
        }
        self.state.phase = PhaseName::Draw;
        self.search_draw_contingency_guard()?;
        self.search_reaction_finish_draw_start()
    }

    /// `anyContingencyMatches("search-draw")`: only these contingencies answer that trigger.
    fn search_draw_contingency_guard(&self) -> EngineResult<()> {
        for card in self.state.instances.values() {
            if !card.face_down
                || !crate::model::js::truthy_str(card.attached_to.as_deref())
            {
                continue;
            }
            guard(
                self.behavior(card)?.is_some_and(|behavior| {
                    behavior.contingency.as_ref().is_some_and(|contingency| {
                        contingency.response_policy.is_some()
                            || contingency.continuity_policy
                                == Some(ContinuityCardPolicy::MeddleUnknown)
                            || named(contingency.trigger, "search-draw")
                    })
                }),
                "anyContingencyMatches: search-draw",
            )?;
        }
        Ok(())
    }

    // ts: Engine.searchReactionFinishDrawStart
    fn search_reaction_finish_draw_start(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        guard(
            self.state
                .condition_rules
                .iter()
                .flatten()
                .any(|rule| named(rule.kind, "nightwatch-purge") && rule.turn == turn),
            "applyNightwatchPurges",
        )?;
        self.refuse_in_play("applyTableDrawLosses", |_, behavior| {
            behavior
                .enhancement
                .as_ref()
                .is_some_and(|e| e.babylon_draw_loss.is_some())
        })?;
        // ts: Engine.collectDrawObligations
        if let Some(obligations) = self.state.draw_obligations.as_mut() {
            guard(
                obligations.iter().any(|item| item.turn == turn),
                "collectDrawObligations",
            )?;
            obligations.retain(|item| item.turn > turn);
        }
        // freeDrawForfeits names seats with an unpaid action duty.
        self.refuse_in_play("actionDutySources", |_, behavior| {
            behavior
                .enhancement
                .as_ref()
                .is_some_and(|e| e.action_influence_duty_cost.is_some())
        })?;
        self.state.free_draw_forfeits = Some(FreeDrawForfeits {
            turn,
            seats: Vec::new(),
        });
        "cleanup".clone_into(&mut self.state.substep);
        self.draw_cleanup_guard()?;
        self.state.cursor = 0;
        self.prompt_discard()
    }

    /// The Draw cleanup: random discards, delayed discards and neutralized supporting cards.
    fn draw_cleanup_guard(&self) -> EngineResult<()> {
        let turn = self.state.turn;
        self.refuse_in_play("searchReactionFinishDrawStart: random discards", |card, behavior| {
            card.zone != ZoneName::InnerCircle
                && card.draw_penalty_turn.map(|due| due.0) != Some(turn as f64)
                && behavior.character.as_ref().is_some_and(|c| {
                    c.random_discard_at_draw_unless_inner_circle == Some(true)
                })
        })?;
        for card in self.state.instances.values() {
            if !self.in_play(card) {
                continue;
            }
            guard(
                card.discard_on_draw_turn.is_some_and(|due| due <= turn),
                "searchReactionFinishDrawStart: delayed discards",
            )?;
            guard(
                card.neutralized && card.zone == ZoneName::Support,
                "searchReactionFinishDrawStart: a neutralized supporting card",
            )?;
        }
        Ok(())
    }

    // ts: Engine.promptDiscard
    /// The first discard prompt of the Draw round.
    fn prompt_discard(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        guard(
            self.state
                .apocalypse_purges
                .iter()
                .flatten()
                .any(|obligation| obligation.done != Some(true) && obligation.turn == turn),
            "apocalypseDrawPurges",
        )?;
        let seats = self.turn_order();
        let cursor = usize::try_from(self.state.cursor)
            .map_err(|_| EngineError::Invariant("cursor is negative"))?;
        let Some(seat_id) = seats.get(cursor).cloned() else {
            return unsupported("promptDiscard: the end of the discard round");
        };
        let mut options = vec![json!({ "id": "none", "label": "Done discarding" })];
        for card in self.hand(&seat_id)? {
            options.push(json!({
                "id": format!("discard:{}", card.id),
                "label": format!("Discard {}", self.def(card)?.name),
            }));
        }
        let at_war = self.at_war(&seat_id);
        guard(at_war, "surrenderOptions")?;
        guard(
            self.state
                .relations
                .iter()
                .any(|relation| relation.kind == "neutrality" && relation.treaty.is_some()),
            "neutralityCancelOptions",
        )?;
        self.refuse_in_play("drawServiceOptions", |_, behavior| {
            behavior
                .enhancement
                .as_ref()
                .is_some_and(|e| e.draw_rotation_cycle == Some(true))
                || behavior
                    .character
                    .as_ref()
                    .is_some_and(|c| c.draw_crusade_service_cost.is_some())
        })?;
        let partial = json!({
            "chooserSeat": seat_id,
            "kind": "discard",
            "optional": true,
            "visibility": "chooser",
            "prompt": "Discard cards from hand, then choose Done discarding to continue to the draw step.",
            "publicPrompt": format!("{} is choosing discards.", self.name(&seat_id)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("discard"));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }
}
