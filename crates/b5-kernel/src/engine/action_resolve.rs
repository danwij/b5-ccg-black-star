//! Answering the Action Round prompt (gameplay spine, milestone 2): `resolveAction` with the pass,
//! attack, (milestone 17) support and oppose and (milestone 19) lead answers, the chance bookkeeping after them, `afterAction` and the next seat's prompt. Card-specific
//! branches are guarded as elsewhere in the spine: nothing happens unless a card or a queued entry
//! that could make TypeScript act is present, and such a case is not translated yet.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction},
};
use crate::model::{
    ActionChancesValue, ConflictStateStatus, OngoingCardPolicy, PhaseName, js,
    PremonitionReplaysResumeStack, PremonitionReplaysResumeStackType, Status, TurnRuleKind, ZoneName,
};
use serde_json::{Map, Value, json};

fn unsupported<T>(path: &'static str) -> EngineResult<T> {
    Err(EngineError::Unsupported(path))
}

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition { unsupported(path) } else { Ok(()) }
}

fn is_participation(option: &str) -> bool {
    option.starts_with("support:") || option.starts_with("oppose:")
}

fn waiting<T>(queue: &Option<Vec<T>>) -> bool {
    queue.as_ref().is_some_and(|entries| !entries.is_empty())
}

impl Engine {
    // ts: Engine.resolveAction
    /// The performer records decide whose credit the action gets.
    pub(crate) fn resolve_action(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        guard(
            option.starts_with("valarius-sponsor:"),
            "beginValariusSponsorship",
        )?;
        guard(
            option.starts_with("unstuck-replace:"),
            "finishUnstuckReplacement",
        )?;
        if option.starts_with("play:") || option.starts_with("release-recovery:") {
            return self.resolve_action_native(actor, option);
        }
        let key = format!("{actor}|{option}");
        let mut performer = self.offers.offers.get(&key);
        let stale = match performer {
            Some(held) => self
                .state
                .instances
                .get(&held.id)
                .is_none_or(|card| card.entry_generation != held.generation),
            None => !self.offers.non_character_offers.contains(&key),
        };
        if !self.offers.actors.contains(actor) || stale {
            // Only the performer records matter here, so the previews are skipped.
            let previous = std::mem::replace(&mut self.context.offers_only, true);
            let refreshed = self.action_options(actor);
            self.context.offers_only = previous;
            refreshed?;
            performer = self.offers.offers.get(&key);
        }
        let Some(performer) = performer.cloned() else {
            return self.resolve_action_native(actor, option);
        };
        self.with_native_character_actor(performer, Some(&key), |engine| {
            engine.resolve_action_native(actor, option)
        })
    }

    // ts: Engine.resolveActionNative
    /// The attack, support, oppose, lead and pass answers. The duties TypeScript checks first are
    /// guarded.
    pub(crate) fn resolve_action_native(
        &mut self,
        actor: &str,
        option: &str,
    ) -> EngineResult<()> {
        let duties = self.krantz_duties(actor)?;
        if !duties.is_empty() {
            self.next_action_duties_guard(actor)?;
            if !duties.iter().any(|duty| duty == option) {
                return Err(EngineError::Rejected(
                    "Major Krantz must oppose a Babylon 4 conflict as your first action.".to_owned(),
                ));
            }
        }
        if option.starts_with("attack:") {
            self.next_action_duties_guard(actor)?;
            return self.attack_option(actor, option);
        }
        if is_participation(option) || option.starts_with("lead:") {
            self.next_action_duties_guard(actor)?;
            self.participation_bans_guard(actor)?;
            if self.action_option_banned(option)? {
                return Err(EngineError::Rejected(
                    "That canceled action cannot be repeated this turn.".to_owned(),
                ));
            }
            if self.bogged_down(actor) {
                return Err(EngineError::Rejected(
                    "You can only pass for the rest of this turn (Bogged Down).".to_owned(),
                ));
            }
            if let Some(pair) = option.strip_prefix("lead:") {
                // A missing part names no card, which `lead` rejects as TypeScript does.
                let mut parts = pair.split(':');
                let character = parts.next().unwrap_or_default();
                let fleet = parts.next().unwrap_or_default();
                return self.lead(actor, character, fleet);
            }
            return self.participate(actor, option);
        }
        if let Some(id) = option.strip_prefix("sponsor:") {
            self.next_action_duties_guard(actor)?;
            self.prepare_dark_legacy_guard(actor)?;
            self.participation_bans_guard(actor)?;
            if self.action_option_banned(option)? {
                return Err(EngineError::Rejected(
                    "That canceled action cannot be repeated this turn.".to_owned(),
                ));
            }
            if self.bogged_down(actor) {
                return Err(EngineError::Rejected(
                    "You can only pass for the rest of this turn (Bogged Down).".to_owned(),
                ));
            }
            return self.begin_sponsor(actor, id, None);
        }
        if let Some(id) = option.strip_prefix("play:") {
            self.next_action_duties_guard(actor)?;
            self.prepare_dark_legacy_guard(actor)?;
            self.participation_bans_guard(actor)?;
            if self.action_option_banned(option)? {
                return Err(EngineError::Rejected(
                    "That canceled action cannot be repeated this turn.".to_owned(),
                ));
            }
            if self.bogged_down(actor) {
                return Err(EngineError::Rejected(
                    "You can only pass for the rest of this turn (Bogged Down).".to_owned(),
                ));
            }
            return self.begin_play(actor, id);
        }
        if self.state.phase == PhaseName::Action && self.state.substep != "mercenary"
            && option.starts_with("declare-inspection:")
        {
            self.next_action_duties_guard(actor)?;
            self.participation_bans_guard(actor)?;
            if self.action_option_banned(option)? {
                return Err(EngineError::Rejected(
                    "That canceled action cannot be repeated this turn.".to_owned(),
                ));
            }
            if self.bogged_down(actor) {
                return Err(EngineError::Rejected(
                    "You can only pass for the rest of this turn (Bogged Down).".to_owned(),
                ));
            }
            return self.prompt_pci_declaration(actor, option);
        }
        if option.starts_with("foreign-character:") {
            self.next_action_duties_guard(actor)?;
            self.participation_bans_guard(actor)?;
            if self.action_option_banned(option)? {
                return Err(EngineError::Rejected(
                    "That canceled action cannot be repeated this turn.".to_owned(),
                ));
            }
            if self.bogged_down(actor) {
                return Err(EngineError::Rejected(
                    "You can only pass for the rest of this turn (Bogged Down).".to_owned(),
                ));
            }
            return self.start_foreign_character_action(actor, option);
        }
        if option.starts_with("release-recovery:") {
            self.action_answer_preamble(actor, option)?;
            return self.release_recovery_constraint(actor, option);
        }
        if option.starts_with("host-boost:") {
            self.next_action_duties_guard(actor)?;
            self.participation_bans_guard(actor)?;
            if self.bogged_down(actor) {
                return Err(EngineError::Rejected(
                    "You can only pass for the rest of this turn (Bogged Down).".to_owned(),
                ));
            }
            return self.use_host_boost(actor, option);
        }
        if let Some(hosted) = option.strip_prefix("host-tool:") {
            self.next_action_duties_guard(actor)?;
            self.participation_bans_guard(actor)?;
            if self.bogged_down(actor) {
                return Err(EngineError::Rejected(
                    "You can only pass for the rest of this turn (Bogged Down).".to_owned(),
                ));
            }
            return self.begin_host_tool(actor, hosted);
        }
        if let Some(id) = option.strip_prefix("activate:") {
            self.next_action_duties_guard(actor)?;
            self.participation_bans_guard(actor)?;
            if self.action_option_banned(option)? {
                return Err(EngineError::Rejected(
                    "That canceled action cannot be repeated this turn.".to_owned(),
                ));
            }
            if self.bogged_down(actor) {
                return Err(EngineError::Rejected(
                    "You can only pass for the rest of this turn (Bogged Down).".to_owned(),
                ));
            }
            return self.begin_activate(actor, id);
        }
        if option.starts_with("retrieve-card:") {
            self.next_action_duties_guard(actor)?;
            self.participation_bans_guard(actor)?;
            if self.action_option_banned(option)? {
                return Err(EngineError::Rejected(
                    "That canceled action cannot be repeated this turn.".to_owned(),
                ));
            }
            if self.bogged_down(actor) {
                return Err(EngineError::Rejected(
                    "You can only pass for the rest of this turn (Bogged Down).".to_owned(),
                ));
            }
            let source = self
                .character_action_sources(actor, None)?
                .into_iter()
                .find(|card| {
                    option == format!("retrieve-card:{}:{}", card.id, card.entry_generation)
                })
                .map(|card| card.id.clone());
            let legal = match source.as_ref().and_then(|id| self.state.instances.get(id)) {
                Some(card) => self.character_retrieval_legal(actor, card)?,
                None => false,
            };
            let Some(source) = source.filter(|_| legal) else {
                return Err(EngineError::Rejected(
                    "That retrieval is unavailable.".to_owned(),
                ));
            };
            return self.begin_character_retrieval(actor, &source, None);
        }
        if option.starts_with("duplicate-drakh-search:") {
            guard(self.state.substep == "mercenary", "duplicateDrakhSearchLegal")?;
            self.action_answer_preamble(actor, option)?;
            let source = self.hand(actor)?.into_iter().find(|card| {
                option == format!("duplicate-drakh-search:{}:{}", card.id, card.entry_generation)
            });
            if let Some(card) = source
                && self.duplicate_drakh_search_legal(actor, card)?
            {
                return unsupported("duplicateDrakhSearchLegal");
            }
            return Err(EngineError::Rejected("That duplicate search is unavailable.".to_owned()));
        }
        if let Some(recovery) = option.strip_prefix("recovery:") {
            self.action_answer_preamble(actor, option)?;
            return self.begin_self_discard_recovery(actor, recovery);
        }
        if option.starts_with("drakh-pawn-conflict:") {
            self.action_answer_preamble(actor, option)?;
            return self.begin_drakh_pawn_conflict(actor, option);
        }
        if option != "pass" {
            return self.resolve_minor_action(actor, option);
        }
        self.next_action_duties_guard(actor)?;
        self.action_pass_duties_guard(actor)?;
        // activeTurnRules("bogged-down"): each live rule records the pass.
        let live: Vec<usize> = {
            let active = self.active_turn_rules(TurnRuleKind::BoggedDown);
            self.state
                .turn_rules
                .iter()
                .flatten()
                .enumerate()
                .filter(|(_, rule)| active.iter().any(|entry| std::ptr::eq(*entry, *rule)))
                .map(|(index, _)| index)
                .collect()
        };
        if let Some(rules) = self.state.turn_rules.as_mut() {
            for (index, rule) in rules.iter_mut().enumerate() {
                if live.contains(&index) && !rule.passed_seats.iter().any(|seat| seat == actor) {
                    rule.passed_seats.push(actor.to_owned());
                }
            }
        }
        let summary = format!("{} passes.", self.name(actor));
        self.log("public", &summary, None)?;
        let sequence = self.state.sequence;
        self.faction_mut(actor)?.last_pass_sequence = Some(sequence);
        self.note_chance(actor, false)?;
        self.defer(actor, false, PremonitionReplaysResumeStackType::AfterAction)?;
        self.queue_chaos(actor)
    }

    // ts: Engine.resolveActionNative, the smaller answers
    // ts: Engine.releaseRecoveryConstraint
    fn release_recovery_constraint(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        if !self.recovery_release_options(actor)?.iter()
            .any(|entry| entry.get("id").and_then(Value::as_str) == Some(option))
        {
            return Err(EngineError::Rejected("That recovery release is no longer legal.".to_owned()));
        }
        let mut fields = option.split(':').skip(1);
        let source = fields.next().ok_or_else(|| EngineError::Invariant("recovery release source"))?;
        let _source_generation = fields.next();
        let host = fields.next().ok_or_else(|| EngineError::Invariant("recovery release host"))?;
        let _host_generation = fields.next();
        let quoted = fields.next().ok_or_else(|| EngineError::Invariant("recovery release price"))?;
        let method = fields.next().ok_or_else(|| EngineError::Invariant("recovery release method"))?;
        let price = quoted.parse::<f64>()
            .map_err(|_| EngineError::Invariant("nonnumeric recovery release price"))?;
        match method {
            "return" | "discard" => {
                if let Some(error) = self.pay_influence(actor, price)? {
                    return Err(EngineError::Rejected(error));
                }
            }
            "purge" => {
                let amount = quoted.parse::<i64>()
                    .map_err(|_| EngineError::Invariant("noninteger recovery release purge"))?;
                self.begin_card_action(host, "release-recovery")?;
                let op = serde_json::from_value(serde_json::json!({
                    "op": "purgeMark", "mark": "destiny", "amount": amount,
                })).map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
                if self.effect_source_applies(self.instance(source)?, self.instance(host)?, Some(actor), &[])? {
                    self.apply_ops(actor, source, &[op], &[host.to_owned()])?;
                }
            }
            _ => return Err(EngineError::Invariant("unknown recovery release method")),
        }
        self.remove_instance(source, ZoneName::Discard)?;
        if method == "return" {
            self.move_zone(source, ZoneName::Hand)?;
            let card = self.instance_mut(source)?;
            card.face_down = true;
            card.controller_seat.clone_from(&card.owner_seat);
        }
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    fn resolve_minor_action(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        type Answer = fn(&mut Engine, &str, &str) -> EngineResult<()>;
        // `true` hands the answer the whole option, otherwise what follows the prefix.
        let answers: [(&str, bool, Answer); 11] = [
            ("assist:", true, Engine::assist),
            ("heal:", false, Engine::heal),
            ("repair:", false, Engine::begin_fleet_repair),
            ("promote:", false, Engine::begin_promote),
            ("action-duty:", true, Engine::pay_action_duty),
            ("place:", false, Engine::place_contingency),
            ("reveal-action:", true, Engine::reveal_action_contingency),
            ("reveal-agenda:", false, Engine::reveal_agenda),
            ("replace-homeworld:", true, Engine::replace_homeworld),
            ("crusade-draw:", false, Engine::crusade_draw),
            ("attachment-action:", false, Engine::begin_quarantine_action),
        ];
        if option.starts_with("replace-free:") {
            self.action_answer_preamble(actor, option)?;
            return self.replace_option(actor, option, true);
        }
        if option.starts_with("replace:") {
            self.action_answer_preamble(actor, option)?;
            return self.replace_option(actor, option, false);
        }
        for (prefix, whole, answer) in answers {
            if let Some(rest) = option.strip_prefix(prefix) {
                self.action_answer_preamble(actor, option)?;
                return answer(self, actor, if whole { option } else { rest });
            }
        }
        unsupported("resolveActionNative: an action other than pass")
    }

    pub(crate) fn faction_mut(&mut self, seat_id: &str) -> EngineResult<&mut crate::model::FactionState> {
        self.state
            .factions
            .iter_mut()
            .find(|entry| entry.seat_id == seat_id)
            .ok_or_else(|| EngineError::Rejected(format!("Unknown seat {seat_id}")))
    }

    /// `activateParticipationBans`: a ban this seat announced would become active.
    pub(crate) fn participation_bans_guard(&self, actor: &str) -> EngineResult<()> {
        guard(
            self.state
                .participation_effects
                .iter()
                .flatten()
                .any(|effect| effect.source_seat == actor && !self.milashi_participation_effect(effect)),
            "activateParticipationBans",
        )
    }

    /// Other untranslated duties that bind a seat's next action.
    pub(crate) fn next_action_duties_guard(&self, actor: &str) -> EngineResult<()> {
        let acting = self.state.phase == PhaseName::Action;
        guard(
            acting && self.state.substep != "mercenary" && self.feint_duty_exists(actor),
            "feintSheridans",
        )?;
        let turn = self.state.turn;
        guard(
            acting
                && self.state.conflicts.iter().any(|conflict| {
                    conflict.initiator_seat == actor
                        && conflict.status == ConflictStateStatus::Initiated
                        && conflict.declaration_blanked_at_reveal != Some(true)
                        && conflict
                            .agenda_victory_war_vote
                            .as_ref()
                            .is_some_and(|vote| vote.turn == turn && !vote.called)
                }),
            "agendaVictoryWarCrimesDue",
        )?;
        Ok(())
    }

    /// `hasMarkedFleetDuty` and `hasTensionOppositionDuty`: both need a conflict.
    fn action_pass_duties_guard(&self, actor: &str) -> EngineResult<()> {
        if self.state.conflicts.is_empty() {
            return Ok(());
        }
        let bogged = self.bogged_down(actor);
        for card in controlled(&self.state.instances, actor) {
            let Some(behavior) = self.behavior(card)? else {
                continue;
            };
            guard(
                behavior
                    .fleet
                    .as_ref()
                    .is_some_and(|fleet| fleet.marked_support_priority == Some(true)),
                "hasMarkedFleetDuty",
            )?;
            guard(
                !bogged
                    && self.in_play(card)
                    && behavior.character.as_ref().is_some_and(|character| {
                        character.must_oppose_tension_raising_conflict == Some(true)
                    }),
                "hasTensionOppositionDuty",
            )?;
        }
        Ok(())
    }

    /// The director, when `actor` is performing the current frame's selected action.
    fn foreign_director(&self, actor: &str) -> Option<String> {
        self.state
            .foreign_character_action
            .as_ref()
            .filter(|frame| {
                js::truthy_str(frame.selected_option.as_deref())
                    && frame.action_faction == actor
            })
            .map(|frame| frame.director.clone())
    }

    // ts: Engine.noteChance
    pub(crate) fn note_chance(&mut self, actor: &str, substantive: bool) -> EngineResult<()> {
        // A directed action's chance belongs to its director.
        let director = self.foreign_director(actor);
        let actor = director.as_deref().unwrap_or(actor);
        guard(
            self.state.tactical_attack.is_some()
                || self.state.coordinated_attack.is_some()
                || waiting(&self.state.attack_interruptions),
            "noteChance: an attack in progress",
        )?;
        if self
            .state
            .pawn_action
            .as_ref()
            .is_some_and(|pawn| pawn.actor == actor)
        {
            self.state.pawn_action = None;
        }
        if self.state.phase == PhaseName::Action {
            let count = self.action_chance_ordinal(actor);
            let turn = self.state.turn;
            self.state
                .action_chances
                .get_or_insert_default()
                .insert(
                    actor.to_owned(),
                    ActionChancesValue {
                        turn,
                        count: count + 1,
                    },
                )?;
        }
        if let Some(grants) = self.state.next_action_event_protections.as_mut() {
            grants.retain(|grant| grant.actor_seat != actor);
        }
        let sequence = self.state.sequence;
        self.state
            .last_chance_sequence
            .insert(actor.to_owned(), sequence)?;
        if substantive {
            let ordinal = self.state.action_ordinal.get(actor).copied().unwrap_or(0);
            self.state
                .action_ordinal
                .insert(actor.to_owned(), ordinal + 1)?;
            self.faction_mut(actor)?.last_substantive_sequence = sequence;
        }
        Ok(())
    }

    /// `finishCopiedEventChoice`: only a stored event replay of this seat does anything.
    fn copied_event_choice_guard(&self, actor: &str) -> EngineResult<()> {
        guard(
            self.state
                .premonition_replays
                .as_ref()
                .and_then(|frames| frames.last())
                .is_some_and(|frame| frame.actor == actor),
            "finishCopiedEventChoice",
        )
    }

    // ts: Engine.defer
    pub(crate) fn defer(
        &mut self,
        actor: &str,
        substantive: bool,
        kind: PremonitionReplaysResumeStackType,
    ) -> EngineResult<()> {
        self.copied_event_choice_guard(actor)?;
        self.state.resume_stack.push(PremonitionReplaysResumeStack {
            r#type: kind,
            actor: actor.to_owned(),
            substantive,
        });
        Ok(())
    }

    // ts: Engine.queueChaos
    fn queue_chaos(&mut self, actor: &str) -> EngineResult<()> {
        if !faction(&self.state, actor)?.drakh {
            return Ok(());
        }
        let sources: Vec<_> = controlled(&self.state.instances, actor)
            .filter(|card| card.chaos > 0)
            .collect();
        let mut destinations = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            let definition = self.def(card)?;
            if definition.subtypes.iter().any(|trait_| trait_ == "Drakh")
                || definition.bold_traits.iter().any(|trait_| trait_ == "Drakh")
            {
                destinations.push(card);
            }
        }
        if sources.is_empty() || destinations.is_empty() {
            return Ok(());
        }
        let mut options = Vec::new();
        for source in &sources {
            for destination in destinations.iter().filter(|card| card.id != source.id) {
                options.push(json!({
                    "id": format!("{}:{}", source.id, destination.id),
                    "label": format!(
                        "Move Chaos from {} to {}",
                        self.def(source)?.name,
                        self.def(destination)?.name
                    ),
                }));
            }
        }
        if options.is_empty() {
            return Ok(());
        }
        let partial = json!({
            "chooserSeat": actor,
            "kind": "chaos",
            "optional": false,
            "visibility": "public",
            "prompt": "Move Chaos from one card to one Drakh card.",
            "publicPrompt": format!("{} is moving Chaos.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("chaos"));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.afterAction
    pub(crate) fn after_action(&mut self, actor: &str, substantive: bool) -> EngineResult<()> {
        self.copied_event_choice_guard(actor)?;
        self.after_action_sources_guard()?;
        if self.state.status == Status::Finished {
            return Ok(());
        }
        guard(
            self.state.pending.is_none() && waiting(&self.state.holo_payment_queue),
            "promptQueuedHolo",
        )?;
        if self.state.event_ready_queue.is_some() {
            self.continue_not_dead_yet_ready()?;
        }
        if self.state.pending.is_some() || !self.state.response_queue.is_empty() {
            return Ok(());
        }
        let turn = self.state.turn;
        guard(
            self.state.instances.values().any(|card| {
                card.leaders_world_theo.as_ref().is_some_and(|grant| {
                    grant.used != Some(true)
                        && grant.generation == card.entry_generation
                        && grant.turn == turn
                })
            }),
            "afterAction: a Theo grant",
        )?;
        guard(waiting(&self.state.ongoing_mark_offers), "promptOngoingMark")?;
        guard(waiting(&self.state.mage_ready_offers), "promptMageReady")?;
        guard(
            self.state.tactical_attack.is_some(),
            "continueTacticalAttack",
        )?;
        if self.offer_not_dead_yet_recycle()? {
            return Ok(());
        }
        guard(waiting(&self.state.enhancement_draw_queue), "continueDrawAwards")?;
        self.state.ongoing_consents = None;
        self.state.media_permissions = None;
        self.state.vorlon_dream_payment = None;
        for card in self.state.instances.values_mut() {
            card.shadow_play = None;
            card.vorlon_play = None;
        }
        if self.prompt_air_restoration(actor, substantive)? {
            return Ok(());
        }
        guard(
            self.state.attack_context.is_none()
                && (self.state.coordinated_attack.is_some()
                    || waiting(&self.state.attack_interruptions)),
            "afterAction: an attack to resume",
        )?;
        if substantive {
            self.queue_chaos(actor)?;
            if self.state.pending.is_some() {
                if self.state.phase == PhaseName::Action && self.state.substep == "mercenary" {
                    self.defer(
                        actor,
                        substantive,
                        PremonitionReplaysResumeStackType::AfterMercenary,
                    )?;
                }
                return Ok(());
            }
            self.state.pass_marks = Vec::new();
        } else if !self.state.pass_marks.iter().any(|seat| seat == actor) {
            self.state.pass_marks.push(actor.to_owned());
        }
        // A planning world stops before the next seat's opportunity.
        if self.context.planning_actor.is_some() {
            return Ok(());
        }
        guard(
            self.state
                .round_final_action
                .as_ref()
                .is_some_and(|final_action| {
                    final_action.actor == actor && final_action.turn == turn
                }),
            "afterAction: a final action",
        )?;
        guard(
            self.state
                .round_forced_end
                .as_ref()
                .is_some_and(|forced| forced.actor == actor && forced.turn == turn),
            "afterAction: a forced round end",
        )?;
        let director = self.foreign_director(actor);
        if director.is_some() {
            self.state.foreign_character_action = self
                .state
                .foreign_character_action
                .take()
                .and_then(|frame| frame.parent.map(|parent| *parent));
        }
        let actor = director.as_deref().unwrap_or(actor);
        self.copied_event_choice_guard(actor)?;
        if self.state.phase == PhaseName::Action && self.state.substep == "mercenary" {
            return self.after_mercenary();
        }
        guard(
            self.state
                .immediate_action_burst
                .as_ref()
                .is_some_and(|burst| burst.actor == actor),
            "afterAction: an immediate action burst",
        )?;
        let seats = self.turn_order();
        if seats.iter().all(|seat| self.state.pass_marks.contains(seat)) {
            return self.end_action();
        }
        let count = super::helpers::length_i64(seats.len(), "afterAction seats")?;
        self.state.cursor = (self.state.cursor + 1)
            .checked_rem(count)
            .ok_or(EngineError::Invariant("afterAction: no seats"))?;
        self.prompt_action(false)
    }

    // ts: Engine.recurringThirdspaceEliminations
    /// Only a faction below Thirdspace's token count is eliminated, which is not translated yet.
    pub(crate) fn recurring_thirdspace_guard(&self) -> EngineResult<()> {
        let mut threshold = 0.0;
        for card in self.state.instances.values() {
            if self.in_play(card)
                && !card.face_down
                && self.behavior(card)?.is_some_and(|behavior| {
                    behavior.conflict.as_ref().is_some_and(|conflict| {
                        serde_json::to_value(conflict.recurring_kind)
                            .is_ok_and(|value| value == "thirdspace")
                    })
                })
            {
                let tokens = card
                    .effect_counters
                    .as_ref()
                    .and_then(|counters| counters.get("thirdspace-tokens"))
                    .map_or(0, |tokens| *tokens);
                threshold = js::max(threshold, tokens as f64);
            }
        }
        if threshold == 0.0 {
            return Ok(());
        }
        for seat in active_factions(&self.state) {
            guard(
                self.reader().effective_influence_rating(seat)? < threshold,
                "recurringEliminate",
            )?;
        }
        Ok(())
    }

    /// The Thirdspace eliminations and Trade Windfall gains `afterAction` makes first.
    fn prompt_air_restoration(&mut self, actor: &str, substantive: bool) -> EngineResult<bool> {
        loop {
            let Some(queue) = self.state.air_restoration_offers.as_mut() else { return Ok(false); };
            if queue.is_empty() {
                return Ok(false);
            }
            let offer = queue.remove(0);
            let Some(seat) = self.state.factions.iter().find(|seat| seat.seat_id == offer.recipient && !seat.eliminated)
            else { continue; };
            if offer.turn.0 != self.state.turn as f64 || seat.applied_influence == 0 {
                continue;
            }
            let choice = self.choice(json!({
                "questionSourceId":offer.source_id, "chooserSeat":seat.seat_id, "kind":"list",
                "optional":true, "visibility":"public",
                "prompt":"Something in the Air: restore 1 applied influence?",
                "publicPrompt":format!("{} may restore 1 influence.", seat.display_name),
                "options":[{"id":"restore","label":"Restore 1 influence"},{"id":"decline","label":"Decline"}],
                "min":1, "max":1,
            }), super::helpers::literal(json!({
                "flow":"air-restore", "turn":self.state.turn, "actionActor":actor, "substantive":substantive,
            }))?)?;
            self.prompt(choice);
            return Ok(true);
        }
    }

    pub(super) fn finish_air_restoration(
        &mut self, actor: &str, choice: &crate::model::PendingChoice, answer: &str,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That restoration opportunity changed.".to_owned());
        if !matches!(answer, "restore" | "decline")
            || choice.resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
        {
            return Err(changed());
        }
        let action_actor = choice.resume.get("actionActor").and_then(Value::as_str).ok_or_else(changed)?;
        let substantive = choice.resume.get("substantive").and_then(Value::as_bool).ok_or_else(changed)?;
        if answer == "restore" {
            let seat = self.faction_mut(actor)?;
            seat.applied_influence = (seat.applied_influence - 1).max(0);
        }
        self.after_action(action_actor, substantive)
    }

    fn after_action_sources_guard(&self) -> EngineResult<()> {
        self.recurring_thirdspace_guard()?;
        let mut monopoly = false;
        for card in self.state.instances.values() {
            if !self.in_play(card) {
                continue;
            }
            monopoly |= self.ongoing_kind(card)? == Some(OngoingCardPolicy::Monopoly);
        }
        guard(
            monopoly
                && self.state.event_plays.iter().any(|play| {
                    self.content
                        .definition(&play.definition_id)
                        .is_some_and(|definition| definition.name == "Trade Windfall")
                }),
            "afterAction: Trade Windfall",
        )
    }
}
