//! Which cards may act for a seat (`Engine.legalSponsors` and the source reads under it): the
//! controlled and foreign-granted character sources, Messiah and action bans, and hindsight and
//! luxury sponsors.

use super::{
    Engine,
    blanking::unstuck_placeholder,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction},
};
use crate::model::{
    AftermathBehavior, AgendaBehaviorAgendaRoundPolicy, CardInstance, CardType,
    CharacterBehaviorForeignAction, ConflictBehaviorLateConflictKind, ConflictStateStatus,
    EnhancementBehaviorForeignAction, EnhancementBehaviorRecoveryService,
    EnhancementOrContingencyOrAftermath, FactionState, FactionStateSponsorActionGrantsKind,
    ForeignCharacterAction, ForeignCharacterActionKind, MarkName, NativeCharacterActionKind,
    ResponseCardPolicy, SupportOrOppose, ZoneName,
};

/// A host aftermath flag `hostHasAftermathFlag` reads, by its TypeScript key.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum AftermathFlag {
    HostCannotAct,
    HostCannotParticipate,
    HostCannotParticipateInControllerInitiated,
    HostLedFleetsBlockedInControllerInitiated,
    HostCannotPromote,
    BlocksOtherPlayersAftermaths,
    HostCannotAttack,
    HostLedFleetsCannotAttack,
}

impl AftermathFlag {
    fn read(self, aftermath: &AftermathBehavior) -> bool {
        match self {
            Self::HostCannotAct => aftermath.host_cannot_act.unwrap_or(false),
            Self::HostCannotAttack => aftermath.host_cannot_attack.unwrap_or(false),
            Self::HostLedFleetsCannotAttack => {
                aftermath.host_led_fleets_cannot_attack.unwrap_or(false)
            }
            Self::HostCannotPromote => aftermath.host_cannot_promote.unwrap_or(false),
            Self::BlocksOtherPlayersAftermaths => {
                aftermath.blocks_other_players_aftermaths.unwrap_or(false)
            }
            Self::HostCannotParticipate => aftermath.host_cannot_participate.unwrap_or(false),
            Self::HostCannotParticipateInControllerInitiated => aftermath
                .host_cannot_participate_in_controller_initiated
                .unwrap_or(false),
            Self::HostLedFleetsBlockedInControllerInitiated => aftermath
                .host_led_fleets_blocked_in_controller_initiated
                .unwrap_or(false),
        }
    }
}

/// The result of `Engine.messiahTargetAction`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct MessiahTargetAction {
    pub(crate) kind: NativeCharacterActionKind,
    pub(crate) conflicts: Vec<String>,
}

// ts: isZathrasCharacter, isZathrasFamilyCard (zathras-family.ts)
fn canonical_name(name: &str) -> String {
    name.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .replace(['\u{2018}', '\u{2019}'], "'")
        .to_lowercase()
}

const ZATHRAS_NAMES: [&str; 9] = [
    "zathras",
    "z'athras",
    "za'thras",
    "zat'hras",
    "zath'ras",
    "zathr'as",
    "zathra's",
    "zathras'",
    "zathras who was",
];

/// ts: isZathrasCharacter (zathras-family.ts)
pub(crate) fn is_zathras_character(primary_type: CardType, name: &str) -> bool {
    primary_type == CardType::Character && ZATHRAS_NAMES.contains(&canonical_name(name).as_str())
}

/// ts: isZathrasFamilyCard (zathras-family.ts)
pub(crate) fn is_zathras_family_card(primary_type: CardType, name: &str) -> bool {
    is_zathras_character(primary_type, name)
        || (primary_type == CardType::Group && canonical_name(name) == "the family zathras")
}

/// ts: privateZone (zone-custody.ts)
fn private_zone(card: &CardInstance) -> bool {
    matches!(
        card.zone,
        ZoneName::Hand | ZoneName::Deck | ZoneName::Submitted | ZoneName::Crusade
    )
}

impl Engine {
    // ts: Engine.zoneSeat
    /// ts: zoneCustodian (zone-custody.ts): custody never changes ownership or in-play control.
    pub(crate) fn zone_seat<'a>(&'a self, card: &'a CardInstance) -> &'a str {
        let receipt = self
            .state
            .private_zone_custody
            .as_ref()
            .and_then(|custody| custody.get(&card.id));
        match receipt {
            Some(receipt) if private_zone(card) && receipt.generation == card.entry_generation => {
                &receipt.seat_id
            }
            _ => &card.owner_seat,
        }
    }

    // ts: Engine.hand
    /// ts: instancesOf (stats.ts) for the hand zone, in instance order. The planning guards
    /// (`planningReadyBoundary`, `replacementPlanningActor`) are set only by untranslated planners.
    pub(crate) fn hand(&self, seat_id: &str) -> EngineResult<Vec<&CardInstance>> {
        if self.context.sandbox.as_ref().is_some_and(|sandbox| sandbox.viewer != seat_id) {
            return Ok(Vec::new());
        }
        if self.foreign_draal_hand_blocked(seat_id)? {
            return Ok(Vec::new());
        }
        if self.context.planning_ready_boundary {
            return Err(EngineError::Rejected("Conditional Ready cannot inspect incoming or opposing hands.".to_owned()));
        }
        if self.state.private_zone_custody.is_some() {
            return Ok(self
                .state
                .instances
                .values()
                .filter(|card| card.zone == ZoneName::Hand && self.zone_seat(card) == seat_id)
                .collect());
        }
        Ok(self
            .state
            .instances
            .values()
            .filter(|card| card.owner_seat == seat_id && card.zone == ZoneName::Hand)
            .collect())
    }

    // ts: Engine.foreignDraalHandBlocked
    fn foreign_draal_hand_blocked(&self, actor: &str) -> EngineResult<bool> {
        let Some(selected) = self.context.native_character_selection.as_ref() else {
            return Ok(false);
        };
        Ok(self.foreign_character_frames().iter().any(|frame| {
            frame.kind == ForeignCharacterActionKind::Draal
                && frame.action_faction == actor
                && frame.director != actor
                && frame.target_id == selected.id
                && frame.target_generation == selected.generation
        }))
    }

    // ts: Engine.foreignCharacterFrames
    /// The foreign action frame chain from the innermost frame, stopping at a repeated ID.
    pub(crate) fn foreign_character_frames(&self) -> Vec<&ForeignCharacterAction> {
        let mut result: Vec<&ForeignCharacterAction> = Vec::new();
        let mut frame = self.state.foreign_character_action.as_ref();
        while let Some(current) = frame {
            if result.iter().any(|seen| seen.id == current.id) {
                break;
            }
            result.push(current);
            frame = current.parent.as_deref();
        }
        result
    }

    // ts: Engine.draalTarget
    pub(crate) fn draal_target(&self, card: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(card)?;
        Ok(is_zathras_family_card(
            definition.primary_type,
            &definition.name,
        ))
    }

    // ts: Engine.foreignCharacterGrantValid
    pub(crate) fn foreign_character_grant_valid(
        &self,
        frame: &ForeignCharacterAction,
    ) -> EngineResult<bool> {
        let state = &self.state;
        let target = state.instances.get(&frame.target_id);
        let source = state.instances.get(&frame.source_id);
        let Some(target) = target.filter(|target| {
            target.entry_generation == frame.target_generation
                && self.in_play(target)
                && !unstuck_placeholder(Some(target))
                && frame.turn == state.turn
        }) else {
            return Ok(false);
        };
        let performed = frame
            .committed_action_id
            .as_deref()
            .filter(|id| !id.is_empty())
            .is_some_and(|id| {
                state.source_actions.iter().flatten().any(|action| {
                    action.id == id && !action.canceled && !action.stopped.unwrap_or(false)
                })
            });
        if performed {
            return Ok(true);
        }
        let Some(source) = source.filter(|source| {
            target.controller_seat == frame.controller
                && source.entry_generation == frame.source_generation
        }) else {
            return Ok(false);
        };
        if frame.kind == ForeignCharacterActionKind::Puppeteer {
            let play = state.event_plays.iter().find(|play| {
                match frame.event_play_id.as_deref().filter(|id| !id.is_empty()) {
                    Some(id) => play.id == id,
                    None => {
                        play.source_instance_id.as_deref() == Some(source.id.as_str())
                            && Some(play.sequence) == frame.event_sequence
                    }
                }
            });
            return Ok(match play {
                Some(play) => !play.reversed,
                None => self.context.recording_event_effects,
            });
        }
        if !self.in_play(source)
            || self.host_text_blanked(source)?
            || !self.effect_source_applies(source, target, Some(&frame.director), &[])?
        {
            return Ok(false);
        }
        if frame.kind == ForeignCharacterActionKind::Draal {
            let draal = self.behavior(source)?.is_some_and(|behavior| {
                behavior.character.as_ref().is_some_and(|character| {
                    character.foreign_action == Some(CharacterBehaviorForeignAction::Draal)
                })
            });
            if !draal || !self.draal_target(target)? || self.effect_untargetable(target)? {
                return Ok(false);
            }
            if source.controller_seat == frame.director {
                return Ok(true);
            }
            for parent in self.foreign_character_frames() {
                if parent.id != frame.id
                    && parent.target_id == source.id
                    && parent.target_generation == source.entry_generation
                    && parent.action_faction == frame.director
                    && self.foreign_character_grant_valid(parent)?
                {
                    return Ok(true);
                }
            }
            return Ok(false);
        }
        let granted = self.behavior(source)?.and_then(|behavior| {
            behavior
                .enhancement
                .as_ref()
                .and_then(|enhancement| enhancement.foreign_action)
        });
        let kind_matches = matches!(
            (granted, frame.kind),
            (
                Some(EnhancementBehaviorForeignAction::Racial),
                ForeignCharacterActionKind::Racial
            ) | (
                Some(EnhancementBehaviorForeignAction::Sworn),
                ForeignCharacterActionKind::Sworn
            )
        );
        if source.attached_to.as_deref() != Some(target.id.as_str()) || !kind_matches {
            return Ok(false);
        }
        if frame.kind == ForeignCharacterActionKind::Racial {
            return Ok(faction(state, &frame.director)?.race
                == faction(state, &target.controller_seat)?.race);
        }
        Ok(
            self.faction_mark_total(faction(state, &frame.director)?, MarkName::Shadow)?
                > self.faction_mark_total(
                    faction(state, &target.controller_seat)?,
                    MarkName::Shadow,
                )?,
        )
    }

    // ts: Engine.characterActionSources
    /// Source admission only: controlled cards, then foreign-granted targets.
    pub(crate) fn character_action_sources(
        &self,
        actor: &str,
        zone: Option<ZoneName>,
    ) -> EngineResult<Vec<&CardInstance>> {
        let mut result: Vec<&CardInstance> = controlled(&self.state.instances, actor)
            .filter(|card| zone.is_none_or(|zone| card.zone == zone))
            .collect();
        for frame in self.foreign_character_frames() {
            let Some(target) = self.state.instances.get(&frame.target_id) else {
                continue;
            };
            if frame.action_faction == actor
                && zone.is_none_or(|zone| target.zone == zone)
                && self.foreign_character_grant_valid(frame)?
                && !result.iter().any(|card| card.id == target.id)
            {
                result.push(target);
            }
        }
        if let Some(selected) = self.context.native_character_selection.as_ref() {
            result.retain(|card| {
                card.id == selected.id && card.entry_generation == selected.generation
            });
        }
        Ok(result)
    }

    // ts: Engine.characterActionRotated
    pub(crate) fn character_action_rotated(&self, card: &CardInstance) -> EngineResult<bool> {
        if !card.rotated {
            return Ok(false);
        }
        for frame in self.foreign_character_frames() {
            if frame.target_id == card.id
                && frame.target_generation == card.entry_generation
                && frame.rotation_prepaid
                && !frame.rotation_consumed.unwrap_or(false)
                && frame.rotation_sequence == card.rotation_sequence
                && self.foreign_character_grant_valid(frame)?
            {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.nativeActionKind
    pub(crate) fn native_action_kind(&self, key: &str) -> NativeCharacterActionKind {
        match key {
            "support" | "oppose" => NativeCharacterActionKind::Participate,
            "sponsor" => NativeCharacterActionKind::Sponsor,
            "promote" => NativeCharacterActionKind::Promote,
            "build" => NativeCharacterActionKind::Build,
            "lead" => NativeCharacterActionKind::Lead,
            "attack" => NativeCharacterActionKind::Attack,
            "heal" => NativeCharacterActionKind::Heal,
            _ => NativeCharacterActionKind::Effect,
        }
    }

    // ts: Engine.messiahSourcesFor
    /// Each live Messiah enhancement that applies to a supporting character, with its host.
    pub(crate) fn messiah_sources_for<'a>(
        &'a self,
        card: &'a CardInstance,
    ) -> EngineResult<Vec<(&'a CardInstance, &'a CardInstance)>> {
        if card.zone != ZoneName::Support {
            return Ok(Vec::new());
        }
        let character = match card.converted_card_type {
            Some(_) => false,
            None => self.def(card)?.primary_type == CardType::Character,
        };
        if !character {
            return Ok(Vec::new());
        }
        let mut result = Vec::new();
        for source in self.state.instances.values() {
            if !self.in_play(source) || source.face_down {
                continue;
            }
            let messiah = self.behavior(source)?.is_some_and(|behavior| {
                behavior.enhancement.as_ref().is_some_and(|enhancement| {
                    enhancement.foreign_action == Some(EnhancementBehaviorForeignAction::Messiah)
                })
            });
            if !messiah || self.host_text_blanked(source)? {
                continue;
            }
            let Some(target) = self
                .state
                .instances
                .get(source.attached_to.as_deref().unwrap_or(""))
            else {
                continue;
            };
            if self.in_play(target)
                && !unstuck_placeholder(Some(target))
                && target.controller_seat == card.controller_seat
                && self.effect_source_applies(source, card, Some(&card.controller_seat), &[])?
            {
                result.push((source, target));
            }
        }
        Ok(result)
    }

    // ts: Engine.messiahTargetAction
    /// The latest live non-rotation action of the target this turn, with its conflicts.
    pub(crate) fn messiah_target_action(
        &self,
        target: &CardInstance,
    ) -> Option<MessiahTargetAction> {
        let state = &self.state;
        let action = state.source_actions.iter().flatten().rev().find(|action| {
            action.source_id == target.id
                && action.generation == target.entry_generation
                && action.turn == state.turn
                && !action.canceled
                && !action.stopped.unwrap_or(false)
                && action.key != "rotation"
                && action.key != "activate-cost"
        })?;
        let occurrence = state
            .native_character_actions
            .iter()
            .flatten()
            .find(|entry| entry.action_id.as_deref() == Some(action.id.as_str()));
        let kind =
            occurrence.map_or_else(|| self.native_action_kind(&action.key), |entry| entry.kind);
        let mut conflicts: Vec<String> = Vec::new();
        let mut add = |id: &str| {
            if !conflicts.iter().any(|seen| seen == id) {
                conflicts.push(id.to_owned());
            }
        };
        if let Some(id) = occurrence
            .and_then(|entry| entry.conflict_id.as_deref())
            .filter(|id| !id.is_empty())
        {
            add(id);
        }
        for conflict in &state.conflicts {
            if conflict.status != ConflictStateStatus::Canceled
                && conflict.commitments.iter().any(|entry| {
                    entry.instance_id == target.id
                        && entry
                            .entry_generation
                            .is_none_or(|generation| generation == target.entry_generation)
                        && entry
                            .card_action_id
                            .as_deref()
                            .filter(|id| !id.is_empty())
                            .is_none_or(|id| id == action.id)
                })
            {
                add(&conflict.id);
            }
        }
        if kind == NativeCharacterActionKind::Attack {
            for attack in state.attack_history.iter().flatten() {
                if attack.turn == state.turn
                    && attack.attacker_id == target.id
                    && attack.attacker_generation == target.entry_generation
                    && let Some(conflict_id) = attack.conflict_id.as_deref()
                    && state
                        .conflicts
                        .iter()
                        .any(|conflict| conflict.id == conflict_id)
                {
                    add(conflict_id);
                }
            }
        }
        if kind == NativeCharacterActionKind::Lead
            && let Some(fleet) = action
                .leading_fleet_id
                .as_deref()
                .filter(|id| !id.is_empty())
        {
            for conflict in &state.conflicts {
                if conflict.status != ConflictStateStatus::Canceled
                    && conflict
                        .commitments
                        .iter()
                        .any(|entry| entry.instance_id == fleet)
                {
                    add(&conflict.id);
                }
            }
        }
        Some(MessiahTargetAction { kind, conflicts })
    }

    // ts: Engine.messiahActionAllowed
    pub(crate) fn messiah_action_allowed(
        &self,
        card: &CardInstance,
        kind: NativeCharacterActionKind,
        conflict_id: Option<&str>,
    ) -> EngineResult<bool> {
        for (_, target) in self.messiah_sources_for(card)? {
            let Some(action) = self.messiah_target_action(target) else {
                return Ok(false);
            };
            let conflict_ok = conflict_id.filter(|id| !id.is_empty()).is_none_or(|id| {
                kind != NativeCharacterActionKind::Participate
                    || action.conflicts.iter().any(|seen| seen == id)
            });
            if action.kind != kind || !conflict_ok {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.hostHasAftermathFlag
    /// An active, unneutralized aftermath attached to the card carries the flag; `hostCannotAct`
    /// also needs the aftermath's text.
    pub(crate) fn host_has_aftermath_flag(
        &self,
        card: &CardInstance,
        flag: AftermathFlag,
    ) -> EngineResult<bool> {
        // ts: attachedCards (stats.ts): strict `attachedTo === card.id`, in instance order.
        for attached in self.state.instances.values() {
            if attached.attached_to.as_deref() != Some(card.id.as_str()) {
                continue;
            }
            if attached.neutralized
                || !matches!(attached.zone, ZoneName::Support | ZoneName::InnerCircle)
            {
                continue;
            }
            let flagged = self.behavior(attached)?.is_some_and(|behavior| {
                behavior
                    .aftermath
                    .as_ref()
                    .is_some_and(|aftermath| flag.read(aftermath))
            });
            let blankable = matches!(
                flag,
                AftermathFlag::HostCannotAct | AftermathFlag::BlocksOtherPlayersAftermaths
            );
            if flagged && (!blankable || !self.host_text_blanked(attached)?) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.actionBanned
    pub(crate) fn action_banned(&self, card: &CardInstance, key: &str) -> EngineResult<bool> {
        let state = &self.state;
        if unstuck_placeholder(Some(card)) {
            return Ok(true);
        }
        // A safe-integer turn converts to f64 exactly.
        let turn = state.turn as f64;
        if key != "oppose"
            && card
                .reaction_oppose_only
                .iter()
                .flatten()
                .any(|grant| grant.turn.0 == turn)
        {
            return Ok(true);
        }
        if state.immediate_action_burst.as_ref().is_some_and(|burst| {
            burst
                .blocked
                .iter()
                .any(|entry| entry.id == card.id && entry.generation == card.entry_generation)
        }) {
            return Ok(true);
        }
        if self.host_has_aftermath_flag(card, AftermathFlag::HostCannotAct)? {
            return Ok(true);
        }
        Ok(state.action_bans.iter().flatten().any(|ban| {
            ban.source_id == card.id
                && ban.generation == card.entry_generation
                && ban.turn == state.turn
                && ban.key == key
        }))
    }

    // ts: Engine.luxurySources
    pub(crate) fn luxury_sources(&self, card: &CardInstance) -> EngineResult<Vec<&CardInstance>> {
        let mut result = Vec::new();
        for source in self.state.instances.values() {
            if source.attached_to.as_deref() == Some(card.id.as_str())
                && self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|behavior| {
                    behavior.enhancement.as_ref().is_some_and(|enhancement| {
                        enhancement.recovery_service
                            == Some(EnhancementBehaviorRecoveryService::Luxuries)
                    })
                })
            {
                result.push(source);
            }
        }
        Ok(result)
    }

    // ts: Engine.cultHost
    /// The Cult of Personality host of this turn's quoted sponsorship, while every part is live.
    pub(crate) fn cult_host(&self, card_id: Option<&str>) -> EngineResult<Option<&CardInstance>> {
        let Some(f) = self.state.cult_sponsorship.as_ref() else {
            return Ok(None);
        };
        let instances = &self.state.instances;
        let (Some(source), Some(host), Some(card)) =
            (instances.get(&f.source_id), instances.get(&f.host_id), instances.get(&f.card_id))
        else {
            return Ok(None);
        };
        if f.turn.0 != self.state.turn as f64
            || card_id.is_some_and(|id| id != f.card_id)
            || source.entry_generation as f64 != f.source_generation.0
            || !self.recovery_ready(&source.controller_seat, source, "sponsor")?
            || !self.behavior(source)?.is_some_and(|b| {
                b.aftermath.as_ref().is_some_and(|a| {
                    a.recovery_service == Some(crate::model::AftermathBehaviorRecoveryService::Cult)
                })
            })
            || source.attached_to.as_deref() != Some(host.id.as_str())
            || host.entry_generation as f64 != f.host_generation.0
            || host.neutralized
            || host.neutralized_at_turn == Some(self.state.turn)
            || !self.in_play(host)
            || host.controller_seat != source.controller_seat
            || (host.zone != ZoneName::InnerCircle && !self.luxury_acting(host)?)
            || card.zone != ZoneName::Hand
            || card.entry_generation as f64 != f.card_generation.0
            || card.secret_key != f.hand_key
            || self.zone_seat(card) != source.controller_seat
        {
            return Ok(None);
        }
        Ok(Some(host))
    }

    // ts: Engine.luxuryActing
    pub(crate) fn luxury_acting(&self, card: &CardInstance) -> EngineResult<bool> {
        if card.zone != ZoneName::Support || card.neutralized {
            return Ok(false);
        }
        Ok(self.luxury_sources(card)?.iter().any(|source| {
            source
                .recovery_data
                .as_ref()
                .is_some_and(|data| data.goal.as_deref() == Some("acting"))
        }))
    }

    // ts: Engine.luxuryHealing
    pub(super) fn luxury_healing(&self, card: &CardInstance) -> EngineResult<bool> {
        Ok(card.zone == ZoneName::Support && card.neutralized
            && self.luxury_sources(card)?.iter().any(|source| {
                source.recovery_data.as_ref().and_then(|data| data.goal.as_deref()) == Some("healing")
            }))
    }

    // ts: Engine.supportingSponsorsActive
    pub(crate) fn supporting_sponsors_active(&self, seat_id: &str) -> EngineResult<bool> {
        Ok(faction(&self.state, seat_id)?
            .sponsor_action_grants
            .iter()
            .flatten()
            .any(|grant| {
                !grant.consumed.unwrap_or(false)
                    && grant.kind == FactionStateSponsorActionGrantsKind::SupportingSponsors
                    && grant.turn == self.state.turn
            }))
    }

    // ts: Engine.hindsightSponsor
    pub(crate) fn hindsight_sponsor(
        &self,
        card: &CardInstance,
        action: Option<&str>,
    ) -> EngineResult<bool> {
        let ready = |engine: &Self| -> EngineResult<bool> {
            Ok(!card.rotated
                && !card.neutralized
                && card.neutralized_at_turn != Some(engine.state.turn)
                && match action {
                    None => true,
                    Some(action) => !engine.action_banned(card, action)?,
                })
        };
        if self.luxury_acting(card)? {
            return ready(self);
        }
        if action != Some("sponsor") && action != Some("promote") {
            return Ok(false);
        }
        if !self.supporting_sponsors_active(&card.controller_seat)?
            || card.zone != ZoneName::Support
            || self.def(card)?.primary_type != CardType::Character
            || self.host_text_blanked(card)?
        {
            return Ok(false);
        }
        ready(self)
    }

    // ts: Engine.responseKind
    pub(crate) fn response_kind(
        &self,
        card: Option<&CardInstance>,
    ) -> EngineResult<Option<ResponseCardPolicy>> {
        let Some(card) = card else {
            return Ok(None);
        };
        let Some(behavior) = self.behavior(card)? else {
            return Ok(None);
        };
        Ok(behavior
            .character
            .as_ref()
            .and_then(|b| b.response_policy)
            .or_else(|| behavior.fleet.as_ref().and_then(|b| b.response_policy))
            .or_else(|| {
                behavior
                    .enhancement
                    .as_ref()
                    .and_then(|b| b.response_policy)
            })
            .or_else(|| behavior.agenda.as_ref().and_then(|b| b.response_policy))
            .or_else(|| behavior.aftermath.as_ref().and_then(|b| b.response_policy))
            .or_else(|| behavior.event.as_ref().and_then(|b| b.response_policy))
            .or_else(|| {
                behavior
                    .contingency
                    .as_ref()
                    .and_then(|b| b.response_policy)
            }))
    }

    // ts: Engine.legalSponsors
    /// The seat's sources that may take `action` (any action when `None`), in source order.
    pub(crate) fn legal_sponsors(
        &self,
        seat: &FactionState,
        action: Option<&str>,
    ) -> EngineResult<Vec<&CardInstance>> {
        if self.state.cult_sponsorship.is_some() && action == Some("sponsor") {
            return Ok(self.cult_host(None)?.into_iter().collect());
        }
        let sponsor_or_promote = matches!(action, Some("sponsor" | "promote"));
        let mut result = Vec::new();
        for card in self.character_action_sources(&seat.seat_id, None)? {
            if let Some(action) = action
                && !self.messiah_action_allowed(card, self.native_action_kind(action), None)?
            {
                continue;
            }
            if self.response_kind(Some(card))? == Some(ResponseCardPolicy::GreyCouncil)
                && !(action == Some("promote") && !self.host_text_blanked(card)?)
            {
                continue;
            }
            let zone_ok = card.zone == ZoneName::InnerCircle
                || (sponsor_or_promote
                    && card.zone == ZoneName::Support
                    && !self.host_text_blanked(card)?
                    && self.behavior(card)?.is_some_and(|behavior| {
                        behavior
                            .group
                            .as_ref()
                            .and_then(|group| group.sponsor_as_inner_circle)
                            .unwrap_or(false)
                    }))
                || self.hindsight_sponsor(card, action)?;
            if !zone_ok {
                continue;
            }
            if let Some(action) = action
                && self.action_banned(card, action)?
            {
                continue;
            }
            if self.character_action_rotated(card)?
                && !(sponsor_or_promote
                    && !self
                        .agenda_round_sources(
                            AgendaBehaviorAgendaRoundPolicy::Mobilization,
                            Some(&seat.seat_id),
                        )?
                        .is_empty())
            {
                continue;
            }
            if (!card.neutralized && card.neutralized_at_turn != Some(self.state.turn))
                || self.leaders_world_theo_allowed(card)?
            {
                result.push(card);
            }
        }
        Ok(result)
    }

    // ts: Engine.sprachSponsors
    pub(crate) fn sprach_sponsors(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut result = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if card.zone == ZoneName::InnerCircle
                && self.def(card)?.primary_type == CardType::Character
            {
                result.push(card);
            }
        }
        Ok(result)
    }

    // ts: Engine.messiahRotationAllowed
    pub(crate) fn messiah_rotation_allowed(&self, card: &CardInstance) -> EngineResult<bool> {
        let state = &self.state;
        for (_, target) in self.messiah_sources_for(card)? {
            let rotated = state
                .native_character_rotations
                .iter()
                .flatten()
                .any(|rotation| {
                    rotation.id == target.id
                        && rotation.generation == target.entry_generation
                        && rotation.turn == state.turn
                });
            // Older snapshots keep ordinary action rotation receipts but no rotation history.
            let legacy = state.native_character_rotations.is_none()
                && state.source_actions.iter().flatten().any(|action| {
                    action.source_id == target.id
                        && action.generation == target.entry_generation
                        && action.turn == state.turn
                        && action.rotation_sequence.is_some()
                });
            if !rotated && !legacy {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.canRotateCard, for a cost rotation by the card's controller without a conflict
    pub(crate) fn can_rotate_card_for_cost(&self, card: &CardInstance) -> EngineResult<bool> {
        self.can_rotate_card(card, &card.controller_seat, RotationPurpose::Cost)
    }

    // ts: Engine.canRotateCard, for a repair without a conflict
    pub(crate) fn can_rotate_card_to_repair(
        &self,
        card: &CardInstance,
        actor: &str,
    ) -> EngineResult<bool> {
        self.can_rotate_card(card, actor, RotationPurpose::Repair)
    }

    // ts: Engine.canRotateCard, for an effect rotation by the card's controller without a conflict
    pub(crate) fn can_rotate_card_for_effect(&self, card: &CardInstance) -> EngineResult<bool> {
        self.can_rotate_card(card, &card.controller_seat, RotationPurpose::Effect)
    }

    pub(super) fn can_rotate_card(&self, card: &CardInstance, actor: &str, purpose: RotationPurpose) -> EngineResult<bool> {
        if !self.messiah_rotation_allowed(card)? {
            return Ok(false);
        }
        // A performing card is checked for its action's kind; a cost has none of its own.
        let performer = self
            .context
            .native_character_actor
            .as_ref()
            .filter(|native| native.id == card.id)
            .map(|native| native.kind);
        if let Some(kind) = performer
            && !self.messiah_action_allowed(card, kind, None)?
        {
            return Ok(false);
        }
        if self
            .state
            .abandoned_sources
            .as_ref()
            .is_some_and(|sources| !sources.is_empty())
        {
            return Err(EngineError::Unsupported("withEffectRecipient"));
        }
        self.rotation_allowed(card, actor, purpose)
    }

    // ts: Engine.lateConflictTyrant, as Engine.rotationAllowedForRecipient reads it
    /// Whether a converted Tyranny keeps the actor, an ISA member, from rotating its controller's fleet.
    pub(crate) fn tyrant_forbids_rotation(&self, card: &CardInstance, actor: &str) -> EngineResult<bool> {
        if card.controller_seat == actor || self.def(card)?.primary_type != CardType::Fleet {
            return Ok(false);
        }
        for source in self.state.instances.values() {
            if self.in_play(source)
                && source.converted_card_type == Some(EnhancementOrContingencyOrAftermath::Aftermath)
                && !source.face_down
                && !self.host_text_blanked(source)?
                && self.definition_behavior(self.def(source)?.as_ref())?.is_some_and(|behavior| {
                    behavior.conflict.as_ref().and_then(|conflict| conflict.late_conflict_kind)
                        == Some(ConflictBehaviorLateConflictKind::Tyranny)
                })
            {
                // Only the first one counts.
                return Ok(card.controller_seat == source.controller_seat
                    && self.active_isa_members().iter().any(|seat| seat == actor));
            }
        }
        Ok(false)
    }

    // ts: Engine.markedFleetDuty
    pub(crate) fn marked_fleet_duty(&self, card: &CardInstance) -> EngineResult<bool> {
        let priority = self.behavior(card)?.is_some_and(|behavior| {
            behavior.fleet.as_ref().is_some_and(|fleet| fleet.marked_support_priority == Some(true))
        });
        if !priority || self.host_text_blanked(card)? {
            return Ok(false);
        }
        for conflict in &self.state.conflicts {
            if self.marked_fleet_support(card, conflict)?
                && self.can_participate(card, conflict, SupportOrOppose::Support, &card.controller_seat)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.rotationAllowedForRecipient, purpose "cost", "repair" or "effect", no conflict
    pub(crate) fn rotation_allowed(
        &self,
        card: &CardInstance,
        actor: &str,
        purpose: RotationPurpose,
    ) -> EngineResult<bool> {
        if unstuck_placeholder(Some(card)) {
            return Ok(false);
        }
        if self.tyrant_forbids_rotation(card, actor)? {
            return Ok(false);
        }
        if self
            .state
            .immediate_action_burst
            .as_ref()
            .is_some_and(|burst| {
                burst
                    .blocked
                    .iter()
                    .any(|entry| entry.id == card.id && entry.generation == card.entry_generation)
            })
        {
            return Ok(false);
        }
        let fleet = self
            .behavior(card)?
            .and_then(|behavior| behavior.fleet.clone());
        let only = fleet
            .as_ref()
            .and_then(|fleet| fleet.rotation_only_attack_repair_or_marked_support)
            .unwrap_or(false);
        let priority = fleet
            .as_ref()
            .and_then(|fleet| fleet.marked_support_priority)
            .unwrap_or(false);
        // A repair is one of the rotations an attack-or-repair fleet may make.
        if purpose != RotationPurpose::Effect && (only || priority) && !self.host_text_blanked(card)? {
            if only && purpose != RotationPurpose::Repair {
                return Ok(false);
            }
            if priority && self.marked_fleet_duty(card)? {
                return Ok(false);
            }
        }
        if self.host_has_aftermath_flag(card, AftermathFlag::HostCannotAct)? {
            return Ok(false);
        }
        if self.def(card)?.primary_type != CardType::Location || card.controller_seat != actor {
            return Ok(true);
        }
        let unrest = faction(&self.state, actor)?.unrest;
        for source in self.state.instances.values() {
            let threshold = self.behavior(source)?.and_then(|behavior| {
                behavior
                    .enhancement
                    .as_ref()
                    .and_then(|enhancement| enhancement.forbid_own_location_rotation_at_unrest)
            });
            if let Some(threshold) = threshold
                && self.in_play(source)
                && !self.host_text_blanked(source)?
                && (unrest as f64) >= f64::from(threshold)
            {
                return Ok(false);
            }
        }
        Ok(true)
    }
}

/// The `purpose` of `canRotateCard` outside a conflict and an attack.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum RotationPurpose {
    Cost,
    Repair,
    Effect,
}
