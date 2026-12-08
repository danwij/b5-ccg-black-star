//! The response window after an attack (`postAttack`): the contingencies that answer it, the
//! window's end, and the squadrons a neutralized fleet passes to a Carrier Group.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, literal},
};
use crate::model::{
    CardInstance, CardType, CharacterOrFleet, CommitmentRole, ConflictStateStatus,
    ContingencyBehaviorAttackFollowup, ContingencyTrigger, ContinuityCardPolicy, ZoneName,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.contingencyMatchesTrigger, for `postAttack`
    pub(crate) fn matches_post_attack(&self, card: &CardInstance) -> EngineResult<bool> {
        if !self.reveal_affordable(card)? {
            return Ok(false);
        }
        let behavior = self.behavior(card)?;
        let Some(contingency) = behavior.as_ref().and_then(|behavior| behavior.contingency.as_ref()) else {
            return Ok(false);
        };
        // These policies, and every response policy, answer another window.
        if self.bluff_reveal_banned(card)
            || matches!(
                contingency.continuity_policy,
                Some(
                    ContinuityCardPolicy::MeddleUnknown
                        | ContinuityCardPolicy::NoReturn
                        | ContinuityCardPolicy::UnderProtection
                        | ContinuityCardPolicy::Overwhelmed
                        | ContinuityCardPolicy::Mistaken
                        | ContinuityCardPolicy::Shady
                )
            )
            || contingency.response_policy.is_some()
            || contingency.damage_response.is_some()
        {
            return Ok(false);
        }
        let (Some(context), Some(host)) =
            (self.state.attack_context.as_ref(), card.attached_to.as_deref().filter(|host| !host.is_empty()))
        else {
            return Ok(false);
        };
        let attacker = self.state.instances.get(&context.attacker_id);
        let target = self.state.instances.get(&context.target_id);
        let on_attacker = host == context.attacker_id;
        let on_target = host == context.target_id;
        if contingency.trigger == ContingencyTrigger::HostAttacksForeignCharacter {
            let (Some(attacker), Some(target), true) = (attacker, target, on_attacker) else {
                return Ok(false);
            };
            if !self.in_play(attacker)
                || context.attacker_generation.is_some_and(|generation| generation != attacker.entry_generation)
                || context.target_type.map_or_else(|| self.def(target).map(|def| def.primary_type), Ok)?
                    != CardType::Character
            {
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
            return Ok(from.iter().flatten().any(|race| is_race(race))
                && to.iter().any(|race| race.as_deref().is_some_and(is_race) && !from.contains(race)));
        }
        if contingency.trigger == ContingencyTrigger::HostAttacked && on_target {
            if contingency.attack_followup == Some(ContingencyBehaviorAttackFollowup::DiscardSupportingAttacker) {
                let (Some(attacker), Some(target)) = (attacker, target) else {
                    return Ok(false);
                };
                return Ok(!self.host_text_blanked(card)?
                    && card.face_down
                    && Some(attacker.entry_generation) == context.attacker_generation
                    && Some(target.entry_generation) == context.target_generation
                    && self.judgement_attacker(attacker, target)?);
            }
            return Ok(true);
        }
        let target_neutralized = target.is_some_and(|target| target.neutralized);
        if contingency.trigger == ContingencyTrigger::HostAttackedAndNeutralized && on_target {
            return Ok(target_neutralized
                && !(contingency.require_attacker_not_neutralized == Some(true)
                    && attacker.is_some_and(|attacker| attacker.neutralized)));
        }
        Ok(contingency.trigger == ContingencyTrigger::HostNeutralizesAttackTarget && on_attacker && target_neutralized)
    }

    fn post_attack_reveals(&self, seat_id: Option<&str>) -> EngineResult<Vec<&CardInstance>> {
        let mut cards = Vec::new();
        for card in self.state.instances.values() {
            if card.face_down
                && seat_id.is_none_or(|seat| card.controller_seat == seat)
                && card.attached_to.as_deref().is_some_and(|host| !host.is_empty())
                && self.matches_post_attack(card)?
            {
                cards.push(card);
            }
        }
        Ok(cards)
    }

    // ts: Engine.anyContingencyMatches, for `postAttack`
    pub(super) fn any_post_attack_response(&self) -> EngineResult<bool> {
        Ok(!self.post_attack_reveals(None)?.is_empty())
    }

    // ts: Engine.openResponses, for `postAttack`
    pub(super) fn open_post_attack_responses(&mut self) -> EngineResult<()> {
        self.state.trigger_serial += 1;
        self.state.revealed_this_trigger = Vec::new();
        self.state.response_queue = self.turn_order();
        self.state.response_index = 0;
        self.prompt_post_attack_response()
    }

    // ts: Engine.promptResponse, for `postAttack`
    pub(super) fn prompt_post_attack_response(&mut self) -> EngineResult<()> {
        let index = usize::try_from(self.state.response_index)
            .map_err(|_| EngineError::Invariant("promptResponse: a negative index"))?;
        let Some(seat_id) = self.state.response_queue.get(index).cloned() else {
            return self.finish_post_attack_responses();
        };
        let mut options = vec![json!({"id": "decline", "label": "Decline to reveal"})];
        let mut entries = Map::new();
        let mut revealable = Vec::new();
        for card in self.post_attack_reveals(Some(&seat_id))? {
            if self.state.revealed_this_trigger.contains(&card.definition_id) {
                continue;
            }
            options.push(json!({
                "id": format!("reveal:{}", card.id), "label": format!("Reveal {}", self.def(card)?.name),
            }));
            entries.insert(card.id.clone(), json!(card.entry_generation));
            revealable.push(card.id.clone());
        }
        self.prompt_response_choice(&seat_id, "postAttack", options, entries, &revealable)
    }

    // ts: Engine.finishResponseWindow, for `postAttack`
    fn finish_post_attack_responses(&mut self) -> EngineResult<()> {
        self.state.response_queue = Vec::new();
        let Some(context) = self.state.attack_context.as_ref() else {
            return Ok(());
        };
        let (attacker_id, target_id) = (context.attacker_id.clone(), context.target_id.clone());
        let attacker = self.state.instances.get(&attacker_id);
        if let Some(attacker) = attacker
            && self.action_banned(attacker, "attack")?
        {
            return rejected("That canceled attack cannot repeat.");
        }
        let attacker = attacker.is_some();
        self.state.attack_context = None;
        if attacker {
            self.check_neutralization(&attacker_id)?;
        }
        if !self.prompt_squadron_transfer(&target_id)? {
            self.prompt_squadron_transfer(&attacker_id)?;
        }
        Ok(())
    }

    // ts: the reveal of Engine.resolveResponse, for `postAttack`
    pub(super) fn reveal_post_attack(
        &mut self,
        actor: &str,
        card_id: &str,
        entries: Option<&Value>,
    ) -> EngineResult<()> {
        let Some(card) = self.state.instances.get(card_id).filter(|card| {
            card.controller_seat == actor
                && entries.is_none_or(|entries| {
                    entries.get(card_id).and_then(Value::as_i64) == Some(card.entry_generation)
                })
        }) else {
            return rejected("That contingency cannot be revealed.");
        };
        if !self.matches_post_attack(card)? {
            return rejected("That contingency cannot be revealed now.");
        }
        if self.state.revealed_this_trigger.contains(&card.definition_id) {
            return rejected("That contingency already answered this occurrence.");
        }
        let (definition_id, host) = (card.definition_id.clone(), card.attached_to.clone());
        let behavior = self.behavior(card)?;
        let contingency = behavior.as_ref().and_then(|behavior| behavior.contingency.as_ref())
            .ok_or(EngineError::Invariant("resolveResponse: the contingency"))?;
        self.state.revealed_this_trigger.push(definition_id);
        self.agenda_round_reveal(card_id, actor)?;
        self.instance_mut(card_id)?.face_down = false;
        self.move_zone(card_id, ZoneName::Discard)?;
        self.instance_mut(card_id)?.attached_to = None;
        // ts: Engine.contingencyRevealTargets
        let targets: Vec<String> = match self.state.attack_context.as_ref() {
            Some(context) if contingency.trigger == ContingencyTrigger::HostNeutralizesAttackTarget => {
                vec![context.target_id.clone()]
            }
            Some(_) | None => host.into_iter().collect(),
        };
        self.apply_ops(actor, card_id, &contingency.ops, &targets)?;
        if self.pending_flow() == Some("continuity-card") {
            return Ok(());
        }
        let summary = format!("{} reveals {}.", self.name(actor), self.def(self.instance(card_id)?)?.name);
        self.log("public", &summary, None)?;
        if let Some(followup) = contingency.attack_followup
            && self.continue_attack_followup(actor, card_id, "postAttack", followup)?
        {
            return Ok(());
        }
        self.prompt_post_attack_response()
    }

    // ts: Engine.applyOps, the grantOtherConflictParticipantsCannotBeAttacked op
    pub(super) fn protect_conflict_peers(
        &mut self,
        actor: &str,
        targets: &[String],
        peer_type: CharacterOrFleet,
    ) -> EngineResult<()> {
        let Some(context) = self.state.attack_context.as_ref() else {
            return rejected("That effect needs an attack context.");
        };
        let Some(conflict) = self.state.conflicts.iter().find(|entry| entry.id == context.conflict_id) else {
            return rejected("That conflict is no longer available.");
        };
        let peer_type = match peer_type {
            CharacterOrFleet::Character => CardType::Character,
            CharacterOrFleet::Fleet => CardType::Fleet,
        };
        let mut peers = Vec::new();
        for commitment in &conflict.commitments {
            let id = &commitment.instance_id;
            if commitment.role != CommitmentRole::Leader
                && targets.first() != Some(id)
                && let Some(peer) = self.state.instances.get(id)
                && peer.controller_seat == actor
                && self.def(peer)?.primary_type == peer_type
            {
                peers.push(id.clone());
            }
        }
        for id in peers {
            self.instance_mut(&id)?.cannot_be_attacked_until_eot = Some(true);
        }
        Ok(())
    }

    // ts: Engine.applyOps, the neutralizeAttackerIfReady op
    pub(super) fn neutralize_ready_attacker(&mut self) -> EngineResult<()> {
        let attacker = self.state.attack_context.as_ref()
            .and_then(|context| self.state.instances.get(&context.attacker_id))
            .filter(|attacker| !attacker.neutralized)
            .map(|attacker| attacker.id.clone());
        if let Some(id) = attacker {
            self.mark_neutralized(&id)?;
            let turn = self.state.turn;
            self.instance_mut(&id)?.neutralized_at_turn = Some(turn);
        }
        Ok(())
    }

    // ts: Engine.promptSquadronTransferIfNeeded
    /// Whether the fleet's controller is now asked to move its squadrons.
    pub(super) fn prompt_squadron_transfer(&mut self, fleet_id: &str) -> EngineResult<bool> {
        let Some(fleet) = self.state.instances.get(fleet_id) else {
            return Ok(false);
        };
        if !fleet.neutralized || self.def(fleet)?.primary_type != CardType::Fleet || self.state.pending.is_some() {
            return Ok(false);
        }
        let mut squadrons = false;
        for card in self.state.instances.values() {
            squadrons |= card.attached_to.as_deref() == Some(fleet_id)
                && matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                && self.squadron(card)?;
        }
        if !squadrons {
            return Ok(false);
        }
        let seat_id = fleet.controller_seat.clone();
        let mut options = vec![json!({"id": "decline", "label": "Decline squadron transfer"})];
        let mut carriers = Vec::new();
        for card in controlled(&self.state.instances, &seat_id) {
            let shares = |id: &str| {
                self.state.conflicts.iter().any(|conflict| {
                    conflict.status == ConflictStateStatus::Initiated
                        && [fleet_id, id].iter().all(|id| {
                            conflict.commitments.iter().any(|commitment| commitment.instance_id == *id)
                        })
                })
            };
            if card.id != fleet_id
                && !card.neutralized
                && !card.rotated
                && matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                && self.carrier_group(card)?
                && shares(&card.id)
            {
                options.push(json!({
                    "id": format!("transfer-squadrons:{fleet_id}:{}", card.id),
                    "label": format!("Transfer squadrons to {}", self.def(card)?.name),
                }));
                carriers.push(card.id.clone());
            }
        }
        if carriers.is_empty() {
            return Ok(false);
        }
        let mut partial = json!({
            "chooserSeat": seat_id, "kind": "transfer-squadrons", "optional": true, "visibility": "public",
            "prompt": "A co-participating fleet was neutralized. Transfer squadron enhancements to Carrier Group?",
            "publicPrompt": format!("{} may transfer squadron enhancements.", self.name(&seat_id)),
            "options": options, "min": 1, "max": 1,
        });
        if let ([carrier], Some(fields)) = (carriers.as_slice(), partial.as_object_mut()) {
            fields.insert("questionSourceId".to_owned(), json!(carrier));
        }
        let choice = self.choice(partial, literal(json!({"flow": "transfer-squadrons", "fromFleet": fleet_id}))?)?;
        self.prompt(choice);
        Ok(true)
    }

    fn squadron(&self, card: &CardInstance) -> EngineResult<bool> {
        Ok(self.behavior(card)?.is_some_and(|behavior| {
            behavior.enhancement.as_ref().is_some_and(|enhancement| enhancement.squadron == Some(true))
        }))
    }

    fn carrier_group(&self, card: &CardInstance) -> EngineResult<bool> {
        Ok(self.behavior(card)?.is_some_and(|behavior| {
            behavior.fleet.as_ref().is_some_and(|fleet| fleet.carrier_group == Some(true))
        }))
    }

    // ts: Engine.finishTransferSquadrons
    pub(super) fn finish_transfer_squadrons(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        if option == "decline" {
            return Ok(());
        }
        let Some(ids) = option.strip_prefix("transfer-squadrons:") else {
            return rejected("Illegal squadron transfer choice.");
        };
        let mut ids = ids.split(':');
        let mut own = || {
            ids.next().and_then(|id| self.state.instances.get(id)).filter(|card| card.controller_seat == actor)
        };
        let (Some(from), Some(carrier)) = (own(), own()) else {
            return rejected("That squadron transfer is not legal.");
        };
        if !self.carrier_group(carrier)? {
            return rejected("Target must be a Carrier Group.");
        }
        let summary = format!("Squadron enhancements transfer from {} to {}.", self.def(from)?.name,
            self.def(carrier)?.name);
        let carrier_id = carrier.id.clone();
        let mut moved = Vec::new();
        for card in self.state.instances.values() {
            if card.attached_to.as_deref() == Some(from.id.as_str()) && self.squadron(card)? {
                moved.push(card.id.clone());
            }
        }
        for id in moved {
            self.instance_mut(&id)?.attached_to = Some(carrier_id.clone());
        }
        self.log("public", &summary, None)
    }
}
