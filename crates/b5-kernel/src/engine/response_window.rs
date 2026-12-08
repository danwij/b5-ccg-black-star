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
    ContingencyBehaviorAttackFollowup, ContingencyTrigger, ContinuityCardPolicy, MarkName, PendingChoice,
    ResponseCardPolicy, ZoneName,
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

    // ts: Engine.contingencyMatchesTrigger, for Newton's postAttack
    pub(crate) fn newton_post_attack_matches(&self, source: &CardInstance) -> EngineResult<bool> {
        if !self.behavior(source)?.is_some_and(|behavior| {
            behavior.id == "contingency.newtons-third-law"
                && behavior.contingency.as_ref().is_some_and(|spec| {
                    spec.trigger == ContingencyTrigger::HostAttacksForeignCharacter
                        && spec.continuity_policy.is_none()
                        && spec.response_policy.is_none()
                        && spec.damage_response.is_none()
                })
        }) {
            return unsupported("contingencyMatchesTrigger: a different contingency");
        }
        if source.face_down && !self.recurring_free_reveal(source) {
            if self.state.card_play_window.is_some() {
                return unsupported("contingencyMatchesTrigger: reveal inside a card play window");
            }
            if self.actor_spendable(&source.controller_seat)? < self.agenda_round_fee(&source.controller_seat)? {
                return Ok(false);
            }
        }
        if self.bluff_reveal_banned(source) {
            return Ok(false);
        }
        let Some(context) = self.state.attack_context.as_ref() else {
            return Ok(false);
        };
        let (Some(attacker), Some(target)) = (
            self.state.instances.get(&context.attacker_id),
            self.state.instances.get(&context.target_id),
        ) else {
            return Ok(false);
        };
        if source.attached_to.as_deref() != Some(attacker.id.as_str())
            || !self.in_play(attacker)
            || context.attacker_generation.is_some_and(|generation| generation != attacker.entry_generation)
        {
            return Ok(false);
        }
        let target_type = match context.target_type {
            Some(kind) => kind,
            None => self.def(target)?.primary_type,
        };
        if target_type != CardType::Character {
            return Ok(false);
        }
        let loyalties = |saved: Option<&Vec<Option<String>>>, race: Option<&Option<String>>, card| {
            match (saved, race) {
                (Some(saved), _) => Ok(saved.clone()),
                (None, Some(race)) => Ok(vec![race.clone()]),
                (None, None) => self.race(card).map(|race| vec![race]),
            }
        };
        let from = loyalties(context.attacker_loyalties.as_ref(), context.attacker_race.as_ref(), attacker)?;
        let to = loyalties(context.target_loyalties.as_ref(), context.target_race.as_ref(), target)?;
        let is_race = |race: &str| !race.is_empty() && race != "Neutral";
        Ok(from.iter().flatten().any(|race| is_race(race))
            && to.iter().any(|race| race.as_deref().is_some_and(is_race) && !from.contains(race)))
    }

    // ts: Engine.reactionProtectionEligible
    pub(crate) fn reaction_protection_eligible(&self, card: &CardInstance) -> EngineResult<bool> {
        if !card.face_down || !self.in_play(card) || self.host_text_blanked(card)? {
            return Ok(false);
        }
        match self.contingency_host_live(card) {
            Some(host) => self.reaction_protection_host(host, &card.controller_seat),
            None => Ok(false),
        }
    }

    // ts: Engine.reactionProtectionHost
    pub(crate) fn reaction_protection_host(&self, host: &CardInstance, actor: &str) -> EngineResult<bool> {
        let Some(context) = self.state.attack_context.as_ref() else {
            return Ok(false);
        };
        let (Some(attacker), Some(target)) = (
            self.state.instances.get(&context.attacker_id),
            self.state.instances.get(&context.target_id),
        ) else {
            return Ok(false);
        };
        Ok(self.def(attacker)?.primary_type == CardType::Fleet
            && self.def(target)?.primary_type == CardType::Fleet
            && attacker.controller_seat != actor
            && target.controller_seat != actor
            && attacker.controller_seat != target.controller_seat
            && self.in_play(host)
            && host.controller_seat == actor
            && self.def(host)?.primary_type == CardType::Fleet
            && !host.rotated
            && !host.neutralized
            && !self.action_banned(host, "under-protection")?
            && self.can_rotate_card_for_cost(host)?
            && self.payment_spendable(faction(&self.state, actor)?)?
                >= self.host_rotate_influence_cost(host)?)
    }

    // ts: Engine.responseContingencyEligible
    /// Only `preAttack` can match; the `response-participation` window is not a trigger here.
    fn response_contingency_eligible(&self, source: &CardInstance, pre_attack: bool) -> EngineResult<bool> {
        if !self.reveal_affordable(source)? {
            return Ok(false);
        }
        let kind = self.response_kind(Some(source))?;
        let Some(host) = self.contingency_host_live(source) else {
            return Ok(false);
        };
        if self.host_text_blanked(source)? {
            return Ok(false);
        }
        let Some(context) = self.state.attack_context.as_ref().filter(|_| pre_attack) else {
            return Ok(false);
        };
        let Some(target) = self.state.instances.get(&context.target_id).filter(|target| {
            self.in_play(target) && Some(target.entry_generation) == context.target_generation
        }) else {
            return Ok(false);
        };
        let fleet = self.def(target)?.primary_type == CardType::Fleet;
        Ok(match kind {
            Some(ResponseCardPolicy::Confrontation) => {
                fleet && self.state.conflicts.iter().any(|conflict| {
                    conflict.id == context.conflict_id && conflict.card_instance_id.as_deref() == Some(host.id.as_str())
                })
            }
            Some(ResponseCardPolicy::Getaway) => fleet && target.controller_seat == source.controller_seat,
            Some(ResponseCardPolicy::Protected | ResponseCardPolicy::Gathering) => host.id == target.id,
            _ => false,
        })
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
                return self.reaction_protection_eligible(card);
            }
            _ => {}
        }
        if contingency.response_policy.is_some() {
            return self.response_contingency_eligible(card, true);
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
            "visibility": if several || matches!(trigger, "duringCouncilVote" | "councilVotePassed") { "chooser" } else { "public" },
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
        if trigger == ContingencyTrigger::ResolutionBegins {
            return match contingency.continuity_policy {
                Some(ContinuityCardPolicy::Mistaken) => self.mistaken_identity_eligible(card),
                Some(ContinuityCardPolicy::MeddleUnknown | ContinuityCardPolicy::NoReturn
                    | ContinuityCardPolicy::UnderProtection | ContinuityCardPolicy::Overwhelmed
                    | ContinuityCardPolicy::Shady) => Ok(false),
                _ => Ok(contingency.response_policy.is_none()
                    && contingency.damage_response.is_none() && contingency.trigger == trigger),
            };
        }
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
            return self.response_contingency_eligible(card, false);
        }
        if contingency.damage_response.is_some() || contingency.trigger != trigger {
            return Ok(false);
        }
        if trigger == ContingencyTrigger::BuildInfluence {
            return self.corporate_connections_eligible(card);
        }
        if matches!(trigger, ContingencyTrigger::DuringCouncilVote | ContingencyTrigger::CouncilVotePassed) {
            let Some(round) = self.state.vote_round.as_ref() else { return Ok(false) };
            if round.kind != crate::model::VoteRoundKind::Council
                || !self.in_play(card) || self.host_text_blanked(card)?
                || !card.attached_to.as_deref().and_then(|host| self.state.instances.get(host))
                    .is_some_and(|host| self.in_play(host))
            {
                return Ok(false);
            }
            return Ok(match (trigger, behavior.as_ref().map(|behavior| behavior.id.as_str())) {
                (ContingencyTrigger::CouncilVotePassed, Some("contingency.centauri-festival")) => {
                    round.phase == crate::model::VoteRoundPhase::Passed && round.passed == Some(true)
                }
                (ContingencyTrigger::DuringCouncilVote, Some("contingency.diplomatic-payoff")) => {
                    round.phase == crate::model::VoteRoundPhase::Before
                        && self.payoff_ambassador(&card.controller_seat)?.is_some()
                }
                _ => false,
            });
        }
        let mode = match trigger {
            ContingencyTrigger::HostConflictResolving => Some(crate::model::ContingencyBehaviorResolutionEffect::UsePsi),
            ContingencyTrigger::HostConflictResolved => Some(crate::model::ContingencyBehaviorResolutionEffect::ForbidLost),
            ContingencyTrigger::BuildInfluence | ContingencyTrigger::ConquerLocation | ContingencyTrigger::HostConquestThreat | ContingencyTrigger::ConflictInitiated | ContingencyTrigger::ResolutionBegins | ContingencyTrigger::HostSupports | ContingencyTrigger::HostDiscarded | ContingencyTrigger::CardPlay | ContingencyTrigger::ActionReveal | ContingencyTrigger::DuringCouncilVote | ContingencyTrigger::CouncilVotePassed | ContingencyTrigger::HostAboutToBeAttacked | ContingencyTrigger::HostAboutToAttack | ContingencyTrigger::HostOpposesUsingPsi | ContingencyTrigger::CharacterSponsored | ContingencyTrigger::HostAttacked | ContingencyTrigger::HostAttackedAndNeutralized | ContingencyTrigger::HostAttacksForeignCharacter | ContingencyTrigger::HostNeutralizesAttackTarget | ContingencyTrigger::LoseInfluenceNotYourAction | ContingencyTrigger::DiscardRetrieve => None,
        };
        if let Some(mode) = mode {
            let Some(conflict) = self.current_resolving()? else { return Ok(false) };
            if trigger == ContingencyTrigger::HostConflictResolved
                && contingency.resolution_reaction == Some(crate::model::ContingencyBehaviorResolutionReaction::DireConsequences)
            {
                return self.dire_consequences_eligible(card, conflict);
            }
            if trigger == ContingencyTrigger::HostConflictResolving
                && contingency.resolution_reaction == Some(crate::model::ContingencyBehaviorResolutionReaction::LastDitch)
            {
                return self.last_ditch_eligible(card, conflict);
            }
            if trigger == ContingencyTrigger::HostConflictResolving
                && contingency.resolution_reaction == Some(crate::model::ContingencyBehaviorResolutionReaction::Treachery)
            {
                return self.treachery_reveal_eligible(card, conflict);
            }
            if trigger == ContingencyTrigger::HostConflictResolving
                && contingency.resolution_reaction == Some(crate::model::ContingencyBehaviorResolutionReaction::JoinConflict)
            {
                return self.reaction_join_eligible(card, conflict);
            }
            return self.resolution_reveal_eligible(card, conflict, mode);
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

    // ts: Engine.resolutionReactionEligible
    pub(crate) fn resolution_reaction_eligible(
        &self,
        source: &CardInstance,
        conflict: &crate::model::ConflictState,
        trigger: ContingencyTrigger,
    ) -> EngineResult<bool> {
        let Some(behavior) = self.behavior(source)? else {
            return Ok(false);
        };
        let Some(contingency) = behavior.contingency.as_ref() else {
            return Ok(false);
        };
        if contingency.trigger != trigger {
            return Ok(false);
        }
        match (trigger, contingency.resolution_reaction) {
            (
                ContingencyTrigger::HostConflictResolved,
                Some(crate::model::ContingencyBehaviorResolutionReaction::DireConsequences),
            ) => self.dire_consequences_eligible(source, conflict),
            (
                ContingencyTrigger::HostConflictResolving,
                Some(crate::model::ContingencyBehaviorResolutionReaction::Treachery),
            ) => self.treachery_reveal_eligible(source, conflict),
            (
                ContingencyTrigger::HostConflictResolving,
                Some(crate::model::ContingencyBehaviorResolutionReaction::LastDitch),
            ) => self.last_ditch_eligible(source, conflict),
            (
                ContingencyTrigger::HostConflictResolving,
                Some(crate::model::ContingencyBehaviorResolutionReaction::JoinConflict),
            ) => self.reaction_join_eligible(source, conflict),
            _ => Ok(false),
        }
    }

    // ts: Engine.openResponses with Engine.promptResponse, for `characterSponsored`
    pub(crate) fn open_character_sponsored_responses(&mut self) -> EngineResult<()> {
        self.state.trigger_serial += 1;
        self.state.revealed_this_trigger = Vec::new();
        self.state.response_queue = self.turn_order();
        self.state.response_index = 0;
        self.prompt_board_response(ContingencyTrigger::CharacterSponsored)
    }

    // ts: Engine.tryDiscardRetrieveContingencies, the synchronous retrieval fixture route.
    pub(super) fn probe_try_discard_retrieve(&mut self, retriever: &str, target_id: &str) -> EngineResult<bool> {
        if self.state.pending_discard_retrieval.is_some() {
            return unsupported("tryDiscardRetrieveContingencies: a live response window");
        }
        let seat = faction(&self.state, retriever)?;
        let doom = self.faction_mark_total(seat, MarkName::Doom)? > 0.0;
        let mut choices = Vec::new();
        for source in self.state.instances.values() {
            if !source.face_down || source.attached_to.as_deref().is_none_or(str::is_empty) {
                continue;
            }
            let behavior = self.behavior(source)?;
            let Some(contingency) = behavior.as_ref().and_then(|b| b.contingency.as_ref()) else {
                continue;
            };
            if contingency.trigger != ContingencyTrigger::DiscardRetrieve
                || contingency.require_retriever_has_doom_mark == Some(true) && !doom
            {
                continue;
            }
            let fee = self.agenda_round_fee(&source.controller_seat)?;
            if fee > 0.0 && self.actor_spendable(&source.controller_seat)? < fee {
                continue;
            }
            if !behavior.is_some_and(|b| b.id == "contingency.lost-opportunities") || fee > 0.0 {
                return unsupported("tryDiscardRetrieveContingencies: a different or paid reveal");
            }
            choices.push(source.id.clone());
        }
        let source_id = match choices.as_slice() {
            [] => return Ok(false),
            [source] => source,
            _ => return unsupported("tryDiscardRetrieveContingencies: multiple reveals"),
        };
        let subject = self.instance(target_id)?;
        if subject.zone != ZoneName::Discard || subject.owner_seat != retriever {
            return unsupported("tryDiscardRetrieveContingencies: another retrieval target");
        }
        let target_name = self.def(subject)?.name.clone();
        let actor = self.instance(source_id)?.controller_seat.clone();
        let source_name = self.def(self.instance(source_id)?)?.name.clone();
        self.agenda_round_reveal(source_id, &actor)?;
        self.instance_mut(source_id)?.face_down = false;
        if self.effect_source_applies(self.instance(source_id)?, self.instance(target_id)?, Some(&actor), &[])? {
            self.remove_instance(target_id, ZoneName::Removed)?;
        }
        self.log("public", &format!("{target_name} is removed from the game (Lost Opportunities)."), None)?;
        self.check_shadow_war_threshold()?;
        self.move_zone(source_id, ZoneName::Discard)?;
        self.instance_mut(source_id)?.attached_to = None;
        self.log("public", &format!("{} reveals {source_name}.", self.name(&actor)), None)?;
        Ok(true)
    }

    // ts: Engine.openResponses with Engine.promptResponse, for `discardRetrieve`
    pub(crate) fn open_discard_retrieve_responses(&mut self) -> EngineResult<()> {
        self.state.trigger_serial += 1;
        self.state.revealed_this_trigger = Vec::new();
        self.state.response_queue = self.turn_order();
        self.state.response_index = 0;
        self.prompt_board_response(ContingencyTrigger::DiscardRetrieve)
    }

    pub(super) fn open_council_responses(&mut self, trigger: ContingencyTrigger) -> EngineResult<()> {
        self.state.trigger_serial += 1;
        self.state.revealed_this_trigger = Vec::new();
        self.state.response_queue = self.turn_order();
        self.state.response_index = 0;
        self.prompt_board_response(trigger)
    }

    fn reveal_council_contingency(
        &mut self,
        actor: &str,
        id: &str,
        pending: &PendingChoice,
        trigger: ContingencyTrigger,
    ) -> EngineResult<()> {
        let invalid = || EngineError::Rejected("That contingency cannot be revealed.".to_owned());
        let card = self.state.instances.get(id).filter(|card| {
            card.controller_seat == actor && card.face_down
                && pending.resume.get("entries").and_then(|entries| entries.get(id))
                    .and_then(Value::as_i64) == Some(card.entry_generation)
        }).ok_or_else(invalid)?;
        if self.state.revealed_this_trigger.contains(&card.definition_id)
            || !self.matches_board_trigger(card, trigger)?
        {
            return Err(invalid());
        }
        let definition_id = card.definition_id.clone();
        let ambassador = if trigger == ContingencyTrigger::DuringCouncilVote {
            Some(self.payoff_ambassador(actor)?
                .ok_or_else(|| EngineError::Rejected("Your ambassador cannot pay the rotation cost.".to_owned()))?
                .id.clone())
        } else {
            None
        };
        self.state.revealed_this_trigger.push(definition_id);
        if let Some(ambassador) = ambassador {
            self.rotate_for_cost(&ambassador, actor)?;
            self.agenda_round_reveal(id, actor)?;
            self.instance_mut(id)?.face_down = false;
            self.remove_instance(id, ZoneName::Discard)?;
            let cost = super::helpers::literal(json!({"op": "powerBonus", "amount": -1}))?;
            self.apply_ops(actor, id, &[cost], &[])?;
            return self.cancel_native_council_vote(actor);
        }
        self.agenda_round_reveal(id, actor)?;
        self.instance_mut(id)?.face_down = false;
        self.move_zone(id, ZoneName::Discard)?;
        self.instance_mut(id)?.attached_to = None;
        self.adjust_council_tensions(actor, -1.0, Some("Centauri"))?;
        let name = self.def(self.instance(id)?)?.name.clone();
        self.log("public", &format!("{} reveals {name}.", self.name(actor)), None)?;
        self.prompt_board_response(ContingencyTrigger::CouncilVotePassed)
    }

    // ts: Engine.applyApplicableOps adjustAllTensions
    pub(super) fn adjust_council_tensions(&mut self, actor: &str, delta: f64, toward: Option<&str>) -> EngineResult<()> {
        let start = self.state.change_log.len();
        let tensions: Vec<_> = self.state.tensions.iter().filter(|(key, _)| {
            let Some(toward) = toward else { return true };
            let race = |value: &str| self.state.factions.iter().find(|faction| faction.faction_id == value)
                .map_or_else(|| value.to_owned(), |faction| faction.race.clone());
            key.split_once("->").is_some_and(|(from, to)| race(to) == toward && race(from) != toward)
        }).map(|(key, value)| (key.clone(), *value)).collect();
        for (key, before) in tensions {
            let after = self.set_tension(&key, before as f64 + delta, None)?;
            self.record_tension_change(&key, (after - before) as f64)?;
        }
        let changes: Vec<_> = self.state.change_log.iter().skip(start).map(|change| (change.id.clone(), change.amount)).collect();
        for (id, amount) in changes {
            self.record_benefit(json!({"kind": "directedChange", "seatId": actor, "amount": amount, "ruleEffectId": id}))?;
        }
        Ok(())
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
            Some("buildInfluence") => Some(ContingencyTrigger::BuildInfluence),
            Some("hostConflictResolving") => Some(ContingencyTrigger::HostConflictResolving),
            Some("hostConflictResolved") => Some(ContingencyTrigger::HostConflictResolved),
            Some("resolutionBegins") => Some(ContingencyTrigger::ResolutionBegins),
            Some("discardRetrieve") => Some(ContingencyTrigger::DiscardRetrieve),
            Some("duringCouncilVote") => Some(ContingencyTrigger::DuringCouncilVote),
            Some("councilVotePassed") => Some(ContingencyTrigger::CouncilVotePassed),
            _ => return unsupported("resolveOptionNative: response"),
        };
        if option.starts_with("captain-search:") {
            return unsupported("resolveResponse: a captain search");
        }
        if let Some(card_id) = option.strip_prefix("reveal:") {
            if trigger == Some(ContingencyTrigger::ResolutionBegins) {
                return self.reveal_resolution_begins(actor, card_id, pending);
            }
            if trigger == Some(ContingencyTrigger::BuildInfluence) {
                return self.reveal_corporate_connections(actor, card_id, pending);
            }
            if let Some(trigger @ (ContingencyTrigger::CouncilVotePassed | ContingencyTrigger::DuringCouncilVote)) = trigger {
                return self.reveal_council_contingency(actor, card_id, pending, trigger);
            }
            if let Some(trigger @ (ContingencyTrigger::HostConflictResolving | ContingencyTrigger::HostConflictResolved)) = trigger {
                return self.reveal_resolution_window_card(actor, card_id, pending, trigger);
            }
            if trigger == Some(ContingencyTrigger::DiscardRetrieve) {
                return self.reveal_lost_opportunities(actor, card_id, pending);
            }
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

    pub(super) fn mistaken_identity_eligible(&self, source: &CardInstance) -> EngineResult<bool> {
        if !self.in_play(source) || !source.face_down || self.host_text_blanked(source)?
            || self.continuity_kind(source)? != Some(ContinuityCardPolicy::Mistaken)
            || !self.reveal_affordable(source)?
        {
            return Ok(false);
        }
        let Some(host) = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id))
        else { return Ok(false) };
        Ok(!self.mistaken_identity_targets(host)?.is_empty())
    }

    fn mistaken_identity_targets(&self, host: &CardInstance) -> EngineResult<Vec<(String, String, i64, String)>> {
        if !self.in_play(host) {
            return Ok(Vec::new());
        }
        let psi = self.reader().current_ability(host, self.def(host)?.as_ref(), AbilityName::Psi)?;
        let mut options = Vec::new();
        for conflict in &self.state.conflicts {
            if conflict.status != ConflictStateStatus::Initiated || conflict.r#type != "intrigue"
                || conflict.target_card_id.as_deref() != Some(host.id.as_str())
                || conflict.target_card_generation.is_some_and(|generation| generation != host.entry_generation)
            {
                continue;
            }
            let mut exposed = false;
            for entry in self.resolution_participant_entries(conflict) {
                if entry.role == CommitmentRole::Support {
                    let card = self.instance(&entry.instance_id)?;
                    let definition = self.def(card)?;
                    if definition.primary_type == CardType::Character
                        && self.reader().current_ability(card, &definition, AbilityName::Intrigue)? > psi
                    {
                        exposed = true;
                        break;
                    }
                }
            }
            if exposed {
                continue;
            }
            let behavior = crate::engine::content::get_behavior(Some(&conflict.behavior_id))?;
            let Some(rule) = behavior.as_ref().and_then(|b| b.conflict.as_ref()) else { continue };
            for card in super::helpers::controlled(&self.state.instances, &host.controller_seat) {
                let definition = self.def(card)?;
                if self.in_play(card) && definition.primary_type == CardType::Character
                    && self.reader().pre_damage_ability(card, &definition, AbilityName::Psi, &[])? <= 0.0
                    && !self.effect_untargetable(card)?
                    && self.reviewed_conflict_target_legal(&conflict.initiator_seat, rule, &card.id)?
                {
                    options.push((conflict.id.clone(), card.id.clone(), card.entry_generation, definition.name.clone()));
                }
            }
        }
        Ok(options)
    }

    fn reveal_resolution_begins(&mut self, actor: &str, id: &str, pending: &PendingChoice) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That contingency cannot be revealed.".to_owned());
        let Some(source) = self.state.instances.get(id).filter(|card| {
            card.controller_seat == actor && pending.resume.get("entries").and_then(|entries| entries.get(id))
                .and_then(Value::as_i64) == Some(card.entry_generation)
        }) else { return Err(changed()) };
        if !self.matches_board_trigger(source, ContingencyTrigger::ResolutionBegins)? {
            return Err(EngineError::Rejected("That contingency cannot be revealed now.".to_owned()));
        }
        if self.state.revealed_this_trigger.contains(&source.definition_id) {
            return Err(EngineError::Rejected("That contingency already answered this occurrence.".to_owned()));
        }
        if self.continuity_kind(source)? != Some(ContinuityCardPolicy::Mistaken) {
            return unsupported("resolveResponse: another resolution-begins contingency");
        }
        let host = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id)).ok_or_else(changed)?;
        let targets = self.mistaken_identity_targets(host)?;
        let host_id = host.id.clone();
        let host_generation = host.entry_generation;
        let definition_id = source.definition_id.clone();
        let name = self.def(source)?.name.clone();
        self.state.revealed_this_trigger.push(definition_id);
        self.agenda_round_reveal(id, actor)?;
        self.instance_mut(id)?.face_down = false;
        self.remove_instance(id, ZoneName::Discard)?;
        self.instance_mut(id)?.attached_to = None;
        self.log("public", &format!("{} reveals {name}.", self.name(actor)), None)?;
        let mut options = Vec::new();
        let mut entries = Map::new();
        for (conflict, target, generation, label) in targets {
            options.push(json!({"id":format!("{conflict}|{target}"),"label":format!("Redirect the conflict to {label}")}));
            entries.insert(target, json!(generation));
        }
        let choice = self.choice(
            json!({
                "questionSourceId":id,"chooserSeat":actor,"kind":"list","optional":false,
                "visibility":"public","prompt":format!("Choose an effect of {name}."),
                "publicPrompt":format!("{} is resolving {name}.",self.name(actor)),
                "options":options,"min":1,"max":1,
            }),
            super::helpers::literal(json!({
                "flow":"continuity-card","kind":"mistaken-target","sourceId":id,
                "generation":self.instance(id)?.entry_generation,"turn":self.state.turn,
                "hostId":host_id,"hostGeneration":host_generation,"entries":entries,
            }))?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn finish_mistaken_identity(
        &mut self, actor: &str, choice: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let data = &pending.resume;
        let expired = || EngineError::Rejected("That effect entry expired.".to_owned());
        let changed = || EngineError::Rejected("That redirect entry changed.".to_owned());
        let source = data.get("sourceId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id)).ok_or_else(expired)?;
        if data.get("generation").and_then(Value::as_i64) != Some(source.entry_generation)
            || data.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
        {
            return Err(expired());
        }
        let host = data.get("hostId").and_then(Value::as_str).and_then(|id| self.state.instances.get(id))
            .filter(|host| Some(host.entry_generation) == data.get("hostGeneration").and_then(Value::as_i64))
            .ok_or_else(changed)?;
        let (id, target) = choice.split_once('|').ok_or_else(changed)?;
        let Some((_, _, generation, _)) = self.mistaken_identity_targets(host)?.into_iter()
            .find(|(conflict, card, _, _)| conflict == id && card == target)
        else { return Err(changed()) };
        if Some(generation) != data.get("entries").and_then(|entries| entries.get(target)).and_then(Value::as_i64) {
            return Err(EngineError::Rejected("That mundane entry changed.".to_owned()));
        }
        let before = host.id.clone();
        let old_generation = host.entry_generation;
        let conflict = self.conflict_mut(id)?;
        let before_generation = conflict.target_card_generation.unwrap_or(old_generation);
        let revision = conflict.control_revision.unwrap_or(0) + 1;
        conflict.control_revision = Some(revision);
        conflict.target_card_id = Some(target.to_owned());
        conflict.target_card_generation = Some(generation);
        self.record_benefit(json!({
            "kind":"conflictCardTarget","seatId":actor,"amount":1,
            "conflictCardTarget":{"id":id,"revision":revision,"beforeId":before,
                "beforeGeneration":before_generation,"afterId":target,"afterGeneration":generation,"turn":self.state.turn},
        }))?;
        self.prompt_board_response(ContingencyTrigger::ResolutionBegins)
    }

    pub(super) fn dire_consequences_eligible(
        &self, source: &CardInstance, conflict: &crate::model::ConflictState,
    ) -> EngineResult<bool> {
        let actor = source.controller_seat.as_str();
        let totals = conflict.resolved_opposition_by_seat.as_ref();
        let mine = totals.and_then(|totals| totals.get(actor)).copied().unwrap_or(0);
        Ok(conflict.status == ConflictStateStatus::Resolved
            && conflict.won != Some(true) && conflict.initiator_seat != actor
            && mine > 0
            && totals.is_some_and(|totals| totals.iter().all(|(seat, amount)| seat == actor || mine > *amount))
            && source.face_down
            && self.contingency_host_live(source).is_some()
            && self.reveal_affordable(source)?
            && !self.host_text_blanked(source)?
            && self.conflict_targets_controller(conflict, actor)?)
    }

    fn reveal_dire_consequences(
        &mut self, actor: &str, id: &str, initiator: &str,
    ) -> EngineResult<()> {
        let source = self.instance(id)?;
        let definition_id = source.definition_id.clone();
        let name = self.def(source)?.name.clone();
        let gain: crate::model::EffectOp = super::helpers::literal(json!({"op":"gainInfluence","amount":1}))?;
        let loss: crate::model::EffectOp = super::helpers::literal(json!({"op":"loseInfluence","amount":1}))?;
        let checkpoint = self.clone();
        let result: EngineResult<()> = (|| {
            self.state.revealed_this_trigger.push(definition_id);
            self.agenda_round_reveal(id, actor)?;
            self.instance_mut(id)?.face_down = false;
            self.remove_instance(id, ZoneName::Discard)?;
            self.instance_mut(id)?.attached_to = None;
            self.log("public", &format!("{} reveals {name}.", self.name(actor)), None)?;
            self.apply_ops(actor, id, &[gain], &[])?;
            self.apply_ops(actor, id, &[loss], &[format!("seat:{initiator}")])?;
            self.prompt_board_response(ContingencyTrigger::HostConflictResolved)
        })();
        if result.as_ref().is_err_and(|error| {
            !matches!(error, EngineError::Paused | EngineError::Settled | EngineError::Rejected(_))
        }) {
            *self = checkpoint;
        }
        result
    }

    pub(super) fn corporate_connections_eligible(&self, source: &CardInstance) -> EngineResult<bool> {
        if !self.reveal_affordable(source)? || self.bluff_reveal_banned(source) {
            return Ok(false);
        }
        Ok(self.behavior(source)?.is_some_and(|behavior| behavior.id == "contingency.corporate-connections")
            && source.face_down
            && self.state.building_influence.as_ref().is_some_and(|build| {
                build.actor == source.controller_seat && build.rating_before <= 8
            })
            && self.contingency_host_live(source).is_some()
            && !self.host_text_blanked(source)?)
    }

    fn reveal_corporate_connections(
        &mut self, actor: &str, id: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let invalid = || EngineError::Rejected("That contingency cannot be revealed.".to_owned());
        let source = self.state.instances.get(id).filter(|source| {
            source.controller_seat == actor && pending.resume.get("entries")
                .and_then(|entries| entries.get(id)).and_then(Value::as_i64) == Some(source.entry_generation)
        }).ok_or_else(invalid)?;
        if self.state.revealed_this_trigger.contains(&source.definition_id)
            || !self.corporate_connections_eligible(source)?
        {
            return Err(invalid());
        }
        let definition_id = source.definition_id.clone();
        let name = self.def(source)?.name.clone();
        let gain = super::helpers::literal(json!({"op":"gainInfluence","amount":1}))?;
        let checkpoint = self.clone();
        let result: EngineResult<()> = (|| {
            self.state.revealed_this_trigger.push(definition_id);
            self.agenda_round_reveal(id, actor)?;
            self.instance_mut(id)?.face_down = false;
            self.move_zone(id, ZoneName::Discard)?;
            self.instance_mut(id)?.attached_to = None;
            self.apply_ops(actor, id, &[gain], &[])?;
            self.log("public", &format!("{} reveals {name}.",self.name(actor)), None)?;
            self.prompt_board_response(ContingencyTrigger::BuildInfluence)
        })();
        if result.as_ref().is_err_and(|error| {
            !matches!(error, EngineError::Paused | EngineError::Settled | EngineError::Rejected(_))
        }) {
            *self = checkpoint;
        }
        result
    }

    pub(super) fn treachery_reveal_eligible(
        &self, source: &CardInstance, conflict: &crate::model::ConflictState,
    ) -> EngineResult<bool> {
        if !source.face_down || self.host_text_blanked(source)? || !self.reveal_affordable(source)?
            || conflict.status != ConflictStateStatus::Initiated
            || conflict.initiator_seat == source.controller_seat
        {
            return Ok(false);
        }
        let Some(host) = self.contingency_host_live(source) else { return Ok(false) };
        let led_support = || conflict.commitments.iter().filter(|entry| {
            entry.instance_id == host.id && entry.role == CommitmentRole::Leader
                && entry.entry_generation.is_none_or(|generation| generation == host.entry_generation)
        }).filter_map(|entry| entry.leading_fleet_id.as_deref()).any(|fleet| {
            conflict.commitments.iter().any(|entry| entry.instance_id == fleet && entry.role == CommitmentRole::Support)
        });
        let participating = self.resolution_participant_entries(conflict).iter().any(|entry| {
            entry.instance_id == host.id && (entry.role == CommitmentRole::Support
                || entry.role == CommitmentRole::Leader && led_support())
        });
        if !participating {
            return Ok(false);
        }
        Ok(self.resolution_preview(&conflict.id)?.get("won").and_then(Value::as_bool) == Some(true))
    }

    fn reveal_treachery(&mut self, actor: &str, id: &str, conflict_id: &str) -> EngineResult<()> {
        let source = self.instance(id)?;
        let name = self.def(source)?.name.clone();
        let definition_id = source.definition_id.clone();
        let initiator = self.conflict(conflict_id)?.initiator_seat.clone();
        let race = faction(&self.state, actor)?.race.clone();
        let checkpoint = self.clone();
        let result: EngineResult<()> = (|| {
            self.state.revealed_this_trigger.push(definition_id);
            self.agenda_round_reveal(id, actor)?;
            self.instance_mut(id)?.face_down = false;
            self.remove_instance(id, ZoneName::Discard)?;
            self.instance_mut(id)?.attached_to = None;
            self.log("public", &format!("{} reveals {name}.",self.name(actor)), None)?;
            let rule = format!("participation-effect-{}",self.state.next_serial);
            self.state.next_serial += 1;
            let effect = super::helpers::literal(json!({
                "id":rule,"sourceId":id,"sourceGeneration":self.instance(id)?.entry_generation,
                "kind":"suppress-support","turn":self.state.turn,"sourceSeat":actor,"conflictId":conflict_id,
            }))?;
            self.state.participation_effects.get_or_insert_default().push(effect);
            self.with_conflict_benefit(conflict_id, |engine| {
                engine.record_benefit(json!({
                    "kind":"participationEffect","ruleEffectId":rule,"sourceInstanceId":id,
                    "seatId":actor,"amount":1,"conflictId":conflict_id,
                }))
            })?;
            let choice = self.choice(
                json!({
                    "chooserSeat":initiator,"kind":"list","optional":true,"visibility":"public",
                    "prompt":format!("Increase tension toward {race} by 1?"),
                    "publicPrompt":"The initiator may increase tension after Treachery.",
                    "options":[{"id":"decline","label":"Keep current tension"},{"id":"increase","label":"Increase tension by 1"}],
                    "min":1,"max":1,
                }),
                super::helpers::literal(json!({
                    "flow":"resolution-reaction-tension","sourceId":id,"actor":actor,
                    "conflictId":conflict_id,"turn":self.state.turn,
                }))?,
            )?;
            self.prompt(choice);
            Ok(())
        })();
        if result.as_ref().is_err_and(|error| {
            !matches!(error, EngineError::Paused | EngineError::Settled | EngineError::Rejected(_))
        }) {
            *self = checkpoint;
        }
        result
    }

    pub(super) fn finish_treachery_tension(
        &mut self, actor: &str, choice: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let expired = || EngineError::Rejected("That conflict reaction expired.".to_owned());
        let resume = &pending.resume;
        let id = resume.get("sourceId").and_then(Value::as_str).ok_or_else(expired)?;
        let owner = resume.get("actor").and_then(Value::as_str).ok_or_else(expired)?;
        let conflict = self.current_resolving()?.filter(|conflict| {
            resume.get("conflictId").and_then(Value::as_str) == Some(conflict.id.as_str())
                && resume.get("turn").and_then(Value::as_i64) == Some(self.state.turn)
        }).ok_or_else(expired)?;
        let source = self.state.instances.get(id).ok_or_else(expired)?;
        if !self.behavior(source)?.is_some_and(|behavior| {
            behavior.contingency.as_ref().is_some_and(|c| {
                c.resolution_reaction == Some(crate::model::ContingencyBehaviorResolutionReaction::Treachery)
            })
        }) {
            return unsupported("resolveOptionNative: response");
        }
        if conflict.initiator_seat != actor {
            return Err(EngineError::Rejected("Only the initiator chooses tension.".to_owned()));
        }
        if !matches!(choice,"increase" | "decline") {
            return Err(EngineError::Rejected("Choose whether to increase tension.".to_owned()));
        }
        let conflict_id = conflict.id.clone();
        let causer = source.controller_seat.clone();
        let checkpoint = self.clone();
        let result: EngineResult<()> = (|| {
            if choice == "increase" {
                let from = faction(&self.state, actor)?;
                let to = faction(&self.state, owner)?;
                let key = tension_key(&from.race,&to.race);
                let before = self.state.tensions.get(&key).copied().unwrap_or(2);
                self.set_tension(&key, before as f64 + 1.0, Some(&causer))?;
                let after = self.state.tensions.get(&key).copied().unwrap_or(2);
                self.record_tension_change(&key,(after-before) as f64)?;
                self.check_shadow_war_threshold()?;
                self.record_babylon_milestone()?;
            }
            if self.resolution_preview(&conflict_id)?.get("won").and_then(Value::as_bool) != Some(true) {
                let gain = super::helpers::literal(json!({"op":"gainInfluence","amount":1}))?;
                self.apply_ops(owner,id,&[gain],&[])?;
            }
            self.state.response_index = 0;
            self.prompt_board_response(ContingencyTrigger::HostConflictResolving)
        })();
        if result.as_ref().is_err_and(|error| {
            !matches!(error, EngineError::Paused | EngineError::Settled | EngineError::Rejected(_))
        }) {
            *self = checkpoint;
        }
        result
    }

    pub(super) fn last_ditch_eligible(&self, source: &CardInstance, conflict: &crate::model::ConflictState) -> EngineResult<bool> {
        let actor = &source.controller_seat;
        if !source.face_down || self.host_text_blanked(source)? || !self.reveal_affordable(source)?
            || conflict.status != ConflictStateStatus::Initiated || &conflict.initiator_seat != actor
            || !self.contingency_host_live(source).is_some_and(|host| {
                conflict.card_instance_id.as_deref() == Some(host.id.as_str())
            })
            || source.conflict_contingency_id.as_deref()
                .is_some_and(|id| !id.is_empty() && id != conflict.id.as_str())
            || self.last_ditch_targets(actor, conflict)?.is_empty()
        {
            return Ok(false);
        }
        Ok(self.resolution_preview(&conflict.id)?.get("won").and_then(Value::as_bool) != Some(true))
    }

    fn last_ditch_sides(&self, conflict: &crate::model::ConflictState) -> Vec<String> {
        if conflict.multi_side {
            super::helpers::active_factions(&self.state).map(|seat| seat.seat_id.clone()).collect()
        } else {
            vec![conflict.initiator_seat.clone()]
        }
    }

    fn prompt_last_ditch(&mut self, source_id: &str, conflict_id: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let host = self.contingency_host_live(source)
            .ok_or(EngineError::Invariant("Last Ditch without a live host"))?;
        let conflict = self.conflict(conflict_id)?;
        let actor = &source.controller_seat;
        let targets = self.last_ditch_targets(actor, conflict)?;
        let sides = self.last_ditch_sides(conflict);
        let mut options = Vec::new();
        let mut entries = Map::new();
        for target in targets {
            entries.insert(target.id.clone(), json!(target.entry_generation));
            let name = self.def(target)?.name.clone();
            for side in &sides {
                options.push(json!({
                    "id":format!("{}|{side}",target.id),
                    "label":format!("Discard {name} after Resolution; add 5 support for {}",self.name(side)),
                }));
            }
        }
        let definition_id = source.definition_id.clone();
        let name = self.def(source)?.name.clone();
        let choice = self.choice(
            json!({
                "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
                "prompt":"Designate a participant and supported side.",
                "publicPrompt":format!("{} is resolving {name}.",self.name(actor)),
                "options":options,"min":1,"max":1,
            }),
            super::helpers::literal(json!({
                "flow":"resolution-reaction-choice","sourceId":source_id,"generation":source.entry_generation,
                "hostId":host.id,"hostGeneration":host.entry_generation,"conflictId":conflict_id,
                "turn":self.state.turn,"trigger":"hostConflictResolving","plans":[],"entries":entries,
            }))?,
        )?;
        self.state.revealed_this_trigger.push(definition_id);
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn finish_native_resolution_choice(
        &mut self, actor: &str, choice: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source = pending.resume.get("sourceId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id));
        if let Some(source) = source
            && self.behavior(source)?.is_some_and(|behavior| {
                behavior.contingency.as_ref().is_some_and(|rule| {
                    rule.resolution_reaction == Some(crate::model::ContingencyBehaviorResolutionReaction::JoinConflict)
                })
            })
        {
            return self.finish_resolution_join(actor,choice,pending);
        }
        self.finish_last_ditch(actor,choice,pending)
    }

    fn reaction_join_plans(
        &self, host: &CardInstance, conflict: &crate::model::ConflictState,
    ) -> EngineResult<Vec<Value>> {
        use crate::model::SupportOrOppose::{Oppose, Support};
        if conflict.multi_side {
            return unsupported("reactionParticipationPlans: multiple supported sides");
        }
        let actor = &host.controller_seat;
        let spendable = self.payment_spendable(faction(&self.state,actor)?)?;
        let rotation = self.host_rotate_influence_cost(host)?;
        let mut plans = Vec::new();
        for role in [Support,Oppose] {
            if !self.can_participate(host,conflict,role,actor)? {
                continue;
            }
            let side = if role == Support { &conflict.initiator_seat } else { actor };
            for ability in self.participation_plan_abilities(host, conflict, role)? {
                if spendable < rotation + self.futility_participation_cost(host, ability.source)?
                {
                    continue;
                }
                let mut plan = Map::new();
                plan.insert("conflictId".to_owned(),json!(conflict.id));
                plan.insert("role".to_owned(),json!(role));
                plan.insert("sideSeat".to_owned(),json!(side));
                plan.insert("source".to_owned(),json!(ability.source));
                plan.insert("as".to_owned(),json!(ability.counts_as));
                if ability.half { plan.insert("half".to_owned(),json!(true)); }
                plans.push(Value::Object(plan));
            }
        }
        Ok(plans)
    }

    pub(super) fn reaction_join_eligible(
        &self, source: &CardInstance, conflict: &crate::model::ConflictState,
    ) -> EngineResult<bool> {
        if !source.face_down || conflict.status != ConflictStateStatus::Initiated
            || self.host_text_blanked(source)? || !self.reveal_affordable(source)?
        {
            return Ok(false);
        }
        let Some(host) = self.contingency_host_live(source) else { return Ok(false) };
        Ok(host.controller_seat == source.controller_seat && !self.reaction_join_plans(host,conflict)?.is_empty())
    }

    fn prompt_resolution_join(&mut self, source_id: &str, conflict_id: &str) -> EngineResult<()> {
        let source = self.instance(source_id)?;
        let host = self.contingency_host_live(source)
            .ok_or(EngineError::Invariant("a resolution join without a host"))?;
        let conflict = self.conflict(conflict_id)?;
        let plans = self.reaction_join_plans(host,conflict)?;
        let options: Vec<_> = plans.iter().enumerate().map(|(index,plan)| {
            let text = |key| plan.get(key).and_then(Value::as_str).unwrap_or_default();
            let role = text("role");
            let label = format!(
                "{role}: {} as {}{}",text("source"),text("as"),
                if role == "support" { format!(" for {}",self.name(text("sideSeat"))) } else { String::new() },
            );
            json!({"id":index.to_string(),"label":label})
        }).collect();
        let definition_id = source.definition_id.clone();
        let actor = &source.controller_seat;
        let name = self.def(source)?.name.clone();
        let choice = self.choice(
            json!({
                "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
                "prompt":"Choose how the Techno-mage participates.",
                "publicPrompt":format!("{} is resolving {name}.",self.name(actor)),
                "options":options,"min":1,"max":1,
            }),
            super::helpers::literal(json!({
                "flow":"resolution-reaction-choice","sourceId":source_id,"generation":source.entry_generation,
                "hostId":host.id,"hostGeneration":host.entry_generation,"conflictId":conflict_id,
                "turn":self.state.turn,"trigger":"hostConflictResolving","plans":plans,"entries":{},
            }))?,
        )?;
        self.state.revealed_this_trigger.push(definition_id);
        self.prompt(choice);
        Ok(())
    }

    fn finish_resolution_join(&mut self, actor: &str, choice: &str, pending: &PendingChoice) -> EngineResult<()> {
        let expired = || EngineError::Rejected("That conflict reaction expired.".to_owned());
        let stale = || EngineError::Rejected("The contingency source, host or eligibility changed.".to_owned());
        let illegal = || EngineError::Rejected("That participation is no longer legal.".to_owned());
        let resume = &pending.resume;
        let text = |key| resume.get(key).and_then(Value::as_str);
        let integer = |key| resume.get(key).and_then(Value::as_i64);
        let id = text("sourceId").ok_or_else(expired)?;
        let source = self.state.instances.get(id).ok_or_else(expired)?;
        let conflict = self.current_resolving()?.filter(|conflict| {
            text("conflictId") == Some(conflict.id.as_str()) && integer("turn") == Some(self.state.turn)
        }).ok_or_else(expired)?;
        let host = self.contingency_host_live(source).ok_or_else(stale)?;
        if actor != source.controller_seat || integer("generation") != Some(source.entry_generation)
            || text("hostId") != Some(host.id.as_str()) || integer("hostGeneration") != Some(host.entry_generation)
            || text("trigger") != Some("hostConflictResolving") || !self.reaction_join_eligible(source,conflict)?
        {
            return Err(stale());
        }
        let index = choice.parse::<usize>().map_err(|_| illegal())?;
        let chosen = resume.get("plans").and_then(|plans| plans.get(index)).ok_or_else(illegal)?;
        if !self.reaction_join_plans(host,conflict)?.contains(chosen) {
            return Err(illegal());
        }
        let choose_ability = |key| chosen.get(key).and_then(Value::as_str)
            .and_then(super::participation::ability_named).ok_or_else(illegal);
        let ability = super::participation::Chosen { highest: false,
            source:choose_ability("source")?,counts_as:choose_ability("as")?,
            half:chosen.get("half").and_then(Value::as_bool) == Some(true),
        };
        let role = chosen.get("role").and_then(Value::as_str).ok_or_else(illegal)?;
        let action = format!("{role}:{}:{}",host.id,conflict.id);
        let name = self.def(source)?.name.clone();
        let checkpoint = self.clone();
        let result: EngineResult<()> = (|| {
            self.commit_resolution_join(actor,&action,ability)?;
            if self.state.pending.is_some() {
                return unsupported("resolution join: an intervening participation choice");
            }
            self.agenda_round_reveal(id,actor)?;
            self.instance_mut(id)?.face_down = false;
            self.remove_instance(id,ZoneName::Discard)?;
            self.instance_mut(id)?.attached_to = None;
            self.log("public",&format!("{} reveals {name}.",self.name(actor)),None)?;
            self.state.response_index = 0;
            self.prompt_board_response(ContingencyTrigger::HostConflictResolving)
        })();
        if result.as_ref().is_err_and(|error| {
            !matches!(error, EngineError::Paused | EngineError::Settled | EngineError::Rejected(_))
        }) {
            *self = checkpoint;
        }
        result
    }

    fn finish_last_ditch(
        &mut self, actor: &str, choice: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let expired = || EngineError::Rejected("That conflict reaction expired.".to_owned());
        let stale = || EngineError::Rejected("The contingency source, host or eligibility changed.".to_owned());
        let illegal = || EngineError::Rejected("Choose a legal participant and side.".to_owned());
        let text = |key| resume.get(key).and_then(Value::as_str);
        let integer = |key| resume.get(key).and_then(Value::as_i64);
        let source_id = text("sourceId").ok_or_else(expired)?;
        let source = self.state.instances.get(source_id).ok_or_else(expired)?;
        let conflict = self.current_resolving()?.filter(|conflict| {
            text("conflictId") == Some(conflict.id.as_str()) && integer("turn") == Some(self.state.turn)
        }).ok_or_else(expired)?;
        if !self.behavior(source)?.is_some_and(|behavior| {
            behavior.contingency.as_ref().is_some_and(|c| {
                c.resolution_reaction == Some(crate::model::ContingencyBehaviorResolutionReaction::LastDitch)
            })
        }) {
            return unsupported("resolveOptionNative: response");
        }
        if source.controller_seat != actor || integer("generation") != Some(source.entry_generation)
            || text("trigger") != Some("hostConflictResolving")
            || !self.contingency_host_live(source).is_some_and(|host| {
                text("hostId") == Some(host.id.as_str()) && integer("hostGeneration") == Some(host.entry_generation)
            })
            || !self.last_ditch_eligible(source, conflict)?
        {
            return Err(stale());
        }
        let (target, side) = choice.split_once('|').ok_or_else(illegal)?;
        let designated = self.last_ditch_targets(actor, conflict)?.into_iter().find(|card| {
            target == card.id && resume.get("entries").and_then(|entries| entries.get(target))
                .and_then(Value::as_i64) == Some(card.entry_generation)
        }).ok_or_else(illegal)?;
        if !self.last_ditch_sides(conflict).iter().any(|id| id == side) {
            return Err(illegal());
        }
        let generation = designated.entry_generation;
        let conflict_id = conflict.id.clone();
        let name = self.def(source)?.name.clone();
        let checkpoint = self.clone();
        let result: EngineResult<()> = (|| {
            self.agenda_round_reveal(source_id, actor)?;
            self.instance_mut(source_id)?.face_down = false;
            self.remove_instance(source_id, ZoneName::Discard)?;
            self.instance_mut(source_id)?.attached_to = None;
            self.log("public", &format!("{} reveals {name}.",self.name(actor)), None)?;
            let strength = super::helpers::literal(json!({
                "op":"conflictStrength","role":"support","sideSeat":side,"amount":5,
            }))?;
            self.apply_ops(actor, source_id, &[strength], &[conflict_id])?;
            let id = format!("resolution-discard-{}",self.state.next_serial);
            self.state.next_serial += 1;
            let discard = super::helpers::literal(json!({
                "id":id,"sourceId":source_id,"targetId":target,"generation":generation,
                "seatId":actor,"turn":self.state.turn,
            }))?;
            self.state.resolution_discards.get_or_insert_default().push(discard);
            self.state.response_index = 0;
            self.prompt_board_response(ContingencyTrigger::HostConflictResolving)
        })();
        if result.as_ref().is_err_and(|error| {
            !matches!(error, EngineError::Paused | EngineError::Settled | EngineError::Rejected(_))
        }) {
            *self = checkpoint;
        }
        result
    }

    fn reveal_resolution_window_card(
        &mut self, actor: &str, id: &str, pending: &PendingChoice, trigger: ContingencyTrigger,
    ) -> EngineResult<()> {
        let mode = if trigger == ContingencyTrigger::HostConflictResolving {
            crate::model::ContingencyBehaviorResolutionEffect::UsePsi
        } else {
            crate::model::ContingencyBehaviorResolutionEffect::ForbidLost
        };
        let invalid = || EngineError::Rejected("That resolution reveal is no longer legal.".to_owned());
        let source = self.state.instances.get(id).filter(|source| {
            source.controller_seat == actor && pending.resume.get("entries")
                .and_then(|entries| entries.get(id)).and_then(Value::as_i64) == Some(source.entry_generation)
        }).ok_or_else(invalid)?;
        let conflict = self.current_resolving()?.ok_or_else(invalid)?;
        let reaction = self.behavior(source)?.and_then(|behavior| {
            behavior.contingency.as_ref()
                .filter(|rule| rule.trigger == trigger)
                .and_then(|rule| rule.resolution_reaction)
        });
        if trigger == ContingencyTrigger::HostConflictResolved
            && reaction == Some(crate::model::ContingencyBehaviorResolutionReaction::DireConsequences)
        {
            if self.state.revealed_this_trigger.contains(&source.definition_id)
                || !self.dire_consequences_eligible(source, conflict)?
            {
                return Err(invalid());
            }
            let initiator = conflict.initiator_seat.clone();
            return self.reveal_dire_consequences(actor, id, &initiator);
        }
        if reaction.is_some() {
            let timely = match trigger {
                ContingencyTrigger::HostConflictResolving => conflict.status == ConflictStateStatus::Initiated,
                ContingencyTrigger::HostConflictResolved => conflict.status == ConflictStateStatus::Resolved,
                ContingencyTrigger::BuildInfluence | ContingencyTrigger::ConquerLocation | ContingencyTrigger::HostConquestThreat | ContingencyTrigger::ConflictInitiated | ContingencyTrigger::ResolutionBegins | ContingencyTrigger::HostSupports | ContingencyTrigger::HostDiscarded | ContingencyTrigger::CardPlay | ContingencyTrigger::ActionReveal | ContingencyTrigger::DuringCouncilVote | ContingencyTrigger::CouncilVotePassed | ContingencyTrigger::HostAboutToBeAttacked | ContingencyTrigger::HostAboutToAttack | ContingencyTrigger::HostOpposesUsingPsi | ContingencyTrigger::CharacterSponsored | ContingencyTrigger::HostAttacked | ContingencyTrigger::HostAttackedAndNeutralized | ContingencyTrigger::HostAttacksForeignCharacter | ContingencyTrigger::HostNeutralizesAttackTarget | ContingencyTrigger::LoseInfluenceNotYourAction | ContingencyTrigger::DiscardRetrieve => false,
            };
            if !timely || !source.face_down || self.contingency_host_live(source).is_none()
                || self.state.revealed_this_trigger.contains(&source.definition_id)
                || self.host_text_blanked(source)? || !self.reveal_affordable(source)?
            {
                return Err(invalid());
            }
            if reaction == Some(crate::model::ContingencyBehaviorResolutionReaction::LastDitch)
                && trigger == ContingencyTrigger::HostConflictResolving
            {
                if !self.last_ditch_eligible(source, conflict)? {
                    return Err(invalid());
                }
                let source_id = source.id.clone();
                let conflict_id = conflict.id.clone();
                return self.prompt_last_ditch(&source_id, &conflict_id);
            }
            if reaction == Some(crate::model::ContingencyBehaviorResolutionReaction::Treachery)
                && trigger == ContingencyTrigger::HostConflictResolving
            {
                if !self.treachery_reveal_eligible(source, conflict)? {
                    return Err(invalid());
                }
                let actor = source.controller_seat.clone();
                let conflict_id = conflict.id.clone();
                return self.reveal_treachery(&actor, id, &conflict_id);
            }
            if reaction == Some(crate::model::ContingencyBehaviorResolutionReaction::JoinConflict)
                && trigger == ContingencyTrigger::HostConflictResolving
            {
                if !self.reaction_join_eligible(source, conflict)? {
                    return Err(invalid());
                }
                let conflict_id = conflict.id.clone();
                return self.prompt_resolution_join(id, &conflict_id);
            }
            return unsupported("resolveOptionNative: response");
        }
        if self.state.revealed_this_trigger.contains(&source.definition_id)
            || !self.resolution_reveal_eligible(source, conflict, mode)?
        {
            return Err(invalid());
        }
        let host = self.contingency_host_live(source).ok_or_else(invalid)?;
        let (host_id, generation, conflict_id) = (host.id.clone(), host.entry_generation, conflict.id.clone());
        let marked = conflict.marked_participants_at_resolution.iter().flatten().any(|entry| {
            (entry.role == crate::model::SupportOrOppose::Support && entry.destiny > 0)
                || (entry.role == crate::model::SupportOrOppose::Oppose && entry.seat_id != actor && entry.doom > 0)
        });
        let definition_id = source.definition_id.clone();
        let name = self.def(source)?.name.clone();
        self.agenda_round_reveal(id, actor)?;
        self.state.revealed_this_trigger.push(definition_id);
        self.instance_mut(id)?.face_down = false;
        self.remove_instance(id, ZoneName::Discard)?;
        self.instance_mut(id)?.attached_to = None;
        self.log("public", &format!("{} reveals {name}.", self.name(actor)), None)?;
        if mode == crate::model::ContingencyBehaviorResolutionEffect::ForbidLost {
            if marked {
                let serial = self.state.next_serial;
                self.state.next_serial += 1;
                let rule = format!("conflict-policy-{serial}");
                let effect = super::helpers::literal(json!({
                    "id": rule, "sourceId": id, "kind": "forbid-lost-aftermaths", "conflictId": conflict_id,
                    "startTurn": self.state.turn, "endTurn": self.state.turn, "seatId": actor,
                }))?;
                self.state.conflict_policies.get_or_insert_default().push(effect);
                self.record_benefit(json!({
                    "kind": "conflictPolicy", "ruleEffectId": rule, "sourceInstanceId": id,
                    "seatId": actor, "amount": 1,
                }))?;
            }
            return self.prompt_board_response(trigger);
        }
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let effect_id = format!("participation-effect-{serial}");
        let effect = super::helpers::literal(json!({
            "id": effect_id, "sourceId": id, "sourceGeneration": self.instance(id)?.entry_generation,
            "kind": "resolution-psi", "turn": self.state.turn, "sourceSeat": actor,
            "targetId": host_id, "generation": generation, "conflictId": conflict_id,
        }))?;
        self.state.participation_effects.get_or_insert_default().push(effect);
        self.record_benefit(json!({
            "kind": "participationEffect", "ruleEffectId": effect_id,
            "sourceInstanceId": id, "seatId": actor, "amount": 1,
        }))?;
        self.prompt_board_response(trigger)
    }

    // ts: Engine.resolveResponse, with removeRetrievingCardFromGame.
    fn reveal_lost_opportunities(
        &mut self,
        actor: &str,
        card_id: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let rejected = |message: &str| EngineError::Rejected(message.to_owned());
        let entries = pending.resume.get("entries");
        let card = self.state.instances.get(card_id).filter(|card| {
            card.controller_seat == actor && entries.is_none_or(|entries| {
                entries.get(card_id).and_then(Value::as_i64) == Some(card.entry_generation)
            })
        }).ok_or_else(|| rejected("That contingency cannot be revealed."))?;
        if !self.behavior(card)?.is_some_and(|behavior| behavior.id == "contingency.lost-opportunities") {
            return unsupported("resolveResponse: a discard retrieval reveal");
        }
        let trigger = ContingencyTrigger::DiscardRetrieve;
        let retrieval = self.state.pending_discard_retrieval.as_ref()
            .ok_or_else(|| rejected("That contingency cannot be revealed now."))?;
        if !self.matches_board_trigger(card, trigger)? {
            return Err(rejected("That contingency cannot be revealed now."));
        }
        if self.state.revealed_this_trigger.contains(&card.definition_id) {
            return Err(rejected("That contingency already answered this occurrence."));
        }
        let retrieving = self.state.instances.get(&retrieval.card_id)
            .ok_or_else(|| rejected("There is no retrieving card."))?;
        let removal = if retrieving.zone == ZoneName::Discard
            && retrieval.generation.is_none_or(|generation| generation == retrieving.entry_generation)
            && retrieval.owner_seat.as_ref().is_none_or(|owner| owner == &retrieving.owner_seat)
        {
            Some((retrieving.id.clone(), self.def(retrieving)?.name.clone()))
        } else {
            None
        };
        let host_id = card.attached_to.clone();
        let definition_id = card.definition_id.clone();
        let card_name = self.def(card)?.name.clone();
        self.state.revealed_this_trigger.push(definition_id);
        self.agenda_round_reveal(card_id, actor)?;
        self.instance_mut(card_id)?.face_down = false;
        self.move_zone(card_id, ZoneName::Discard)?;
        self.instance_mut(card_id)?.attached_to = None;
        let source = self.instance(card_id)?;
        let host = host_id.as_deref().and_then(|id| self.state.instances.get(id));
        let applies_to_host = match host {
            Some(host) => self.effect_source_applies(source, host, Some(actor), &[])?,
            None => true,
        };
        if applies_to_host {
            if let Some((id, name)) = removal {
                if self.effect_source_applies(source, self.instance(&id)?, Some(actor), &[])? {
                    self.remove_instance(&id, ZoneName::Removed)?;
                }
                self.log("public", &format!("{name} is removed from the game (Lost Opportunities)."), None)?;
            }
            self.check_shadow_war_threshold()?;
        }
        self.log("public", &format!("{} reveals {card_name}.", self.name(actor)), None)?;
        self.prompt_board_response(trigger)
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
        if matches!(
            self.response_kind(Some(card))?,
            Some(ResponseCardPolicy::Confrontation | ResponseCardPolicy::TacticalError | ResponseCardPolicy::Protected
                | ResponseCardPolicy::Getaway | ResponseCardPolicy::Gathering)
        ) {
            return unsupported("responseReveal");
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
        let recycle_receipt = if let Some(operation_id) = &retrieval.event_operation_id {
            let card = self.state.instances.get(&retrieval.card_id)
                .ok_or(EngineError::Invariant("Not Dead Yet: the retrieval target"))?;
            if !self.behavior(card)?.is_some_and(|b| b.id == "event.not-dead-yet") {
                return unsupported("finishResponseWindow: a retrieval follow-up");
            }
            Some(operation_id.clone())
        } else {
            None
        };
        if retrieval.after_targeted_conflict.is_some() {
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
        // ts: the assemblyReturn arm of the discardRetrieve follow-up
        if picked && retrieval.assembly_return.is_some() {
            let seat = retrieval.seat_id.clone();
            self.enter_play_by(&id, ZoneName::Support, &seat, &seat, super::entry::EntryMethod::ReturnReplacementOnly)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(&id)?;
            card.attached_to = None;
            card.secret_key = format!("hand-{id}-{serial}");
        }
        // ts: the soulReturn arm of the discardRetrieve follow-up
        if picked && let Some(soul) = retrieval.soul_return.as_ref() {
            let actor = retrieval.seat_id.clone();
            let play_id = soul.play_id.clone();
            let live = self.state.event_plays.iter()
                .any(|play| Some(&play.id) == play_id.as_ref() && !play.reversed);
            if self.state.instances.contains_key(&soul.source_id) && live
                && self.borrow_soul_legal(&actor, self.instance(&id)?)?
            {
                let start = self.state.operations.len();
                let previous = std::mem::replace(&mut self.context.recording_event_effects, true);
                let result = self.borrow_soul_character(&actor, &id).and_then(|()| {
                    let generation = self.instance(&id)?.entry_generation;
                    self.record_benefit(serde_json::json!({
                        "kind": "eventEntry", "entryOrigin": "discard", "seatId": actor, "amount": 1,
                        "targetInstanceId": id, "targetEntryGeneration": generation,
                        "sourceInstanceId": soul.source_id,
                    }))
                });
                self.context.recording_event_effects = previous;
                result?;
                if let Some(play) = self.state.event_plays.iter_mut().find(|play| Some(&play.id) == play_id.as_ref()) {
                    play.operation_ids.extend(self.state.operations.iter().skip(start).map(|op| op.id.clone()));
                }
            }
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(&id)?;
            card.attached_to = None;
            card.secret_key = format!("hand-{id}-{serial}");
        }
        if picked && retrieval.assembly_return.is_none() && retrieval.soul_return.is_none() {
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
            if let Some(receipt) = recycle_receipt
                && let Some(operation) = self.state.operations.iter_mut().find(|op| op.id == receipt)
            {
                operation.retrieval_hand_key = Some(Some(card.secret_key.clone()));
            }
            if let Some(queue) = &self.state.aftermath_recovery_queue
                && let Some(receipt) = self.state.operations.iter_mut().rev().find(|op| {
                    op.kind == crate::model::OperationKind::DiscardRetrieval
                        && op.target_instance_id.as_deref() == Some(id.as_str())
                        && op.aftermath_play_id == queue.play_id && !op.reversed
                })
            {
                receipt.retrieval_hand_key = Some(Some(card.secret_key.clone()));
            }
            if let Some(duel) = &retrieval.after_duel
                && let Some(receipt) = self.state.operations.iter_mut().find(|op| op.id == duel.operation_id)
            {
                receipt.retrieval_hand_key = Some(Some(card.secret_key.clone()));
            }
        }
        self.state.pending_discard_retrieval = None;
        if let Some(actor) = retrieval.reaction_action {
            self.note_chance(&actor, true)?;
            return self.after_action(&actor, true);
        }
        if let Some(conflict) = retrieval.after_roam_conflict_id {
            if self.state.conflicts.iter().any(|c| c.id == conflict) {
                self.continue_resolved_conflict(&conflict)?;
            }
            return Ok(());
        }
        if let Some(duel) = retrieval.after_duel {
            return self.resume_after_duel(&duel.conflict_id);
        }
        if self.state.aftermath_recovery_queue.is_some() {
            return self.continue_aftermath_discard_recovery();
        }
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
            if matches!(trigger, ContingencyTrigger::DuringCouncilVote | ContingencyTrigger::CouncilVotePassed) {
                return self.finish_council_responses(trigger);
            }
            if trigger == ContingencyTrigger::BuildInfluence {
                if let Some(build) = self.state.building_influence.take() {
                    self.note_chance(&build.actor, true)?;
                    self.after_action(&build.actor, true)?;
                }
                return Ok(());
            }
            if trigger == ContingencyTrigger::HostConflictResolving {
                return self.resolve_next_conflict();
            }
            if trigger == ContingencyTrigger::ResolutionBegins {
                return self.begin_resolution();
            }
            if trigger == ContingencyTrigger::HostConflictResolved {
                let Some(id) = self.current_resolving()?.map(|conflict| conflict.id.clone()) else { return Ok(()) };
                return self.continue_resolved_conflict(&id);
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
        let name = match trigger {
            ContingencyTrigger::CharacterSponsored => "characterSponsored",
            ContingencyTrigger::BuildInfluence => "buildInfluence",
            ContingencyTrigger::HostConflictResolving => "hostConflictResolving",
            ContingencyTrigger::HostConflictResolved => "hostConflictResolved",
            ContingencyTrigger::ResolutionBegins => "resolutionBegins",
            ContingencyTrigger::DuringCouncilVote => "duringCouncilVote",
            ContingencyTrigger::CouncilVotePassed => "councilVotePassed",
            ContingencyTrigger::ConquerLocation | ContingencyTrigger::HostConquestThreat | ContingencyTrigger::ConflictInitiated | ContingencyTrigger::HostSupports | ContingencyTrigger::HostDiscarded | ContingencyTrigger::CardPlay | ContingencyTrigger::ActionReveal | ContingencyTrigger::HostAboutToBeAttacked | ContingencyTrigger::HostAboutToAttack | ContingencyTrigger::HostOpposesUsingPsi | ContingencyTrigger::HostAttacked | ContingencyTrigger::HostAttackedAndNeutralized | ContingencyTrigger::HostAttacksForeignCharacter | ContingencyTrigger::HostNeutralizesAttackTarget | ContingencyTrigger::LoseInfluenceNotYourAction | ContingencyTrigger::DiscardRetrieve => "discardRetrieve",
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
