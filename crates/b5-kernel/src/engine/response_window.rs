//! The response window before an attack's damage: `anyContingencyMatches("preAttack")`,
//! `openResponses` and its first prompt (gameplay spine, milestone 15). Answering the window is
//! not translated. Neither are the continuity and response policies of a contingency, nor a
//! reveal inside a card play window.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::faction,
    sponsor_costs::tension_key,
    stat_reads::led_fleet_ids,
};
use crate::model::{
    AbilityName, CardInstance, CardType, CommitmentRole, ConflictStateStatus,
    ContingencyBehaviorAttackFollowup, ContingencyTrigger, ContinuityCardPolicy, MarkName, ZoneName,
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
    /// The context was just written from these cards, so their entry generations match it.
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
    pub(crate) fn open_pre_attack_responses(
        &mut self,
        attack: &AboutToAttack<'_>,
    ) -> EngineResult<()> {
        self.state.trigger_serial += 1;
        self.state.revealed_this_trigger = Vec::new();
        self.state.response_queue = self.turn_order();
        self.state.response_index = 0;
        let Some(seat_id) = self.state.response_queue.first().cloned() else {
            return unsupported("finishResponseWindow: preAttack");
        };
        let mut options = vec![json!({ "id": "decline", "label": "Decline to reveal" })];
        for card in self.captain_search_sources(attack)? {
            if card.controller_seat == seat_id {
                options.push(json!({
                    "id": format!("captain-search:{}", card.id),
                    "label": "Search and immediately reveal the first eligible contingency",
                }));
            }
        }
        let mut entries = Map::new();
        let mut revealable = Vec::new();
        for card in self.pre_attack_reveals(Some(&seat_id), attack)? {
            options.push(json!({
                "id": format!("reveal:{}", card.id),
                "label": format!("Reveal {}", self.def(card)?.name),
            }));
            entries.insert(card.id.clone(), Value::from(card.entry_generation));
            revealable.push(card.id.clone());
        }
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
        if let [source] = revealable.as_slice()
            && let Some(fields) = partial.as_object_mut()
        {
            fields.insert("questionSourceId".to_owned(), Value::from(source.as_str()));
        }
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("response"));
        resume.insert("trigger".to_owned(), Value::from("preAttack"));
        resume.insert("entries".to_owned(), Value::Object(entries));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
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

    // ts: Engine.resolveResponse, declining in the translated board windows
    /// A reveal, and every other window's answer, is not translated.
    pub(crate) fn resolve_response(
        &mut self,
        option: &str,
        trigger: Option<&str>,
    ) -> EngineResult<()> {
        let trigger = match trigger {
            Some("characterSponsored") => ContingencyTrigger::CharacterSponsored,
            Some("discardRetrieve") => ContingencyTrigger::DiscardRetrieve,
            _ => return unsupported("resolveOptionNative: response"),
        };
        if option != "decline" {
            return unsupported("resolveResponse: a reveal");
        }
        self.state.response_index += 1;
        self.prompt_board_response(trigger)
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
        if let [source] = revealable.as_slice()
            && let Some(fields) = partial.as_object_mut()
        {
            fields.insert("questionSourceId".to_owned(), Value::from(source.as_str()));
        }
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("response"));
        let name = if sponsored {
            "characterSponsored"
        } else {
            "discardRetrieve"
        };
        resume.insert("trigger".to_owned(), Value::from(name));
        resume.insert("entries".to_owned(), Value::Object(entries));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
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
