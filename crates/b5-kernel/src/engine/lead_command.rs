//! Leading a fleet: `lead`, its questions and `finishLead`, and the permission a Media source
//! gives a conflict's initiator over every way of joining it.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{action_active, at_mut, faction, literal},
    stat_reads::{led_fleet_ids, leaders_for_fleet},
};
use crate::model::{
    AbilityName, CardInstance, CardType, Commitment, ConflictState, ConflictStateStatus, ParticipationEffectKind,
    PendingChoice, ZoneName,
};
use serde_json::{Map, Value, json};

fn rejected<T>(message: impl Into<String>) -> EngineResult<T> {
    Err(EngineError::Rejected(message.into()))
}

fn text<'a>(pending: &'a PendingChoice, key: &str) -> &'a str {
    pending.resume.get(key).and_then(Value::as_str).unwrap_or("")
}

fn flag(pending: &PendingChoice, key: &str) -> bool {
    pending.resume.get(key).and_then(Value::as_bool) == Some(true)
}

fn committed_to(conflict: &ConflictState, fleet_id: &str) -> bool {
    conflict.status == ConflictStateStatus::Initiated
        && conflict.commitments.iter().any(|entry| entry.instance_id == fleet_id)
}

/// The ability a lead uses, as its saved questions name it.
fn lead_ability(id: &str) -> Option<AbilityName> {
    match id {
        "diplomacy" => Some(AbilityName::Diplomacy),
        "leadership" => Some(AbilityName::Leadership),
        "psi" => Some(AbilityName::Psi),
        _ => None,
    }
}

impl Engine {
    /// The card a saved question named, while it is still the same entry.
    fn asked_card(&self, pending: &PendingChoice, id: &str, generation: &str) -> Option<&CardInstance> {
        self.state.instances.get(text(pending, id))
            .filter(|card| pending.resume.get(generation).and_then(Value::as_i64) == Some(card.entry_generation))
    }

    // ts: Engine.fastTransportGrant
    pub(super) fn fast_transport_grant(&self, card: &CardInstance, fleet: &CardInstance) -> EngineResult<bool> {
        let Some(grant) = card.fast_transport.as_ref() else {
            return Ok(false);
        };
        let Some(source) = self.state.instances.get(&grant.source_id) else {
            return Ok(false);
        };
        Ok(grant.used != Some(true)
            && grant.turn == self.state.turn
            && source.entry_generation == grant.source_generation
            && self.in_play(source)
            && !self.host_text_blanked(source)?
            && action_active(&self.state, Some(&grant.action_id))
            && fleet.id == grant.fleet_id
            && fleet.entry_generation == grant.fleet_generation
            && (source.attached_to.as_deref() == Some(fleet.id.as_str())
                || source.valarius_faction.as_ref().is_some_and(|entry| {
                    entry.generation == source.entry_generation && entry.seat_id == fleet.controller_seat
                }))
            && self.effect_source_applies(source, fleet, None, &[])?
            && self.in_play(fleet)
            && !fleet.neutralized
            && leaders_for_fleet(&self.state, &fleet.id).is_empty()
            && card.rotated
            && led_fleet_ids(&self.state, card).is_empty())
    }

    /// The Irrelevant fees a leader pays for the conflicts its fleet is in.
    fn lead_fee(&self, character: &CardInstance, fleet_id: &str) -> EngineResult<f64> {
        let mut fee = 0.0;
        for conflict in self.state.conflicts.iter().filter(|conflict| committed_to(conflict, fleet_id)) {
            fee += self.ongoing_irrelevant_fee(character, conflict)?;
        }
        Ok(fee)
    }

    // ts: Engine.assertLeadershipLegal
    pub(super) fn leadership_legal(&self, actor: &str, character_id: &str, fleet_id: &str) -> EngineResult<()> {
        let (Some(character), Some(fleet)) =
            (self.state.instances.get(character_id), self.state.instances.get(fleet_id))
        else {
            return rejected("Leadership needs your character and fleet.");
        };
        if !self.character_action_authority(actor, character)?
            || fleet.controller_seat != actor && !self.officer_exchange_between(actor, &fleet.controller_seat)?
        {
            return rejected("Leadership needs your character and fleet.");
        }
        if !self.in_play(character)
            || self.def(character)?.primary_type != CardType::Character
            || !self.in_play(fleet)
            || self.def(fleet)?.primary_type != CardType::Fleet && !self.mobilization_syria(fleet)?
            || fleet.neutralized
            || !self.fleet_leader_admission_allowed(character, fleet)?
        {
            return rejected("A character with Leadership must lead an unneutralized fleet in play.");
        }
        if self.character_action_rotated(character)? && !self.fast_transport_grant(character, fleet)?
            || character.neutralized
            || character.neutralized_at_turn == Some(self.state.turn)
        {
            return rejected("That character cannot lead.");
        }
        if !self.fleet_leader_allowed(character, fleet)? {
            return rejected("That character may not lead this fleet.");
        }
        if self.host_cannot_lead_fleets(character)? {
            return rejected("That character cannot lead fleets.");
        }
        if self.chain_of_command_blocks_lead(character)? {
            return rejected("A ready character with higher Leadership must lead first (Chain of Command).");
        }
        if !self.fleet_has_leader_space(fleet, character)? {
            return rejected("That fleet has no room for another leader.");
        }
        if self.lead_fee(character, fleet_id)? + self.host_rotate_influence_cost(character)?
            > self.payment_spendable(faction(&self.state, actor)?)?
        {
            return rejected("The leader cannot afford its participation costs.");
        }
        for conflict in self.state.conflicts.iter().filter(|conflict| committed_to(conflict, fleet_id)) {
            if self.active_participation_effects().any(|effect| effect.kind == ParticipationEffectKind::GlobalEntryBan)
                || !self.participation_text_allows(character, conflict, true)?
            {
                return rejected("That character cannot participate in the fleet's conflict.");
            }
        }
        Ok(())
    }

    // ts: Engine.lead
    pub(crate) fn lead(
        &mut self,
        actor: &str,
        character_id: &str,
        fleet_id: &str,
        alyt: bool,
        mut ability: Option<AbilityName>,
    ) -> EngineResult<()> {
        if alyt {
            let legal = match (self.state.instances.get(character_id), self.state.instances.get(fleet_id)) {
                (Some(character), Some(fleet)) => {
                    character.controller_seat == actor && self.alyt_legal(character, fleet, false)?
                }
                _ => false,
            };
            if !legal {
                return rejected("Alyt needs a Warrior Caste character and an already Minbari-led Minbari fleet.");
            }
        } else {
            self.leadership_legal(actor, character_id, fleet_id)?;
        }
        let character = self.instance(character_id)?;
        let fleet = self.instance(fleet_id)?;
        let definition = self.def(character)?;
        let current = |ability| self.reader().current_ability(character, &definition, ability);
        if self.mobilization_syria(fleet)? {
            let mut available = Vec::new();
            for (id, ability) in [("leadership", AbilityName::Leadership), ("psi", AbilityName::Psi)] {
                if current(ability)? > 0.0 {
                    available.push((id, id, ability));
                }
            }
            if ability.is_none() && available.len() > 1 {
                return self.prompt_lead_ability(actor, character_id, fleet_id, alyt, &available,
                    "Lead Syria Planum using Psi or Leadership?",
                    &format!("{} chooses a leadership ability.", self.name(actor)));
            }
            ability = ability.or_else(|| available.first().map(|(_, _, ability)| *ability));
            if !available.iter().any(|(_, _, entry)| Some(*entry) == ability) {
                return rejected("Choose positive Psi or Leadership.");
            }
        } else if ability == Some(AbilityName::Psi) {
            return rejected("Only Syria Planum may use this Psi leadership permission.");
        }
        if self.ongoing_diplomacy_leader(character, fleet)? {
            let (diplomacy, leadership) = (current(AbilityName::Diplomacy)?, current(AbilityName::Leadership)?);
            if ability.is_none() && diplomacy > 0.0 && leadership > 0.0 {
                return self.prompt_lead_ability(actor, character_id, fleet_id, alyt,
                    &[("diplomacy", "Diplomacy", AbilityName::Diplomacy),
                        ("leadership", "Leadership", AbilityName::Leadership)],
                    "Lead using Diplomacy or Leadership?",
                    &format!("{} is choosing a fleet leadership ability.", self.name(actor)));
            }
            let used = ability.unwrap_or(if diplomacy > 0.0 { AbilityName::Diplomacy } else { AbilityName::Leadership });
            ability = Some(used);
            if (if used == AbilityName::Diplomacy { diplomacy } else { leadership }) <= 0.0 {
                return rejected("That leadership ability must be positive.");
            }
        } else if ability == Some(AbilityName::Diplomacy) {
            return rejected("This character has no permission to lead with Diplomacy.");
        }
        let action = format!("{}:{character_id}:{fleet_id}", if alyt { "alyt" } else { "lead" });
        let joined: Vec<String> = self.state.conflicts.iter()
            .filter(|conflict| committed_to(conflict, fleet_id)).map(|conflict| conflict.id.clone()).collect();
        for conflict in &joined {
            self.ensure_master_permission(actor, character_id, conflict, true)?;
        }
        for conflict in joined {
            if self.request_media_permission(actor, character_id, &conflict, &action, "lead")? {
                return Ok(());
            }
        }
        let fleet = self.instance(fleet_id)?;
        if !alyt && fleet.controller_seat != actor {
            return self.prompt_officer_exchange_lead(actor, character_id, fleet_id, ability);
        }
        self.finish_lead(actor, character_id, fleet_id, alyt, None, ability)
    }

    #[expect(clippy::too_many_arguments, reason = "one prompt body for the three lead questions")]
    fn prompt_lead_ability(
        &mut self,
        actor: &str,
        character_id: &str,
        fleet_id: &str,
        alyt: bool,
        abilities: &[(&str, &str, AbilityName)],
        prompt: &str,
        public_prompt: &str,
    ) -> EngineResult<()> {
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": prompt, "publicPrompt": public_prompt,
                "options": abilities.iter().map(|(id, label, _)| json!({"id": id, "label": label})).collect::<Vec<_>>(),
                "min": 1, "max": 1,
            }),
            literal(json!({
                "flow": "ongoing-lead", "characterId": character_id, "fleetId": fleet_id,
                "characterGeneration": self.instance(character_id)?.entry_generation,
                "fleetGeneration": self.instance(fleet_id)?.entry_generation, "alyt": alyt,
            }))?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOption, the "ongoing-lead" answer
    pub(crate) fn finish_ongoing_lead(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let (Some(character), Some(fleet), Some(ability)) = (
            self.asked_card(pending, "characterId", "characterGeneration").map(|card| card.id.clone()),
            self.asked_card(pending, "fleetId", "fleetGeneration").map(|card| card.id.clone()),
            lead_ability(option),
        ) else {
            return rejected("That fleet leadership choice changed.");
        };
        self.lead(actor, &character, &fleet, flag(pending, "alyt"), Some(ability))
    }

    /// The fleet's controller decides an Officer Exchange lead.
    fn prompt_officer_exchange_lead(
        &mut self,
        actor: &str,
        character_id: &str,
        fleet_id: &str,
        ability: Option<AbilityName>,
    ) -> EngineResult<()> {
        let (character, fleet) = (self.instance(character_id)?, self.instance(fleet_id)?);
        let owner = fleet.controller_seat.as_str();
        let (leader, led) = (self.def(character)?.name.clone(), self.def(fleet)?.name.clone());
        let reader = self.reader();
        let source = self.state.relations.iter().find(|relation| {
            relation.kind == "officer-exchange"
                && relation.parties.iter().any(|party| party == actor)
                && relation.parties.iter().any(|party| party == owner)
                && reader.diplomatic_state_active(relation)
        }).and_then(|relation| relation.question_source_id.clone());
        let mut partial = json!({
            "chooserSeat": owner, "kind": "list", "optional": false, "visibility": "public",
            "prompt": format!("{} asks to lead {led} with {leader}.", self.name(actor)),
            "publicPrompt": format!("{} is deciding an Officer Exchange leadership request.", self.name(owner)),
            "options": [
                {"id": "permit", "label": format!("Permit {leader} to lead {led}")},
                {"id": "decline", "label": "Refuse"},
            ],
            "min": 1, "max": 1,
        });
        if let (Some(source), Some(fields)) = (source, partial.as_object_mut()) {
            fields.insert("questionSourceId".to_owned(), json!(source));
        }
        let mut resume: Map<String, Value> = literal(json!({
            "flow": "officer-exchange-lead", "characterId": character_id, "fleetId": fleet_id,
            "characterGeneration": character.entry_generation, "fleetGeneration": fleet.entry_generation,
        }))?;
        if let Some(ability) = ability {
            resume.insert("leadAbility".to_owned(), json!(ability));
        }
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishOfficerExchangeLead
    pub(crate) fn finish_officer_exchange_lead(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let (Some(character), Some(fleet)) = (
            self.asked_card(pending, "characterId", "characterGeneration"),
            self.asked_card(pending, "fleetId", "fleetGeneration").filter(|fleet| fleet.controller_seat == actor),
        ) else {
            return rejected("That leadership request changed.");
        };
        if option == "decline" {
            let summary = format!("{} refuses to let {} lead {}.", self.name(actor), self.def(character)?.name,
                self.def(fleet)?.name);
            self.log("public", &summary, None)?;
            return self.prompt_action(false);
        }
        if option != "permit" {
            return rejected("Choose whether to permit that leader.");
        }
        let (id, fleet, leader) = (character.id.clone(), fleet.id.clone(), character.controller_seat.clone());
        self.leadership_legal(&leader, &id, &fleet)?;
        self.finish_lead(&leader, &id, &fleet, false, Some(false), lead_ability(text(pending, "leadAbility")))
    }

    // ts: Engine.resolveOption, the "defensive-leadership" answer
    pub(crate) fn finish_defensive_leadership(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let alyt = flag(pending, "alyt");
        let (Some(character), Some(fleet), "military" | "resistance", true) = (
            self.asked_card(pending, "characterId", "generation"),
            self.asked_card(pending, "fleetId", "fleetGeneration"),
            option,
            pending.resume.get("turn").and_then(Value::as_i64) == Some(self.state.turn),
        ) else {
            return rejected("That leadership choice changed.");
        };
        if !self.defensive_leader(character)? {
            return rejected("That leadership choice changed.");
        }
        let (id, fleet_id) = (character.id.clone(), fleet.id.clone());
        if !alyt {
            self.leadership_legal(actor, &id, &fleet_id)?;
        } else if !self.alyt_legal(character, fleet, false)? {
            return rejected("That Alyt lead changed.");
        }
        self.finish_lead(actor, &id, &fleet_id, alyt, Some(option == "resistance"),
            lead_ability(text(pending, "leadAbility")))
    }

    fn defensive_leader(&self, character: &CardInstance) -> EngineResult<bool> {
        Ok(self.active_host_enhancements(character)?.iter().any(|effect| effect.defensive_leadership == Some(true)))
    }

    // ts: Engine.finishLead
    /// `defensive` is none until the leader has been asked.
    fn finish_lead(
        &mut self,
        actor: &str,
        character_id: &str,
        fleet_id: &str,
        alyt: bool,
        defensive: Option<bool>,
        ability: Option<AbilityName>,
    ) -> EngineResult<()> {
        let (character, fleet) = (self.instance(character_id)?, self.instance(fleet_id)?);
        let (generation, fleet_generation) = (character.entry_generation, fleet.entry_generation);
        if defensive.is_none()
            && ability != Some(AbilityName::Diplomacy)
            && self.defensive_leader(character)?
            && self.reader().current_ability(character, self.def(character)?.as_ref(), AbilityName::Leadership)? > 0.0
        {
            let mut resume: Map<String, Value> = literal(json!({
                "flow": "defensive-leadership", "characterId": character_id, "generation": generation,
                "fleetId": fleet_id, "fleetGeneration": fleet_generation, "alyt": alyt, "turn": self.state.turn,
            }))?;
            if let Some(ability) = ability {
                resume.insert("leadAbility".to_owned(), json!(ability));
            }
            let choice = self.choice(json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Use Leadership for Military or damage resistance?",
                "publicPrompt": format!("{} is choosing a leadership mode.", self.name(actor)),
                "options": [
                    {"id": "military", "label": "Normal Military bonus"},
                    {"id": "resistance", "label": "Leadership as damage resistance"},
                ],
                "min": 1, "max": 1,
            }), resume)?;
            self.prompt(choice);
            return Ok(());
        }
        let fee = self.lead_fee(character, fleet_id)?;
        if fee != 0.0
            && let Some(error) = self.pay_influence(actor, fee)?
        {
            return rejected(error);
        }
        if self.fast_transport_grant(self.instance(character_id)?, self.instance(fleet_id)?)? {
            if let Some(grant) = self.instance_mut(character_id)?.fast_transport.as_mut() {
                grant.used = Some(true);
            }
        } else {
            self.rotate_for_cost(character_id, actor)?;
        }
        let character = self.instance_mut(character_id)?;
        if character.leader_of.as_deref().is_none_or(str::is_empty) {
            character.leader_of = Some(fleet_id.to_owned());
        } else {
            character.additional_leader_of.get_or_insert_default().push(fleet_id.to_owned());
        }
        character.sustain_leadership = true;
        let action_id = self.begin_card_action(character_id, "lead")?;
        let lead_ability = ability.map(|ability| literal(json!(ability))).transpose()?;
        let action = self.state.source_actions.iter_mut().flatten().rev().find(|action| action.id == action_id)
            .ok_or(EngineError::Invariant("finishLead: its action"))?;
        action.leading_fleet_id = Some(fleet_id.to_owned());
        action.leading_fleet_generation = Some(fleet_generation);
        action.lead_ability = lead_ability;
        if alyt {
            action.half_leadership = Some(true);
        }
        if defensive == Some(true) {
            action.lead_for_resistance = Some(true);
        }
        for index in 0..self.state.conflicts.len() {
            if !self.state.conflicts.get(index).is_some_and(|conflict| committed_to(conflict, fleet_id)) {
                continue;
            }
            let commitment: Commitment = literal(json!({
                "instanceId": character_id, "seatId": actor, "sideSeat": actor, "role": "leader",
                "leadingFleetId": fleet_id, "entryGeneration": generation,
                "sourceAbility": ability.unwrap_or(AbilityName::Leadership), "asAbility": "leadership",
            }))?;
            at_mut(&mut self.state.conflicts, index, "finishLead: a conflict")?.commitments.push(commitment);
            self.apply_participation_entry(index, character_id, true, None)?;
        }
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.mediaPermissionSource
    fn media_permission_source(&self, seat_id: &str) -> EngineResult<Option<&CardInstance>> {
        for source in self.sponsorship_discount_sources(seat_id)? {
            if self.behavior(source)?.is_some_and(|behavior| {
                behavior.enhancement.as_ref().is_some_and(|enhancement| {
                    enhancement.sponsorship_discount.as_ref()
                        .is_some_and(|discount| discount.media_participation_permission == Some(true))
                })
            }) {
                return Ok(Some(source));
            }
        }
        Ok(None)
    }

    // ts: Engine.mediaCharacter
    fn media_character(&self, card: &CardInstance) -> EngineResult<bool> {
        Ok(self.def(card)?.primary_type == CardType::Character
            && self.effective_bold_traits(card)?.iter()
                .any(|name| super::sponsor_legality::contains_word_ci(name, "media")))
    }

    // ts: Engine.requestMediaPermission
    /// Whether the conflict's initiator is now asked to let a Media character take part.
    pub(super) fn request_media_permission(
        &mut self,
        actor: &str,
        card_id: &str,
        conflict_id: &str,
        action: &str,
        kind: &str,
    ) -> EngineResult<bool> {
        let initiator = self.conflict(conflict_id)?.initiator_seat.clone();
        if actor == initiator {
            return Ok(false);
        }
        let Some(source) = self.media_permission_source(&initiator)? else {
            return Ok(false);
        };
        let card = self.instance(card_id)?;
        let mut candidates = vec![card];
        if self.def(card)?.primary_type == CardType::Fleet {
            candidates.extend(leaders_for_fleet(&self.state, card_id));
        }
        let mut media = None;
        for candidate in candidates {
            let permitted = self.state.media_permissions.iter().flatten().any(|permit| {
                permit.card_id == candidate.id
                    && permit.card_generation == candidate.entry_generation
                    && permit.action_card_id == card.id
                    && permit.action_card_generation == card.entry_generation
                    && permit.conflict_id == conflict_id
                    && permit.action == action
                    && permit.actor == actor
            });
            if !permitted && self.media_character(candidate)? {
                media = Some(candidate);
                break;
            }
        }
        let Some(media) = media else {
            return Ok(false);
        };
        let mut resume: Map<String, Value> = literal(json!({
            "flow": "media-participation", "action": action, "actor": actor, "kind": kind,
            "sourceId": source.id, "generation": source.entry_generation,
            "cardId": media.id, "cardGeneration": media.entry_generation,
            "actionCardId": card.id, "actionCardGeneration": card.entry_generation, "conflictId": conflict_id,
        }))?;
        if kind == "lead"
            && let Some(fleet) = action.split(':').nth(2).and_then(|id| self.state.instances.get(id))
        {
            resume.insert("fleetId".to_owned(), json!(fleet.id));
            resume.insert("fleetGeneration".to_owned(), json!(fleet.entry_generation));
        }
        let partial = json!({
            "questionSourceId": source.id, "chooserSeat": initiator, "kind": "list", "optional": false,
            "visibility": "public",
            "prompt": format!("Allow {} to participate in your conflict?", self.def(media)?.name),
            "publicPrompt": format!("{} is deciding whether a Media character may participate.", self.name(&initiator)),
            "options": [
                {"id": "allow", "label": "Allow participation"},
                {"id": "deny", "label": "Deny participation"},
            ],
            "min": 1, "max": 1,
        });
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.finishMediaPermission
    pub(crate) fn finish_media_permission(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let conflict = self.state.conflicts.iter().find(|conflict| {
            conflict.id == text(pending, "conflictId") && conflict.status == ConflictStateStatus::Initiated
                && conflict.initiator_seat == actor
        });
        let fleet = self.asked_card(pending, "fleetId", "fleetGeneration");
        let (Some(card), Some(action_card), Some(conflict), true) = (
            self.asked_card(pending, "cardId", "cardGeneration"),
            self.asked_card(pending, "actionCardId", "actionCardGeneration"),
            conflict,
            fleet.is_some() || text(pending, "fleetId").is_empty(),
        ) else {
            return rejected("That participation changed.");
        };
        if option == "deny" {
            let source = self.asked_card(pending, "sourceId", "generation");
            let current = self.media_permission_source(actor)?;
            if source.is_some() && source.map(|card| &card.id) == current.map(|card| &card.id) {
                let summary = format!("{} is not permitted to participate.", self.def(card)?.name);
                self.log("public", &summary, None)?;
                return self.prompt_action(false);
            }
        }
        let (performer, action) = (text(pending, "actor"), text(pending, "action"));
        let permit = literal(json!({
            "cardId": card.id, "cardGeneration": card.entry_generation,
            "actionCardId": action_card.id, "actionCardGeneration": action_card.entry_generation,
            "conflictId": conflict.id, "actor": performer, "action": action,
        }))?;
        let (leader, fleet) = (action_card.id.clone(), fleet.map(|card| card.id.clone()));
        self.state.media_permissions.get_or_insert_default().push(permit);
        match text(pending, "kind") {
            "attack" => self.attack_with(performer, action, super::attack_choices::AttackChoice::default()),
            "lead" => {
                let fleet = fleet.ok_or(EngineError::Invariant("finishMediaPermission: the led fleet"))?;
                self.lead(performer, &leader, &fleet, action.starts_with("alyt:"), None)
            }
            _ => match action.strip_prefix("play:") {
                // A participant tactic (Marked Out, Predestination) asked: resume the event, as its other prompts do.
                Some(event) => {
                    let payer = self
                        .state
                        .instances
                        .get(event)
                        .filter(|card| card.zone == ZoneName::Hand)
                        .map(|card| card.controller_seat.clone())
                        .ok_or_else(|| EngineError::Rejected("That event entry changed.".to_owned()))?;
                    self.finish_play(&payer, event, None)
                }
                None => self.participate(performer, action),
            },
        }
    }
}
