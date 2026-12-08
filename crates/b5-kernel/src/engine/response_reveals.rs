//! Contingencies revealed before an attack that change or cancel it, and Captain Sheridan's search
//! for one.

use super::{
    Engine,
    attack_choices::rejected,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal, safe_integer},
    response_window::AboutToAttack,
    stat_reads::led_fleet_ids,
};
use crate::model::{
    AbilityName, CardInstance, CardType, CommitmentRole, ContinuityCardPolicy, DamageProposal, PendingChoice,
    ReadyActionSpec, ResponseCardPolicy, ZoneName, js,
};
use serde_json::{Map, Value, json};

const SEARCH_LABEL: &str = "captain-sheridan";

fn getaway_ready() -> EngineResult<ReadyActionSpec> {
    literal(json!({"preserve": false, "withdraw": true, "own": true}))
}

impl Engine {
    // ts: Engine.reactionNoReturnFleet, for `preAttack`
    pub(super) fn no_return_attacker(&self, card: &CardInstance) -> EngineResult<Option<&CardInstance>> {
        if self.behavior(card)?.and_then(|b| b.contingency.as_ref().and_then(|c| c.continuity_policy))
            != Some(ContinuityCardPolicy::NoReturn)
            || !card.face_down
            || !self.in_play(card)
            || self.host_text_blanked(card)?
        {
            return Ok(None);
        }
        let (Some(host), Some(context)) = (self.contingency_host_live(card), self.state.attack_context.as_ref())
        else {
            return Ok(None);
        };
        if self.def(host)?.primary_type != CardType::Location
            || context.target_id != host.id
            || context.target_generation.is_some_and(|generation| generation != host.entry_generation)
        {
            return Ok(None);
        }
        let Some(fleet) = self.state.instances.get(&context.attacker_id).filter(|fleet| {
            self.in_play(fleet)
                && context.attacker_generation.is_none_or(|generation| generation == fleet.entry_generation)
        }) else {
            return Ok(None);
        };
        Ok((self.def(fleet)?.primary_type == CardType::Fleet).then_some(fleet))
    }

    // ts: the no-return branch of Engine.resolveResponse
    pub(super) fn reveal_no_return(&mut self, actor: &str, card_id: &str) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        let (Some(fleet), Some(host)) = (self.no_return_attacker(card)?, self.contingency_host_live(card)) else {
            return rejected("That No One Returns opportunity changed.");
        };
        let (fleet_id, host_id) = (fleet.id.clone(), host.id.clone());
        self.no_return_strike(actor, card_id, &fleet_id, &host_id, true)?;
        self.prompt_pre_attack_response()
    }

    /// The host's fleet loss; an attack also wards the location.
    pub(super) fn no_return_strike(
        &mut self,
        actor: &str,
        card_id: &str,
        fleet_id: &str,
        host_id: &str,
        attacked: bool,
    ) -> EngineResult<()> {
        self.agenda_round_reveal(card_id, actor)?;
        self.instance_mut(card_id)?.face_down = false;
        self.remove_instance(card_id, ZoneName::Discard)?;
        if attacked && let Some(context) = self.state.attack_context.as_mut() {
            context.reaction_location_ward = Some(true);
        }
        let military = |id: &str| -> EngineResult<f64> {
            let card = self.instance(id)?;
            let definition = self.def(card)?;
            self.reader().current_ability(card, &definition, AbilityName::Military)
        };
        if military(host_id)? > military(fleet_id)? {
            let mut leaders = Vec::new();
            for leader in self.state.instances.values() {
                if self.in_play(leader)
                    && self.def(leader)?.primary_type == CardType::Character
                    && led_fleet_ids(&self.state, leader).contains(&fleet_id)
                {
                    leaders.push(leader.id.clone());
                }
            }
            self.set_direct_neutralization(actor, card_id, fleet_id, true)?;
            for leader in leaders {
                self.set_direct_neutralization(actor, card_id, &leader, true)?;
                let ambassador = self.state.factions.iter()
                    .any(|faction| faction.ambassador_instance_id.as_deref() == Some(leader.as_str()));
                if ambassador {
                    let op = literal(json!({"op": "dealSevereDamage", "amount": 3}))?;
                    self.apply_ops(actor, card_id, &[op], &[leader])?;
                } else {
                    self.remove_instance(&leader, ZoneName::Discard)?;
                }
            }
            self.remove_instance(fleet_id, ZoneName::Discard)?;
        }
        Ok(())
    }

    // ts: the under-protection branch of Engine.resolveResponse
    pub(super) fn reveal_under_protection(&mut self, actor: &str, card_id: &str) -> EngineResult<()> {
        let host: Vec<String> = self.instance(card_id)?.attached_to.clone().into_iter().collect();
        self.agenda_round_reveal(card_id, actor)?;
        self.instance_mut(card_id)?.face_down = false;
        self.remove_instance(card_id, ZoneName::Discard)?;
        let op = literal(json!({"op": "continuityCard", "kind": "under-protection"}))?;
        self.apply_ops(actor, card_id, &[op], &host)?;
        self.prompt_pre_attack_response()
    }

    // ts: Engine.responseReveal, for `preAttack`
    /// The caller has checked that the card still answers this attack. Tactical Error answers only
    /// a participation.
    pub(super) fn response_reveal(
        &mut self,
        actor: &str,
        card_id: &str,
        kind: ResponseCardPolicy,
    ) -> EngineResult<()> {
        let missing = || EngineError::Invariant("responseReveal: an attack context");
        let context = self.state.attack_context.as_ref().ok_or_else(missing)?;
        let (target_id, target_generation) = (context.target_id.clone(), context.target_generation);
        let conflict_id = self.state.response_participation.as_ref()
            .map_or_else(|| context.conflict_id.clone(), |entry| entry.conflict_id.clone());
        self.agenda_round_reveal(card_id, actor)?;
        self.instance_mut(card_id)?.face_down = false;
        self.move_zone(card_id, ZoneName::Discard)?;
        self.instance_mut(card_id)?.attached_to = None;
        if kind == ResponseCardPolicy::Confrontation {
            self.conflict_mut(&conflict_id)?.response_confrontation = Some(true);
        }
        if kind == ResponseCardPolicy::Gathering {
            let turn = self.state.turn;
            self.state.factions.iter_mut().find(|faction| faction.seat_id == actor)
                .ok_or(EngineError::Invariant("responseReveal: a faction"))?
                .gathering_discount_until_turn = Some(turn);
        }
        if matches!(kind, ResponseCardPolicy::Protected | ResponseCardPolicy::Getaway) {
            self.state.attack_context.as_mut().ok_or_else(missing)?.response_canceled = Some(true);
        }
        if kind != ResponseCardPolicy::Getaway {
            return self.prompt_pre_attack_response();
        }
        let mut options = vec![json!({"id": "leave", "label": "Leave the fleet as it is"})];
        if self.ready_target_legal(actor, &getaway_ready()?, self.instance(&target_id)?)? {
            options.push(json!({"id": "ready", "label": "Ready the attacked fleet and withdraw it"}));
        }
        let mut data = Map::new();
        data.insert("targetId".to_owned(), json!(target_id));
        if let Some(generation) = target_generation {
            data.insert("targetGeneration".to_owned(), json!(generation));
        }
        self.response_prompt(actor, card_id, "getaway-ready", options, data, false, false)
    }

    // ts: the getaway branches of Engine.finishResponseCard
    pub(super) fn finish_getaway(
        &mut self,
        actor: &str,
        kind: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let text = |key: &str| resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let number = |key: &str| resume.get(key).and_then(Value::as_i64);
        let source_id = text("sourceId");
        if self.state.instances.get(&source_id).map(|source| source.entry_generation) != number("generation")
            || number("turn") != Some(self.state.turn)
        {
            return rejected("That effect entry changed.");
        }
        let target_id = text("targetId");
        let target = self.state.instances.get(&target_id)
            .filter(|target| Some(target.entry_generation) == number("targetGeneration") && self.in_play(target));
        match kind {
            "getaway-ready" => {
                if target.is_none_or(|target| target.controller_seat != actor) {
                    return rejected("That attacked fleet changed.");
                }
                if option == "ready" {
                    self.begin_ready_action(actor, &source_id, &target_id, &getaway_ready()?)?;
                    if self.pending_flow() == Some("ready-action-cost")
                        && let Some(next) = self.state.pending.as_mut()
                    {
                        next.resume.insert("responseGetaway".to_owned(), json!(pending))?;
                        return Ok(());
                    }
                } else if option != "leave" {
                    return rejected("Choose whether to ready.");
                }
                let mut options = vec![json!({"id": "decline", "label": "Remove no damage"})];
                let mut entries = Map::new();
                for card in controlled(&self.state.instances, actor) {
                    if self.in_play(card)
                        && card.uncontrolled_global != Some(true)
                        && self.def(card)?.primary_type == CardType::Fleet
                        && self.response_damage_available(card, false)? > 0.0
                    {
                        options.push(json!({"id": card.id, "label": self.def(card)?.name}));
                        entries.insert(card.id.clone(), json!(card.entry_generation));
                    }
                }
                if entries.is_empty() {
                    return self.prompt_pre_attack_response();
                }
                let mut data = Map::new();
                data.insert("entries".to_owned(), Value::Object(entries));
                self.response_prompt(actor, &source_id, "getaway-heal", options, data, true, false)
            }
            "getaway-heal" => {
                if option == "decline" {
                    return self.prompt_pre_attack_response();
                }
                let entry = resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64);
                let Some(fleet) = self.state.instances.get(option).filter(|card| {
                    Some(card.entry_generation) == entry && self.in_play(card) && card.controller_seat == actor
                }) else {
                    return rejected("Choose a current fleet.");
                };
                if self.def(fleet)?.primary_type != CardType::Fleet {
                    return rejected("Choose a current fleet.");
                }
                let most = safe_integer(
                    js::min(3.0, self.response_damage_available(fleet, false)?).floor(),
                    "Getaway damage",
                )?;
                let options = (0..=most)
                    .map(|n| json!({"id": n.to_string(), "label": format!("Remove {n} damage")}))
                    .collect();
                let mut data = Map::new();
                data.insert("targetId".to_owned(), json!(option));
                data.insert("targetGeneration".to_owned(), json!(fleet.entry_generation));
                self.response_prompt(actor, &source_id, "getaway-amount", options, data, false, false)
            }
            _ => {
                let amount = option.parse::<i64>().ok().filter(|amount| *amount >= 0);
                let (Some(target), Some(amount)) = (target, amount) else {
                    return rejected("Choose an available damage amount.");
                };
                if amount as f64 > js::min(3.0, self.response_damage_available(target, false)?) {
                    return rejected("Choose an available damage amount.");
                }
                let op = literal(json!({"op": "removeDamage", "kind": "normal", "amount": amount}))?;
                self.apply_ops(actor, &source_id, &[op], &[target_id])?;
                self.prompt_pre_attack_response()
            }
        }
    }

    /// The damage the current attack would deal its target. It takes no serial number.
    fn captain_proposal(&mut self) -> EngineResult<DamageProposal> {
        let context = self.state.attack_context.as_ref().ok_or(EngineError::Invariant("a captain search attack"))?;
        let (attacker, victim) = (context.attacker_id.clone(), context.target_id.clone());
        let force_half = context.force_half_on_target.unwrap_or(false);
        let ability = context.attack_ability.or_else(|| {
            self.state.conflicts.iter().find(|conflict| conflict.id == context.conflict_id)?
                .commitments.iter().rev()
                .find(|entry| entry.instance_id == attacker && entry.role == CommitmentRole::Attack)
                .map(|entry| entry.as_ability)
        }).unwrap_or(AbilityName::Military);
        let amount = self.current_attack_strengths()?.0;
        let serial = self.state.next_serial;
        let proposal = self.attack_damage_proposal(&attacker, &victim, amount, ability, true, force_half);
        self.state.next_serial = serial;
        proposal
    }

    // ts: Engine.captainContingencyCandidate
    fn captain_contingency_candidate(&mut self, actor: &str, card_id: &str, host_id: &str) -> EngineResult<bool> {
        let card = self.instance(card_id)?;
        let behavior = self.behavior(card)?;
        let Some(spec) = behavior.as_ref().and_then(|b| b.contingency.as_ref()) else {
            return Ok(false);
        };
        let definition = self.def(card)?;
        if self.state.revealed_this_trigger.contains(&card.definition_id)
            || !self.identity_allows(&definition, None)?
            || !self.contingency_hosts(actor, card, spec)?.iter().any(|host| host.id == host_id)
        {
            return Ok(false);
        }
        let seat = faction(&self.state, actor)?;
        if self.payment_spendable(seat)?
            < self.shadow_card_surcharge(seat, &definition)? + self.agenda_round_fee(actor)?
        {
            return Ok(false);
        }
        let damage_response = spec.damage_response.is_some();
        let generation = self.instance(host_id)?.entry_generation;
        // Judge the card as if it already lay beneath the host.
        let card = self.instance_mut(card_id)?;
        let old = (card.zone, card.attached_to.clone(), card.face_down, card.contingency_host_generation);
        card.zone = ZoneName::Support;
        card.attached_to = Some(host_id.to_owned());
        card.face_down = true;
        card.contingency_host_generation = Some(generation);
        let answers = self.captain_card_answers(card_id, damage_response);
        let card = self.instance_mut(card_id)?;
        (card.zone, card.attached_to, card.face_down, card.contingency_host_generation) = old;
        answers
    }

    fn captain_card_answers(&mut self, card_id: &str, damage_response: bool) -> EngineResult<bool> {
        let Some(context) = self.state.attack_context.as_ref() else { return Ok(false) };
        let attack = AboutToAttack {
            attacker: &context.attacker_id,
            target: &context.target_id,
            conflict: &context.conflict_id,
        };
        if self.matches_pre_attack(self.instance(card_id)?, &attack)? {
            return Ok(true);
        }
        if !damage_response {
            return Ok(false);
        }
        let proposal = self.captain_proposal()?;
        Ok(self.damage_protection_options(&proposal)?.iter().any(|option| option.source_id == card_id))
    }

    // ts: Engine.resolveCaptainSearch
    pub(super) fn resolve_captain_search(&mut self, actor: &str, captain_id: &str) -> EngineResult<()> {
        let changed = || EngineError::Rejected("This Captain search opportunity changed.".to_owned());
        let context = self.state.attack_context.as_ref().ok_or_else(changed)?;
        let attack = AboutToAttack {
            attacker: &context.attacker_id,
            target: &context.target_id,
            conflict: &context.conflict_id,
        };
        if !self.captain_search_sources(&attack)?.iter()
            .any(|card| card.id == captain_id && card.controller_seat == actor)
        {
            return Err(changed());
        }
        let (victim_id, history) = (context.target_id.clone(), json!(context.history_id));
        self.state.attack_context.as_mut().ok_or_else(changed)?
            .captain_searched.get_or_insert_default().push(captain_id.to_owned());
        let mut hosts = vec![captain_id.to_owned()];
        if victim_id != captain_id {
            hosts.push(victim_id.clone());
        }
        let mut found = None;
        for card_id in self.deck(actor) {
            let mut valid = Vec::new();
            for host in &hosts {
                if self.captain_contingency_candidate(actor, &card_id, host)? {
                    valid.push(host.clone());
                }
            }
            if !valid.is_empty() {
                found = Some((card_id, valid));
                break;
            }
        }
        let Some((card_id, valid)) = found else {
            self.shuffle_owned_deck(actor, SEARCH_LABEL)?;
            return self.prompt_pre_attack_response();
        };
        let generation = self.instance(&card_id)?.entry_generation;
        let mut entries = Vec::new();
        let mut options = Vec::new();
        for id in &valid {
            let host = self.instance(id)?;
            entries.push(json!([id, host.entry_generation]));
            let label = format!("Immediately reveal beneath {}", self.def(host)?.name);
            options.push(json!({"id": id, "label": label}));
        }
        let parts = vec![history.clone(), json!(card_id), json!(generation), Value::Array(entries)];
        let host = self.continuity_rule_decision(actor, captain_id, "captain-host", parts, options, true)?;
        let Some(host) = host.filter(|host| valid.contains(host)) else {
            return rejected("Choose a legal host for the first eligible contingency.");
        };
        self.move_zone(&card_id, ZoneName::Hand)?;
        self.finish_place_contingency(actor, &card_id, &host, true)?;
        self.shuffle_owned_deck(actor, SEARCH_LABEL)?;
        let card = self.instance(&card_id)?;
        let (generation, definition_id) = (card.entry_generation, card.definition_id.clone());
        let damage_response = self.behavior(card)?
            .is_some_and(|b| b.contingency.as_ref().is_some_and(|c| c.damage_response.is_some()));
        if !damage_response {
            let mut entries = Map::new();
            entries.insert(card_id.clone(), json!(generation));
            return self.reveal_pre_attack(actor, &card_id, Some(&Value::Object(entries)));
        }
        let mut proposal = self.captain_proposal()?;
        let mut choices = self.damage_protection_options(&proposal)?;
        choices.retain(|option| option.source_id == card_id);
        let ids: Vec<&str> = choices.iter().map(|option| option.id.as_str()).collect();
        let parts = vec![history, json!(card_id), json!(generation), json!(ids)];
        let mut options = Vec::new();
        for choice in &choices {
            let label = format!("Protect using {}", self.def(self.instance(&choice.recipient_id)?)?.name);
            options.push(json!({"id": choice.id, "label": label}));
        }
        let answer = self.continuity_rule_decision(actor, captain_id, "captain-protect", parts, options, false)?;
        let Some(selected) = choices.iter().find(|choice| Some(&choice.id) == answer.as_ref()) else {
            return rejected("Choose a legal protection recipient.");
        };
        self.apply_damage_contingency(selected, &mut proposal)?;
        let protection = literal(json!({
            "targetId": victim_id,
            "generation": self.instance(&victim_id)?.entry_generation,
            "recipientId": proposal.recipient_id,
            "recipientGeneration": proposal.recipient_generation,
            "prevent": proposal.amount == 0,
            "redirected": proposal.redirected,
        }))?;
        self.state.attack_context.as_mut().ok_or_else(changed)?.captain_protection = Some(protection);
        self.state.revealed_this_trigger.push(definition_id);
        self.prompt_pre_attack_response()
    }
}
