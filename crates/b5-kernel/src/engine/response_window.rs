//! The response window before an attack's damage: `anyContingencyMatches("preAttack")`,
//! `openResponses` and its prompts (gameplay spine, milestone 15), and the answers of that window
//! (milestone 41). The continuity and response policies of a contingency, a captain search, a
//! reveal in a board window and a reveal inside a card play window are not translated.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, safe_integer},
    sponsor_costs::tension_key,
    stat_reads::led_fleet_ids,
};
use crate::model::{
    AbilityName, AttackInterruptionsContextDeferredAttackerMark, CardInstance, CardType,
    CommitmentRole, ConflictStateStatus,
    ContingencyBehaviorAttackFollowup, ContingencyTrigger, ContinuityCardPolicy, MarkName, PendingChoice, ZoneName,
};
use serde_json::{Map, Value, json};

fn unsupported<T>(path: &'static str) -> EngineResult<T> {
    Err(EngineError::Unsupported(path))
}

/// The attack context fields the window reads.
pub(crate) struct AboutToAttack<'a> {
    pub(crate) attacker: &'a str,
    pub(crate) target: &'a str,
    pub(crate) conflict: &'a str,
}

/// `/^weapon\.?$/i`
fn weapon(name: &str) -> bool {
    name.eq_ignore_ascii_case("weapon") || name.eq_ignore_ascii_case("weapon.")
}

impl Engine {
    // ts: Engine.captainSearchSources, before any captain has searched
    fn captain_search_sources(&self, attack: &AboutToAttack<'_>) -> EngineResult<Vec<&CardInstance>> {
        let Some(target) = self.state.instances.get(attack.target) else {
            return Ok(Vec::new());
        };
        if !self.in_play(target) {
            return Ok(Vec::new());
        }
        let fleet = self.def(target)?.primary_type == CardType::Fleet;
        let mut sources = Vec::new();
        for card in self.state.instances.values() {
            if self.in_play(card)
                && !self.host_text_blanked(card)?
                && !self
                    .state
                    .attack_context
                    .as_ref()
                    .and_then(|context| context.captain_searched.as_ref())
                    .is_some_and(|searched| searched.contains(&card.id))
                && self.behavior(card)?.is_some_and(|b| {
                    b.character
                        .as_ref()
                        .is_some_and(|c| c.captain_contingency_search == Some(true))
                })
                && (card.id == target.id
                    || fleet && led_fleet_ids(&self.state, card).contains(&attack.target))
            {
                sources.push(card);
            }
        }
        Ok(sources)
    }

    // ts: Engine.contingencyMatchesTrigger, for `preAttack`
    fn matches_pre_attack(
        &self,
        card: &CardInstance,
        attack: &AboutToAttack<'_>,
    ) -> EngineResult<bool> {
        let behavior = self.behavior(card)?;
        let Some(contingency) = behavior.as_ref().and_then(|b| b.contingency.as_ref()) else {
            return Ok(false);
        };
        if self.bluff_reveal_banned(card) {
            return Ok(false);
        }
        match contingency.continuity_policy {
            Some(
                ContinuityCardPolicy::MeddleUnknown
                | ContinuityCardPolicy::Overwhelmed
                | ContinuityCardPolicy::Mistaken
                | ContinuityCardPolicy::Shady,
            ) => return Ok(false),
            // No One Returns waits on the attacked location.
            Some(ContinuityCardPolicy::NoReturn) => {
                if card.attached_to.as_deref() != Some(attack.target) {
                    return Ok(false);
                }
                return unsupported("reactionNoReturnFleet");
            }
            Some(ContinuityCardPolicy::UnderProtection) => {
                return unsupported("reactionProtectionEligible");
            }
            _ => {}
        }
        if contingency.response_policy.is_some() {
            return unsupported("responseContingencyEligible");
        }
        if contingency.damage_response.is_some() {
            return Ok(false);
        }
        let host = if contingency.trigger == ContingencyTrigger::HostAboutToAttack {
            attack.attacker
        } else if contingency.trigger == ContingencyTrigger::HostAboutToBeAttacked {
            attack.target
        } else {
            return Ok(false);
        };
        if card.attached_to.as_deref() != Some(host) || !self.reveal_affordable(card)? {
            return Ok(false);
        }
        // The follow-ups also need the attack's own entries.
        if contingency.attack_followup.is_some()
            && self.state.attack_context.as_ref().is_some_and(|context| {
                context.attacker_id == attack.attacker
                    && [
                        (attack.attacker, context.attacker_generation),
                        (attack.target, context.target_generation),
                    ]
                    .iter()
                    .any(|(id, generation)| {
                        self.state
                            .instances
                            .get(*id)
                            .is_none_or(|card| Some(card.entry_generation) != *generation)
                    })
            })
        {
            return Ok(false);
        }
        let missing = EngineError::Invariant("contingencyMatchesTrigger: an attack card");
        let (Some(attacker), Some(target)) = (
            self.state.instances.get(attack.attacker),
            self.state.instances.get(attack.target),
        ) else {
            return Err(missing);
        };
        let ability = self
            .state
            .conflicts
            .iter()
            .find(|conflict| conflict.id == attack.conflict)
            .and_then(|conflict| {
                conflict.commitments.iter().find(|entry| {
                    entry.instance_id == target.id && entry.role != CommitmentRole::Leader
                })
            })
            .map(|entry| entry.as_ability);
        if contingency.require_attack_ability_not_psi == Some(true)
            && ability == Some(AbilityName::Psi)
        {
            return Ok(false);
        }
        if let Some(most) = contingency.require_attacker_race_tension_at_most {
            let to = &faction(&self.state, &target.controller_seat)?.race;
            let Some(from) = self.race(attacker)?.filter(|race| !race.is_empty()) else {
                return Ok(false);
            };
            let tension = self
                .state
                .tensions
                .get(&tension_key(&from, to))
                .copied()
                .unwrap_or(2);
            if tension as f64 > most.0 {
                return Ok(false);
            }
        }
        if contingency.require_host_without_weapon == Some(true) {
            for entry in self.state.instances.values() {
                if entry.attached_to.as_deref() == Some(host) && self.in_play(entry) {
                    let definition = self.def(entry)?;
                    if definition.primary_type == CardType::Enhancement
                        && definition.bold_traits.iter().any(|name| weapon(name))
                    {
                        return Ok(false);
                    }
                }
            }
        }
        if let Some(followup) = contingency.attack_followup {
            if self.host_text_blanked(card)? || !card.face_down {
                return Ok(false);
            }
            return match followup {
                ContingencyBehaviorAttackFollowup::HalfDamageMark => {
                    self.double_cross_legal(card, attack)
                }
                ContingencyBehaviorAttackFollowup::DiscardSupportingAttacker => {
                    self.judgement_attacker(attacker, target)
                }
                ContingencyBehaviorAttackFollowup::DestinyDiscard => Ok(true),
            };
        }
        Ok(true)
    }

    // ts: Engine.doubleCrossLegal
    /// The caller checks the attack context's entry generations.
    fn double_cross_legal(
        &self,
        card: &CardInstance,
        attack: &AboutToAttack<'_>,
    ) -> EngineResult<bool> {
        let Some(conflict) = self
            .state
            .conflicts
            .iter()
            .find(|conflict| conflict.id == attack.conflict)
        else {
            return Ok(false);
        };
        if conflict.status != ConflictStateStatus::Initiated
            || conflict.initiator_seat == card.controller_seat
            || card.attached_to.as_deref() != Some(attack.attacker)
        {
            return Ok(false);
        }
        let (Some(attacker), Some(target)) = (
            self.state.instances.get(attack.attacker),
            self.state.instances.get(attack.target),
        ) else {
            return Ok(false);
        };
        if !self.in_play(attacker)
            || !self.in_play(target)
            || self.def(target)?.primary_type != CardType::Character
            || target.controller_seat != conflict.initiator_seat
        {
            return Ok(false);
        }
        let committed = conflict
            .commitments
            .iter()
            .filter(|entry| entry.role == CommitmentRole::Support)
            .map(|entry| (entry.instance_id.as_str(), entry.entry_generation));
        let historical = self
            .state
            .participation_history
            .iter()
            .flatten()
            .filter(|entry| {
                entry.supported == Some(true)
                    && entry.turn == self.state.turn
                    && entry.conflict_id == conflict.id
            })
            .map(|entry| (entry.source_id.as_str(), Some(entry.generation)));
        for (id, generation) in committed.chain(historical) {
            let Some(supporter) = self.state.instances.get(id) else {
                continue;
            };
            if supporter.controller_seat == card.controller_seat
                && self.def(supporter)?.primary_type == CardType::Character
                && self.in_play(supporter)
                && generation.is_none_or(|generation| supporter.entry_generation == generation)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.judgementAttacker, as whether there is one
    fn judgement_attacker(
        &self,
        attacker: &CardInstance,
        host: &CardInstance,
    ) -> EngineResult<bool> {
        if !self.in_play(attacker)
            || !self.in_play(host)
            || self.def(attacker)?.primary_type != CardType::Character
            || attacker.zone != ZoneName::Support
        {
            return Ok(false);
        }
        Ok(self.race(host)?.is_some_and(|race| !race.is_empty())
            && !self.loyal_to(host, Some("Neutral"))?
            && self.share_loyalty(attacker, host)?)
    }

    // ts: Engine.agendaRoundRevealAffordable, outside a card play window
    pub(crate) fn reveal_affordable(&self, card: &CardInstance) -> EngineResult<bool> {
        if self.recurring_free_reveal(card) || !card.face_down {
            return Ok(true);
        }
        if self.state.card_play_window.is_some() {
            return unsupported("roundNegationRemaining");
        }
        let seat = faction(&self.state, &card.controller_seat)?;
        Ok(self.payment_spendable(seat)? >= self.agenda_round_fee(&card.controller_seat)?)
    }

    /// The face-down attached cards of a seat (every seat when `None`) that may be revealed.
    fn pre_attack_reveals(
        &self,
        seat_id: Option<&str>,
        attack: &AboutToAttack<'_>,
    ) -> EngineResult<Vec<&CardInstance>> {
        let mut cards = Vec::new();
        for card in self.state.instances.values() {
            if seat_id.is_none_or(|seat| card.controller_seat == seat)
                && card.face_down
                && card.attached_to.as_deref().is_some_and(|host| !host.is_empty())
                && self.matches_pre_attack(card, attack)?
            {
                cards.push(card);
            }
        }
        Ok(cards)
    }

    // ts: Engine.anyContingencyMatches, for `preAttack`
    pub(crate) fn any_pre_attack_response(&self, attack: &AboutToAttack<'_>) -> EngineResult<bool> {
        if !self.captain_search_sources(attack)?.is_empty() {
            return Ok(true);
        }
        Ok(!self.pre_attack_reveals(None, attack)?.is_empty())
    }

    // ts: Engine.openResponses with Engine.promptResponse, for `preAttack`
    pub(crate) fn open_pre_attack_responses(&mut self) -> EngineResult<()> {
        self.state.trigger_serial += 1;
        self.state.revealed_this_trigger = Vec::new();
        self.state.response_queue = self.turn_order();
        self.state.response_index = 0;
        self.prompt_pre_attack_response()
    }

    // ts: Engine.promptResponse with Engine.finishResponseWindow, for `preAttack`
    fn prompt_pre_attack_response(&mut self) -> EngineResult<()> {
        let index = usize::try_from(self.state.response_index)
            .map_err(|_| EngineError::Invariant("promptResponse: a negative index"))?;
        let Some(seat_id) = self.state.response_queue.get(index).cloned() else {
            return self.finish_pre_attack_responses();
        };
        let context = self.state.attack_context.clone();
        let mut options = vec![json!({ "id": "decline", "label": "Decline to reveal" })];
        let mut entries = Map::new();
        let mut revealable = Vec::new();
        if let Some(context) = context.as_ref() {
            let attack = AboutToAttack {
                attacker: &context.attacker_id,
                target: &context.target_id,
                conflict: &context.conflict_id,
            };
            for card in self.captain_search_sources(&attack)? {
                if card.controller_seat == seat_id {
                    options.push(json!({
                        "id": format!("captain-search:{}", card.id),
                        "label": "Search and immediately reveal the first eligible contingency",
                    }));
                }
            }
            for card in self.pre_attack_reveals(Some(&seat_id), &attack)? {
                if self.state.revealed_this_trigger.contains(&card.definition_id) {
                    continue;
                }
                options.push(json!({
                    "id": format!("reveal:{}", card.id),
                    "label": format!("Reveal {}", self.def(card)?.name),
                }));
                entries.insert(card.id.clone(), Value::from(card.entry_generation));
                revealable.push(card.id.clone());
            }
        }
        self.prompt_response_choice(&seat_id, "preAttack", options, entries, &revealable)
    }

    fn prompt_response_choice(
        &mut self,
        seat_id: &str,
        trigger: &str,
        mut options: Vec<Value>,
        entries: Map<String, Value>,
        revealable: &[String],
    ) -> EngineResult<()> {
        let several = options.len() > 1;
        if !several {
            options = vec![json!({ "id": "decline", "label": "Continue" })];
        }
        let mut partial = json!({
            "chooserSeat": seat_id,
            "kind": "response",
            "optional": true,
            "visibility": if several { "chooser" } else { "public" },
            "prompt": "You may reveal a contingency.",
            "publicPrompt": "A response window is open.",
            "options": options,
            "min": 1,
            "max": 1,
        });
        // ts: Engine.singleQuestionSource
        if let [source] = revealable
            && let Some(fields) = partial.as_object_mut()
        {
            fields.insert("questionSourceId".to_owned(), Value::from(source.as_str()));
        }
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("response"));
        resume.insert("trigger".to_owned(), Value::from(trigger));
        resume.insert("entries".to_owned(), Value::Object(entries));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishResponseWindow, for `preAttack`
    fn finish_pre_attack_responses(&mut self) -> EngineResult<()> {
        self.state.response_queue = Vec::new();
        let Some(context) = self.state.attack_context.as_ref() else {
            return Ok(());
        };
        if context.force_half_on_target == Some(true) {
            return unsupported("finishResponseWindow: a halved target");
        }
        let (Some(actor), Some(option)) = (context.actor.clone(), context.attack_option.clone())
        else {
            return Err(EngineError::Invariant("a pending attack without its option"));
        };
        self.resume_attack_damage(&actor, &option)
    }

    // ts: Engine.contingencyMatchesTrigger, for `characterSponsored` and `discardRetrieve`
    fn matches_board_trigger(
        &self,
        card: &CardInstance,
        trigger: ContingencyTrigger,
    ) -> EngineResult<bool> {
        if !self.reveal_affordable(card)? {
            return Ok(false);
        }
        let behavior = self.behavior(card)?;
        if self.bluff_reveal_banned(card) {
            return Ok(false);
        }
        let Some(contingency) = behavior.as_ref().and_then(|b| b.contingency.as_ref()) else {
            return Ok(false);
        };
        match contingency.continuity_policy {
            Some(
                ContinuityCardPolicy::MeddleUnknown
                | ContinuityCardPolicy::UnderProtection
                | ContinuityCardPolicy::Overwhelmed
                | ContinuityCardPolicy::Mistaken
                | ContinuityCardPolicy::Shady,
            ) => return Ok(false),
            Some(ContinuityCardPolicy::NoReturn) => return unsupported("reactionNoReturnFleet"),
            _ => {}
        }
        if contingency.response_policy.is_some() {
            return unsupported("responseContingencyEligible");
        }
        if contingency.damage_response.is_some() || contingency.trigger != trigger {
            return Ok(false);
        }
        if trigger == ContingencyTrigger::DiscardRetrieve
            && contingency.require_retriever_has_doom_mark == Some(true)
            && let Some(retrieval) = self.state.pending_discard_retrieval.as_ref()
        {
            let seat = faction(&self.state, &retrieval.seat_id)?;
            return Ok(self.faction_mark_total(seat, MarkName::Doom)? > 0.0);
        }
        Ok(true)
    }

    // ts: Engine.openResponses with Engine.promptResponse, for `characterSponsored`
    pub(crate) fn open_character_sponsored_responses(&mut self) -> EngineResult<()> {
        self.state.trigger_serial += 1;
        self.state.revealed_this_trigger = Vec::new();
        self.state.response_queue = self.turn_order();
        self.state.response_index = 0;
        self.prompt_board_response(ContingencyTrigger::CharacterSponsored)
    }

    // ts: Engine.openResponses with Engine.promptResponse, for `discardRetrieve`
    pub(crate) fn open_discard_retrieve_responses(&mut self) -> EngineResult<()> {
        self.state.trigger_serial += 1;
        self.state.revealed_this_trigger = Vec::new();
        self.state.response_queue = self.turn_order();
        self.state.response_index = 0;
        self.prompt_board_response(ContingencyTrigger::DiscardRetrieve)
    }

    // ts: Engine.resolveResponse
    /// Reveals are translated for `preAttack` only, and every other window's answer is not.
    pub(crate) fn resolve_response(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let trigger = match pending.resume.get("trigger").and_then(Value::as_str) {
            Some("preAttack") => None,
            Some("characterSponsored") => Some(ContingencyTrigger::CharacterSponsored),
            Some("discardRetrieve") => Some(ContingencyTrigger::DiscardRetrieve),
            _ => return unsupported("resolveOptionNative: response"),
        };
        if option.starts_with("captain-search:") {
            return unsupported("resolveResponse: a captain search");
        }
        if let Some(card_id) = option.strip_prefix("reveal:") {
            if trigger.is_some() {
                return unsupported("resolveResponse: a reveal");
            }
            let entries = pending.resume.get("entries");
            return self.reveal_pre_attack(actor, card_id, entries);
        }
        self.state.response_index += 1;
        match trigger {
            Some(trigger) => self.prompt_board_response(trigger),
            None => self.prompt_pre_attack_response(),
        }
    }

    // ts: the reveal of Engine.resolveResponse, with Engine.contingencyRevealTargets
    fn reveal_pre_attack(
        &mut self,
        actor: &str,
        card_id: &str,
        entries: Option<&Value>,
    ) -> EngineResult<()> {
        let rejected = |message: &str| EngineError::Rejected(message.to_owned());
        let card = self
            .state
            .instances
            .get(card_id)
            .filter(|card| {
                card.controller_seat == actor
                    && entries.is_none_or(|entries| {
                        entries.get(card_id).and_then(Value::as_i64) == Some(card.entry_generation)
                    })
            })
            .ok_or_else(|| rejected("That contingency cannot be revealed."))?;
        let context = self.state.attack_context.as_ref();
        let matches = match context {
            Some(context) => self.matches_pre_attack(
                card,
                &AboutToAttack {
                    attacker: &context.attacker_id,
                    target: &context.target_id,
                    conflict: &context.conflict_id,
                },
            )?,
            None => false,
        };
        if !matches {
            return Err(rejected("That contingency cannot be revealed now."));
        }
        if self.state.revealed_this_trigger.contains(&card.definition_id) {
            return Err(rejected("That contingency already answered this occurrence."));
        }
        let definition_id = card.definition_id.clone();
        let behavior = self.behavior(card)?;
        let contingency = behavior.as_ref().and_then(|b| b.contingency.as_ref());
        let host = card.attached_to.clone();
        self.state.revealed_this_trigger.push(definition_id);
        self.agenda_round_reveal(card_id, actor)?;
        self.instance_mut(card_id)?.face_down = false;
        self.move_zone(card_id, ZoneName::Discard)?;
        self.instance_mut(card_id)?.attached_to = None;
        // No pre-attack trigger is `hostNeutralizesAttackTarget`, so the host is the target.
        let targets: Vec<String> = host.into_iter().collect();
        if let Some(contingency) = contingency {
            self.apply_ops(actor, card_id, &contingency.ops, &targets)?;
        }
        if self.pending_flow() == Some("continuity-card") {
            return Ok(());
        }
        let name = self.def(self.instance(card_id)?)?.name.clone();
        let summary = format!("{} reveals {name}.", self.name(actor));
        self.log("public", &summary, None)?;
        let followup = contingency.and_then(|c| c.attack_followup);
        if let Some(followup) = followup
            && self.continue_attack_followup(actor, card_id, followup)?
        {
            return Ok(());
        }
        self.prompt_pre_attack_response()
    }

    // ts: Engine.continueAttackFollowup
    /// Whether a prompt is now open.
    fn continue_attack_followup(
        &mut self,
        actor: &str,
        card_id: &str,
        followup: ContingencyBehaviorAttackFollowup,
    ) -> EngineResult<bool> {
        let context = self
            .state
            .attack_context
            .clone()
            .ok_or_else(|| EngineError::Rejected("That attack changed.".to_owned()))?;
        let mut resume = json!({
            "flow": "attack-hand-discard",
            "trigger": "preAttack",
            "sourceId": card_id,
        });
        let fields = resume
            .as_object_mut()
            .ok_or(EngineError::Invariant("a resume record"))?;
        // TypeScript's key order; an absent value is an absent key.
        for (name, value) in [
            ("historyId", context.history_id.as_ref().map(|id| json!(id))),
            ("conflictId", Some(json!(context.conflict_id))),
            ("targetId", Some(json!(context.target_id))),
            ("targetGeneration", context.target_generation.map(|n| json!(n))),
            ("attackerId", Some(json!(context.attacker_id))),
            ("attackerGeneration", context.attacker_generation.map(|n| json!(n))),
        ] {
            if let Some(value) = value {
                fields.insert(name.to_owned(), value);
            }
        }
        let live = |id: &str, generation: Option<i64>| {
            self.state
                .instances
                .get(id)
                .filter(|card| Some(card.entry_generation) == generation)
        };
        match followup {
            ContingencyBehaviorAttackFollowup::DiscardSupportingAttacker => {
                let attacker = live(&context.attacker_id, context.attacker_generation);
                let target = live(&context.target_id, context.target_generation);
                let judged = match (attacker, target) {
                    (Some(attacker), Some(target)) => self.judgement_attacker(attacker, target)?,
                    _ => false,
                };
                if !judged {
                    return Err(EngineError::Rejected(
                        "That supporting character changed.".to_owned(),
                    ));
                }
                if let Some(current) = self.state.attack_context.as_mut() {
                    current.discard_attacker_after_attack = Some(true);
                }
                Ok(false)
            }
            ContingencyBehaviorAttackFollowup::HalfDamageMark => {
                if let Some(current) = self.state.attack_context.as_mut() {
                    current.halve_attacker_damage = Some(true);
                }
                let attacker = self.instance(&context.attacker_id)?;
                let controller = attacker.controller_seat.clone();
                let seat = faction(&self.state, &controller)?;
                let mut options = Vec::new();
                for (mark, id, label) in [
                    (MarkName::Conspiracy, "conspiracy", "Conspiracy"),
                    (MarkName::Strife, "strife", "Strife"),
                    (MarkName::Destiny, "destiny", "Destiny"),
                ] {
                    // None of these three is the Shadow or Vorlon exclusion of `markCompatible`.
                    if self.mark_gain_allowed(attacker, mark)?
                        && !self.faction_mark_gain_blocked(&seat.seat_id, mark)?
                    {
                        options.push(json!({ "id": id, "label": label }));
                    }
                }
                if options.is_empty() {
                    return Ok(false);
                }
                fields.insert("flow".to_owned(), json!("attack-mark-choice"));
                let public = format!("{} is choosing a mark.", self.name(actor));
                let partial = json!({
                    "questionSourceId": card_id,
                    "chooserSeat": actor,
                    "kind": "list",
                    "optional": false,
                    "visibility": "public",
                    "prompt": "Choose the mark your attacker gains.",
                    "publicPrompt": public,
                    "options": options,
                    "min": 1,
                    "max": 1,
                });
                let resume = std::mem::take(fields);
                let choice = self.choice(partial, resume)?;
                self.prompt(choice);
                Ok(true)
            }
            ContingencyBehaviorAttackFollowup::DestinyDiscard => {
                let (Some(host), Some(attacker)) = (
                    live(&context.target_id, context.target_generation),
                    live(&context.attacker_id, context.attacker_generation),
                ) else {
                    return Err(EngineError::Rejected("That attack changed.".to_owned()));
                };
                let controller = attacker.controller_seat.clone();
                let destiny = self.mark_total(host, MarkName::Destiny)?;
                let hand: Vec<String> = self
                    .hand(&controller)?
                    .iter()
                    .map(|card| card.id.clone())
                    .collect();
                let amount = destiny.min(hand.len() as f64);
                if amount <= 0.0 {
                    return Ok(false);
                }
                if amount >= hand.len() as f64 {
                    self.discard_attacker_hand(&controller, &hand)?;
                    return Ok(false);
                }
                let amount = safe_integer(amount, "an attack discard")?;
                let mut options = Vec::new();
                let mut entries = Vec::new();
                for id in &hand {
                    let card = self.instance(id)?;
                    options.push(json!({ "id": id, "label": self.def(card)?.name }));
                    entries.push(json!({
                        "id": id,
                        "generation": card.entry_generation,
                        "key": card.secret_key,
                    }));
                }
                fields.insert("controller".to_owned(), json!(controller));
                fields.insert("amount".to_owned(), json!(amount));
                fields.insert("entries".to_owned(), Value::Array(entries));
                let public = format!("{} is discarding cards.", self.name(&controller));
                let partial = json!({
                    "questionSourceId": card_id,
                    "chooserSeat": controller,
                    "kind": "list",
                    "optional": false,
                    "visibility": "chooser",
                    "prompt": format!("Discard {amount} cards."),
                    "publicPrompt": public,
                    "options": options,
                    "min": amount,
                    "max": amount,
                });
                let resume = std::mem::take(fields);
                let choice = self.choice(partial, resume)?;
                self.prompt(choice);
                Ok(true)
            }
        }
    }

    // ts: Engine.finishAttackRevealChoice
    pub(crate) fn finish_attack_reveal_choice(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option_ids: &[String],
    ) -> EngineResult<()> {
        let rejected = |message: &str| Err(EngineError::Rejected(message.to_owned()));
        let text = |name: &str| pending.resume.get(name).and_then(Value::as_str);
        let number = |name: &str| pending.resume.get(name).and_then(Value::as_i64);
        let current = self.state.attack_context.as_ref().filter(|context| {
            context.history_id.as_deref() == text("historyId")
                && Some(context.conflict_id.as_str()) == text("conflictId")
                && Some(context.attacker_id.as_str()) == text("attackerId")
                && context.attacker_generation == number("attackerGeneration")
                && Some(context.target_id.as_str()) == text("targetId")
                && context.target_generation == number("targetGeneration")
        });
        let Some(context) = current else {
            return rejected("That attack changed.");
        };
        if text("trigger") != Some("preAttack") {
            return unsupported("finishAttackRevealChoice: another window");
        }
        if text("flow") == Some("attack-mark-choice") {
            let mark = match option_ids {
                [mark] if actor == pending.chooser_seat => match mark.as_str() {
                    "conspiracy" => Some((
                        MarkName::Conspiracy,
                        AttackInterruptionsContextDeferredAttackerMark::Conspiracy,
                    )),
                    "strife" => Some((
                        MarkName::Strife,
                        AttackInterruptionsContextDeferredAttackerMark::Strife,
                    )),
                    "destiny" => Some((
                        MarkName::Destiny,
                        AttackInterruptionsContextDeferredAttackerMark::Destiny,
                    )),
                    _ => None,
                },
                _ => None,
            };
            let Some((mark, deferred)) = mark else {
                return rejected("Choose one mark.");
            };
            let attacker = self.state.instances.get(&context.attacker_id);
            let target = self.state.instances.get(&context.target_id);
            let valid = match (attacker, target) {
                (Some(attacker), Some(target)) => {
                    self.in_play(attacker)
                        && self.in_play(target)
                        && Some(target.entry_generation) == context.target_generation
                        && Some(attacker.entry_generation) == context.attacker_generation
                        && self.mark_gain_allowed(attacker, mark)?
                        && !self.faction_mark_gain_blocked(&attacker.controller_seat, mark)?
                }
                _ => false,
            };
            if !valid {
                return rejected("That attacker or mark changed.");
            }
            let source = text("sourceId").map(str::to_owned);
            if let Some(context) = self.state.attack_context.as_mut() {
                context.deferred_attacker_mark = Some(deferred);
                context.deferred_attacker_mark_source = source;
                context.deferred_attacker_mark_actor = Some(actor.to_owned());
            }
            return self.prompt_pre_attack_response();
        }
        let controller = text("controller").unwrap_or_default().to_owned();
        let distinct = option_ids
            .iter()
            .enumerate()
            .all(|(index, id)| !option_ids.iter().take(index).any(|other| other == id));
        if actor != controller
            || i64::try_from(option_ids.len()).ok() != number("amount")
            || !distinct
        {
            return rejected("Discard the required cards.");
        }
        let entries = pending.resume.get("entries").and_then(Value::as_array);
        for id in option_ids {
            let saved = entries
                .and_then(|all| all.iter().find(|entry| entry.get("id") == Some(&json!(id))));
            let held = match (self.state.instances.get(id), saved) {
                (Some(card), Some(saved)) => {
                    card.zone == ZoneName::Hand
                        && self.zone_seat(card) == controller
                        && saved.get("generation").and_then(Value::as_i64)
                            == Some(card.entry_generation)
                        && saved.get("key").and_then(Value::as_str)
                            == Some(card.secret_key.as_str())
                }
                _ => false,
            };
            if !held {
                return rejected("That hand changed.");
            }
        }
        self.discard_attacker_hand(&controller, option_ids)?;
        self.prompt_pre_attack_response()
    }

    // ts: Engine.discardAttackerHand
    fn discard_attacker_hand(&mut self, controller: &str, ids: &[String]) -> EngineResult<()> {
        self.with_discard_batch(|engine| {
            for id in ids {
                engine.remove_instance(id, ZoneName::Discard)?;
                engine.instance_mut(id)?.face_down = false;
            }
            Ok(())
        })?;
        let plural = if ids.len() == 1 { "" } else { "s" };
        let summary = format!(
            "{} discards {} card{plural}.",
            self.name(controller),
            ids.len()
        );
        self.log("public", &summary, None)
    }

    // ts: Engine.finishResponseWindow, for `discardRetrieve`
    /// A plain retrieval to hand. The follow-ups other effects attach are refused.
    fn finish_discard_retrieval(&mut self) -> EngineResult<()> {
        let Some(retrieval) = self.state.pending_discard_retrieval.clone() else {
            return Ok(());
        };
        if retrieval.reaction_action.is_some()
            || retrieval.event_operation_id.is_some()
            || retrieval.after_duel.is_some()
            || retrieval.soul_return.is_some()
            || retrieval.assembly_return.is_some()
            || retrieval.after_targeted_conflict.is_some()
            || retrieval.after_roam_conflict_id.is_some()
            || self.state.aftermath_recovery_queue.is_some()
        {
            return unsupported("finishResponseWindow: a retrieval follow-up");
        }
        let id = retrieval.card_id;
        let picked = self.state.instances.get(&id).is_some_and(|card| {
            card.zone == ZoneName::Discard
                && retrieval
                    .generation
                    .is_none_or(|generation| card.entry_generation == generation)
                && retrieval
                    .owner_seat
                    .as_ref()
                    .is_none_or(|owner| &card.owner_seat == owner)
        });
        if picked {
            self.move_zone(&id, ZoneName::Hand)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self
                .state
                .instances
                .get_mut(&id)
                .ok_or(EngineError::Invariant("a retrieved card"))?;
            card.face_down = true;
            card.controller_seat = card.owner_seat.clone();
            card.attached_to = None;
            card.secret_key = format!("hand-{id}-{serial}");
        }
        self.state.pending_discard_retrieval = None;
        Ok(())
    }

    // ts: Engine.promptResponse with Engine.finishResponseWindow, for the board windows
    fn prompt_board_response(&mut self, trigger: ContingencyTrigger) -> EngineResult<()> {
        let sponsored = trigger == ContingencyTrigger::CharacterSponsored;
        let index = usize::try_from(self.state.response_index)
            .map_err(|_| EngineError::Invariant("promptResponse: a negative index"))?;
        let Some(seat_id) = self.state.response_queue.get(index).cloned() else {
            self.state.response_queue = Vec::new();
            if sponsored {
                // `finishResponseWindow`: no trigger-specific step, and the attack context ends.
                self.state.attack_context = None;
                return Ok(());
            }
            return self.finish_discard_retrieval();
        };
        let mut options = vec![json!({ "id": "decline", "label": "Decline to reveal" })];
        let mut entries = Map::new();
        let mut revealable = Vec::new();
        let revealed = &self.state.revealed_this_trigger;
        for card in self.state.instances.values() {
            if card.controller_seat != seat_id
                || !card.face_down
                || card.attached_to.as_deref().is_none_or(str::is_empty)
                || !self.matches_board_trigger(card, trigger)?
                || revealed.contains(&card.definition_id)
            {
                continue;
            }
            options.push(json!({
                "id": format!("reveal:{}", card.id),
                "label": format!("Reveal {}", self.def(card)?.name),
            }));
            entries.insert(card.id.clone(), Value::from(card.entry_generation));
            revealable.push(card.id.clone());
        }
        let name = if sponsored {
            "characterSponsored"
        } else {
            "discardRetrieve"
        };
        self.prompt_response_choice(&seat_id, name, options, entries, &revealable)
    }

    /// The probe `anyContingencyMatches`: the window's test for an attack of one card on another
    /// outside any conflict.
    pub(crate) fn probe_pre_attack_response(
        &self,
        attacker: &str,
        target: &str,
    ) -> EngineResult<bool> {
        let attack = AboutToAttack {
            attacker,
            target,
            conflict: "outside",
        };
        self.any_pre_attack_response(&attack)
    }
}
