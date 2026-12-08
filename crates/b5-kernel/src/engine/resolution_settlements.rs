//! Offers and settlements around a conflict's result that a single card causes: Altruism, Buy
//! Favor, We Can't Allow That, Zog!, and the risks of a leadership or sacrifice event.

use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{action_active, active_factions, controlled, faction, literal},
    sponsor_costs::tension_key,
};
use crate::model::{
    AbilityName, CardInstance, CardType, ConflictModifierKind, ConflictState, ConflictStateStatus, ContinuityCardPolicy,
    FavorObligations, MarkName, ParticipationPolicyKind, PendingChoice, ZoneName,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

fn outsupports_initiator(conflict: &ConflictState, actor: &str) -> bool {
    let support = |seat: &str| {
        conflict.resolved_support_by_seat.as_ref().and_then(|totals| totals.get(seat)).copied().unwrap_or(0)
    };
    support(actor) > support(&conflict.initiator_seat)
}

impl Engine {
    fn rewards_more_support(&self, card: &CardInstance) -> EngineResult<bool> {
        Ok(card.zone == ZoneName::Agenda
            && !card.face_down
            && !self.host_text_blanked(card)?
            && self.behavior(card)?.is_some_and(|b| {
                b.agenda.as_ref().is_some_and(|a| a.homeworld_reward_when_more_support == Some(true))
            }))
    }

    // ts: Engine.promptAltruismReward
    pub(super) fn prompt_altruism_reward(&mut self) -> EngineResult<bool> {
        let Some(conflict) = self.current_resolving()?
            .filter(|conflict| conflict.status == ConflictStateStatus::Resolved && conflict.won == Some(true))
        else {
            return Ok(false);
        };
        for actor in self.turn_order() {
            if actor == conflict.initiator_seat || !outsupports_initiator(conflict, &actor) {
                continue;
            }
            let mut source = None;
            for card in controlled(&self.state.instances, &actor) {
                if self.rewards_more_support(card)? {
                    source = Some(card);
                    break;
                }
            }
            let Some(source) = source else {
                continue;
            };
            let key = format!("{}@{}", source.id, source.entry_generation);
            if conflict.support_reward_offers.iter().flatten().any(|offer| *offer == key) {
                continue;
            }
            let homes = self.altruism_homeworlds(&actor)?;
            if homes.is_empty() {
                continue;
            }
            let mut options = vec![json!({"id": "decline", "label": "Decline"})];
            let mut entries = Map::new();
            for home in &homes {
                options.push(json!({"id": home.id, "label": format!("Rotate {}: gain 1 influence", self.def(home)?.name)}));
                entries.insert(home.id.clone(), json!(home.entry_generation));
            }
            let choice = self.choice(json!({
                "chooserSeat": actor, "kind": "list", "optional": true, "visibility": "public",
                "prompt": "Rotate your homeworld to gain 1 influence for providing more support than the initiator?",
                "publicPrompt": format!("{} may claim an Altruism reward.", self.name(&actor)),
                "options": options, "min": 1, "max": 1,
            }), literal(json!({
                "flow": "altruism-reward", "sourceId": source.id, "generation": source.entry_generation,
                "conflictId": conflict.id, "entries": entries,
            }))?)?;
            self.prompt(choice);
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.finishAltruismReward
    pub(super) fn finish_altruism_reward(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let resume = &pending.resume;
        let source_id = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default();
        let generation = resume.get("generation").and_then(Value::as_i64);
        let key = format!("{source_id}@{}", generation.unwrap_or_default());
        let conflict = self.current_resolving()?.filter(|conflict| {
            resume.get("conflictId").and_then(Value::as_str) == Some(conflict.id.as_str())
                && conflict.won == Some(true)
                && !conflict.support_reward_offers.iter().flatten().any(|offer| *offer == key)
                && outsupports_initiator(conflict, actor)
        });
        let source = self.state.instances.get(source_id)
            .filter(|source| source.controller_seat == actor && Some(source.entry_generation) == generation);
        let (Some(conflict), Some(source)) = (conflict, source) else {
            return rejected("That support reward is no longer available.");
        };
        if !self.rewards_more_support(source)? {
            return rejected("That support reward is no longer available.");
        }
        let conflict_id = conflict.id.clone();
        if option != "decline" {
            let entry = resume.get("entries").and_then(|entries| entries.get(option)).and_then(Value::as_i64);
            if !self.altruism_homeworlds(actor)?.iter().any(|home| home.id == option && Some(home.entry_generation) == entry) {
                return rejected("That homeworld cannot rotate.");
            }
            self.rotate_for_cost(option, actor)?;
            self.apply_ops(actor, source_id, &[literal(json!({"op": "gainInfluence", "amount": 1}))?], &[])?;
        }
        self.conflict_mut(&conflict_id)?.support_reward_offers.get_or_insert_default().push(key);
        self.open_current_aftermath()
    }

    // ts: Engine.conflictModifiers, for We Can't Allow That
    fn allow_modifiers(&self, conflict: &ConflictState) -> Vec<String> {
        conflict.modifiers.iter().flatten().filter(|modifier| {
            modifier.kind == ConflictModifierKind::Allow
                && modifier.canceled != Some(true)
                && modifier.turn == self.state.turn
        }).map(|modifier| modifier.id.clone()).collect()
    }

    // ts: Engine.promptAllowTension
    pub(super) fn prompt_allow_tension(&mut self) -> EngineResult<bool> {
        let Some(conflict) = self.state.conflicts.iter()
            .find(|conflict| Some(&conflict.id) == self.state.resolving_conflict_id.as_ref())
        else {
            return Ok(false);
        };
        let id = conflict.id.clone();
        let modifiers = self.allow_modifiers(conflict);
        let seats: Vec<String> = conflict.commitments.iter()
            .filter(|entry| action_active(&self.state, entry.card_action_id.as_deref()))
            .map(|entry| entry.seat_id.clone()).collect();
        for modifier_id in modifiers {
            let modifier = self.conflict_mut(&id)?.modifiers.iter_mut().flatten().find(|modifier| modifier.id == modifier_id)
                .ok_or(EngineError::Invariant("promptAllowTension: the modifier"))?;
            let Some(actor) = seats.iter().find(|seat| {
                **seat != modifier.actor && !modifier.tension_offered.iter().flatten().any(|offered| offered == *seat)
            }) else {
                continue;
            };
            modifier.tension_offered.get_or_insert_default().push(actor.clone());
            let source = modifier.source_id.clone();
            let choice = self.choice(json!({
                "questionSourceId": source, "chooserSeat": actor, "kind": "list", "optional": true, "visibility": "public",
                "prompt": "Raise tension toward the player admitted by We Can't Allow That?",
                "publicPrompt": format!("{} may raise tension.", self.name(actor)),
                "options": [{"id": "decline", "label": "Decline"}, {"id": "raise", "label": "Raise tension by 1"}],
                "min": 1, "max": 1,
            }), literal(json!({"flow": "allow-tension", "conflictId": id, "modifierId": modifier_id}))?)?;
            self.prompt(choice);
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.resolveOptionNative, flow allow-tension
    pub(super) fn finish_allow_tension(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let field = |key: &str| pending.resume.get(key).and_then(Value::as_str);
        let conflict = self.state.conflicts.iter().find(|conflict| Some(conflict.id.as_str()) == field("conflictId"));
        let admitted = match (conflict, field("modifierId")) {
            (Some(conflict), Some(id)) if self.allow_modifiers(conflict).iter().any(|live| live == id) => {
                conflict.modifiers.iter().flatten().find(|modifier| modifier.id == id).map(|modifier| modifier.actor.clone())
            }
            _ => None,
        };
        let Some(admitted) = admitted else {
            return rejected("That admission changed.");
        };
        if option == "raise" {
            let key = tension_key(
                &self.political_race(faction(&self.state, actor)?),
                &self.political_race(faction(&self.state, &admitted)?),
            );
            let tension = self.tension_toward_seat(actor, &admitted)? + 1.0;
            self.set_tension(&key, tension, Some(actor))?;
        }
        self.open_current_aftermath()
    }

    // ts: Engine.promptFavorReward
    pub(super) fn prompt_favor_reward(&mut self, id: &str) -> EngineResult<bool> {
        let conflict = self.conflict(id)?;
        let favor = get_behavior(Some(&conflict.behavior_id))?.is_some_and(|behavior| {
            behavior.conflict.as_ref().is_some_and(|rule| {
                rule.faction_service == Some(crate::model::ConflictBehaviorFactionService::Favor)
            })
        });
        if !favor || conflict.won != Some(true) || conflict.service_outcome_done == Some(true) {
            return Ok(false);
        }
        let (actor, target, source) =
            (conflict.initiator_seat.clone(), conflict.target_faction_seat.clone(), conflict.card_instance_id.clone());
        self.conflict_mut(id)?.service_outcome_done = Some(true);
        let Some(target) = target.filter(|seat| !seat.is_empty()) else {
            return Ok(false);
        };
        let options: Vec<Value> = active_factions(&self.state)
            .filter(|seat| seat.seat_id != actor && seat.seat_id != target)
            .map(|seat| json!({"id": seat.seat_id, "label": self.name(&seat.seat_id)})).collect();
        if options.is_empty() {
            return Ok(false);
        }
        let mut partial = json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": "Choose the other faction to receive one influence.",
            "publicPrompt": format!("{} is choosing Buy Favor's recipient.", self.name(&actor)),
            "options": options, "min": 1, "max": 1,
        });
        if let (Some(source), Some(fields)) = (source, partial.as_object_mut()) {
            fields.insert("questionSourceId".to_owned(), json!(source));
        }
        let choice = self.choice(partial, literal(json!({"flow": "favor-recipient", "conflictId": id}))?)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.finishFavorReward
    pub(super) fn finish_favor_reward(&mut self, actor: &str, recipient: &str, pending: &PendingChoice) -> EngineResult<()> {
        let id = pending.resume.get("conflictId").and_then(Value::as_str).unwrap_or_default();
        let target = self.state.conflicts.iter()
            .find(|conflict| conflict.id == id && conflict.won == Some(true) && conflict.initiator_seat == actor)
            .and_then(|conflict| conflict.target_faction_seat.clone())
            .filter(|target| !target.is_empty() && target != recipient);
        let before = active_factions(&self.state).find(|seat| seat.seat_id == recipient).map(|seat| seat.influence_rating);
        let (Some(target), Some(before)) = (target, before.filter(|_| recipient != actor)) else {
            return rejected("Choose a current other faction.");
        };
        // TypeScript ignores the error of a transfer that would leave the donor below 3 influence.
        if faction(&self.state, &target)?.influence_rating >= 4 {
            self.with_conflict_benefit(id, |engine| engine.transfer_rating(&target, recipient, 1.0, None))?;
        }
        if faction(&self.state, recipient)?.influence_rating > before {
            let seen_conflict_ids = self.state.conflicts.iter().map(|conflict| conflict.id.clone()).collect();
            self.state.favor_obligations.get_or_insert_default().push(FavorObligations {
                actor: actor.to_owned(), recipient: recipient.to_owned(), seen_conflict_ids, conflict_id: None,
            });
        }
        self.continue_resolved_conflict(id)
    }

    // ts: Engine.bindFavorObligations
    pub(super) fn bind_favor_obligations(&mut self) -> EngineResult<()> {
        for index in 0..self.state.favor_obligations.as_ref().map_or(0, Vec::len) {
            let Some(grant) = self.state.favor_obligations.as_ref().and_then(|grants| grants.get(index))
                .filter(|grant| !crate::model::js::truthy_str(grant.conflict_id.as_deref()))
            else {
                continue;
            };
            let mut next: Option<&ConflictState> = None;
            for conflict in &self.state.conflicts {
                if conflict.initiator_seat == grant.actor
                    && conflict.status == ConflictStateStatus::Initiated
                    && !grant.seen_conflict_ids.contains(&conflict.id)
                    && next.is_none_or(|next| conflict.declaration_order < next.declaration_order)
                    && !self.conflict_targets_controller(conflict, &grant.recipient)?
                {
                    next = Some(conflict);
                }
            }
            let next = next.map(|conflict| conflict.id.clone());
            if next.is_some()
                && let Some(grant) = self.state.favor_obligations.as_mut().and_then(|grants| grants.get_mut(index))
            {
                grant.conflict_id = next;
            }
        }
        Ok(())
    }

    /// The live policies of one kind on this conflict, marked settled one at a time by the caller.
    fn unsettled_policies(&self, id: &str, kind: ParticipationPolicyKind) -> Vec<crate::model::ParticipationPolicies> {
        self.active_participant_policies().into_iter()
            .filter(|policy| policy.kind == kind && policy.conflict_id.as_deref() == Some(id) && policy.settled != Some(true))
            .cloned().collect()
    }

    fn settle_policy(&mut self, id: &str) {
        for policy in self.state.participation_policies.iter_mut().flatten().filter(|policy| policy.id == id) {
            policy.settled = Some(true);
        }
    }

    /// Run event operations outside the conflict's rewards and return the operations they recorded.
    fn apply_event_penalty(&mut self, actor: &str, source: &str, ops: Vec<Value>, targets: &[String]) -> EngineResult<Vec<String>> {
        let ops = ops.into_iter().map(literal).collect::<EngineResult<Vec<_>>>()?;
        let start = self.state.operations.len();
        let record = std::mem::replace(&mut self.context.recording_event_effects, true);
        let context = self.context.conflict_reward_context_id.take();
        let result = targets.iter().try_for_each(|target| self.apply_ops(actor, source, &ops, std::slice::from_ref(target)));
        self.context.recording_event_effects = record;
        self.context.conflict_reward_context_id = context;
        result?;
        Ok(self.state.operations.iter().skip(start).map(|op| op.id.clone()).collect())
    }

    // ts: Engine.settleLeadershipRisk
    pub(super) fn settle_leadership_risk(&mut self, id: &str) -> EngineResult<()> {
        for policy in self.unsettled_policies(id, ParticipationPolicyKind::LeadershipRisk) {
            self.settle_policy(&policy.id);
            let conflict = self.conflict(id)?;
            if conflict.won != Some(false) || !self.state.instances.contains_key(&policy.source_id) {
                continue;
            }
            let mut fleets: Vec<String> = Vec::new();
            for entry in &conflict.commitments {
                let Some(card) = self.state.instances.get(&entry.instance_id) else {
                    continue;
                };
                if action_active(&self.state, entry.card_action_id.as_deref())
                    && entry.entry_generation.is_none_or(|generation| generation == card.entry_generation)
                    && !fleets.contains(&card.id)
                    && self.in_play(card)
                    && card.controller_seat == policy.actor_seat
                    && self.def(card)?.primary_type == CardType::Fleet
                    && !card.neutralized
                {
                    fleets.push(card.id.clone());
                }
            }
            let ids = self.apply_event_penalty(
                &policy.actor_seat, &policy.source_id, vec![json!({"op": "neutralizeReversibly"})], &fleets,
            )?;
            if let Some(play) = self.state.event_plays.iter_mut().find(|play| {
                play.source_instance_id.as_deref() == Some(policy.source_id.as_str()) && play.turn == Some(policy.turn)
            }) {
                play.operation_ids.extend(ids);
            }
        }
        Ok(())
    }

    // ts: Engine.settleSacrificePlays
    pub(super) fn settle_sacrifice_plays(&mut self, id: &str) -> EngineResult<()> {
        for policy in self.unsettled_policies(id, ParticipationPolicyKind::SacrificePlay) {
            self.settle_policy(&policy.id);
            let Some(target) = policy.target_id.as_deref().and_then(|target| self.state.instances.get(target))
                .filter(|target| self.in_play(target) && Some(target.entry_generation) == policy.generation)
            else {
                continue;
            };
            if !self.state.instances.contains_key(&policy.source_id) {
                continue;
            }
            let damage = self.reader().effective_printed_ability(target, &*self.def(target)?, AbilityName::Leadership)?;
            let target = target.id.clone();
            let ids = self.apply_event_penalty(&policy.actor_seat, &policy.source_id, vec![
                json!({"op": "neutralizeReversibly"}),
                json!({"op": "dealSevereDamage", "amount": crate::model::JsNumber(damage)}),
            ], &[target])?;
            let causes: Vec<&String> = self.state.operations.iter()
                .filter(|op| op.rule_effect_id.as_ref() == Some(&policy.id)).map(|op| &op.id).collect();
            if let Some(play) = self.state.event_plays.iter_mut()
                .find(|play| play.operation_ids.iter().any(|id| causes.contains(&id)))
            {
                play.operation_ids.extend(ids);
            }
        }
        Ok(())
    }

    // ts: Engine.omenZogResolution
    pub(super) fn omen_zog_resolution(&mut self, id: &str) -> EngineResult<()> {
        if self.conflict(id)?.multi_side {
            return Ok(());
        }
        let turn = self.state.turn;
        let mut used: Vec<String> = Vec::new();
        for source_id in self.omen_sources(ContinuityCardPolicy::Zog)? {
            let actor = self.instance(&source_id)?.controller_seat.clone();
            let seat = faction(&self.state, &actor)?;
            if used.contains(&actor)
                || !self.omen_zog_ready(seat)?
                || !self.conflict_targets_controller(self.conflict(id)?, &actor)?
            {
                continue;
            }
            let amount = super::draw::whole(self.faction_mark_total(seat, MarkName::Destiny)?)?;
            let answer = self.continuity_rule_decision(
                &actor, &source_id, "omen-zog-resolution", vec![json!(id), json!(amount), json!(turn)],
                vec![
                    json!({"id": "decline", "label": "Do not reveal Zog!"}),
                    json!({"id": "reveal", "label": format!("Apply {amount} opposition")}),
                ],
                false,
            )?;
            if answer.as_deref() != Some("reveal") {
                continue;
            }
            self.reveal_zog(&source_id, vec![json!(id), json!(turn)])?;
            let adjustment = literal(json!({
                "id": format!("zog-{}", self.state.next_serial), "sourceInstanceId": source_id,
                "role": "oppose", "sideSeat": actor, "amount": amount,
            }))?;
            self.state.next_serial += 1;
            self.conflict_mut(id)?.strength_adjustments.get_or_insert_default().push(adjustment);
            used.push(actor);
        }
        Ok(())
    }

    // ts: Engine.omenReveal, for Zog!
    pub(super) fn reveal_zog(&mut self, source_id: &str, key: Vec<Value>) -> EngineResult<()> {
        let actor = self.instance(source_id)?.controller_seat.clone();
        self.agenda_round_reveal(source_id, &actor)?;
        self.instance_mut(source_id)?.face_down = false;
        let summary = format!("{} reveals {}.", self.name(&actor), self.def(self.instance(source_id)?)?.name);
        self.log("public", &summary, None)?;
        let available = match self.state.card_play_window.clone() {
            Some(frame) => self.round_negation_remaining(&frame, &actor, false)?,
            None => self.payment_spendable(faction(&self.state, &actor)?)?,
        };
        if available >= 5.0 {
            let answer = self.continuity_rule_decision(
                &actor, source_id, "omen-zog-return", key,
                vec![
                    json!({"id": "discard", "label": "Discard Zog!"}),
                    json!({"id": "return", "label": "Apply 5 influence and return Zog! to hand"}),
                ],
                false,
            )?;
            if answer.as_deref() == Some("return") {
                if let Some(error) = self.pay_influence(&actor, 5.0)? {
                    return Err(EngineError::Rejected(error));
                }
                self.move_zone(source_id, ZoneName::Hand)?;
                let secret = format!("hand-{actor}-{}", self.state.next_serial);
                self.state.next_serial += 1;
                let source = self.instance_mut(source_id)?;
                source.face_down = true;
                source.secret_key = secret;
                source.attached_to = None;
                return Ok(());
            }
        }
        self.remove_instance(source_id, ZoneName::Discard)
    }
}
