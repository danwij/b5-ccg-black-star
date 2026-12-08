//! Answering the Action Round prompt (gameplay spine, milestone 2): `resolveAction` with the pass,
//! attack, (milestone 17) support and oppose and (milestone 19) lead answers, the chance bookkeeping after them, `afterAction` and the next seat's prompt. Card-specific
//! branches are guarded as elsewhere in the spine: nothing happens unless a card or a queued entry
//! that could make TypeScript act is present, and such a case is not translated yet.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal},
};
use crate::model::{
    ActionChancesValue, CardInstance, ConflictStateStatus, MarkName, OngoingCardPolicy,
    OngoingMarkOffers, PendingChoice, PhaseName, js,
    PremonitionReplaysResumeStack, PremonitionReplaysResumeStackType, Status, TurnRuleKind, ZoneName,
};
use serde_json::{Map, Value, json};

/// `ABILITIES` of stats.ts, in its order: Left Vulnerable stores an index into it.
const VULNERABLE_ABILITIES: [&str; 5] = ["diplomacy", "intrigue", "psi", "military", "leadership"];

/// `String(value)` of a resume field.
fn value_string(value: &Value) -> String {
    value.as_str().map_or_else(|| value.to_string(), str::to_owned)
}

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
    // ts: Engine.removeMessiah
    fn remove_messiah(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let Some((target_id, base, marks)) = self.messiah_removal(actor, self.instance(source_id)?)? else {
            return Err(EngineError::Rejected("That Messiah Effect removal cannot be paid.".to_owned()));
        };
        let source_generation = self.instance(source_id)?.entry_generation;
        let target_generation = self.instance(&target_id)?.entry_generation;
        let mut chosen: Vec<(MarkName, i64)> = Vec::new();
        for index in 0..base {
            let target = self.instance(&target_id)?;
            let mut legal = Vec::new();
            for mark in &marks {
                let count = chosen.iter().find(|(chosen, _)| chosen == mark).map_or(0, |(_, count)| *count);
                if self.simple_purgeable_total(target, *mark)? >= self.required_purge(actor, (count + 1) as f64)? {
                    legal.push(*mark);
                }
            }
            let mut options = Vec::new();
            for mark in &legal {
                let name = json!(mark);
                let name = name.as_str().unwrap_or_default();
                options.push(json!({"id": name, "label": format!("Purge {} {name} mark(s)",
                    js::number_to_string(self.required_purge(actor, 1.0)?))}));
            }
            let picked: Vec<Value> = chosen.iter().map(|(mark, count)| json!([mark, count])).collect();
            let parts = vec![json!(source_generation), json!(target_id), json!(target_generation), json!(self.state.turn),
                json!(base), json!(index), json!(picked)];
            let answer = self.continuity_rule_decision(actor, source_id, "messiah-purge", parts, options, false)?;
            let Some(mark) = legal.into_iter().find(|mark| json!(mark).as_str() == answer.as_deref()) else {
                return Err(EngineError::Rejected("Choose an available non-Doom mark.".to_owned()));
            };
            match chosen.iter_mut().find(|(chosen, _)| *chosen == mark) {
                Some((_, count)) => *count += 1,
                None => chosen.push((mark, 1)),
            }
        }
        for (mark, amount) in chosen {
            let op = literal(json!({"op": "purgeMark", "mark": mark, "amount": amount}))?;
            self.apply_ops(actor, source_id, &[op], std::slice::from_ref(&target_id))?;
        }
        self.remove_instance(source_id, ZoneName::Discard)?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.beginValariusSponsorship
    fn begin_valarius_sponsorship(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        if !self.valarius_sponsorship_options(actor)?.iter()
            .any(|choice| choice.get("id").and_then(Value::as_str) == Some(option))
        {
            return Err(EngineError::Rejected("That Valarius sponsorship changed.".to_owned()));
        }
        let parts: Vec<&str> = option.split(':').collect();
        let (Some(card_id), Some(source_id)) = (parts.get(1), parts.get(3)) else {
            return Err(EngineError::Rejected("That Valarius sponsorship changed.".to_owned()));
        };
        let card = self.must_control_hand(actor, card_id)?;
        let card_id = card.id.clone();
        let source = self.instance(source_id)?;
        let grant = crate::model::CardInstanceValariusFaction {
            generation: self.instance(&card_id)?.entry_generation,
            seat_id: actor.to_owned(),
            source_id: source.id.clone(),
            source_generation: source.entry_generation,
        };
        self.instance_mut(&card_id)?.valarius_faction = Some(Box::new(grant));
        self.begin_sponsor(actor, &card_id, None)
    }

    // ts: Engine.finishUnstuckReplacement
    fn finish_unstuck_replacement(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let parts: Vec<&str> = option.split(':').collect();
        let part = |index: usize| parts.get(index).copied().unwrap_or_default();
        // TypeScript's Number(text): blank is 0, a missing part never matches.
        let number = |index: usize| parts.get(index).and_then(|text| {
            let text = text.trim();
            if text.is_empty() { Some(0.0) } else { text.parse::<f64>().ok() }
        });
        let (id, incoming_id) = (part(1), part(3));
        let exact = match (self.state.instances.get(id), self.state.instances.get(incoming_id)) {
            (Some(placeholder), Some(incoming)) => {
                number(2) == Some(placeholder.entry_generation as f64)
                    && number(4) == Some(incoming.entry_generation as f64)
                    && self.unstuck_replacement_allowed(actor, id, incoming_id)?
            }
            _ => false,
        };
        if !exact {
            return Err(EngineError::Rejected("That exact replacement is not available.".to_owned()));
        }
        self.commit_unstuck_replacement(actor, id, incoming_id)?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.commitUnstuckReplacement
    pub(crate) fn commit_unstuck_replacement(&mut self, actor: &str, placeholder_id: &str, incoming_id: &str) -> EngineResult<()> {
        let placeholder = self.instance(placeholder_id)?;
        let incoming = self.instance(incoming_id)?;
        let Some(receipt) = placeholder.unstuck_in_time.as_deref().filter(|receipt| {
            super::blanking::unstuck_placeholder(Some(placeholder))
                && placeholder.controller_seat == actor
                && incoming.zone == ZoneName::Hand
                && self.zone_seat(incoming) == actor
                && incoming.definition_id == receipt.definition_id
        }) else {
            return Err(EngineError::Rejected("That exact Unstuck in Time replacement changed.".to_owned()));
        };
        let zone: ZoneName = literal(json!(receipt.zone))?;
        if let Some(need) = self.behavior(incoming)?.and_then(|rule| rule.character.as_ref().and_then(|c| c.entry_faction_marks_required.clone()))
            && !self.entry_mark_requirement_met(actor, &need, None)?
        {
            return Err(EngineError::Rejected("The replacement still needs its printed marks.".to_owned()));
        }
        let definition = self.def(incoming)?;
        // As if the placeholder had already left play.
        if !self.identity_allows_without(&definition, Some(actor), Some(placeholder_id))?
            || !self.round_control_allowed(actor, incoming)?
            || self.entry_mark_gain_prohibited(&definition, actor)?
        {
            return Err(EngineError::Rejected("That exact copy cannot enter this faction.".to_owned()));
        }
        let fee = self.agenda_round_fee(actor)?;
        if let Some(error) = self.reaction_card_payment(actor, incoming_id, fee)? {
            return Err(EngineError::Rejected(error));
        }
        let attachments: Vec<String> = self.reader().attached_cards(placeholder_id).into_iter()
            .filter(|card| self.in_play(card))
            .map(|card| card.id.clone())
            .collect();
        let transition = std::mem::replace(&mut self.context.unstuck_transition, true);
        let moved = self.move_zone(placeholder_id, ZoneName::Removed);
        self.context.unstuck_transition = transition;
        moved?;
        self.instance_mut(incoming_id)?.marks = literal(json!({}))?;
        let entry = std::mem::replace(&mut self.context.unstuck_entry, true);
        let entered = self.enter_play_by(incoming_id, zone, actor, actor, super::entry::EntryMethod::Replace { explicit: true });
        self.context.unstuck_entry = entry;
        entered?;
        let generation = self.instance(incoming_id)?.entry_generation;
        for attachment_id in attachments {
            let contingency = self.def(self.instance(&attachment_id)?)?.primary_type == crate::model::CardType::Contingency;
            let attachment = self.instance_mut(&attachment_id)?;
            attachment.attached_to = Some(incoming_id.to_owned());
            if contingency {
                attachment.contingency_host_generation = Some(generation);
            }
            if let Some(selection) = attachment.host_ability_selection.as_mut() {
                selection.host_generation = generation;
            }
            if let Some(snapshot) = attachment.host_ability_snapshot.as_mut() {
                snapshot.host_generation = generation;
            }
            if let Some(control) = attachment.aftermath_control.as_mut() {
                control.host_generation = generation;
            }
        }
        let summary = format!(
            "{} replaces the Unstuck in Time placeholder with an exact {}.",
            self.name(actor),
            self.def(self.instance(incoming_id)?)?.name
        );
        self.log("public", &summary, None)
    }

    // ts: Engine.bidLoyalty
    fn bid_loyalty(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        if !self.loyalty_bid_options(actor)?.iter().any(|choice| choice.get("id").and_then(Value::as_str) == Some(option)) {
            return Err(EngineError::Rejected("That Conflicting Loyalties promotion is unavailable.".to_owned()));
        }
        let mut parts = option.split(':').skip(1);
        let contest_id = parts.next().unwrap_or_default().to_owned();
        let card_id = parts.next().unwrap_or_default().to_owned();
        let turn = self.state.turn;
        let card = self.instance_mut(&card_id)?;
        card.loyalty_pending_bid = Some(Box::new(crate::model::CardInstanceLoyaltyPendingBid {
            contest_id,
            generation: card.entry_generation,
            actor: actor.to_owned(),
            turn,
        }));
        self.begin_promote(actor, &card_id)
    }

    // ts: Engine.resolveAction
    /// The performer records decide whose credit the action gets.
    pub(crate) fn resolve_action(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        self.resolve_action_as(actor, option, false)
    }

    /// `resolveAction(actor, option, mercenary)`: the mercenary form refreshes the mercenary menu.
    pub(crate) fn resolve_action_as(&mut self, actor: &str, option: &str, mercenary: bool) -> EngineResult<()> {
        if option.starts_with("valarius-sponsor:") {
            return self.begin_valarius_sponsorship(actor, option);
        }
        if option.starts_with("unstuck-replace:") {
            return self.finish_unstuck_replacement(actor, option);
        }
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
            let previous_mercenary = std::mem::replace(&mut self.context.mercenary_options, mercenary);
            let refreshed = self.action_options(actor);
            self.context.mercenary_options = previous_mercenary;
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
        if self.state.substep != "mercenary" && option.starts_with("loyalty-bid:") {
            return self.bid_loyalty(actor, option);
        }
        if self.state.substep != "mercenary" && option.starts_with("weakness-aid:") {
            return self.use_weakness(actor, option);
        }
        if !option.starts_with("loyalty-bid:") && !option.starts_with("weakness-aid:") {
            self.feint_option_allowed(actor, option)?;
        }
        if self.state.substep != "mercenary" && !option.starts_with("loyalty-bid:") && !option.starts_with("weakness-aid:")
            && let Some(conflict) = self.war_crimes_conflict(actor)
            && option != format!("war-crimes-vote:{}", conflict.id)
        {
            return Err(EngineError::Rejected("Your next action must call the War Crimes Trial vote.".to_owned()));
        }
        let duties = self.krantz_duties(actor)?;
        if !duties.is_empty() {
            self.next_action_duties_guard(actor)?;
            if !duties.iter().any(|duty| duty == option) {
                return Err(EngineError::Rejected(
                    "Major Krantz must oppose a Babylon 4 conflict as your first action.".to_owned(),
                ));
            }
        }
        if let Some(conflict) = option.strip_prefix("war-crimes-vote:").filter(|_| self.state.substep != "mercenary") {
            self.activate_participation_bans(actor)?;
            if self.action_option_banned(option)? {
                return Err(EngineError::Rejected("That canceled action cannot be repeated this turn.".to_owned()));
            }
            if self.state.substep != "mercenary" && self.bogged_down(actor) {
                return Err(EngineError::Rejected("You can only pass for the rest of this turn (Bogged Down).".to_owned()));
            }
            return self.call_war_crimes_vote(actor, conflict);
        }
        if option.starts_with("psi-bid:") {
            self.next_action_duties_guard(actor)?;
            self.activate_participation_bans(actor)?;
            if self.action_option_banned(option)? {
                return Err(EngineError::Rejected("That canceled action cannot be repeated this turn.".to_owned()));
            }
            if self.state.substep != "mercenary" && self.bogged_down(actor) {
                return Err(EngineError::Rejected("You can only pass for the rest of this turn (Bogged Down).".to_owned()));
            }
            return self.begin_psi_influence_bid(actor, option);
        }
        if self.state.substep != "mercenary" && option.starts_with("machine-sacrifice:") {
            self.next_action_duties_guard(actor)?;
            self.activate_participation_bans(actor)?;
            if self.action_option_banned(option)? {
                return Err(EngineError::Rejected("That canceled action cannot be repeated this turn.".to_owned()));
            }
            if self.state.substep != "mercenary" && self.bogged_down(actor) {
                return Err(EngineError::Rejected("You can only pass for the rest of this turn (Bogged Down).".to_owned()));
            }
            return self.late_conflict_machine_action(actor, option);
        }
        if option.starts_with("attack:") {
            self.next_action_duties_guard(actor)?;
            return self.attack_option(actor, option);
        }
        if is_participation(option) || option.starts_with("lead:") || option.starts_with("alyt:") {
            self.next_action_duties_guard(actor)?;
            self.activate_participation_bans(actor)?;
            if self.action_option_banned(option)? {
                return Err(EngineError::Rejected(
                    "That canceled action cannot be repeated this turn.".to_owned(),
                ));
            }
            if self.state.substep != "mercenary" && self.bogged_down(actor) {
                return Err(EngineError::Rejected(
                    "You can only pass for the rest of this turn (Bogged Down).".to_owned(),
                ));
            }
            let alyt = option.strip_prefix("alyt:");
            if let Some(pair) = option.strip_prefix("lead:").or(alyt) {
                // A missing part names no card, which `lead` rejects as TypeScript does.
                let mut parts = pair.split(':');
                let character = parts.next().unwrap_or_default();
                let fleet = parts.next().unwrap_or_default();
                return self.lead(actor, character, fleet, alyt.is_some(), None);
            }
            return self.participate(actor, option);
        }
        if let Some(id) = option.strip_prefix("promote-lorien:") {
            self.next_action_duties_guard(actor)?;
            self.activate_participation_bans(actor)?;
            if self.state.substep != "mercenary" && self.bogged_down(actor) {
                return Err(EngineError::Rejected("You can only pass for the rest of this turn (Bogged Down).".to_owned()));
            }
            return self.prompt_lorien_promotion(actor, id);
        }
        if let Some(id) = option.strip_prefix("sponsor:") {
            self.next_action_duties_guard(actor)?;
            if self.prepare_dark_legacy(actor, id, "action", option)? {
                return Ok(());
            }
            self.activate_participation_bans(actor)?;
            if self.action_option_banned(option)? {
                return Err(EngineError::Rejected(
                    "That canceled action cannot be repeated this turn.".to_owned(),
                ));
            }
            if self.state.substep != "mercenary" && self.bogged_down(actor) {
                return Err(EngineError::Rejected(
                    "You can only pass for the rest of this turn (Bogged Down).".to_owned(),
                ));
            }
            return self.begin_sponsor(actor, id, None);
        }
        if let Some(plan) = option.strip_prefix("ability-permission:") {
            let (id, payer) = plan.split_once(':').unwrap_or((plan, ""));
            return self.begin_ability_action(actor, id, payer);
        }
        if let Some(id) = option.strip_prefix("play:") {
            self.next_action_duties_guard(actor)?;
            if self.prepare_dark_legacy(actor, id, "action", option)? {
                return Ok(());
            }
            if self.state.substep == "mercenary"
                && let Some(card) = self.state.instances.get(id)
                && self.behavior(card)?.and_then(|behavior| behavior.event.as_ref()
                    .and_then(|event| event.immediate_conflict_declaration)).unwrap_or(false)
            {
                return Err(EngineError::Rejected("Secret Strike cannot be played as a mercenary action.".to_owned()));
            }
            self.activate_participation_bans(actor)?;
            if self.action_option_banned(option)? {
                return Err(EngineError::Rejected(
                    "That canceled action cannot be repeated this turn.".to_owned(),
                ));
            }
            if self.state.substep != "mercenary" && self.bogged_down(actor) {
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
            self.activate_participation_bans(actor)?;
            if self.action_option_banned(option)? {
                return Err(EngineError::Rejected(
                    "That canceled action cannot be repeated this turn.".to_owned(),
                ));
            }
            if self.state.substep != "mercenary" && self.bogged_down(actor) {
                return Err(EngineError::Rejected(
                    "You can only pass for the rest of this turn (Bogged Down).".to_owned(),
                ));
            }
            return self.prompt_pci_declaration(actor, option);
        }
        if option.starts_with("foreign-character:") {
            self.next_action_duties_guard(actor)?;
            self.activate_participation_bans(actor)?;
            if self.action_option_banned(option)? {
                return Err(EngineError::Rejected(
                    "That canceled action cannot be repeated this turn.".to_owned(),
                ));
            }
            if self.state.substep != "mercenary" && self.bogged_down(actor) {
                return Err(EngineError::Rejected(
                    "You can only pass for the rest of this turn (Bogged Down).".to_owned(),
                ));
            }
            return self.start_foreign_character_action(actor, option);
        }
        if option.starts_with("messiah-remove:") {
            self.action_answer_preamble(actor, option)?;
            let source = self.state.instances.values()
                .find(|card| option == format!("messiah-remove:{}:{}", card.id, card.entry_generation))
                .map(|card| card.id.clone())
                .ok_or_else(|| EngineError::Rejected("That Messiah Effect entry is gone.".to_owned()))?;
            return self.remove_messiah(actor, &source);
        }
        if option.starts_with("release-recovery:") {
            self.action_answer_preamble(actor, option)?;
            return self.release_recovery_constraint(actor, option);
        }
        if option.starts_with("host-boost:") {
            self.next_action_duties_guard(actor)?;
            self.activate_participation_bans(actor)?;
            if self.state.substep != "mercenary" && self.bogged_down(actor) {
                return Err(EngineError::Rejected(
                    "You can only pass for the rest of this turn (Bogged Down).".to_owned(),
                ));
            }
            return self.use_host_boost(actor, option);
        }
        if let Some(hosted) = option.strip_prefix("host-tool:") {
            self.next_action_duties_guard(actor)?;
            self.activate_participation_bans(actor)?;
            if self.state.substep != "mercenary" && self.bogged_down(actor) {
                return Err(EngineError::Rejected(
                    "You can only pass for the rest of this turn (Bogged Down).".to_owned(),
                ));
            }
            return self.begin_host_tool(actor, hosted);
        }
        if let Some(id) = option.strip_prefix("activate:") {
            self.next_action_duties_guard(actor)?;
            self.activate_participation_bans(actor)?;
            if self.action_option_banned(option)? {
                return Err(EngineError::Rejected(
                    "That canceled action cannot be repeated this turn.".to_owned(),
                ));
            }
            if self.state.substep != "mercenary" && self.bogged_down(actor) {
                return Err(EngineError::Rejected(
                    "You can only pass for the rest of this turn (Bogged Down).".to_owned(),
                ));
            }
            return self.begin_activate(actor, id);
        }
        if option.starts_with("restore-race-stat:") {
            self.action_answer_preamble(actor, option)?;
            return self.resolve_restore_race_stat(actor, option);
        }
        if option.starts_with("fleet-recover:") {
            self.action_answer_preamble(actor, option)?;
            return self.begin_fleet_recovery(actor, option);
        }
        if option.starts_with("retrieve-card:") {
            self.next_action_duties_guard(actor)?;
            self.activate_participation_bans(actor)?;
            if self.action_option_banned(option)? {
                return Err(EngineError::Rejected(
                    "That canceled action cannot be repeated this turn.".to_owned(),
                ));
            }
            if self.state.substep != "mercenary" && self.bogged_down(actor) {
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
        if ["normal-race-sponsor:", "normal-race-promote:", "fixed-promote:"]
            .iter()
            .any(|prefix| option.starts_with(prefix))
        {
            self.action_answer_preamble(actor, option)?;
            let Some(plan) = self
                .alternate_pricing_plans(actor)?
                .into_iter()
                .find(|plan| plan.id == option)
            else {
                return Err(EngineError::Rejected(
                    "That alternate price is unavailable.".to_owned(),
                ));
            };
            let sponsor = matches!(plan.policy, crate::model::CardInstanceAlternatePrice::Disaffected(_))
                && !option.starts_with("normal-race-promote:");
            self.instance_mut(&plan.card)?.alternate_price = Some(plan.policy);
            return if sponsor {
                self.begin_sponsor(actor, &plan.card, None)
            } else {
                self.begin_promote(actor, &plan.card)
            };
        }
        if let Some(card_id) = option.strip_prefix("drakh:") {
            self.action_answer_preamble(actor, option)?;
            return self.sponsor_drakh(actor, card_id, None);
        }
        if option.starts_with("duplicate-drakh-search:") {
            self.action_answer_preamble(actor, option)?;
            let source = self.hand(actor)?.into_iter().find(|card| {
                option == format!("duplicate-drakh-search:{}:{}", card.id, card.entry_generation)
            });
            let card = match source {
                Some(card) if self.duplicate_drakh_search_legal(actor, card)? => card,
                _ => return Err(EngineError::Rejected("That duplicate search is unavailable.".to_owned())),
            };
            let (id, generation, name) = (card.id.clone(), card.entry_generation, self.def(card)?.name.clone());
            self.remove_instance(&id, ZoneName::Discard)?;
            let request = literal(json!({"actor": actor, "sourceId": id, "filter": "different-ambassador",
                "doomedTrace": {"sourceId": id, "sourceGeneration": generation}, "excludeName": name}))?;
            self.state.character_searches.get_or_insert_default().push(request);
            self.note_chance(actor, true)?;
            return self.after_action(actor, true);
        }
        if option.starts_with("reaction-action:") {
            self.action_answer_preamble(actor, option)?;
            return self.begin_reaction_action(actor, option);
        }
        if option.starts_with("support-shadowwatch:") {
            self.action_answer_preamble(actor, option)?;
            return self.resolve_shadowwatch(actor, option);
        }
        if ["leaders-burn-sponsor:", "leaders-burn-war:", "leaders-hive:", "leaders-kosh:", "leaders-theo:"]
            .iter().any(|prefix| option.starts_with(prefix))
        {
            self.action_answer_preamble(actor, option)?;
            return self.leaders_world_action(actor, option);
        }
        if option.starts_with("sanctity:") {
            self.action_answer_preamble(actor, option)?;
            return self.begin_sanctity(actor, option);
        }
        if option.starts_with("martial-law:") {
            self.action_answer_preamble(actor, option)?;
            return self.resolve_martial_law(actor, option);
        }
        if option == "racial-command" {
            self.action_answer_preamble(actor, option)?;
            return self.begin_racial_command(actor);
        }
        if option == "anti-psi" {
            self.action_answer_preamble(actor, option)?;
            return self.begin_anti_psi(actor);
        }
        if option.starts_with("recovery-service:") {
            self.action_answer_preamble(actor, option)?;
            return self.begin_service_action(actor, option);
        }
        if let Some(source) = option.strip_prefix("persist-oblivion:") {
            self.action_answer_preamble(actor, option)?;
            return self.persist_oblivion(actor, source);
        }
        if let Some(recovery) = option.strip_prefix("recovery:") {
            self.action_answer_preamble(actor, option)?;
            return self.begin_self_discard_recovery(actor, recovery);
        }
        if option.starts_with("drakh-first-conflict:") {
            self.action_answer_preamble(actor, option)?;
            return self.begin_drakh_first_conflict(actor, option);
        }
        if option.starts_with("drakh-exchange:") {
            self.action_answer_preamble(actor, option)?;
            return self.begin_drakh_exchange(actor, option);
        }
        if option.starts_with("pawn-action:") {
            self.action_answer_preamble(actor, option)?;
            return self.begin_pawn_action(actor, option);
        }
        if option.starts_with("drakh-pawn-conflict:") {
            self.action_answer_preamble(actor, option)?;
            return self.begin_drakh_pawn_conflict(actor, option);
        }
        if option != "pass" {
            return self.resolve_minor_action(actor, option);
        }
        self.next_action_duties_guard(actor)?;
        let mercenary = self.state.substep == "mercenary";
        if !mercenary {
            self.action_pass_duties_guard(actor)?;
        }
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
        let after = if mercenary {
            PremonitionReplaysResumeStackType::AfterMercenary
        } else {
            PremonitionReplaysResumeStackType::AfterAction
        };
        self.defer(actor, false, after)?;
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
        let source = fields.next().ok_or(EngineError::Invariant("recovery release source"))?;
        let _source_generation = fields.next();
        let host = fields.next().ok_or(EngineError::Invariant("recovery release host"))?;
        let _host_generation = fields.next();
        let quoted = fields.next().ok_or(EngineError::Invariant("recovery release price"))?;
        let method = fields.next().ok_or(EngineError::Invariant("recovery release method"))?;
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
        let answers: [(&str, bool, Answer); 26] = [
            ("sortie:", false, Engine::use_sortie),
            ("consultants-store:", true, Engine::consultants_store_option),
            ("consultants-deploy:", false, Engine::consultants_deploy),
            ("tension-support:", false, Engine::begin_tension_support),
            ("global-draw:", false, Engine::begin_global_draw),
            ("bureaucratic-counter:", true, Engine::begin_ongoing_counter),
            ("assist:", true, Engine::assist),
            ("heal:", false, Engine::heal),
            ("repair:", false, Engine::begin_fleet_repair),
            ("isa-repair:", false, Engine::begin_isa_ambassador_repair),
            ("promote:", false, Engine::begin_promote),
            ("promote-location:", true, Engine::promote_from_location),
            ("action-duty:", true, Engine::pay_action_duty),
            ("place:", false, Engine::place_contingency),
            ("reveal-action:", true, Engine::reveal_action_contingency),
            ("reveal-agenda:", false, Engine::reveal_agenda),
            ("replace-homeworld:", true, Engine::replace_homeworld),
            ("crusade-draw:", false, Engine::crusade_draw),
            ("council-call:", false, Engine::begin_council_host_call),
            ("attachment-action:", false, Engine::begin_quarantine_action),
            ("united-fleet:", false, Engine::begin_united_fleet),
            ("shadow-entry:", false, Engine::copy_entry_shadow_act),
            ("copy-net:", false, Engine::copy_entry_net_prompt),
            ("control-bid:", false, Engine::finish_control_bid),
            ("char-control-bid:", true, Engine::finish_character_open_control),
            ("purge-control:", false, Engine::finish_purge_mark_control),
        ];
        if option.starts_with("entry-promotion:start:") || option.starts_with("entry-promotion:finish:")
            || option.starts_with("entry-promotion:rumor:")
        {
            self.action_answer_preamble(actor, option)?;
            return self.delenn_entry_promotion(actor, option);
        }
        if option == "build" || option.starts_with("build:") {
            self.action_answer_preamble(actor, option)?;
            return self.build(actor, option.strip_prefix("build:"));
        }
        if option.starts_with("replace-free:") {
            self.action_answer_preamble(actor, option)?;
            return self.replace_option(actor, option, true);
        }
        if option.starts_with("replace:") {
            self.action_answer_preamble(actor, option)?;
            return self.replace_option(actor, option, false);
        }
        if let Some(id) = option.strip_prefix("return-enhancement:") {
            self.action_answer_preamble(actor, option)?;
            return self.return_host_enhancement(actor, id);
        }
        if option.starts_with("free-repair:") {
            self.action_answer_preamble(actor, option)?;
            return self.free_repair(actor, option);
        }
        if let Some(id) = option.strip_prefix("bid:") {
            self.action_answer_preamble(actor, option)?;
            return self.mercenary_bid(actor, id);
        }
        if let Some(id) = option.strip_prefix("bank-source-chaos:") {
            self.action_answer_preamble(actor, option)?;
            return self.begin_source_chaos_bank(actor, id);
        }
        if let Some(id) = option.strip_prefix("vulnerable:") {
            self.action_answer_preamble(actor, option)?;
            return self.begin_vulnerable(actor, id);
        }
        if let Some(id) = option.strip_prefix("babylon-transfer:") {
            self.action_answer_preamble(actor, option)?;
            return self.babylon_transfer(actor, id);
        }
        // TypeScript has no action branch for a conflict declaration: it falls through to the end.
        if option.starts_with("declare:") {
            self.action_answer_preamble(actor, option)?;
            return Err(EngineError::Rejected("That action is not implemented.".to_owned()));
        }
        for (prefix, whole, answer) in answers {
            if let Some(rest) = option.strip_prefix(prefix) {
                self.action_answer_preamble(actor, option)?;
                return answer(self, actor, if whole { option } else { rest });
            }
        }
        Err(EngineError::unsupported_named(
            "resolveActionNative: an action other than pass",
            option.split(':').next().unwrap_or(option),
        ))
    }

    // ts: Engine.resolveActionNative, "return-enhancement:"
    fn return_host_enhancement(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        let legal = match self.state.instances.get(id) {
            Some(source) => self.can_return_host_enhancement(actor, source)?,
            None => false,
        };
        if !legal {
            return Err(EngineError::Rejected("That enhancement cannot be returned by you.".to_owned()));
        }
        let hosts = self.shared_enhancement_hosts(self.instance(id)?)?;
        self.remove_instance(id, ZoneName::Discard)?;
        self.move_zone(id, ZoneName::Hand)?;
        let card = self.instance_mut(id)?;
        card.face_down = true;
        card.controller_seat.clone_from(&card.owner_seat);
        for host in hosts {
            self.check_neutralization(&host)?;
        }
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.sharedEnhancementHosts
    pub(crate) fn shared_enhancement_hosts(&self, source: &CardInstance) -> EngineResult<Vec<String>> {
        let grant = source
            .valarius_faction
            .as_ref()
            .filter(|grant| grant.generation == source.entry_generation);
        let Some(grant) = grant else {
            return Ok(source
                .attached_to
                .as_deref()
                .and_then(|host| self.state.instances.get(host))
                .filter(|host| self.in_play(host))
                .map(|host| vec![host.id.clone()])
                .unwrap_or_default());
        };
        let mut hosts = Vec::new();
        for host in controlled(&self.state.instances, &grant.seat_id) {
            if self.in_play(host)
                && self.def(host)?.primary_type == crate::model::CardType::Fleet
                && self.loyal_to(host, Some("Centauri"))?
                && self.effect_source_applies(source, host, None, &[])?
            {
                hosts.push(host.id.clone());
            }
        }
        Ok(hosts)
    }

    // ts: Engine.beginSourceChaosBank
    fn begin_source_chaos_bank(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        let legal = match self.state.instances.get(id) {
            Some(source) => self.can_bank_source_chaos(actor, source)?,
            None => false,
        };
        if !legal {
            return Err(EngineError::Rejected("That Chaos discount is unavailable.".to_owned()));
        }
        let source = self.instance(id)?;
        let options: Vec<Value> = (0..=source.chaos)
            .map(|amount| {
                json!({"id": amount.to_string(), "label": if amount == 0 {
                    "Remove no Chaos Tokens".to_owned()
                } else {
                    format!("Remove {amount} Chaos Tokens for -{amount}")
                }})
            })
            .collect();
        let resume = Map::from_iter([
            ("flow".to_owned(), json!("source-chaos-bank")),
            ("sourceId".to_owned(), json!(source.id)),
            ("generation".to_owned(), json!(source.entry_generation)),
        ]);
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": "Choose how many of this character's Chaos Tokens to remove.",
            "publicPrompt": format!("{} is choosing a Chaos discount.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, the source-chaos-bank flow
    pub(crate) fn finish_source_chaos_bank(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let id = pending.resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let amount = option.parse::<i64>().ok().filter(|amount| amount.to_string() == option);
        let legal = match self.state.instances.get(&id) {
            Some(source) => {
                pending.resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
                    && self.can_bank_source_chaos(actor, source)?
                    && amount.is_some_and(|amount| amount >= 0 && amount <= source.chaos)
            }
            None => false,
        };
        let Some(amount) = amount.filter(|_| legal) else {
            return Err(EngineError::Rejected("That Chaos payment changed.".to_owned()));
        };
        let turn = self.state.turn;
        let action = self.begin_card_action(&id, "bank-source-chaos")?;
        let source = self.instance_mut(&id)?;
        let prior = source.source_chaos_discount.take().filter(|prior| prior.turn == turn);
        source.chaos -= amount;
        let mut grants = prior.as_ref().and_then(|prior| prior.grants.clone()).unwrap_or_default();
        grants.push(crate::model::CardInstanceSourceChaosDiscountGrants { amount, action_id: action });
        source.source_chaos_discount = Some(Box::new(crate::model::CardInstanceSourceChaosDiscount {
            amount: prior.map_or(0, |prior| prior.amount) + amount,
            turn,
            grants: Some(grants),
        }));
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.beginVulnerable
    fn begin_vulnerable(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        let legal = match self.state.instances.get(id) {
            Some(source) => self.can_use_vulnerable(actor, source)?,
            None => false,
        };
        if !legal {
            return Err(EngineError::Rejected("That aftermath action is unavailable.".to_owned()));
        }
        let source = self.instance(id)?;
        let chosen = source
            .effect_counters
            .as_ref()
            .and_then(|counters| counters.get(&format!("vulnerable-choice:{actor}:{}", self.state.turn)).copied());
        let abilities: Vec<&str> = match chosen {
            None => VULNERABLE_ABILITIES.to_vec(),
            Some(index) => usize::try_from(index)
                .ok()
                .and_then(|index| VULNERABLE_ABILITIES.get(index))
                .copied()
                .into_iter()
                .collect(),
        };
        let target_id = source.attached_to.clone().ok_or(EngineError::Invariant("Left Vulnerable without a host"))?;
        let target_generation = self.instance(&target_id)?.entry_generation;
        let options: Vec<Value> = abilities.iter().map(|ability| json!({"id": ability, "label": ability})).collect();
        let resume = Map::from_iter([
            ("flow".to_owned(), json!("vulnerable-ability")),
            ("sourceId".to_owned(), json!(id)),
            ("generation".to_owned(), json!(source.entry_generation)),
            ("targetId".to_owned(), json!(target_id)),
            ("targetGeneration".to_owned(), json!(target_generation)),
        ]);
        let choice = self.choice(json!({
            "questionSourceId": id, "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": "Choose an ambassador ability to lower this turn.",
            "publicPrompt": format!("{} is choosing an ability.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, the vulnerable-ability and vulnerable-amount flows
    pub(crate) fn finish_vulnerable(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let resume = &pending.resume;
        let source_id = resume.get("sourceId").map(value_string).unwrap_or_default();
        let target_id = resume.get("targetId").map(value_string).unwrap_or_default();
        let unchanged = match (self.state.instances.get(&source_id), self.state.instances.get(&target_id)) {
            (Some(source), Some(target)) => {
                self.can_use_vulnerable(actor, source)?
                    && resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
                    && resume.get("targetGeneration").and_then(Value::as_i64) == Some(target.entry_generation)
                    && source.attached_to.as_deref() == Some(target.id.as_str())
            }
            _ => false,
        };
        if !unchanged {
            return Err(EngineError::Rejected("That Left Vulnerable entry changed.".to_owned()));
        }
        let key = format!("vulnerable-choice:{actor}:{}", self.state.turn);
        let chosen = self
            .instance(&source_id)?
            .effect_counters
            .as_ref()
            .and_then(|counters| counters.get(&key).copied());
        let same = |ability: &str| {
            VULNERABLE_ABILITIES.contains(&ability)
                && chosen.is_none_or(|index| {
                    usize::try_from(index).ok().and_then(|index| VULNERABLE_ABILITIES.get(index)) == Some(&ability)
                })
        };
        if resume.get("flow").and_then(Value::as_str) == Some("vulnerable-ability") {
            if !same(option) {
                return Err(EngineError::Rejected("Choose the same ability for this turn.".to_owned()));
            }
            let maximum = super::helpers::safe_integer(
                (self.payment_spendable(faction(&self.state, actor)?)? / 3.0).floor(),
                "a Left Vulnerable maximum",
            )?;
            let options: Vec<Value> = (1..=maximum)
                .map(|n| json!({"id": n.to_string(), "label": format!("Apply {}; lower {option} by {n}", n * 3)}))
                .collect();
            let mut next: Map<String, Value> = resume.iter().map(|(key, value)| (key.clone(), value.clone())).collect();
            next.insert("flow".to_owned(), json!("vulnerable-amount"));
            next.insert("ability".to_owned(), json!(option));
            let choice = self.choice(json!({
                "questionSourceId": source_id, "chooserSeat": actor, "kind": "amount", "optional": false,
                "visibility": "public", "prompt": "Apply 3 influence per point of reduction.",
                "publicPrompt": format!("{} is choosing an influence payment.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }), next)?;
            self.prompt(choice);
            return Ok(());
        }
        let ability = resume.get("ability").and_then(Value::as_str).unwrap_or_default().to_owned();
        let amount = option.parse::<i64>().ok().filter(|amount| amount.to_string() == option && *amount >= 1);
        let Some(amount) = amount.filter(|_| same(&ability)) else {
            return Err(EngineError::Rejected("Choose a legal reduction.".to_owned()));
        };
        if let Some(error) = self.pay_influence(actor, (amount * 3) as f64)? {
            return Err(EngineError::Rejected(error));
        }
        let index = VULNERABLE_ABILITIES
            .iter()
            .position(|entry| *entry == ability)
            .ok_or(EngineError::Invariant("a Left Vulnerable ability"))?;
        let index = i64::try_from(index).map_err(|_| EngineError::Invariant("a Left Vulnerable ability index"))?;
        let source = self.instance_mut(&source_id)?;
        source.effect_counters.get_or_insert_with(Default::default).insert(key, index)?;
        let source_generation = source.entry_generation;
        let action = self.begin_card_action(&source_id, &format!("vulnerable:{actor}"))?;
        let modifier = serde_json::from_value(json!({
            "ability": ability, "amount": -amount, "sourceId": source_id, "sourceGeneration": source_generation,
            "cardActionId": action, "until": "endOfTurn", "createsPsi": false,
        }))
        .map_err(|error| EngineError::Unrepresentable(format!("a Left Vulnerable modifier: {error}")))?;
        self.instance_mut(&target_id)?.continuous.push(modifier);
        self.check_neutralization(&target_id)?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.freeRepair
    fn free_repair(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let mut fields = option.split(':').skip(1);
        let target_id = fields.next().unwrap_or_default().to_owned();
        let source_id = fields.next().unwrap_or_default().to_owned();
        let amount = match self.state.instances.get(&target_id) {
            Some(target) => match self
                .free_repair_sources(actor, target)?
                .into_iter()
                .find(|source| source.id == source_id)
            {
                Some(source) => Some(
                    self.behavior(source)?
                        .and_then(|b| b.fleet.as_ref()?.free_small_drakh_repair.as_ref().map(|repair| repair.amount))
                        .ok_or(EngineError::Invariant("a free repair source without an amount"))?,
                ),
                None => None,
            },
            None => None,
        };
        let Some(amount) = amount else {
            return Err(EngineError::Rejected("That free fleet repair is not legal.".to_owned()));
        };
        self.rotate_for_cost(&target_id, actor)?;
        let op = literal(json!({"op": "removeDamage", "kind": "normal", "amount": amount, "repair": true}))?;
        self.apply_ops(actor, &source_id, &[op], std::slice::from_ref(&target_id))?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.bid
    fn mercenary_bid(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        let mercenary = match self.state.instances.get(id) {
            Some(source) => {
                self.in_play(source)
                    && self.effective_bold_traits(source)?.iter().any(|name| {
                        name.eq_ignore_ascii_case("Mercenary") || name.eq_ignore_ascii_case("Mercenary.")
                    })
            }
            None => false,
        };
        if !mercenary {
            return Err(EngineError::Rejected("Choose an in-play Mercenary.".to_owned()));
        }
        if let Some(error) = self.pay_influence(actor, 1.0)? {
            return Err(EngineError::Rejected(error));
        }
        let seat = self.faction_mut(actor)?;
        let bid = seat
            .mercenary_bids
            .get(id)
            .copied()
            .unwrap_or(0)
            .checked_add(1)
            .ok_or(EngineError::Unsupported("bid: a bid outside native range"))?;
        seat.mercenary_bids.insert(id.to_owned(), bid)?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.resolveActionNative, "babylon-transfer:"
    fn babylon_transfer(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        let legal = match self.state.instances.get(id) {
            Some(source) => self.can_transfer_to_babylon(actor, source)?,
            None => false,
        };
        if !legal {
            return Err(EngineError::Rejected("That Babylon transfer is not legal.".to_owned()));
        }
        let source = self.instance(id)?;
        let amount = self
            .behavior(source)?
            .and_then(|b| b.agenda.as_ref()?.transfer_influence_to_babylon_per_turn)
            .ok_or(EngineError::Invariant("a Babylon transfer without an amount"))?
            .0;
        let identity_key = self.def(source)?.identity_key.clone();
        self.lose_rating(actor, amount, 3.0)?;
        let turn = self.state.turn;
        self.state
            .babylon_transfer_usage
            .get_or_insert_with(Vec::new)
            .push(crate::model::BabylonTransferUsage { seat_id: actor.to_owned(), turn, identity_key });
        self.begin_card_action(id, "babylon-transfer")?;
        let op = literal(json!({"op": "gainBabylonInfluence", "amount": crate::model::JsNumber(amount)}))?;
        self.apply_ops(actor, id, &[op], &[])?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.supportSideLabel
    pub(super) fn support_side_label(&self, conflict: &crate::model::ConflictState, actor: &str, side: &str) -> EngineResult<String> {
        let standing = self.side_standing_phrase(conflict, if conflict.multi_side { side } else { &conflict.initiator_seat })?;
        let name = self.name(side);
        // /^the\s/i
        let the = name.get(..3).is_some_and(|word| word.eq_ignore_ascii_case("the"))
            && name.get(3..).and_then(|tail| tail.chars().next()).is_some_and(char::is_whitespace);
        let faction = if the { name } else { format!("the {name}") };
        Ok(format!("Support {faction} in {} — {standing}", self.conflict_title(conflict, actor)?))
    }

    // ts: Engine.resolveActionNative, tension-support
    fn begin_tension_support(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let Some(source) = self.state.instances.get(source_id) else {
            return Err(EngineError::Rejected("That fleet cannot support a tension-lowering conflict.".to_owned()));
        };
        let entries = self.lower_tension_support_options(actor, source)?;
        if entries.is_empty() {
            return Err(EngineError::Rejected("That fleet cannot support a tension-lowering conflict.".to_owned()));
        }
        let mut options = Vec::new();
        for (id, index, side) in &entries {
            let conflict = super::helpers::at(&self.state.conflicts, *index, "conflicts")?;
            options.push(json!({"id": id, "conflictId": conflict.id, "label": self.support_side_label(conflict, actor, side)?}));
        }
        let name = self.def(source)?.name.clone();
        let generation = source.entry_generation;
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": format!("Choose which conflict and side {name} supports."),
            "publicPrompt": format!("{} is choosing which conflict and side {name} supports.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), literal(json!({"flow": "tension-fleet-support", "sourceId": source_id, "generation": generation}))?)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: the `tension-fleet-support` flow of Engine.resolveOption
    pub(crate) fn finish_tension_fleet_support(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let source_id = pending.resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let chosen = match self.state.instances.get(&source_id) {
            Some(source) if pending.resume.get("generation").and_then(Value::as_i64) == Some(source.entry_generation) => self
                .lower_tension_support_options(actor, source)?
                .into_iter()
                .find(|(id, _, _)| id == option),
            _ => None,
        };
        let Some((_, index, side)) = chosen else {
            return Err(EngineError::Rejected("That fleet support source, side or conflict changed.".to_owned()));
        };
        self.rotate_for_cost(&source_id, actor)?;
        self.begin_card_action(&source_id, "support")?;
        let source = self.instance(&source_id)?;
        let commitment = crate::model::Commitment {
            monitored_cause: None,
            unpaid_conflict_modifiers: None,
            used_own_psi: None,
            attacked_during_conflict: None,
            participation_change_id: None,
            contest_suppressed_by: None,
            highest_trait_ability: None,
            card_action_id: None,
            leading_fleet_id: None,
            entry_generation: Some(source.entry_generation),
            instance_id: source.id.clone(),
            seat_id: source.controller_seat.clone(),
            side_seat: side,
            role: crate::model::CommitmentRole::Support,
            source_ability: crate::model::AbilityName::Military,
            as_ability: crate::model::AbilityName::Military,
            half_contribution: None,
        };
        super::helpers::at_mut(&mut self.state.conflicts, index, "conflicts")?.commitments.push(commitment);
        self.apply_participation_entry(index, &source_id, true, Some(crate::model::CommitmentRole::Support))?;
        self.join_fleet_leaders(index, &source_id)?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.useSortie
    /// Rotate the targeted location to oppose the Military conflict with a fifth of its Military.
    fn use_sortie(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        let policy = self
            .entry_policies(crate::model::ConflictEntryPoliciesKind::Sortie)
            .into_iter()
            .find(|policy| policy.id == id);
        let legal = match policy {
            Some(policy) => self.sortie_legal(actor, policy)?,
            None => false,
        };
        let Some(policy) = policy.filter(|_| legal) else {
            return Err(EngineError::Rejected("That Sortie action is unavailable.".to_owned()));
        };
        let target_id = policy.target_id.clone().unwrap_or_default();
        let conflict_id = policy.conflict_id.clone().unwrap_or_default();
        let card = self.instance(&target_id)?;
        let amount = js::floor(self.reader().current_ability(card, &*self.def(card)?, crate::model::AbilityName::Military)? / 5.0);
        self.rotate_for_cost(&target_id, actor)?;
        let action = self.begin_card_action(&target_id, "sortie")?;
        let previous = self.context.current_source_action_id.replace(action);
        let op = literal(json!({"op": "conflictStrength", "role": "oppose", "amount": crate::model::JsNumber(amount)}));
        let result = op.and_then(|op| self.apply_ops(actor, &target_id, &[op], &[conflict_id]));
        self.context.current_source_action_id = previous;
        result?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.useWeakness
    /// Rotate a Psi character to boost a fleet with every ability but Military while it stays rotated.
    fn use_weakness(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        if !self.weakness_actions(actor)?.iter().any(|choice| choice.get("id").and_then(Value::as_str) == Some(option)) {
            return Err(EngineError::Rejected("That Psi aid action changed.".to_owned()));
        }
        let parts: Vec<&str> = option.split(':').collect();
        let part = |index: usize| parts.get(index).copied().unwrap_or_default();
        let (character_id, fleet_id) = (part(1).to_owned(), part(3).to_owned());
        let generation = part(2).parse::<f64>().unwrap_or(f64::NAN);
        let fleet_generation = part(4).parse::<f64>().unwrap_or(f64::NAN);
        let fleet = self.instance(&fleet_id)?;
        let fleet_entry = fleet.entry_generation;
        let mut sources = Vec::new();
        for source in self.weakness_sources(actor)? {
            sources.push((source.id.clone(), source.entry_generation, self.def(source)?.name.clone()));
        }
        let source_id = match sources.as_slice() {
            [(id, _, _)] => Some(id.clone()),
            _ => {
                let options = sources.iter().map(|(id, _, name)| json!({"id": id, "label": name})).collect();
                let parts = vec![json!(self.state.turn), json!(fleet_id), json!(fleet_entry)];
                self.continuity_rule_decision(actor, &character_id, "weakness-source", parts, options, false)?
            }
        };
        let source = sources.iter().find(|(id, _, _)| Some(id) == source_id.as_ref());
        let character_entry = self.instance(&character_id)?.entry_generation;
        let Some((source_id, source_generation, _)) = source.cloned().filter(|_| {
            character_entry as f64 == generation && fleet_entry as f64 == fleet_generation
        }) else {
            return Err(EngineError::Rejected("The Psi aid entries changed.".to_owned()));
        };
        self.rotate_for_cost(&character_id, actor)?;
        let action_id = self.begin_card_action(&character_id, "weakness-aid")?;
        let action = self
            .state
            .source_actions
            .iter_mut()
            .flatten()
            .find(|action| action.id == action_id)
            .ok_or(EngineError::Invariant("the weakness-aid action"))?;
        action.weakness_aid = Some(crate::model::CardActionRecordWeaknessAid {
            source_id,
            source_generation,
            fleet_id: fleet_id.clone(),
            fleet_generation: fleet_entry,
        });
        let spec: crate::model::SustainedBoostSpec =
            literal(json!({"kind": "all", "amount": 0, "whileRotated": true}))?;
        self.start_sustained_boost(actor, &character_id, &spec, Some(&fleet_id))?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    pub(crate) fn faction_mut(&mut self, seat_id: &str) -> EngineResult<&mut crate::model::FactionState> {
        self.state
            .factions
            .iter_mut()
            .find(|entry| entry.seat_id == seat_id)
            .ok_or_else(|| EngineError::Rejected(format!("Unknown seat {seat_id}")))
    }

    // ts: Engine.activateParticipationBans. No effect recipient is in scope when an action
    // starts, so activeParticipationEffects is this turn's effects with a live action.
    pub(crate) fn activate_participation_bans(&mut self, actor: &str) -> EngineResult<()> {
        // The participation and strength scope guards stop on the effect kinds they do not read yet.
        let turn = self.state.turn;
        let live: Vec<bool> = self.state.participation_effects.iter().flatten().map(|effect| {
            effect.turn == turn
                && super::helpers::action_active(&self.state, effect.action_id.as_deref())
                && effect.kind == crate::model::ParticipationEffectKind::BanAbility
                && effect.source_seat == actor
        }).collect();
        for (effect, live) in self.state.participation_effects.iter_mut().flatten().zip(live) {
            if live {
                effect.active = Some(true);
            }
        }
        Ok(())
    }

    /// Other untranslated duties that bind a seat's next action.
    pub(crate) fn next_action_duties_guard(&self, actor: &str) -> EngineResult<()> {
        let acting = self.state.phase == PhaseName::Action;
        let turn = self.state.turn;
        guard(
            acting
                && self.state.substep != "mercenary"
                && !self.bogged_down(actor)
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

    /// `hasMarkedFleetDuty` and `hasTensionOppositionDuty`: a pass is refused while either holds.
    fn action_pass_duties_guard(&self, actor: &str) -> EngineResult<()> {
        if self.has_marked_fleet_duty(actor)? {
            return Err(EngineError::Rejected(
                "A ready fleet must support a qualifying marked Military conflict before passing.".to_owned(),
            ));
        }
        if self.has_tension_opposition_duty(actor)? {
            return Err(EngineError::Rejected(
                "A ready character must oppose a tension-raising conflict before you can pass.".to_owned(),
            ));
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
        if self.state.tactical_attack.as_ref().is_some_and(|attack| attack.started) {
            return Ok(());
        }
        if self
            .state
            .coordinated_attack
            .as_ref()
            .is_some_and(|joint| joint.phase != crate::model::CoordinatedAttackPhase::Event)
        {
            return Ok(());
        }
        if waiting(&self.state.attack_interruptions) {
            return Ok(());
        }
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

    // ts: Engine.defer
    pub(crate) fn defer(
        &mut self,
        actor: &str,
        substantive: bool,
        kind: PremonitionReplaysResumeStackType,
    ) -> EngineResult<()> {
        if self.finish_copied_event_choice(actor)? {
            return Ok(());
        }
        self.state.resume_stack.push(PremonitionReplaysResumeStack {
            r#type: kind,
            actor: actor.to_owned(),
            substantive,
        });
        Ok(())
    }

    // ts: Engine.queueChaos
    pub(super) fn queue_chaos(&mut self, actor: &str) -> EngineResult<()> {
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

    fn promote_from_location(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let reject = || EngineError::Rejected("That location-paid promotion is no longer legal.".to_owned());
        let mut parts = option.split(':').skip(1);
        let id = parts.next().ok_or_else(reject)?;
        let generation = parts.next().and_then(|part| part.parse::<i64>().ok());
        let location_id = parts.next().ok_or_else(reject)?;
        let location_generation = parts.next().and_then(|part| part.parse::<i64>().ok());
        let card = self.state.instances.get(id).ok_or_else(reject)?;
        if Some(card.entry_generation) != generation
            || !self.free_promotion_locations(actor, card)?.iter().any(|location| {
                location.id == location_id && Some(location.entry_generation) == location_generation
            })
        {
            return Err(reject());
        }
        self.rotate_for_cost(location_id, actor)?;
        self.begin_card_action(location_id, "promote")?;
        self.move_zone(id, ZoneName::InnerCircle)?;
        self.note_chance(actor,true)?;
        self.after_action(actor,true)
    }

    fn prompt_lorien_promotion(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        let source = self.instance(id)?;
        let mut options = Vec::new();
        let mut entries = Map::new();
        for (payer, other) in self.lorien_promotion_options(actor, source)? {
            options.push(json!({
                "id":format!("{}|{}",payer.id,other.id),
                "label":format!("Rotate {}; demote {}",self.def(payer)?.name,self.def(other)?.name),
            }));
            entries.insert(payer.id.clone(),json!(payer.entry_generation));
            entries.insert(other.id.clone(),json!(other.entry_generation));
        }
        if options.is_empty() {
            return Err(EngineError::Rejected("That free promotion is unavailable.".to_owned()));
        }
        let definition = self.def(source)?;
        let partial = json!({
            "questionSourceId":id,"chooserSeat":actor,"kind":"list","optional":false,
            "visibility":"public","prompt":format!("Choose an effect of {}.",definition.name),
            "publicPrompt":format!("{} is resolving {}.",self.name(actor),definition.name),
            "options":options,"min":1,"max":1,
        });
        let resume = Map::from_iter([
            ("flow".to_owned(),json!("response-card")),("kind".to_owned(),json!("lorien-promotion")),
            ("sourceId".to_owned(),json!(id)),("generation".to_owned(),json!(source.entry_generation)),
            ("turn".to_owned(),json!(self.state.turn)),("entries".to_owned(),Value::Object(entries)),
        ]);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    pub(crate) fn finish_lorien_promotion(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That character effect changed.".to_owned());
        let id = pending.resume.get("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let source = self.state.instances.get(id).ok_or_else(changed)?;
        let turn = self.state.turn;
        if Some(source.entry_generation) != pending.resume.get("generation").and_then(Value::as_i64)
            || Some(turn) != pending.resume.get("turn").and_then(Value::as_i64)
            || source.controller_seat != actor || !self.in_play(source) || self.host_text_blanked(source)?
        {
            return Err(changed());
        }
        let entries = pending.resume.get("entries");
        let matches = |card: &CardInstance| entries.and_then(|entries| entries.get(&card.id))
            .and_then(Value::as_i64) == Some(card.entry_generation);
        let Some((payer, other)) = self.lorien_promotion_options(actor, source)?.into_iter().find(|(payer, other)| {
            option.split_once('|') == Some((payer.id.as_str(),other.id.as_str())) && matches(payer) && matches(other)
        }) else {
            return Err(EngineError::Rejected("That free promotion payment changed.".to_owned()));
        };
        let (payer, other) = (payer.id.clone(), other.id.clone());
        guard(!self.foreign_character_frames().is_empty(), "rotateForSponsorship: a foreign action")?;
        if self.agenda_round_sources(crate::model::AgendaBehaviorAgendaRoundPolicy::Mobilization, Some(actor))?.is_empty() {
            self.rotate_for_cost(&payer, actor)?;
            self.instance_mut(&payer)?.rotation_purpose = Some(literal(json!({"turn":turn,"action":"promote"}))?);
        }
        self.begin_card_action(&payer, "promote")?;
        self.move_zone(&other, ZoneName::Support)?;
        self.move_zone(id, ZoneName::InnerCircle)?;
        self.note_chance(actor,true)?;
        self.after_action(actor,true)
    }

    // ts: Engine.ongoingSponsored
    pub(crate) fn ongoing_galen_sponsorship(&mut self, id: &str, actor: &str) -> EngineResult<()> {
        let source = self.instance(id)?;
        if self.ongoing_kind(source)? != Some(OngoingCardPolicy::GalenShip) {
            return Ok(());
        }
        let mut target = None;
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card) && self.def(card)?.name == "Galen" {
                target = Some(card);
                break;
            }
        }
        let Some(target) = target else { return Ok(()); };
        let key = format!("galen-ship:{id}:{actor}");
        if self.state.ongoing_first_sponsorships.iter().flatten().any(|entry| entry == &key) {
            return Ok(());
        }
        let blanked = self.host_text_blanked(source)?;
        let offer = OngoingMarkOffers {
            source_id: source.id.clone(),
            generation: source.entry_generation,
            target_id: target.id.clone(),
            target_generation: target.entry_generation,
            actor: actor.to_owned(),
        };
        self.state.ongoing_first_sponsorships.get_or_insert_default().push(key);
        if !blanked {
            self.state.ongoing_mark_offers.get_or_insert_default().push(offer);
        }
        Ok(())
    }

    fn galen_mark_allowed(&self, target: &CardInstance, mark: MarkName) -> EngineResult<bool> {
        let seat = faction(&self.state, &target.controller_seat)?;
        Ok(self.mark_gain_allowed(target, mark)?
            && !(mark == MarkName::Shadow && self.faction_has_mark(seat, MarkName::Vorlon)?)
            && !(mark == MarkName::Vorlon && self.faction_has_mark(seat, MarkName::Shadow)?))
    }

    // ts: Engine.promptOngoingMark
    fn prompt_galen_mark(&mut self) -> EngineResult<bool> {
        while let Some(offer) = self.state.ongoing_mark_offers.as_ref()
            .and_then(|queue| queue.first()).cloned()
        {
            if let Some(queue) = self.state.ongoing_mark_offers.as_mut() {
                queue.remove(0);
            }
            let (Some(source), Some(target)) = (
                self.state.instances.get(&offer.source_id), self.state.instances.get(&offer.target_id),
            ) else { continue; };
            if self.host_text_blanked(source)? || source.entry_generation != offer.generation
                || target.entry_generation != offer.target_generation || !self.in_play(source)
                || !self.in_play(target) || target.controller_seat != offer.actor
            {
                continue;
            }
            guard(self.ongoing_kind(source)? != Some(OngoingCardPolicy::GalenShip), "promptOngoingMark")?;
            let mut options = Vec::new();
            for (id, mark) in [
                ("destiny",MarkName::Destiny), ("doom",MarkName::Doom), ("conspiracy",MarkName::Conspiracy),
                ("strife",MarkName::Strife), ("shadow",MarkName::Shadow), ("vorlon",MarkName::Vorlon),
            ] {
                if self.galen_mark_allowed(target, mark)? {
                    options.push(json!({"id":id,"label":format!("Galen gains {id}")}));
                }
            }
            if options.is_empty() {
                continue;
            }
            let definition = self.def(source)?;
            let partial = json!({
                "questionSourceId":source.id,"chooserSeat":offer.actor,"kind":"list","optional":false,
                "visibility":"public","prompt":format!("{}: choose galen-mark.",definition.name),
                "publicPrompt":format!("{} is resolving {}.",self.name(&offer.actor),definition.name),
                "options":options,"min":1,"max":1,
            });
            let mut entries = Map::new();
            entries.insert(target.id.clone(), json!(target.entry_generation));
            let mut resume = Map::from_iter([
                ("flow".to_owned(),json!("ongoing-choice")),("kind".to_owned(),json!("galen-mark")),
                ("sourceId".to_owned(),json!(source.id)),("generation".to_owned(),json!(source.entry_generation)),
                ("turn".to_owned(),json!(self.state.turn)),
            ]);
            if let Some(action) = &self.context.current_source_action_id {
                resume.insert("actionId".to_owned(), json!(action));
            }
            resume.insert("targetId".to_owned(),json!(target.id));
            resume.insert("entries".to_owned(),Value::Object(entries));
            let choice = self.choice(partial, resume)?;
            self.prompt(choice);
            return Ok(true);
        }
        Ok(false)
    }

    pub(crate) fn finish_galen_mark(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let reject_source = || EngineError::Rejected("That ongoing-card source changed.".to_owned());
        let source_id = pending.resume.get("sourceId").and_then(Value::as_str).ok_or_else(reject_source)?;
        let source = self.state.instances.get(source_id).ok_or_else(reject_source)?;
        if Some(source.entry_generation) != pending.resume.get("generation").and_then(Value::as_i64)
            || Some(self.state.turn) != pending.resume.get("turn").and_then(Value::as_i64)
            || !self.in_play(source) || self.host_text_blanked(source)?
            || self.ongoing_kind(source)? != Some(OngoingCardPolicy::GalenShip)
        {
            return Err(reject_source());
        }
        let reject_target = || EngineError::Rejected("That selected entry changed.".to_owned());
        let target_id = pending.resume.get("targetId").and_then(Value::as_str).ok_or_else(reject_target)?;
        let target = self.state.instances.get(target_id).ok_or_else(reject_target)?;
        if Some(target.entry_generation) != pending.resume.get("entries")
            .and_then(|entries| entries.get(target_id)).and_then(Value::as_i64)
        {
            return Err(reject_target());
        }
        let mark: MarkName = literal(json!(option))?;
        if !self.galen_mark_allowed(target, mark)? {
            return Err(EngineError::Rejected("That mark cannot be gained.".to_owned()));
        }
        let op = literal(json!({"op":"addMark","mark":mark,"amount":1}))?;
        self.apply_ops(actor, source_id, &[op], &[target_id.to_owned()])?;
        self.after_action(actor, true)
    }

    // ts: Engine.afterAction, its Theo grants
    /// A grant is used once its character has begun an action while neutralized.
    fn use_theo_grants(&mut self) {
        let turn = self.state.turn;
        let used: Vec<String> = self.state.instances.values().filter(|card| {
            card.leaders_world_theo.as_ref().is_some_and(|grant| {
                grant.used != Some(true) && grant.generation == card.entry_generation && grant.turn == turn
                    && self.latest_card_action(&card.id, card.entry_generation).is_some_and(|action| {
                        action.theo_neutralized_action.as_ref().is_some_and(|permission| permission.turn == turn)
                            && grant.prior_action_id.as_deref() != Some(action.id.as_str())
                    })
            })
        }).map(|card| card.id.clone()).collect();
        for id in used {
            if let Some(grant) = self.state.instances.get_mut(&id).and_then(|card| card.leaders_world_theo.as_mut()) {
                grant.used = Some(true);
            }
        }
    }

    // ts: Engine.promptMageReady
    fn prompt_mage_ready(&mut self, actor: &str, substantive: bool) -> EngineResult<bool> {
        loop {
            let Some(offers) = self.state.mage_ready_offers.as_mut().filter(|offers| !offers.is_empty()) else {
                return Ok(false);
            };
            let offer = offers.remove(0);
            let Some(target) = self.state.instances.get(&offer.target_id) else {
                continue;
            };
            let rotation = Some(offer.rotation.0);
            let Some(action) = self.latest_card_action(&target.id, target.entry_generation) else {
                continue;
            };
            if target.entry_generation as f64 != offer.generation.0
                || target.rotation_sequence.map(|sequence| sequence as f64) != rotation
                || !target.rotated
                || !self.in_play(target)
                || offer.turn.0 != self.state.turn as f64
                || action.rotation_sequence.map(|sequence| sequence as f64) != rotation
                || !super::helpers::action_active(&self.state, Some(&action.id))
                || matches!(action.key.as_str(), "activate-cost" | "rotation" | "support" | "oppose" | "attack")
                || self.state.conflicts.iter().any(|conflict| {
                    matches!(conflict.status, ConflictStateStatus::Initiated | ConflictStateStatus::Resolved)
                        && conflict.commitments.iter().any(|entry| {
                            entry.instance_id == target.id && entry.card_action_id.as_deref() == Some(action.id.as_str())
                        })
                })
            {
                continue;
            }
            let mut sources = Vec::new();
            for reference in &offer.sources {
                if let Some(source) = self.state.instances.get(&reference.id)
                    && source.entry_generation == reference.generation
                    && source.controller_seat == target.controller_seat
                    && self.mage_ready_source(source)?
                {
                    sources.push(source);
                }
            }
            let Some(first) = sources.first() else {
                continue;
            };
            let mut options = vec![json!({"id": "decline", "label": "Leave rotated"})];
            for source in &sources {
                options.push(json!({"id": source.id, "label": format!("Use {}", self.def(source)?.name)}));
            }
            let partial = json!({
                "questionSourceId": first.id, "chooserSeat": target.controller_seat, "kind": "list",
                "optional": true, "visibility": "public",
                "prompt": format!("Ready {} with Blaylock?", self.def(target)?.name),
                "publicPrompt": format!("{} may ready a Techno-mage.", self.name(&target.controller_seat)),
                "options": options, "min": 1, "max": 1,
            });
            let resume = literal(json!({
                "flow": "mage-ready", "offer": offer,
                "sources": sources.iter().map(|source| json!({"id": source.id, "generation": source.entry_generation}))
                    .collect::<Vec<_>>(),
                "actionId": action.id, "actor": actor, "substantive": substantive,
            }))?;
            let choice = self.choice(partial, resume)?;
            self.prompt(choice);
            return Ok(true);
        }
    }

    // ts: Engine.finishMageReady
    pub(crate) fn finish_mage_ready(&mut self, actor: &str, pending: &PendingChoice, id: &str) -> EngineResult<()> {
        let resume = &pending.resume;
        if id != "decline" {
            let offer: crate::model::MageReadyOffers = literal(resume.get("offer").cloned().unwrap_or_default())?;
            let offered = |source: &CardInstance| {
                resume.get("sources").and_then(Value::as_array).into_iter().flatten().any(|reference| {
                    reference.get("id").and_then(Value::as_str) == Some(source.id.as_str())
                        && reference.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
                })
            };
            let legal = match (self.state.instances.get(id), self.state.instances.get(&offer.target_id)) {
                (Some(source), Some(target)) => offered(source)
                    && self.in_play(source)
                    && !self.host_text_blanked(source)?
                    && source.controller_seat == actor
                    && source.effect_counters.as_ref().and_then(|counters| counters.get("mageReady"))
                        != Some(&self.state.turn)
                    && target.entry_generation as f64 == offer.generation.0
                    && target.rotation_sequence.map(|sequence| sequence as f64) == Some(offer.rotation.0)
                    && super::helpers::action_active(&self.state, resume.get("actionId").and_then(Value::as_str))
                    && self.has_character_trait(Some(target), self.def(target)?.as_ref(), "Techno-mage")?,
                _ => false,
            };
            if !legal {
                return Err(EngineError::Rejected("That Blaylock opportunity changed.".to_owned()));
            }
            let turn = self.state.turn;
            self.instance_mut(id)?.effect_counters.get_or_insert_default().insert("mageReady".to_owned(), turn)?;
            self.begin_ready_action(actor, id, &offer.target_id, &literal(json!({"preserve": true, "own": true}))?)?;
        }
        let seat = resume.get("actor").and_then(Value::as_str).unwrap_or_default();
        let substantive = resume.get("substantive").and_then(Value::as_bool) == Some(true);
        if self.state.pending.is_some() {
            self.defer(seat, substantive, PremonitionReplaysResumeStackType::AfterAction)
        } else {
            self.after_action(seat, substantive)
        }
    }

    // ts: Engine.afterAction
    pub(crate) fn after_action(&mut self, actor: &str, substantive: bool) -> EngineResult<()> {
        if self.finish_copied_event_choice(actor)? {
            return Ok(());
        }
        self.recurring_thirdspace_eliminations()?;
        if self.state.status == Status::Finished {
            return Ok(());
        }
        self.trade_windfall_gains()?;
        if self.prompt_queued_holo(&json!({"kind": "action", "actor": actor, "substantive": substantive}))? {
            return Ok(());
        }
        if self.state.event_ready_queue.is_some() {
            self.continue_event_readies()?;
        }
        if self.state.pending.is_some() || !self.state.response_queue.is_empty() {
            return Ok(());
        }
        let turn = self.state.turn;
        self.use_theo_grants();
        if self.prompt_galen_mark()? {
            return Ok(());
        }
        if self.prompt_mage_ready(actor, substantive)? {
            return Ok(());
        }
        if self.state.tactical_attack.is_some() {
            return self.continue_tactical_attack();
        }
        if self.offer_not_dead_yet_recycle()? {
            return Ok(());
        }
        if let Some(queue) = self.state.enhancement_draw_queue.take_if(|queue| !queue.is_empty()) {
            self.state.draw_awards = Some(crate::model::DrawAwards {
                queue, return_seat: actor.to_owned(), after: crate::model::DrawAwardsAfter::Action,
                conflict_id: None, discard_count: None,
            });
            return self.continue_draw_awards();
        }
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
        if self.state.coordinated_attack.is_some() && self.state.attack_context.is_none() {
            return self.continue_coordinated_attack();
        }
        if self.state.attack_context.is_none() && waiting(&self.state.attack_interruptions) {
            return self.resume_interrupted_attack();
        }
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
        if self.state.round_final_action.as_ref()
            .is_some_and(|final_action| final_action.actor == actor && final_action.turn == turn)
        {
            self.state.round_final_action = None;
            self.collective_heal()?;
            return self.begin_resolution();
        }
        if self.state.round_forced_end.as_ref().is_some_and(|forced| forced.actor == actor && forced.turn == turn) {
            self.state.round_forced_end = None;
            self.state.pass_marks = self.turn_order();
            return self.end_action();
        }
        let director = self.foreign_director(actor);
        if director.is_some() {
            self.state.foreign_character_action = self
                .state
                .foreign_character_action
                .take()
                .and_then(|frame| frame.parent.map(|parent| *parent));
        }
        let actor = director.as_deref().unwrap_or(actor);
        if self.finish_copied_event_choice(actor)? {
            return Ok(());
        }
        if self.state.phase == PhaseName::Action && self.state.substep == "mercenary" {
            return self.after_mercenary();
        }
        if let Some(burst) = self.state.immediate_action_burst.as_mut().filter(|burst| burst.actor == actor) {
            if burst.fresh == Some(true) {
                burst.fresh = None;
            } else {
                burst.remaining -= 1;
            }
            if burst.remaining > 0 {
                let cursor = self.turn_order().iter().position(|seat| seat == actor).map_or(Ok(-1), i64::try_from)
                    .map_err(|_| EngineError::Invariant("afterAction: the burst seat"))?;
                self.state.cursor = cursor;
                return self.prompt_action(false);
            }
            self.state.immediate_action_burst = None;
        }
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
    pub(crate) fn recurring_thirdspace_eliminations(&mut self) -> EngineResult<()> {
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
        let mut victims = Vec::new();
        for seat in active_factions(&self.state) {
            if self.reader().effective_influence_rating(seat)? < threshold {
                victims.push(seat.seat_id.clone());
            }
        }
        for id in &victims {
            self.recurring_eliminate(id, "Thirdspace")?;
        }
        if !victims.is_empty() && active_factions(&self.state).next().is_none() {
            self.state.winners = Vec::new();
            self.state.status = Status::Finished;
            self.state.phase = PhaseName::Finished;
            self.state.pending = None;
            self.log("public", "The game ends with every remaining faction eliminated by Thirdspace.", None)?;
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
            }), literal(json!({
                "flow":"air-restore", "turn":self.state.turn, "actionActor":actor, "substantive":substantive,
            }))?)?;
            self.prompt(choice);
            return Ok(true);
        }
    }

    pub(super) fn finish_air_restoration(
        &mut self, actor: &str, choice: &PendingChoice, answer: &str,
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

    // ts: Engine.afterAction, Trade Windfall
    /// Each Monopoly enhancement entered before a Trade Windfall that does not target its player
    /// gains its controller 2 once per play.
    fn trade_windfall_gains(&mut self) -> EngineResult<()> {
        let plays: Vec<(String, String, i64, bool)> = self.state.event_plays.iter()
            .filter(|play| self.content.definition(&play.definition_id).is_some_and(|definition| definition.name == "Trade Windfall"))
            .map(|play| (play.id.clone(), play.player_seat.clone(), play.sequence, play.reversed))
            .collect();
        for (play_id, player, sequence, reversed) in plays {
            let key = format!("windfall:{play_id}");
            let ids: Vec<String> = self.state.instances.keys().cloned().collect();
            for id in ids {
                let source = self.instance(&id)?;
                let counter = |name: &str| source.effect_counters.as_ref().and_then(|counters| counters.get(name)).map(|value| *value as f64);
                if !self.in_play(source)
                    || source.converted_card_type != Some(crate::model::EnhancementOrContingencyOrAftermath::Enhancement)
                    || self.ongoing_kind(source)? != Some(OngoingCardPolicy::Monopoly)
                    || self.faction_enhancement_targets(source)?.contains(&player)
                    || counter(&key).is_some_and(js::truthy_number)
                    || (sequence as f64) < counter("monopolySequence").unwrap_or(js::MAX_SAFE_INTEGER)
                {
                    continue;
                }
                let live = !reversed && !source.face_down && !source.neutralized && !self.host_text_blanked(source)?;
                let controller = source.controller_seat.clone();
                self.instance_mut(&id)?.effect_counters.get_or_insert_default().insert(key.clone(), 1)?;
                if live {
                    self.gain_from_source(&id, &controller, 2.0)?;
                }
            }
        }
        Ok(())
    }
}
