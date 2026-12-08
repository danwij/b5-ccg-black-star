//! The Leaders and Worlds action menu: `leadersWorldOptions` and `leadersWorldAction` (The Hive,
//! Brother Theo, Let the Galaxy Burn, Ambassador Kosh) and Roam the Stars
//! (`leadersWorldPromptRoam`, `leadersWorldFinishRoam`).

use super::{
    Engine,
    action_options::Collected,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal},
    participation::ABILITIES,
    sponsor_costs::js_name,
    sponsor_sources::RotationPurpose,
};
use crate::model::{
    AbilityName, CardInstance, CardInstanceSponsorActionMode, CardType,
    CharacterBehaviorLeadersWorldCharacter, ConflictStateStatus, EnhancementOrContingencyOrAftermath,
    MarkName, NativeCharacterActionKind, OperationKind, PendingChoice, PhaseName, PublicCardAbilities, ZoneName,
};
use serde_json::{Map, Value, json};

fn rejected(message: &str) -> EngineError {
    EngineError::Rejected(message.to_owned())
}

impl Engine {
    // ts: Engine.leadersWorldVorlonLeader
    fn leaders_world_vorlon_leader(&self) -> EngineResult<Option<String>> {
        let mut totals = Vec::new();
        for seat in active_factions(&self.state) {
            totals.push((seat.seat_id.clone(), self.faction_mark_total(seat, MarkName::Vorlon)?));
        }
        let maximum = totals.iter().fold(0.0, |high: f64, (_, total)| high.max(*total));
        let leaders: Vec<_> = totals.into_iter().filter(|(_, total)| *total == maximum).collect();
        Ok(match leaders.as_slice() {
            [(seat, _)] => Some(seat.clone()),
            _ => None,
        })
    }

    /// `speciesAmbassador(card, "Gaim")`.
    fn gaim_ambassador(&self, card: &CardInstance) -> EngineResult<bool> {
        Ok(self.effective_bold_traits(card)?.iter().any(|name| {
            name.to_lowercase().split('.').any(|part| {
                let part = part.trim();
                part == "species ambassador" || part == "gaim ambassador"
            })
        }))
    }

    // ts: Engine.leadersWorldHivePairs
    pub(super) fn leaders_world_hive_pairs(&self) -> EngineResult<Vec<(String, String)>> {
        let mut characters = Vec::new();
        for card in self.state.instances.values() {
            if self.in_play(card)
                && !card.face_down
                && !card.neutralized
                && self.def(card)?.primary_type == CardType::Character
                && self.is_species_member(card, "Gaim")?
                && !self.effect_untargetable(card)?
            {
                characters.push(card);
            }
        }
        let mut pairs = Vec::new();
        for source in &characters {
            let ambassador = faction(&self.state, &source.controller_seat)?.ambassador_instance_id.as_deref()
                == Some(source.id.as_str());
            let source_key = self.def(source)?.identity_key.clone();
            for host in &characters {
                if host.id == source.id || host.controller_seat != source.controller_seat || ambassador
                    || self.gaim_ambassador(source)?
                {
                    continue;
                }
                let mut doubled = false;
                for attached in self.state.instances.values() {
                    if self.in_play(attached)
                        && attached.attached_to.as_deref() == Some(host.id.as_str())
                        && attached.leaders_world_hive.as_ref().is_some_and(|hive| hive.generation == attached.entry_generation)
                        && self.def(attached)?.identity_key == source_key
                    {
                        doubled = true;
                        break;
                    }
                }
                if !doubled {
                    pairs.push((source.id.clone(), host.id.clone()));
                }
            }
        }
        Ok(pairs)
    }

    // ts: Engine.leadersWorldBurnSponsorLegal
    /// The sponsorship is quoted on a copy of the engine in the Let the Galaxy Burn mode.
    fn leaders_world_burn_sponsor_legal(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        if !self.leaders_world_burn_location(actor, card)? {
            return Ok(false);
        }
        let mut quoted = self.clone();
        quoted.instance_mut(&card.id)?.sponsor_action_mode = Some(CardInstanceSponsorActionMode::LeadersBurn);
        let candidate = quoted.instance(&card.id)?;
        quoted.can_sponsor(faction(&quoted.state, actor)?, candidate, false, false)
    }

    // ts: Engine.leadersWorldBurnSources, for one controller
    pub(super) fn leaders_world_burn_sources(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut sources = Vec::new();
        for card in self.state.instances.values() {
            if card.zone == ZoneName::Agenda && !card.face_down && !self.host_text_blanked(card)?
                && self.behavior(card)?.is_some_and(|b| b.agenda.as_ref().is_some_and(|a| a.leaders_world_burn == Some(true)))
                && card.controller_seat == actor
            {
                sources.push(card);
            }
        }
        Ok(sources)
    }

    /// Whether the actor may rotate the source for a Leaders and Worlds cost.
    fn leaders_world_rotation_affordable(&self, actor: &str, source: &CardInstance) -> EngineResult<bool> {
        Ok(self.can_rotate_card(source, actor, RotationPurpose::Cost)?
            && self.payment_spendable(faction(&self.state, actor)?)? >= self.host_rotate_influence_cost(source)?)
    }

    // ts: Engine.leadersWorldOptions
    pub(crate) fn leaders_world_options(&self, actor: &str, collected: &mut Collected) -> EngineResult<()> {
        if self.state.phase != PhaseName::Action {
            return Ok(());
        }
        for group in controlled(&self.state.instances, actor) {
            if !self.in_play(group) || group.face_down || group.rotated || group.neutralized
                || self.host_text_blanked(group)?
                || !self.behavior(group)?.is_some_and(|b| b.group.as_ref().is_some_and(|g| g.leaders_world_hive == Some(true)))
                || self.action_banned(group, "leaders-hive")?
                || !self.leaders_world_rotation_affordable(actor, group)?
            {
                continue;
            }
            for (source_id, host_id) in self.leaders_world_hive_pairs()? {
                let source = self.instance(&source_id)?;
                let host = self.instance(&host_id)?;
                collected.options.push(json!({
                    "id": format!("leaders-hive:{}:{}:{}:{}:{}:{}", group.id, group.entry_generation,
                        source.id, source.entry_generation, host.id, host.entry_generation),
                    "label": format!("Rotate The Hive: make {} an enhancement on {}", self.def(source)?.name, self.def(host)?.name),
                }));
            }
        }
        for source in self.leaders_world_sources(CharacterBehaviorLeadersWorldCharacter::Theo)? {
            if !self.character_action_authority(actor, source)?
                || self.character_action_rotated(source)?
                || source.neutralized && !self.leaders_world_theo_allowed(source)?
                || self.action_banned(source, "leaders-theo")?
                || !self.leaders_world_rotation_affordable(actor, source)?
            {
                continue;
            }
            for target in self.state.instances.values() {
                if !self.in_play(target) || target.face_down || !target.neutralized
                    || target.neutralized_at_turn.is_none_or(|turn| turn >= self.state.turn)
                    || target.converted_card_type.is_some()
                    || self.def(target)?.primary_type != CardType::Character
                {
                    continue;
                }
                self.character_action_offer(collected, source, json!({
                    "id": format!("leaders-theo:{}:{}:{}:{}", source.id, source.entry_generation, target.id, target.entry_generation),
                    "label": format!("Rotate Brother Theo: allow {} one action later this turn", self.def(target)?.name),
                }), NativeCharacterActionKind::Effect, None)?;
            }
        }
        for card in self.hand(actor)? {
            if self.leaders_world_burn_sponsor_legal(actor, card)? {
                collected.options.push(json!({
                    "id": format!("leaders-burn-sponsor:{}:{}", card.id, card.entry_generation),
                    "label": format!("Let the Galaxy Burn: sponsor {} at printed cost into its race", self.def(card)?.name),
                }));
            }
        }
        let own_race = self.political_race(faction(&self.state, actor)?);
        for source in self.leaders_world_burn_sources(actor)? {
            if source.rotated || source.neutralized || self.action_banned(source, "leaders-burn-war")?
                || !self.leaders_world_rotation_affordable(actor, source)?
            {
                continue;
            }
            for target in active_factions(&self.state) {
                if target.seat_id == actor || self.political_race(target) == own_race
                    || self.tension_toward_seat(actor, &target.seat_id)? != 5.0
                    || self.war_enemy_seats(actor).contains(&target.seat_id.as_str())
                {
                    continue;
                }
                collected.options.push(json!({
                    "id": format!("leaders-burn-war:{}:{}:{}", source.id, source.entry_generation, target.seat_id),
                    "label": format!("Rotate Let the Galaxy Burn: declare war on {}", target.race),
                }));
            }
        }
        if self.leaders_world_vorlon_leader()?.as_deref() == Some(actor) {
            for source in self.leaders_world_sources(CharacterBehaviorLeadersWorldCharacter::Kosh)? {
                if self.character_action_rotated(source)?
                    || source.neutralized && !self.leaders_world_theo_allowed(source)?
                    || !self.can_rotate_card(source, actor, RotationPurpose::Cost)?
                    || self.action_banned(source, "leaders-kosh")?
                    || self.payment_spendable(faction(&self.state, actor)?)? < self.host_rotate_influence_cost(source)?
                {
                    continue;
                }
                for conflict in &self.state.conflicts {
                    if conflict.status != ConflictStateStatus::Initiated || conflict.r#type != "diplomacy" {
                        continue;
                    }
                    let title = self.conflict_title(conflict, actor)?;
                    let prefix = format!("leaders-kosh:{}:{}:{}", source.id, source.entry_generation, conflict.id);
                    if conflict.multi_side {
                        for side in active_factions(&self.state) {
                            self.character_action_offer(collected, source, json!({
                                "id": format!("{prefix}:support:{}", side.seat_id),
                                "label": format!("Rotate Ambassador Kosh: support {} in {title}", self.name(&side.seat_id)),
                            }), NativeCharacterActionKind::Participate, Some(&conflict.id))?;
                        }
                    } else {
                        for role in ["support", "oppose"] {
                            self.character_action_offer(collected, source, json!({
                                "id": format!("{prefix}:{role}"),
                                "label": format!("Rotate Ambassador Kosh: {role} {title}"),
                            }), NativeCharacterActionKind::Participate, Some(&conflict.id))?;
                        }
                    }
                }
            }
        }
        Ok(())
    }

    // ts: Engine.leadersWorldAction
    pub(crate) fn leaders_world_action(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let mut offers = Collected::default();
        self.leaders_world_options(actor, &mut offers)?;
        if !offers.options.iter().any(|offer| offer.get("id").and_then(Value::as_str) == Some(option)) {
            return Err(rejected("That character or enhancement action is no longer legal."));
        }
        let parts: Vec<&str> = option.split(':').collect();
        let part = |index: usize| parts.get(index).copied().unwrap_or_default();
        let (kind, source_id, first_id, second_id) = (part(0), part(1).to_owned(), part(3).to_owned(), part(5).to_owned());
        match kind {
            "leaders-burn-sponsor" => {
                self.instance_mut(&source_id)?.sponsor_action_mode = Some(CardInstanceSponsorActionMode::LeadersBurn);
                return self.begin_sponsor(actor, &source_id, None);
            }
            "leaders-burn-war" => {
                let target = faction(&self.state, &first_id)?.seat_id.clone();
                self.rotate_for_cost(&source_id, actor)?;
                self.begin_card_action(&source_id, "leaders-burn-war")?;
                self.declare_own_war(actor, &target, &source_id)?;
            }
            "leaders-theo" => {
                self.rotate_for_cost(&source_id, actor)?;
                self.begin_card_action(&source_id, "leaders-theo")?;
                let source_generation = self.instance(&source_id)?.entry_generation;
                let target = self.instance(&first_id)?;
                let prior = self.latest_card_action(&target.id, target.entry_generation).map(|action| action.id.clone());
                let theo = crate::model::CardInstanceLeadersWorldTheo {
                    generation: target.entry_generation,
                    turn: self.state.turn,
                    source_id: source_id.clone(),
                    source_generation,
                    prior_action_id: prior,
                    used: None,
                };
                self.instance_mut(&first_id)?.leaders_world_theo = Some(Box::new(theo));
            }
            "leaders-hive" => self.leaders_world_hive(actor, &source_id, &first_id, &second_id)?,
            _ => {
                let conflict_id = part(3).to_owned();
                let role = part(4).to_owned();
                let conflict = self.state.conflicts.iter().find(|c| c.id == conflict_id)
                    .ok_or(EngineError::Invariant("the Kosh conflict"))?;
                let side = if role == "support" {
                    Some(parts.get(5).map_or_else(|| conflict.initiator_seat.clone(), |seat| (*seat).to_owned()))
                } else {
                    None
                };
                self.rotate_for_cost(&source_id, actor)?;
                let action = self.begin_card_action(&source_id, "leaders-kosh")?;
                let amount = self.faction_mark_total(faction(&self.state, actor)?, MarkName::Vorlon)?;
                let mut op = Map::new();
                op.insert("op".to_owned(), json!("conflictStrength"));
                op.insert("role".to_owned(), json!(role));
                if let Some(side) = side {
                    op.insert("sideSeat".to_owned(), json!(side));
                }
                op.insert("amount".to_owned(), json!(super::helpers::safe_integer(amount, "Kosh's Vorlon marks")?));
                let op = literal(Value::Object(op))?;
                let previous = self.context.current_source_action_id.replace(action);
                let applied = self.apply_ops(actor, &source_id, &[op], &[conflict_id]);
                self.context.current_source_action_id = previous;
                applied?;
            }
        }
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    /// The Hive: the character becomes a Character enhancement on the host, keeping the printed
    /// abilities it had without its own character enhancements.
    fn leaders_world_hive(&mut self, actor: &str, source_id: &str, character_id: &str, host_id: &str) -> EngineResult<()> {
        let mut snapshot = self.clone();
        let mut dropped = Vec::new();
        for child in snapshot.state.instances.values() {
            if child.attached_to.as_deref() != Some(character_id) {
                continue;
            }
            let definition = snapshot.def(child)?;
            let enhancement = match child.converted_card_type {
                Some(converted) => converted == EnhancementOrContingencyOrAftermath::Enhancement,
                None => definition.primary_type == CardType::Enhancement,
            };
            let character_enhancement = definition.subtypes.iter().any(|subtype| subtype.to_lowercase() == "character")
                || snapshot.definition_behavior(&definition)?.is_some_and(|behavior| {
                    behavior.enhancement.as_ref().and_then(|e| e.attach_to.as_ref()).and_then(js_name).as_deref() == Some("character")
                });
            if enhancement && character_enhancement {
                dropped.push(child.id.clone());
            }
        }
        for id in dropped {
            snapshot.state.instances.remove(&id);
        }
        let mut abilities = PublicCardAbilities { diplomacy: None, intrigue: None, military: None, psi: None, leadership: None };
        {
            let character = snapshot.instance(character_id)?;
            let definition = snapshot.def(character)?;
            let reader = snapshot.reader();
            for ability in ABILITIES {
                let value = super::helpers::safe_integer(
                    reader.effective_printed_ability(character, &definition, ability)?, "a Hive printed ability")?;
                match ability {
                    AbilityName::Diplomacy => abilities.diplomacy = Some(value),
                    AbilityName::Intrigue => abilities.intrigue = Some(value),
                    AbilityName::Military => abilities.military = Some(value),
                    AbilityName::Psi => abilities.psi = Some(value),
                    AbilityName::Leadership => abilities.leadership = Some(value),
                }
            }
        }
        self.rotate_for_cost(source_id, actor)?;
        self.begin_card_action(source_id, "leaders-hive")?;
        for conflict in &mut self.state.conflicts {
            conflict.commitments.retain(|entry| entry.instance_id != character_id);
        }
        let generation = self.instance(character_id)?.entry_generation;
        for action in self.state.source_actions.iter_mut().flatten() {
            if action.source_id == character_id && action.generation == generation {
                action.stopped = Some(true);
            }
        }
        {
            let character = self.instance_mut(character_id)?;
            character.leader_of = None;
            character.additional_leader_of = None;
            character.sustain_leadership = false;
        }
        if self.instance(character_id)?.sustained_ability.is_some() {
            self.stop_sustained_ability(character_id)?;
        }
        let host_generation = self.instance(host_id)?.entry_generation;
        let mut attachments = Vec::new();
        for card in self.state.instances.values() {
            if self.in_play(card) && card.attached_to.as_deref() == Some(character_id) {
                attachments.push(crate::model::IdGeneration { id: card.id.clone(), generation: card.entry_generation });
            }
        }
        let character = self.instance_mut(character_id)?;
        character.converted_card_type = Some(EnhancementOrContingencyOrAftermath::Enhancement);
        character.converted_subtypes = Some(vec!["Character".to_owned()]);
        character.attached_to = Some(host_id.to_owned());
        character.leaders_world_hive = Some(Box::new(crate::model::CardInstanceLeadersWorldHive {
            generation, host_generation, abilities,
        }));
        character.leaders_world_hive_attachments = Some(Box::new(crate::model::CardInstanceLeadersWorldHiveAttachments {
            generation, attachments,
        }));
        let (name, host) = (self.def(self.instance(character_id)?)?.name.clone(), self.def(self.instance(host_id)?)?.name.clone());
        self.log("public", &format!("{name} becomes an enhancement on {host}."), None)
    }

    // ts: Engine.leadersWorldRoamEligible
    fn leaders_world_roam_eligible(&self, conflict_id: &str, actor: &str) -> EngineResult<bool> {
        let conflict = self.conflict(conflict_id)?;
        if conflict.status != ConflictStateStatus::Resolved
            || conflict.won != Some(true)
            || conflict.initiator_seat != actor
            || js_name(&conflict.origin).as_deref() != Some("card")
            || conflict.card_instance_id.as_deref().is_none_or(str::is_empty)
            || !self.conflict_participation_unrestricted(conflict)?
        {
            return Ok(false);
        }
        Ok(!self.state.operations.iter().any(|receipt| {
            receipt.conflict_id.as_deref() == Some(conflict_id)
                && receipt.aftermath_play_id.is_none()
                && !receipt.reversed
                && receipt.amount > 0
                && receipt.seat_id == actor
                && matches!(receipt.kind, OperationKind::GainInfluence | OperationKind::PowerBonus)
                && receipt.source_instance_id.as_deref().is_none_or(|source| {
                    source.is_empty() || Some(source) == conflict.card_instance_id.as_deref()
                })
        }))
    }

    // ts: Engine.leadersWorldRoamCards
    fn leaders_world_roam_cards(&self, actor: &str) -> EngineResult<Vec<String>> {
        let mut cards = Vec::new();
        for card in self.state.instances.values() {
            if card.owner_seat == actor && card.zone == ZoneName::Discard
                && matches!(self.def(card)?.primary_type, CardType::Agenda | CardType::Character | CardType::Fleet | CardType::Group)
            {
                cards.push(card.id.clone());
            }
        }
        Ok(cards)
    }

    // ts: Engine.leadersWorldPromptRoam
    pub(crate) fn leaders_world_prompt_roam(&mut self, conflict_id: &str) -> EngineResult<bool> {
        let actor = self.conflict(conflict_id)?.initiator_seat.clone();
        if !self.leaders_world_roam_eligible(conflict_id, &actor)? {
            return Ok(false);
        }
        let key = format!("roam:{conflict_id}");
        let mut source = None;
        for card in controlled(&self.state.instances, &actor) {
            if self.in_play(card) && !card.face_down && !card.neutralized && !card.rotated
                && !self.host_text_blanked(card)?
                && self.behavior(card)?.is_some_and(|b| b.location.as_ref().is_some_and(|l| l.leaders_world_roam == Some(true)))
                && card.effect_counters.as_ref().and_then(|counters| counters.get(&key)).copied() != Some(card.entry_generation)
                && self.leaders_world_rotation_affordable(&actor, card)?
            {
                source = Some(card.id.clone());
                break;
            }
        }
        let cards = self.leaders_world_roam_cards(&actor)?;
        let Some(source_id) = source.filter(|_| !cards.is_empty()) else {
            return Ok(false);
        };
        let generation = self.instance(&source_id)?.entry_generation;
        self.instance_mut(&source_id)?.effect_counters.get_or_insert_with(Default::default)
            .insert(key, generation)
            .map_err(|error| EngineError::Unrepresentable(error.to_string()))?;
        let mut options = vec![json!({"id": "decline", "label": "Decline"})];
        let mut entries = Map::new();
        for id in &cards {
            let card = self.instance(id)?;
            options.push(json!({"id": card.id, "label": self.def(card)?.name}));
            entries.insert(card.id.clone(), json!(card.entry_generation));
        }
        let resume = literal(json!({
            "flow": "leaders-roam", "conflictId": conflict_id, "sourceId": source_id, "generation": generation,
            "entries": entries,
        }))?;
        let choice = self.choice(json!({
            "questionSourceId": source_id, "chooserSeat": actor, "kind": "list", "optional": true, "visibility": "public",
            "prompt": "Rotate Roam the Stars to retrieve a card from your discard pile?",
            "publicPrompt": format!("{} may retrieve a discarded card with Roam the Stars.", self.name(&actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.leadersWorldFinishRoam
    pub(crate) fn leaders_world_finish_roam(&mut self, actor: &str, pending: &PendingChoice, id: &str) -> EngineResult<()> {
        let resume = &pending.resume;
        let source_id = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let conflict_id = resume.get("conflictId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let changed = || rejected("That Roam the Stars opportunity changed.");
        let source = self.state.instances.get(&source_id).ok_or_else(changed)?;
        if Some(source.entry_generation) != resume.get("generation").and_then(Value::as_i64)
            || !self.in_play(source)
            || self.host_text_blanked(source)?
            || source.controller_seat != actor
            || source.rotated
            || source.neutralized
            || !self.state.conflicts.iter().any(|c| c.id == conflict_id)
            || !self.leaders_world_roam_eligible(&conflict_id, actor)?
        {
            return Err(changed());
        }
        if id == "decline" {
            return self.continue_resolved_conflict(&conflict_id);
        }
        let saved = resume.get("entries").and_then(|entries| entries.get(id)).and_then(Value::as_i64);
        let target = self.leaders_world_roam_cards(actor)?.into_iter().find(|card| card == id)
            .filter(|card| self.state.instances.get(card).is_some_and(|card| Some(card.entry_generation) == saved))
            .ok_or_else(|| rejected("Choose a current eligible discarded card."))?;
        self.rotate_for_cost(&source_id, actor)?;
        self.begin_card_action(&source_id, "leaders-roam")?;
        let op = literal(json!({"op": "retrieveDiscardToHand"}))?;
        self.apply_ops(actor, &source_id, &[op], std::slice::from_ref(&target))?;
        let card = self.instance(&target)?;
        let (generation, owner) = (card.entry_generation, card.owner_seat.clone());
        let retrieval = self.state.pending_discard_retrieval.as_mut()
            .ok_or(EngineError::Invariant("Roam the Stars: the discard retrieval"))?;
        retrieval.generation = Some(generation);
        retrieval.owner_seat = Some(owner);
        retrieval.after_roam_conflict_id = Some(conflict_id);
        self.open_discard_retrieve_responses()
    }
}
