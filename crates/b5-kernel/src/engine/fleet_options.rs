//! Fleet options of an action opportunity (gameplay spine, milestone 4): Alyt and leading with
//! `fleetLeaderAllowed`, `fleetLeaderAdmissionAllowed` and the leader's development preview, and
//! the authority another seat's fleet needs before `foreignFleetActions` offers anything.

use serde_json::{Value, json};

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{action_active, controlled, faction},
    participation_grant::ParticipationGrant,
    stat_reads::{leaders_for_fleet, led_fleet_ids},
};
use crate::model::{
    ConflictStateStrengthAdjustments,
    AbilityName, CardInstance, CardType, CommitmentRole, ConflictState, ConflictStateStatus,
    ContinuityCardPolicy, EnhancementBehavior, EnhancementBehaviorConflictControl,
    EnhancementOrContingencyOrAftermath, OngoingCardPolicy, SupportOrOppose, ZoneName, js,
};

impl Engine {
    // ts: Engine.hostCannotLeadFleets
    pub(crate) fn host_cannot_lead_fleets(&self, character: &CardInstance) -> EngineResult<bool> {
        for card in self.reader().attached_cards(&character.id) {
            if card.attached_to.as_deref() != Some(character.id.as_str())
                || card.neutralized
                || !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
            {
                continue;
            }
            if self.behavior(card)?.is_some_and(|b| {
                b.enhancement
                    .as_ref()
                    .is_some_and(|e| e.host_cannot_lead_fleets == Some(true))
            }) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.chainOfCommandBlocksLeadUncached
    pub(crate) fn chain_of_command_blocks_lead(
        &self,
        character: &CardInstance,
    ) -> EngineResult<bool> {
        let seat_id = character.controller_seat.as_str();
        let mut restricted = false;
        for card in self.state.instances.values() {
            if card.neutralized || !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle) {
                continue;
            }
            let host = card
                .attached_to
                .as_deref()
                .and_then(|id| self.state.instances.get(id));
            if host.is_some_and(|host| host.controller_seat == seat_id)
                && self.behavior(card)?.is_some_and(|b| {
                    b.aftermath.as_deref().is_some_and(|a| {
                        a.host_faction_lead_requires_highest_ready_leadership == Some(true)
                    })
                })
            {
                restricted = true;
            }
        }
        if !restricted {
            return Ok(false);
        }
        let own = self.reader().current_ability(
            character,
            self.def(character)?.as_ref(),
            AbilityName::Leadership,
        )?;
        for other in self.state.instances.values() {
            if other.id == character.id
                || other.controller_seat != seat_id
                || !matches!(other.zone, ZoneName::Support | ZoneName::InnerCircle)
                || self.def(other)?.primary_type != CardType::Character
                || other.rotated
                || other.neutralized
                || other.neutralized_at_turn == Some(self.state.turn)
            {
                continue;
            }
            let lead = self.reader().current_ability(
                other,
                self.def(other)?.as_ref(),
                AbilityName::Leadership,
            )?;
            if lead > own {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.activeHostEnhancements
    pub(crate) fn active_host_enhancements(
        &self,
        host: &CardInstance,
    ) -> EngineResult<Vec<EnhancementBehavior>> {
        let mut result = Vec::new();
        for source in self.reader().host_effect_sources(host)? {
            if source.neutralized
                || !matches!(source.zone, ZoneName::Support | ZoneName::InnerCircle)
            {
                continue;
            }
            let Some(enhancement) = self.behavior(source)?.and_then(|b| b.enhancement.as_deref().cloned())
            else {
                continue;
            };
            if !self.host_text_blanked(source)? {
                result.push(enhancement);
            }
        }
        Ok(result)
    }

    // ts: Engine.mobilizationSyria
    pub(crate) fn mobilization_syria(&self, card: &CardInstance) -> EngineResult<bool> {
        Ok(
            self.continuity_kind(card)? == Some(ContinuityCardPolicy::Syria)
                && self.in_play(card)
                && !self.host_text_blanked(card)?,
        )
    }

    // ts: Engine.ongoingDiplomacyLeader
    pub(crate) fn ongoing_diplomacy_leader(
        &self,
        leader: &CardInstance,
        fleet: &CardInstance,
    ) -> EngineResult<bool> {
        if self.host_text_blanked(fleet)? || self.host_text_blanked(leader)? {
            return Ok(false);
        }
        let kind = self.ongoing_kind(fleet)?;
        Ok(
            kind == Some(OngoingCardPolicy::Exodus) && self.is_techno_mage(leader)?
                || kind == Some(OngoingCardPolicy::GalenShip) && self.def(leader)?.name == "Galen",
        )
    }

    // ts: Engine.fleetLeaderAdmissionAllowed
    pub(crate) fn fleet_leader_admission_allowed(
        &self,
        leader: &CardInstance,
        fleet: &CardInstance,
    ) -> EngineResult<bool> {
        let definition = self.def(leader)?;
        let reader = self.reader();
        let ability = |name| reader.current_ability(leader, &definition, name);
        if self.mobilization_syria(fleet)? && ability(AbilityName::Psi)? > 0.0 {
            return Ok(true);
        }
        if self.ongoing_diplomacy_leader(leader, fleet)? && ability(AbilityName::Diplomacy)? > 0.0 {
            return Ok(true);
        }
        if !self.host_text_blanked(fleet)?
            && self.behavior(fleet)?.is_some_and(|b| {
                b.fleet
                    .as_ref()
                    .and_then(|f| f.united_fleet.as_ref())
                    .and_then(super::sponsor_costs::js_name)
                    .as_deref()
                    == Some("ambassador-diplomacy-lead")
            })
            && faction(&self.state, &fleet.controller_seat)?
                .ambassador_instance_id
                .as_deref()
                == Some(leader.id.as_str())
            && ability(AbilityName::Diplomacy)? > 0.0
        {
            return Ok(true);
        }
        if ability(AbilityName::Leadership)? > 0.0 {
            return Ok(true);
        }
        Ok(
            reader.pre_damage_ability(leader, &definition, AbilityName::Psi, &[])? > 0.0
                && self
                    .active_host_enhancements(fleet)?
                    .iter()
                    .any(|effect| effect.host_allows_teep_leader == Some(true)),
        )
    }

    // ts: Engine.fleetHasLeaderSpace
    pub(crate) fn fleet_has_leader_space(
        &self,
        fleet: &CardInstance,
        candidate: &CardInstance,
    ) -> EngineResult<bool> {
        let leaders = leaders_for_fleet(&self.state, &fleet.id);
        let capacity = self
            .active_host_enhancements(fleet)?
            .iter()
            .fold(1.0, |maximum, effect| {
                js::max(maximum, effect.max_fleet_leaders.map_or(1.0, |n| n.0))
            });
        Ok(
            !leaders.iter().any(|card| card.id == candidate.id)
                && (leaders.len() as f64) < capacity,
        )
    }

    /// An initiated conflict the fleet is in that the character could not join as its leader.
    fn fleet_conflict_bars_leader(
        &self,
        character: &CardInstance,
        fleet: &CardInstance,
    ) -> EngineResult<bool> {
        for conflict in &self.state.conflicts {
            if conflict.status == ConflictStateStatus::Initiated
                && conflict
                    .commitments
                    .iter()
                    .any(|entry| entry.instance_id == fleet.id)
                && (self.council_entry_banned() || !self.participation_text_allows(character, conflict, true)?)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.alytLegal
    pub(crate) fn alyt_legal(
        &self,
        character: &CardInstance,
        fleet: &CardInstance,
        sustain: bool,
    ) -> EngineResult<bool> {
        if !self.in_play(fleet)
            || self.def(fleet)?.primary_type != CardType::Fleet
            || !self.loyal_to(fleet, Some("Minbari"))?
            || fleet.neutralized
            || !self.in_play(character)
            || self.def(character)?.primary_type != CardType::Character
            || character.neutralized
            || !sustain && (character.rotated || character.neutralized_at_turn == Some(self.state.turn))
            || self.host_cannot_lead_fleets(character)?
            || self.chain_of_command_blocks_lead(character)?
        {
            return Ok(false);
        }
        // ts: Engine.liveHostEnhancements
        let mut alyt = false;
        for source in self.reader().attached_cards(&character.id) {
            alyt |= source.attached_to.as_deref() == Some(character.id.as_str())
                && self.in_play(source)
                && !source.neutralized
                && !self.host_text_blanked(source)?
                && self
                    .behavior(source)?
                    .is_some_and(|b| b.enhancement.as_deref().is_some_and(|e| e.alyt == Some(true)));
        }
        if !alyt || !self.fleet_leader_allowed(character, fleet)? {
            return Ok(false);
        }
        let mut minbari_leader = false;
        for leader in leaders_for_fleet(&self.state, &fleet.id) {
            minbari_leader |= leader.id != character.id
                && self.loyal_to(leader, Some("Minbari"))?
                && !leader.neutralized;
        }
        Ok(minbari_leader && !self.fleet_conflict_bars_leader(character, fleet)?)
    }

    // ts: Engine.officerExchangeBetween
    pub(super) fn officer_exchange_between(&self, left: &str, right: &str) -> EngineResult<bool> {
        if left == right {
            return Ok(false);
        }
        let reader = self.reader();
        let exchanged = self.state.relations.iter().any(|relation| {
            relation.kind == "officer-exchange"
                && relation.parties.iter().any(|party| party == left)
                && relation.parties.iter().any(|party| party == right)
                && reader.diplomatic_state_active(relation)
        });
        Ok(exchanged
            && self.tension_toward_seat(left, right)? < 5.0
            && self.tension_toward_seat(right, left)? < 5.0)
    }

    /// The Alyt and leading options of one ready character: whether it may be offered them at all
    /// is the caller's test.
    pub(crate) fn lead_options(
        &self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<Vec<Value>> {
        let mut options = Vec::new();
        if self.host_cannot_lead_fleets(card)? || self.chain_of_command_blocks_lead(card)? {
            return Ok(options);
        }
        let name = |engine: &Self, entry: &CardInstance| -> EngineResult<String> {
            Ok(engine.def(entry)?.name.clone())
        };
        for fleet in self.state.instances.values() {
            if self.alyt_legal(card, fleet, false)? {
                options.push(json!({
                    "id": format!("alyt:{}:{}", card.id, fleet.id),
                    "label": format!(
                        "Alyt: aid {} with {}.",
                        name(self, fleet)?,
                        name(self, card)?
                    ),
                }));
            }
        }
        let mut fleets: Vec<&CardInstance> = controlled(&self.state.instances, actor)
            .filter(|entry| entry.zone == ZoneName::Support)
            .collect();
        for entry in self.state.instances.values() {
            if entry.controller_seat != actor
                && matches!(entry.zone, ZoneName::Support | ZoneName::InnerCircle)
                && self.officer_exchange_between(actor, &entry.controller_seat)?
            {
                fleets.push(entry);
            }
        }
        for fleet in fleets {
            if !(self.def(fleet)?.primary_type == CardType::Fleet
                || self.mobilization_syria(fleet)?)
                || fleet.neutralized
                || !self.fleet_leader_allowed(card, fleet)?
                || !self.fleet_leader_admission_allowed(card, fleet)?
                || !self.fleet_has_leader_space(fleet, card)?
                || self.fleet_conflict_bars_leader(card, fleet)?
            {
                continue;
            }
            let mut option = json!({
                "id": format!("lead:{}:{}", card.id, fleet.id),
                "label": format!("Lead {} with {}.", name(self, fleet)?, name(self, card)?),
            });
            if let Some(development) = self.leader_development_preview(actor, card, fleet)?
                && let Some(fields) = option.as_object_mut()
            {
                fields.insert("development".to_owned(), development);
            }
            options.push(option);
        }
        Ok(options)
    }

    // ts: Engine.hostBlocksAbilityIncreases
    pub(crate) fn host_blocks_ability_increases(&self, card: &CardInstance) -> EngineResult<bool> {
        for attached in self.state.instances.values() {
            if attached.attached_to.as_deref() != Some(card.id.as_str())
                || attached.neutralized
                || !matches!(attached.zone, ZoneName::Support | ZoneName::InnerCircle)
            {
                continue;
            }
            if self.behavior(attached)?.is_some_and(|b| {
                b.aftermath
                    .as_ref()
                    .is_some_and(|a| a.host_cannot_increase_abilities_except_healing == Some(true))
            }) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.abilityDevelopmentPreview with a leader target, and Engine.developmentTarget
    /// The Military the fleet would gain from the character's Leadership, in each initiated
    /// Military conflict it is or could be in.
    pub(crate) fn leader_development_preview(
        &self,
        actor: &str,
        source: &CardInstance,
        fleet: &CardInstance,
    ) -> EngineResult<Option<Value>> {
        if source.controller_seat != actor
            || source.face_down
            || self.host_text_blanked(source)?
            || source.neutralized
        {
            return Ok(None);
        }
        let ignored = fleet.combat_restrictions.iter().flatten().any(|rule| {
            super::sponsor_costs::js_name(&rule.kind).as_deref() == Some("ignore-leader-military")
                && rule.generation == fleet.entry_generation
                && rule.until_turn >= self.state.turn
        });
        if ignored {
            return Ok(None);
        }
        let amount = self.reader().current_ability(
            source,
            self.def(source)?.as_ref(),
            AbilityName::Leadership,
        )?;
        if amount <= 0.0 {
            return Ok(None);
        }
        let mut targets = Vec::new();
        if !fleet.neutralized
            && fleet.id != source.id
            && !self.host_blocks_ability_increases(fleet)?
        {
            targets.push(self.development_target(source, fleet, AbilityName::Military, amount)?);
        }
        Ok(Some(
            json!({ "sourceRef": source.id, "influenceCost": 0, "targets": targets }),
        ))
    }

    // ts: Engine.developmentTarget, for a source that rotates
    pub(super) fn development_target(
        &self,
        source: &CardInstance,
        target: &CardInstance,
        ability: AbilityName,
        amount: f64,
    ) -> EngineResult<Value> {
        self.development_target_with(source, target, ability, amount, true)
    }

    // ts: Engine.developmentTarget
    pub(super) fn development_target_with(
        &self,
        source: &CardInstance,
        target: &CardInstance,
        ability: AbilityName,
        amount: f64,
        rotates_source: bool,
    ) -> EngineResult<Value> {
        let name = serde_json::to_value(ability).map_err(|error| {
            EngineError::Unrepresentable(format!("an ability name: {error}"))
        })?;
        let number = |value: f64| super::helpers::safe_integer(value, "a development preview");
        let current = |card: &CardInstance| -> EngineResult<f64> {
            self.reader()
                .current_ability(card, self.def(card)?.as_ref(), ability)
        };
        let mut conflicts = Vec::new();
        for conflict in &self.state.conflicts {
            if conflict.face_down
                || conflict.status != ConflictStateStatus::Initiated
                || conflict.multi_side
                || name.as_str() != Some(conflict.r#type.as_str())
            {
                continue;
            }
            let commitment = conflict.commitments.iter().find(|entry| {
                entry.instance_id == target.id
                    && matches!(entry.role, CommitmentRole::Support | CommitmentRole::Oppose)
                    && entry.as_ability == ability
                    && entry.source_ability == ability
                    && !entry.half_contribution.unwrap_or(false)
                    && entry
                        .entry_generation
                        .is_none_or(|generation| generation == target.entry_generation)
                    && action_active(&self.state, entry.card_action_id.as_deref())
            });
            for (role, committed_as, label) in [
                (SupportOrOppose::Support, CommitmentRole::Support, "support"),
                (SupportOrOppose::Oppose, CommitmentRole::Oppose, "oppose"),
            ] {
                let offered = match commitment {
                    Some(entry) => entry.role == committed_as,
                    None => self.joins(target, conflict, role)?,
                };
                if !offered {
                    continue;
                }
                let contribution =
                    if rotates_source && source.id != target.id && self.joins(source, conflict, role)? {
                        current(source)?
                    } else {
                        0.0
                    };
                conflicts.push(json!({
                    "conflictId": conflict.id,
                    "role": label,
                    "committed": commitment.is_some(),
                    "currentAbility": number(current(target)?)?,
                    "sourceContribution": number(contribution)?,
                }));
            }
        }
        Ok(json!({
            "targetRef": target.id,
            "ability": name,
            "amount": number(amount)?,
            "conflicts": conflicts,
        }))
    }

    /// `canParticipate` with the card's controller paying its rotation.
    fn joins(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
    ) -> EngineResult<bool> {
        self.can_participate(card, conflict, role, &card.controller_seat)
    }

    // ts: Engine.defenseTreatyAuthority, with Engine.controlConverted("treaty")
    pub(crate) fn defense_treaty_authority(
        &self,
        actor: &str,
        fleet: &CardInstance,
    ) -> EngineResult<bool> {
        let mut defended = false;
        for conflict in &self.state.conflicts {
            defended |= conflict.status == ConflictStateStatus::Initiated
                && conflict.r#type == "military"
                && self.conflict_targets_controller(conflict, actor)?;
        }
        if !defended {
            return Ok(false);
        }
        for source in self.state.instances.values() {
            let converted = self.behavior(source)?.is_some_and(|b| {
                b.enhancement.as_deref().is_some_and(|e| {
                    e.conflict_control == Some(EnhancementBehaviorConflictControl::Treaty)
                })
            });
            if !converted
                || !self.in_play(source)
                || source.face_down
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let enhancement = match source.converted_card_type {
                Some(kind) => kind == EnhancementOrContingencyOrAftermath::Enhancement,
                None => self.def(source)?.primary_type == CardType::Enhancement,
            };
            let Some(treaty) = source
                .defense_treaty
                .as_ref()
                .filter(|treaty| enhancement && treaty.generation == source.entry_generation)
            else {
                continue;
            };
            let (first, second) = &treaty.seats;
            if self.tension_toward_seat(first, second)? >= 5.0
                || self.tension_toward_seat(second, first)? >= 5.0
            {
                continue;
            }
            let (one, other) = treaty.beneficiaries.as_ref().unwrap_or(&treaty.seats);
            if one == actor && self.loyal_to(fleet, Some(&treaty.races.1))?
                || other == actor && self.loyal_to(fleet, Some(&treaty.races.0))?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.mutualDefenseAuthority
    pub(super) fn mutual_defense_authority(
        &self,
        actor: &str,
        fleet: &CardInstance,
        kind: &str,
        conflict: Option<&ConflictState>,
        target: Option<&CardInstance>,
    ) -> EngineResult<bool> {
        let members = self.active_isa_members();
        if !members.iter().any(|seat| seat == actor)
            || !members.contains(&fleet.controller_seat)
            || fleet.controller_seat == actor
            || self
                .state
                .instances
                .values()
                .any(|character| led_fleet_ids(&self.state, character).contains(&fleet.id.as_str()))
        {
            return Ok(false);
        }
        let mut mutual = false;
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !source.face_down
                && self.behavior(source)?.is_some_and(|b| {
                    b.copy_entry_kind
                        .as_ref()
                        .and_then(super::sponsor_costs::js_name)
                        .as_deref()
                        == Some("mutual")
                })
            {
                mutual = true;
                break;
            }
        }
        if !mutual {
            return Ok(false);
        }
        match (kind, conflict, target) {
            ("oppose", Some(conflict), _) => {
                for member in &members {
                    if self.conflict_targets_controller(conflict, member)? {
                        return Ok(true);
                    }
                }
                Ok(false)
            }
            ("attack", _, Some(target)) => Ok(self.def(target)?.primary_type == CardType::Fleet
                && !members.contains(&target.controller_seat)
                && members
                    .iter()
                    .any(|member| self.war_enemy_seats(member).contains(&target.controller_seat.as_str()))),
            _ => Ok(false),
        }
    }

    // ts: Engine.foreignFleetActions
    /// What a defense treaty or mutual defense lets the actor do with another seat's fleets.
    pub(crate) fn foreign_fleet_actions(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut options = Vec::new();
        for fleet in self.state.instances.values() {
            if !self.in_play(fleet)
                || fleet.controller_seat == actor
                || self.def(fleet)?.primary_type != CardType::Fleet
            {
                continue;
            }
            let name = self.def(fleet)?.name.clone();
            let treaty = self.defense_treaty_authority(actor, fleet)?;
            for conflict in &self.state.conflicts {
                if conflict.status != ConflictStateStatus::Initiated {
                    continue;
                }
                for (role, label) in [(SupportOrOppose::Support, "support"), (SupportOrOppose::Oppose, "oppose")] {
                    if !self.foreign_fleet_authority(actor, fleet, label, Some(conflict), None)? {
                        continue;
                    }
                    let grant = ParticipationGrant::foreign_fleet(actor, &fleet.controller_seat);
                    let prior = self.context.participation_grant.replace(Some(grant));
                    let allowed = self.can_participate(fleet, conflict, role, actor);
                    self.context.participation_grant.replace(prior);
                    if allowed? {
                        options.push(json!({
                            "id": format!("{label}:{}:{}", fleet.id, conflict.id),
                            "label": format!("Direct {name} to {label} {}", self.conflict_title(conflict, actor)?),
                        }));
                    }
                }
                if treaty {
                    for target in self.attack_targets(fleet, conflict, actor)? {
                        options.push(json!({
                            "id": format!("attack:{}:{}:{}", fleet.id, target.id, conflict.id),
                            "label": format!("Direct {name} to attack {}", self.def(target)?.name),
                        }));
                    }
                }
            }
            // Without a treaty or mutual defense no target of the fleet passes the authority.
            if !treaty && !self.mutual_defense_member(actor, fleet) {
                continue;
            }
            for target in self.outside_attack_targets(fleet, actor)? {
                if self.foreign_fleet_authority(actor, fleet, "attack", None, Some(target))? {
                    options.push(json!({
                        "id": format!("attack:{}:{}:outside", fleet.id, target.id),
                        "label": format!("Direct {name} to attack {}", self.def(target)?.name),
                    }));
                }
            }
            if treaty {
                if self.can_repair(faction(&self.state, actor)?, fleet)? {
                    options.push(json!({
                        "id": format!("repair:{}", fleet.id),
                        "label": format!("Direct {name} to repair"),
                    }));
                }
                if let Some(behavior) = self.behavior(fleet)? {
                    for choice in super::action_options::activation_choices(&behavior) {
                        if self.shared_activation_available(actor, fleet, choice)? {
                            options.push(json!({
                                "id": format!("activate:{}", fleet.id),
                                "label": format!("Direct {name} to use its ability"),
                            }));
                            break;
                        }
                    }
                }
            }
        }
        Ok(options)
    }

    fn mutual_defense_member(&self, actor: &str, fleet: &CardInstance) -> bool {
        let members = self.active_isa_members();
        members.iter().any(|seat| seat == actor) && members.contains(&fleet.controller_seat)
    }

    /// The support and opposition the conflict's live adjustments add.
    pub(crate) fn strength_adjustment_totals(
        &self,
        conflict: &ConflictState,
    ) -> EngineResult<(f64, f64)> {
        let (mut support, mut opposition) = (0.0, 0.0);
        for (effect, amount) in self.active_strength_adjustments(conflict)? {
            match effect.role {
                SupportOrOppose::Support => support += amount,
                SupportOrOppose::Oppose => opposition += amount,
            }
        }
        Ok((support, opposition))
    }

    // ts: Engine.activeStrengthAdjustments
    /// The conflict's live adjustments, each with its current amount.
    pub(crate) fn active_strength_adjustments<'c>(
        &self,
        conflict: &'c ConflictState,
    ) -> EngineResult<Vec<(&'c ConflictStateStrengthAdjustments, f64)>> {
        let mut live = Vec::new();
        for effect in conflict.strength_adjustments.iter().flatten() {
            if effect.turn.is_some_and(|turn| turn != self.state.turn)
                || !action_active(&self.state, effect.card_action_id.as_deref())
            {
                continue;
            }
            let source = self.state.instances.get(&effect.source_instance_id);
            let current = source.filter(|source| {
                self.in_play(source) && Some(source.entry_generation) == effect.source_generation
            });
            let amount = if let Some(ability) = effect.amount_from_ability {
                match current.filter(|source| !source.neutralized) {
                    Some(source) => self.reader().current_ability(
                        source,
                        self.def(source)?.as_ref(),
                        ability,
                    )?,
                    None => 0.0,
                }
            } else {
                match source {
                    Some(source)
                        if self.continuity_kind(source)? == Some(ContinuityCardPolicy::Legacy) =>
                    {
                        match current {
                            Some(source) if !self.host_text_blanked(source)? => {
                                let actor = effect.actor_seat.as_deref().unwrap_or(&source.controller_seat);
                                self.continuity_won_on_cards(actor)?.len() as f64
                            }
                            _ => 0.0,
                        }
                    }
                    _ => effect.amount as f64,
                }
            };
            live.push((effect, amount));
        }
        Ok(live)
    }
}
