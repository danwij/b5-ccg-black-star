//! The targets of an aftermath (gameplay spine, milestone 25): `aftermathTargets` over
//! `unprotectedAftermathTargets`. A clause that needs an untranslated helper is refused by name
//! when a card reaches it.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{action_active, active_factions, controlled, faction},
};
use crate::model::js::contains_word_ignore_ascii_case;
use crate::model::{
    AbilityName, AftermathBehavior, CardInstance, CardType, CommitmentRole, ConflictState, MarkName, ZoneName,
};

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition {
        Err(EngineError::Unsupported(path))
    } else {
        Ok(())
    }
}

fn truthy(flag: Option<bool>) -> bool {
    flag.unwrap_or(false)
}

fn text<T: serde::Serialize>(value: &T) -> EngineResult<String> {
    match serde_json::to_value(value) {
        Ok(serde_json::Value::String(text)) => Ok(text),
        _ => Err(EngineError::Unrepresentable(
            "an aftermath field is not a string".to_owned(),
        )),
    }
}

const ABILITIES: [AbilityName; 5] = [
    AbilityName::Diplomacy,
    AbilityName::Intrigue,
    AbilityName::Psi,
    AbilityName::Leadership,
    AbilityName::Military,
];

const MARKS: [MarkName; 6] = [
    MarkName::Conspiracy,
    MarkName::Destiny,
    MarkName::Doom,
    MarkName::Strife,
    MarkName::Shadow,
    MarkName::Vorlon,
];

impl Engine {
    // ts: Engine.reprisalGroups
    pub(crate) fn reprisal_groups(&self, conflict: &ConflictState) -> EngineResult<Vec<String>> {
        let entries = self.resolution_participant_entries(conflict);
        let mut groups = Vec::new();
        for group in self.state.instances.values() {
            if !self.in_play(group) || self.def(group)?.primary_type != CardType::Group {
                continue;
            }
            let generation = group.entry_generation;
            let entry_matches = |id: &str, wanted: Option<i64>| entries.iter().any(|e| {
                e.instance_id == id && e.entry_generation.is_none_or(|g| Some(g) == wanted)
            });
            let affected = conflict.generated_source.as_ref().and_then(|s| s.entry.as_ref())
                    .is_some_and(|entry| entry.id == group.id && entry.generation == generation)
                || conflict.strength_adjustments.iter().flatten().any(|a| {
                    a.source_instance_id == group.id && a.source_generation.is_none_or(|g| g == generation)
                })
                || self.state.group_service_targets.iter().flatten().any(|t| {
                    t.source_id == group.id && t.source_generation == generation && t.turn == self.state.turn
                        && (t.target_id == conflict.id || entry_matches(&t.target_id, t.target_generation))
                })
                || self.state.rabble_bonuses.iter().flatten().any(|b| {
                    b.source_id == group.id && b.turn == self.state.turn
                        && self.state.source_actions.iter().flatten().any(|a| a.id == b.action_id && a.generation == generation)
                        && entry_matches(&b.host_id, Some(b.generation))
                });
            if affected {
                groups.push(group.id.clone());
                continue;
            }
            if self.host_text_blanked(group)? {
                continue;
            }
            let mut muted = self.state.clone();
            if let Some(entry) = muted.instances.get_mut(&group.id) {
                entry.suppressed = true;
            }
            let reader = super::blanking::Reader::detached(&muted, &self.content);
            let mut changes = false;
            'entries: for entry in &entries {
                let (Some(target), Some(other)) = (self.state.instances.get(&entry.instance_id), muted.instances.get(&entry.instance_id)) else {
                    continue;
                };
                if !self.in_play(target) {
                    continue;
                }
                let definition = self.def(target)?;
                for ability in ABILITIES {
                    if self.reader().pre_damage_ability(target, &definition, ability, &[])?
                        != reader.pre_damage_ability(other, &definition, ability, &[])?
                    {
                        changes = true;
                        break 'entries;
                    }
                }
            }
            if changes {
                groups.push(group.id.clone());
            }
        }
        Ok(groups)
    }

    // ts: the reprisal kind of Engine.applyRecoveryService
    pub(crate) fn apply_reprisal(&mut self, actor: &str, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let target_id = targets.first().map_or("", String::as_str);
        let legal = match self.current_resolving()? {
            Some(conflict) if self.state.instances.contains_key(target_id) => {
                self.reprisal_groups(conflict)?.iter().any(|id| id == target_id)
            }
            _ => false,
        };
        if !legal {
            return Err(EngineError::Rejected("Choose a group which affected this conflict.".to_owned()));
        }
        let target = self.instance(target_id)?;
        let owner = target.owner_seat.clone();
        let identity = self.def(target)?.identity_key.clone();
        self.return_ranked_character(actor, target_id, source_id)?;
        let ban = crate::model::SponsorshipIdentityBans {
            seat_id: owner, identity_key: identity, turn: self.state.turn + 1, source_id: source_id.to_owned(),
        };
        self.state.sponsorship_identity_bans.get_or_insert_default().push(ban);
        Ok(())
    }

    // ts: Engine.settlementEntries
    pub(crate) fn settlement_entries(
        &self,
        actor: &str,
        kind: &str,
        conflict: &ConflictState,
        targets: &[String],
    ) -> EngineResult<Vec<&CardInstance>> {
        let target_seat = if kind == "damned" {
            conflict.initiator_seat.clone()
        } else {
            let target_refs: Vec<&str> = targets.iter().map(String::as_str).collect();
            self.target_seat(&target_refs, actor)
        };
        let mut entries = Vec::new();
        for card in self.state.instances.values() {
            if !self.in_play(card) || self.aftermath_protected(&card.controller_seat) {
                continue;
            }
            let eligible = if kind == "techno-virus" {
                self.settlement_participant(card, conflict)
                    && !self.has_techno_mage(&card.controller_seat)?
            } else {
                card.controller_seat == target_seat
                    && self.def(card)?.primary_type == CardType::Character
                    && (kind != "rivalry"
                        || card.zone == ZoneName::InnerCircle
                            && !self.state.factions.iter().any(|faction| {
                                faction.ambassador_instance_id.as_deref() == Some(card.id.as_str())
                            }))
            };
            if eligible {
                entries.push(card);
            }
        }
        Ok(entries)
    }

    // ts: Engine.settlementParticipant
    pub(super) fn settlement_participant(&self, card: &CardInstance, conflict: &ConflictState) -> bool {
        conflict.commitments.iter().any(|c| {
            c.instance_id == card.id
                && c.entry_generation
                    .is_none_or(|generation| generation == card.entry_generation)
                && action_active(&self.state, c.card_action_id.as_deref())
        })
    }

    /// The Techno-mage test of the `techno-virus` branch of `settlementEntries`.
    fn has_techno_mage(&self, seat: &str) -> EngineResult<bool> {
        for card in controlled(&self.state.instances, seat) {
            if self.in_play(card)
                && matches!(
                    self.def(card)?.primary_type,
                    CardType::Character | CardType::Fleet
                )
                && !self.host_text_blanked(card)?
                && self
                    .effective_bold_traits(card)?
                    .iter()
                    .any(|name| contains_word_ignore_ascii_case(name, "Techno-mage"))
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.settlementPayers
    pub(super) fn settlement_payers(&self, actor: &str, kind: &str) -> EngineResult<Vec<&CardInstance>> {
        let word = match kind {
            "front-page" => "Media",
            "techno-virus" | "incantation" => "Techno-mage",
            _ => return Ok(Vec::new()),
        };
        let mut payers = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card)
                && !card.rotated
                && !card.neutralized
                && card.neutralized_at_turn != Some(self.state.turn)
                && !self.host_text_blanked(card)?
                && self
                    .effective_bold_traits(card)?
                    .iter()
                    .any(|name| contains_word_ignore_ascii_case(name, word))
                && self.can_rotate_card_for_cost(card)?
                && self.payment_spendable(faction(&self.state, actor)?)?
                    >= self.host_rotate_influence_cost(card)?
            {
                payers.push(card);
            }
        }
        Ok(payers)
    }

    // ts: Engine.settlementLegal
    pub(crate) fn settlement_legal(
        &self,
        actor: &str,
        kind: &str,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        if matches!(kind, "front-page" | "techno-virus" | "incantation")
            && self.settlement_payers(actor, kind)?.is_empty()
        {
            return Ok(false);
        }
        if kind == "techno-virus" {
            return Ok(conflict.initiator_seat == actor);
        }
        if kind == "damned" {
            let entries = self.settlement_entries(actor, kind, conflict, &[])?;
            return Ok(entries.len() >= 2
                && entries.iter().any(|card| {
                    !self.state.factions.iter().any(|faction| {
                        faction.ambassador_instance_id.as_deref() == Some(card.id.as_str())
                    })
                }));
        }
        Ok(true)
    }

    // ts: Engine.aloneVictims
    pub(crate) fn alone_victims(&self, conflict: &ConflictState) -> Vec<&CardInstance> {
        let won = conflict.aftermath_outcome.as_ref().is_some_and(|outcome| outcome.margin.is_some())
            || conflict.won == Some(true);
        let role = if won { CommitmentRole::Oppose } else { CommitmentRole::Support };
        let mut ids: Vec<&str> = Vec::new();
        for entry in self.resolution_participant_entries(conflict) {
            if entry.role == role && !ids.contains(&entry.instance_id.as_str()) {
                ids.push(&entry.instance_id);
            }
        }
        ids.into_iter().filter_map(|id| self.state.instances.get(id)).collect()
    }

    // ts: Engine.resolutionAftermathPayers
    pub(crate) fn resolution_aftermath_payers(
        &self,
        actor: &str,
        conflict: &ConflictState,
        kind: &str,
    ) -> EngineResult<Vec<&CardInstance>> {
        if kind == "alone" {
            return Ok(Vec::new());
        }
        if kind == "better-place" {
            let participants: Vec<&str> = self
                .resolution_participant_entries(conflict)
                .into_iter()
                .map(|entry| entry.instance_id.as_str())
                .collect();
            let mut payers = Vec::new();
            for card in controlled(&self.state.instances, actor) {
                if !self.in_play(card) || card.zone != ZoneName::InnerCircle || !participants.contains(&card.id.as_str()) {
                    continue;
                }
                let definition = self.def(card)?;
                if definition.primary_type == CardType::Character
                    && matches!(text(&definition.identity_class)?.as_str(), "limited" | "unique")
                    && self.is_teep(card)?
                {
                    payers.push(card);
                }
            }
            return Ok(payers);
        }
        let mut payers = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card)
                || card.face_down
                || card.rotated
                || card.neutralized
                || !self.can_rotate_card_for_cost(card)?
            {
                continue;
            }
            let media = self.effective_bold_traits(card)?.iter().any(|trait_name| {
                trait_name.split('.').any(|section| {
                    let lower = section.trim_start().to_lowercase();
                    lower.strip_prefix("media").is_some_and(|after| {
                        after.chars().next().is_none_or(char::is_whitespace)
                    })
                })
            });
            if media { payers.push(card); }
        }
        Ok(payers)
    }

    // ts: Engine.universalConflictAbility
    pub(super) fn universal_conflict_ability(
        &self,
        host: &CardInstance,
        conflict: &ConflictState,
    ) -> Option<AbilityName> {
        conflict.commitments.iter().find(|entry| {
            entry.instance_id == host.id
                && entry.entry_generation.is_none_or(|generation| generation == host.entry_generation)
                && action_active(&self.state, entry.card_action_id.as_deref())
        }).map(|entry| entry.as_ability)
    }

    fn has_op(effect: Option<&AftermathBehavior>, name: &str) -> bool {
        effect.is_some_and(|effect| effect.ops.iter().any(|op| op.op() == name))
    }

    // ts: Engine.aftermathTargets, without a recorded outcome margin
    /// `target` is the kind as TypeScript spells it.
    pub(crate) fn aftermath_targets(
        &self,
        actor: &str,
        conflict: &ConflictState,
        target: &str,
        require_bold_trait: Option<&str>,
        effect: Option<&AftermathBehavior>,
    ) -> EngineResult<Vec<String>> {
        let mut candidates = self.unprotected_aftermath_targets(
            actor,
            conflict,
            target,
            require_bold_trait,
            effect,
        )?;
        let simple = effect.is_some_and(|e| truthy(e.simple_ambassador_target));
        if simple || matches!(target, "own-ambassador" | "any-ambassador") {
            candidates.extend(self.ambassador_aftermath_redirects(actor, effect)?);
        }
        let mut seen = std::collections::BTreeSet::new();
        candidates.retain(|id| seen.insert(id.clone()));
        let mut kept = Vec::new();
        for id in candidates {
            if self.aftermath_target_allowed(actor, conflict, &id, effect)? {
                kept.push(id);
            }
        }
        Ok(kept)
    }

    // ts: Engine.ambassadorAftermathRedirects
    pub(super) fn ambassador_aftermath_redirects(
        &self,
        actor: &str,
        effect: Option<&AftermathBehavior>,
    ) -> EngineResult<Vec<String>> {
        let Some(effect) = effect else {
            return Ok(Vec::new());
        };
        let target = effect.target.as_ref().map(text).transpose()?;
        let simple = truthy(effect.simple_ambassador_target);
        if !(simple
            || truthy(effect.require_target_ambassador)
            || matches!(target.as_deref(), Some("own-ambassador" | "any-ambassador")))
        {
            return Ok(Vec::new());
        }

        let mut quality_redirect = false;
        if simple {
            for source in self.state.instances.values() {
                if !self.in_play(source) || source.neutralized || self.host_text_blanked(source)? {
                    continue;
                }
                let redirects = self.behavior(source)?.is_some_and(|behavior| {
                    behavior.enhancement.as_ref().is_some_and(|enhancement| {
                        truthy(enhancement.redirect_simple_ambassador_aftermath)
                    })
                });
                if redirects
                    && self
                        .faction_enhancement_targets(source)?
                        .iter()
                        .any(|seat| seat == actor)
                {
                    quality_redirect = true;
                    break;
                }
            }
        }

        let mut redirects = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card) || self.def(card)?.primary_type != CardType::Character {
                continue;
            }
            if quality_redirect
                || (!self.host_text_blanked(card)?
                    && self.behavior(card)?.is_some_and(|behavior| {
                        behavior.character.as_ref().is_some_and(|character| {
                            truthy(character.redirect_own_ambassador_aftermath)
                        })
                    }))
            {
                redirects.push(card.id.clone());
            }
        }
        Ok(redirects)
    }

    /// The filter of `aftermathTargets` over one candidate.
    fn aftermath_target_allowed(
        &self,
        actor: &str,
        conflict: &ConflictState,
        id: &str,
        effect: Option<&AftermathBehavior>,
    ) -> EngineResult<bool> {
        let seat = self.target_seat(&[id], actor);
        let printing = effect.and_then(|e| e.negation_printing_name.as_deref());
        if self.aftermath_protected(&seat)
            || printing.is_some_and(|name| self.aftermath_name_banned(name, &seat))
        {
            return Ok(false);
        }
        if !self.targeted_mark_requirement_met(
            actor,
            effect.and_then(|e| e.require_faction_marks.as_ref()),
            &seat,
            false,
        )? {
            return Ok(false);
        }
        if effect.is_some_and(|e| truthy(e.require_target_conflict_influence_loss))
            && !self.state.operations.iter().any(|op| {
                text(&op.kind).is_ok_and(|kind| kind == "loseInfluence")
                    && op.amount > 0
                    && !op.reversed
                    && op.conflict_id.as_deref() == Some(conflict.id.as_str())
                    && op.aftermath_play_id.as_deref().is_none_or(str::is_empty)
                    && op.seat_id == seat
            })
        {
            return Ok(false);
        }
        if let Some(need) = effect.and_then(|e| e.require_target_faction_mark.as_ref())
            && self.faction_mark_total(faction(&self.state, &seat)?, need.mark)?
                < need.amount as f64
        {
            return Ok(false);
        }
        if let Some(effect) = effect
            && self.damaged_aftermath_override(conflict, effect)?
            && self.active_turn_rules(crate::model::TurnRuleKind::IgnoreAftermathOutcome).is_empty()
            && faction(&self.state, &seat)?.unrest != 5
        {
            return Ok(false);
        }
        let host = self.state.instances.get(id);
        if let Some(effect) = effect {
            if truthy(effect.require_target_initiator_faction) && seat != conflict.initiator_seat {
                return Ok(false);
            }
            if truthy(effect.collar_gun)
                && !match host {
                    Some(card) => self.collar_gun_target(actor, card, conflict)?,
                    None => false,
                }
            {
                return Ok(false);
            }
            if effect.condition_aftermath.as_ref().map(text).transpose()?.as_deref()
                == Some("universal")
                && host.and_then(|card| self.universal_conflict_ability(card, conflict)).is_none()
            {
                return Ok(false);
            }
            if truthy(effect.vulnerable_ambassador)
                && host.map(|h| h.controller_seat.as_str()) != Some(conflict.initiator_seat.as_str())
            {
                return Ok(false);
            }
            if effect
                .recovery_service
                .as_ref()
                .map(text)
                .transpose()?
                .as_deref()
                == Some("cult")
                && host.map(|h| h.zone) != Some(ZoneName::InnerCircle)
            {
                return Ok(false);
            }
        }
        if let Some(host) = host
            && actor != host.controller_seat
            && faction(&self.state, &host.controller_seat)?
                .ambassador_instance_id
                .as_deref()
                == Some(host.id.as_str())
            && self.host_has_aftermath_flag(
                host,
                super::sponsor_sources::AftermathFlag::BlocksOtherPlayersAftermaths,
            )?
        {
            return Ok(false);
        }
        if let Some(host) = host
            && self.crusade_protected(host)?
        {
            return Ok(false);
        }
        let Some(effect) = effect else {
            return Ok(true);
        };
        if effect.recovery_constraint == Some(crate::model::AftermathBehaviorRecoveryConstraint::Incantation) {
            let Some(host) = host else {
                return Ok(false);
            };
            if self.def(host)?.printed_cost.is_none()
                || !self.state.operations.iter().any(|op| {
                    text(&op.kind).is_ok_and(|kind| kind == "gainInfluence")
                        && op.amount > 0
                        && !op.reversed
                        && op.conflict_id.as_deref() == Some(conflict.id.as_str())
                        && op.aftermath_play_id.as_deref().is_none_or(str::is_empty)
                        && op.seat_id == host.controller_seat
                })
            {
                return Ok(false);
            }
        }
        if let Some(mark) = effect.require_target_mark {
            let Some(host) = host else {
                return Ok(false);
            };
            if self.mark_total(host, mark)? < 1.0 {
                return Ok(false);
            }
        }
        if let Some(mark) = effect.require_target_faction_played_mark {
            let Some(host) = host else {
                return Ok(false);
            };
            if !self.played_mark_this_turn(mark, Some(&host.controller_seat))? {
                return Ok(false);
            }
        }
        if let Some(settlement) = &effect.settlement {
            let settlement = text(settlement)?;
            if settlement == "front-page" {
                let target_seat = self.target_seat(&[id], actor);
                if self.faction_mark_total(faction(&self.state, &target_seat)?, MarkName::Conspiracy)? < 1.0 {
                    return Ok(false);
                }
            }
            if settlement == "rivalry" {
                let cards = self.settlement_entries(actor, &settlement, conflict, &[id.to_owned()])?;
                if cards.len() < 2 || !cards.iter().any(|card| self.settlement_participant(card, conflict)) {
                    return Ok(false);
                }
            }
        }
        if let Some(settlement) = &effect.casualty_settlement {
            match text(settlement)?.as_str() {
                "renowned" => {
                    let initiator = faction(&self.state, &conflict.initiator_seat)?;
                    if host.is_none_or(|h| {
                        initiator.ambassador_instance_id.as_deref() != Some(h.id.as_str())
                    }) {
                        return Ok(false);
                    }
                }
                "emotions" => {
                    let Some(host) = host else {
                        return Ok(false);
                    };
                    if !self.is_teep(host)? {
                        return Ok(false);
                    }
                }
                _ => {}
            }
        }
        let Some(host) = host else {
            if truthy(effect.unique_per_host)
                && let Some(ambassador) = self.ambassador_card(faction(&self.state, &seat)?)
                && self.holds_same_aftermath(&ambassador.id, effect)?
            {
                return Ok(false);
            }
            return Ok(true);
        };
        self.aftermath_host_allowed(actor, conflict, host, effect)
    }

    /// The expected outcome `lostOnWon` reads.
    // ts: Engine.damagedAftermathOverride
    pub(super) fn damaged_aftermath_override(
        &self,
        conflict: &ConflictState,
        effect: &AftermathBehavior,
    ) -> EngineResult<bool> {
        if conflict.won != Some(true)
            || Self::lost_aftermath_expectation(conflict, effect) != Some(false)
        {
            return Ok(false);
        }
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !source.neutralized
                && self
                    .behavior(source)?
                    .and_then(|b| b.enhancement.as_ref()?.lost_aftermath_at_max_unrest)
                    .unwrap_or(false)
                && !self.host_text_blanked(source)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn lost_aftermath_expectation(
        conflict: &ConflictState,
        effect: &AftermathBehavior,
    ) -> Option<bool> {
        if effect.use_selected_filter {
            conflict.selected_filter.as_ref().map(|filter| filter.won)
        } else {
            effect
                .outcomes_by_type
                .iter()
                .flatten()
                .find(|option| option.r#type == conflict.r#type)
                .and_then(|option| option.won)
                .or(effect.needs_won)
        }
    }

    /// The clauses of `aftermathTargets` that read the target card.
    fn aftermath_host_allowed(
        &self,
        actor: &str,
        conflict: &ConflictState,
        host: &CardInstance,
        effect: &AftermathBehavior,
    ) -> EngineResult<bool> {
        if let Some(range) = &effect.require_target_faction_unrest {
            let unrest = faction(&self.state, &host.controller_seat)?.unrest as f64;
            if unrest < range.min.0 || unrest > range.max.0 {
                return Ok(false);
            }
        }
        if truthy(effect.require_target_home_faction_ambassador) {
            let race = faction(&self.state, &host.controller_seat)?.race.clone();
            if !self.loyal_to(host, Some(&race))? {
                return Ok(false);
            }
        }
        if let Some(traits) = &effect.require_target_traits_any {
            let held = self.effective_bold_traits(host)?;
            if !traits.iter().any(|wanted| {
                let wanted = wanted.to_lowercase();
                held.iter().any(|t| t.to_lowercase().contains(&wanted))
            }) {
                return Ok(false);
            }
        }
        if truthy(effect.require_target_own_controller) && host.controller_seat != actor {
            return Ok(false);
        }
        if truthy(effect.immediate_per_target) {
            for play in &self.state.aftermath_plays {
                if play.conflict_id == conflict.id
                    && play.targets.contains(&host.id)
                    && self.same_aftermath_definition(&play.definition_id, effect)?
                {
                    return Ok(false);
                }
            }
        }
        let promotes = Self::has_op(Some(effect), "promoteReversibly");
        if (effect.require_target_destiny.is_some_and(|n| n.0 != 0.0)
            || truthy(effect.require_target_ambassador)
            || truthy(effect.require_led_participant_fleet)
            || effect.require_matching_supported_traits.is_some()
            || promotes)
            && !self.in_play(host)
        {
            return Ok(false);
        }
        if effect.recovery == Some(crate::model::AftermathBehaviorRecovery::ReplacementCharacter)
            && !self.known_recovery_replacement(actor, host)?
        {
            return Ok(false);
        }
        if let Some(base_ability) = &effect.target_base_ability
            && self.resting_ability(host, base_ability.ability)? < base_ability.minimum.0
        {
            return Ok(false);
        }
        if let Some(mark) = effect.target_faction_without_mark
            && self.faction_mark_total(faction(&self.state, &host.controller_seat)?, mark)? > 0.0
        {
            return Ok(false);
        }
        if host.aftermath_bans.iter().flatten().any(|ban| {
            ban.turn == self.state.turn && ban.generation == host.entry_generation
        }) {
            return Ok(false);
        }
        if truthy(effect.require_target_supporting_row) && host.zone != ZoneName::Support {
            return Ok(false);
        }
        if truthy(effect.require_target_ambassador)
            && faction(&self.state, actor)?.ambassador_instance_id.as_deref()
                != Some(host.id.as_str())
            && !self.ambassador_aftermath_redirects(actor, Some(effect))?.contains(&host.id)
        {
            return Ok(false);
        }
        if let Some(needed) = effect.require_target_destiny.filter(|n| n.0 != 0.0)
            && self.mark_total(host, MarkName::Destiny)? < needed.0
        {
            return Ok(false);
        }
        if truthy(effect.choose_ability_per_supporting_faction) {
            let definition = self.def(host)?;
            let reader = self.reader();
            let mut any = false;
            for ability in ABILITIES {
                if reader.current_ability(host, &definition, ability)? > 0.0 {
                    any = true;
                    break;
                }
            }
            if !any {
                return Ok(false);
            }
        }
        if truthy(effect.require_led_participant_fleet)
            && self.led_participant_commitments(host, conflict).is_empty()
        {
            return Ok(false);
        }
        if truthy(effect.ongoing_promotion) || promotes {
            let allow_starting = truthy(effect.promotion_buyout)
                && self.def(host)?.name == "Jeffrey Sinclair"
                && host.free_replace_with_name.as_deref() == Some("Entil'zha");
            if self.promotion_restriction_allow_starting(host, allow_starting)?
                && !self.promotion_permission(host)? {
                return Ok(false);
            }
        }
        if let Some(wanted) = &effect.require_matching_supported_traits {
            let traits = match &conflict.initiating_card_traits {
                Some(traits) => traits.clone(),
                None => match conflict
                    .card_instance_id
                    .as_deref()
                    .and_then(|id| self.state.instances.get(id))
                {
                    Some(card) => self.effective_bold_traits(card)?,
                    None => Vec::new(),
                },
            };
            let held = self.effective_bold_traits(host)?;
            if !wanted.iter().any(|wanted| {
                let wanted = wanted.to_lowercase();
                traits.iter().any(|t| t.to_lowercase().contains(&wanted))
                    && held.iter().any(|t| t.to_lowercase().contains(&wanted))
            }) {
                return Ok(false);
            }
        }
        if truthy(effect.unique_per_host) && self.holds_same_aftermath(&host.id, effect)? {
            return Ok(false);
        }
        Ok(true)
    }

    // ts: Engine.sameAftermathDefinition
    /// TypeScript compares the behavior objects, which aliases share.
    fn same_aftermath_definition(
        &self,
        definition_id: &str,
        effect: &AftermathBehavior,
    ) -> EngineResult<bool> {
        let Some(definition) = self.content.definition(definition_id) else {
            return Ok(false);
        };
        if let Some(name) = effect
            .negation_printing_name
            .as_deref()
            .filter(|name| !name.is_empty())
        {
            return Ok(definition.name == name);
        }
        let reference = definition
            .behavior_refs_by_ruleset
            .get(&self.state.manifest.ruleset_id)
            .map(String::as_str);
        Ok(super::content::get_behavior(reference)?
            .is_some_and(|behavior| behavior.aftermath.as_ref() == Some(effect)))
    }

    fn holds_same_aftermath(&self, host: &str, effect: &AftermathBehavior) -> EngineResult<bool> {
        for source in self.state.instances.values() {
            if source.attached_to.as_deref() == Some(host)
                && self.in_play(source)
                && self.same_aftermath_definition(&source.definition_id, effect)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.ledParticipantCommitments
    pub(crate) fn led_participant_commitments<'c>(
        &self,
        host: &CardInstance,
        conflict: &'c ConflictState,
    ) -> Vec<&'c crate::model::Commitment> {
        let fleets: Vec<Option<&str>> = conflict
            .commitments
            .iter()
            .filter(|entry| {
                entry.instance_id == host.id
                    && entry.role == CommitmentRole::Leader
                    && entry
                        .entry_generation
                        .is_none_or(|g| g == host.entry_generation)
            })
            .map(|entry| entry.leading_fleet_id.as_deref())
            .collect();
        conflict
            .commitments
            .iter()
            .filter(|entry| {
                fleets.contains(&Some(entry.instance_id.as_str()))
                    && entry.role != CommitmentRole::Leader
            })
            .collect()
    }

    // ts: Engine.participantFleets
    pub(crate) fn participant_fleet_cards(
        &self,
        conflict: &ConflictState,
    ) -> EngineResult<Vec<&CardInstance>> {
        let mut seen = std::collections::BTreeSet::new();
        let mut fleets = Vec::new();
        for commitment in &conflict.commitments {
            if !matches!(
                commitment.role,
                CommitmentRole::Support | CommitmentRole::Oppose | CommitmentRole::Attack
            ) || !seen.insert(commitment.instance_id.as_str())
            {
                continue;
            }
            if let Some(card) = self.state.instances.get(&commitment.instance_id)
                && self.def(card)?.primary_type == CardType::Fleet
            {
                fleets.push(card);
            }
        }
        Ok(fleets)
    }

    // ts: Engine.dedicatedAssistantTarget
    pub(crate) fn dedicated_assistant_target(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        if !self.in_play(card)
            || self.def(card)?.primary_type != CardType::Character
            || !self.effective_bold_traits(card)?.iter().any(|t| {
                let t = t.to_lowercase();
                t.contains("ambassador's assistant") || t.contains("ambassador’s assistant")
            })
        {
            return Ok(false);
        }
        let assisted = |id: &str, generation: i64| {
            self.state.instances.get(id).is_some_and(|ambassador| {
                self.in_play(ambassador)
                    && ambassador.entry_generation == generation
                    && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == id
                            && entry.entry_generation.is_none_or(|at| at == generation)
                    })
            })
        };
        Ok(self.state.source_actions.iter().flatten().any(|action| {
            action.source_id == card.id
                && action.generation == card.entry_generation
                && action.turn == self.state.turn
                && action.key == "assist"
                && match (&action.assistance, &action.boost) {
                    (Some(assistance), _) => {
                        assisted(&assistance.ambassador_id, assistance.generation)
                    }
                    (None, Some(boost)) if truthy(boost.spec.assistant) => boost
                        .targets
                        .iter()
                        .any(|target| assisted(&target.id, target.generation)),
                    _ => false,
                }
        }))
    }

    // ts: Engine.conflictIsBabylon4
    /// The named card or any printing whose text labels itself as such.
    pub(crate) fn conflict_is_babylon4(&self, conflict: &ConflictState) -> EngineResult<bool> {
        if conflict.behavior_id == "conflict.babylon-4" {
            return Ok(true);
        }
        let Some(card) = conflict
            .card_instance_id
            .as_deref()
            .and_then(|id| self.state.instances.get(id))
        else {
            return Ok(false);
        };
        let definition = self.def(card)?;
        if definition.name.to_lowercase() == "babylon 4" {
            return Ok(true);
        }
        let printed = definition
            .effective_text_by_ruleset
            .get(&self.state.manifest.ruleset_id)
            .unwrap_or(&definition.printed_text);
        Ok(printed.to_lowercase().contains("babylon 4 conflict"))
    }

    /// The initiator at high unrest that no hatred aftermath already enhances.
    fn hatred_targets(&self, conflict: &ConflictState) -> EngineResult<Vec<String>> {
        let mut found = Vec::new();
        for entry in active_factions(&self.state) {
            if entry.seat_id != conflict.initiator_seat || entry.unrest < 4 {
                continue;
            }
            let mut held = false;
            for card in self.state.instances.values() {
                if self.in_play(card)
                    && self
                        .faction_enhancement_targets(card)?
                        .iter()
                        .any(|seat| seat == &entry.seat_id)
                    && self.behavior(card)?.is_some_and(|b| {
                        b.aftermath.as_ref().is_some_and(|a| {
                            a.casualty_settlement == Some(crate::model::CasualtyAftermathKind::Hatred)
                        })
                    })
                {
                    held = true;
                    break;
                }
            }
            if !held {
                found.push(format!("seat:{}", entry.seat_id));
            }
        }
        Ok(found)
    }

    // ts: Engine.combatAftermathSeats
    pub(crate) fn combat_aftermath_seats(
        &self,
        actor: &str,
        conflict: &ConflictState,
        kind: &str,
    ) -> EngineResult<Vec<String>> {
        let attacks = || {
            self.state
                .attack_history
                .iter()
                .flatten()
                .filter(|h| h.completed && h.conflict_id.as_deref() == Some(conflict.id.as_str()))
        };
        let initiator = conflict.initiator_seat.as_str();
        let mut found = Vec::new();
        for entry in active_factions(&self.state) {
            let seat = entry.seat_id.as_str();
            let eligible = if kind == "guilt" {
                seat == initiator
                    && conflict
                        .recovery_neutralizations
                        .iter()
                        .flatten()
                        .any(|e| e.seat_id == seat)
            } else if kind == "apology" {
                !self.aftermath_protected(initiator)
                    && seat != initiator
                    && attacks().any(|h| {
                        h.attacker_seat.as_deref() == Some(initiator)
                            && match &h.neutralized_targets {
                                Some(targets) => targets
                                    .iter()
                                    .any(|v| v.seat_id == seat && v.r#type == "fleet"),
                                None => {
                                    h.neutralized == Some(true)
                                        && h.target_seat == seat
                                        && h.target_type.as_deref() == Some("fleet")
                                }
                            }
                    })
            } else {
                initiator == actor
                    && seat != actor
                    && !self.conflict_targets_controller(conflict, seat)?
                    && (conflict
                        .commitments
                        .iter()
                        .any(|e| e.seat_id == seat && e.role == CommitmentRole::Oppose)
                        || attacks().any(|h| {
                            h.attacker_seat.as_deref() == Some(seat)
                                && h.target_seat == actor
                                && h.target_type.as_deref() == Some("character")
                        }))
            };
            if eligible {
                found.push(format!("seat:{seat}"));
            }
        }
        Ok(found)
    }

    // ts: Engine.lineOfDutyTargets
    pub(crate) fn line_of_duty_targets(&self, conflict: &ConflictState) -> EngineResult<Vec<String>> {
        let participants: Vec<&str> = self
            .resolution_participant_entries(conflict)
            .iter()
            .map(|entry| entry.seat_id.as_str())
            .collect();
        let mut targets = Vec::new();
        for card in self.state.instances.values() {
            let definition = self.def(card)?;
            if card.zone != ZoneName::Support
                || definition.primary_type != CardType::Character
                || definition.identity_class == crate::model::IdentityClass::Multiple
                || !participants.contains(&card.controller_seat.as_str())
                || self.state.factions.iter().any(|seat| {
                    seat.ambassador_instance_id.as_deref() == Some(card.id.as_str())
                })
            {
                continue;
            }
            let fallen = self.state.attack_history.iter().flatten().any(|attack| {
                attack.completed
                    && attack.conflict_id.as_deref() == Some(conflict.id.as_str())
                    && attack.turn == self.state.turn
                    && (attack.neutralized_targets.iter().flatten().any(|victim| {
                        victim.id == card.id
                            && victim.generation == card.entry_generation
                            && victim.r#type == "character"
                    }) || (attack.neutralized == Some(true)
                        && attack.target_id == card.id
                        && attack.target_generation == card.entry_generation))
            });
            if fallen {
                targets.push(card.id.clone());
            }
        }
        Ok(targets)
    }

    // ts: Engine.collarGunTarget
    pub(crate) fn collar_gun_target(
        &self,
        actor: &str,
        target: &CardInstance,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        if !self.in_play(target)
            || !target.neutralized
            || self.def(target)?.primary_type != CardType::Character
            || self.state.factions.iter().any(|seat| {
                seat.ambassador_instance_id.as_deref() == Some(target.id.as_str())
            })
        {
            return Ok(false);
        }
        Ok(self.state.attack_history.iter().flatten().any(|attack| {
            attack.conflict_id.as_deref() == Some(conflict.id.as_str())
                && attack.completed
                && attack.attacker_seat.as_deref() == Some(actor)
                && attack.collar_gun_qualifier == Some(true)
                && attack.neutralized_targets.iter().flatten().any(|victim| {
                    victim.id == target.id && victim.generation == target.entry_generation
                })
        }))
    }

    // ts: Engine.unprotectedAftermathTargets
    fn unprotected_aftermath_targets(
        &self,
        actor: &str,
        conflict: &ConflictState,
        target: &str,
        require_bold_trait: Option<&str>,
        effect: Option<&AftermathBehavior>,
    ) -> EngineResult<Vec<String>> {
        if let Some(effect) = effect {
            if truthy(effect.collar_gun) {
                let mut targets = Vec::new();
                for card in self.state.instances.values() {
                    if self.collar_gun_target(actor, card, conflict)? {
                        targets.push(card.id.clone());
                    }
                }
                return Ok(targets);
            }
            if effect
                .casualty_settlement
                .as_ref()
                .map(text)
                .transpose()?
                .as_deref()
                == Some("hatred")
            {
                return self.hatred_targets(conflict);
            }
            match effect.recovery_service.as_ref().map(text).transpose()?.as_deref() {
                Some("refusal") => {
                    let master = super::content::get_behavior(Some(&conflict.behavior_id))?
                        .as_ref()
                        .and_then(|b| b.conflict.as_ref())
                        .is_some_and(|c| c.ongoing_policy == Some(crate::model::OngoingCardPolicy::MasterAll));
                    let has_card = conflict.card_instance_id.as_deref().is_some_and(|id| !id.is_empty());
                    return Ok(if (has_card || master) && conflict.initiator_seat == actor {
                        vec![format!("seat:{actor}")]
                    } else {
                        Vec::new()
                    });
                }
                Some("reparations") => {
                    if conflict.initiator_seat == actor
                        || !self.conflict_targets_controller(conflict, actor)?
                        || conflict.initiated_turn.is_some_and(|turn| turn != 0 && turn != self.state.turn)
                    {
                        return Ok(Vec::new());
                    }
                    for card in self.state.instances.values() {
                        if self.in_play(card)
                            && self.behavior(card)?.is_some_and(|b| {
                                b.aftermath.as_ref().is_some_and(|a| {
                                    a.recovery_service.as_ref().map(text).transpose().ok().flatten().as_deref()
                                        == Some("reparations")
                                })
                            })
                            && self.faction_enhancement_targets(card)?.contains(&conflict.initiator_seat)
                        {
                            return Ok(Vec::new());
                        }
                    }
                    return Ok(vec![format!("seat:{}", conflict.initiator_seat)]);
                }
                Some("relationship") => {
                    if conflict.initiator_seat != actor {
                        return Ok(Vec::new());
                    }
                    let mut found = Vec::new();
                    for entry in self.resolution_participant_entries(conflict) {
                        if entry.role != CommitmentRole::Support {
                            continue;
                        }
                        if let Some(card) = self.state.instances.get(&entry.instance_id)
                            && card.zone == ZoneName::Support
                            && card.controller_seat != actor
                            && self.def(card)?.primary_type == CardType::Character
                        {
                            found.push(card.id.clone());
                        }
                    }
                    return Ok(found);
                }
                Some("reprisal") => return self.reprisal_groups(conflict),
                _ => {}
            }
            if truthy(effect.line_of_duty) {
                return self.line_of_duty_targets(conflict);
            }
        }
        if target == "initiator-agenda" {
            return self.initiator_agenda_targets(conflict, effect);
        }
        if target == "none" {
            return Ok(Vec::new());
        }
        let ids = |cards: Vec<&CardInstance>| cards.into_iter().map(|card| card.id.clone()).collect();
        if let Some(effect) = effect {
            if let Some(kind) = &effect.combat_consequence {
                return self.combat_aftermath_seats(actor, conflict, &text(kind)?);
            }
            if truthy(effect.any_character_target) {
                let mut found = Vec::new();
                for card in self.state.instances.values() {
                    if self.in_play(card) && self.def(card)?.primary_type == CardType::Character {
                        found.push(card);
                    }
                }
                return Ok(ids(found));
            }
            if truthy(effect.require_assisted_participating_ambassador) {
                let mut found = Vec::new();
                for card in self.state.instances.values() {
                    if self.dedicated_assistant_target(card, conflict)?
                        && !(truthy(effect.unique_per_host)
                            && self.holds_same_aftermath(&card.id, effect)?)
                    {
                        found.push(card.id.clone());
                    }
                }
                return Ok(found);
            }
            if truthy(effect.target_all_controlled_characters) {
                return self.all_controlled_aftermath_targets(actor, effect);
            }
        }
        match target {
            "any-ambassador" => self.any_ambassador_targets(conflict, effect),
            "any-inner-circle" => self.any_inner_circle_targets(effect),
            "initiator-faction" => Ok(vec![format!("seat:{}", conflict.initiator_seat)]),
            "aftermath-on-controlled" | "aftermath-on-other" => {
                let own = target == "aftermath-on-controlled";
                let mut found = Vec::new();
                for card in self.state.instances.values() {
                    if !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                        || self.def(card)?.primary_type != CardType::Aftermath
                    {
                        continue;
                    }
                    let host = card
                        .attached_to
                        .as_deref()
                        .and_then(|id| self.state.instances.get(id));
                    if host.is_some_and(|host| (host.controller_seat == actor) == own) {
                        found.push(card.id.clone());
                    }
                }
                Ok(found)
            }
            "any-participant" => {
                self.any_participant_targets(actor, conflict, require_bold_trait, effect)
            }
            "any-faction" => Ok(active_factions(&self.state)
                .map(|entry| format!("seat:{}", entry.seat_id))
                .collect()),
            "other-faction" => self.other_faction_targets(actor, conflict, effect),
            "own-supporting-with-mark" => {
                let Some(mark) = effect.and_then(|e| e.require_target_mark) else {
                    return Ok(Vec::new());
                };
                let mut found = Vec::new();
                for commitment in &conflict.commitments {
                    if commitment.seat_id != actor || commitment.role != CommitmentRole::Support {
                        continue;
                    }
                    if let Some(card) = self.state.instances.get(&commitment.instance_id)
                        && self.def(card)?.primary_type == CardType::Character
                        && card.marks.get(mark).unwrap_or(0) > 0
                    {
                        found.push(card.id.clone());
                    }
                }
                Ok(found)
            }
            "own-ambassador" => Ok(self
                .ambassador_card(faction(&self.state, actor)?)
                .map(|card| card.id.clone())
                .into_iter()
                .collect()),
            "damaged-fleet" => {
                let mut found: Vec<String> = Vec::new();
                for commitment in &conflict.commitments {
                    if let Some(card) = self.state.instances.get(&commitment.instance_id)
                        && self.def(card)?.primary_type == CardType::Fleet
                        && card.normal_damage + card.severe_damage > 0
                        && !found.contains(&card.id)
                    {
                        found.push(card.id.clone());
                    }
                }
                if !effect.is_some_and(|e| truthy(e.remains_in_play)) {
                    found.truncate(1);
                }
                Ok(found)
            }
            "participant-fleet" => self.participant_fleet_targets(actor, conflict, effect),
            "participant" => {
                self.participant_aftermath_targets(actor, conflict, require_bold_trait)
            }
            _ => {
                if target == "character"
                    && effect.is_some_and(|e| truthy(e.require_target_in_location_victim_faction))
                {
                    let victims = self.location_victim_seats(conflict);
                    let mut found = Vec::new();
                    for card in self.state.instances.values() {
                        if matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                            && self.def(card)?.primary_type == CardType::Character
                            && victims.contains(card.controller_seat.as_str())
                        {
                            found.push(card.id.clone());
                        }
                    }
                    return Ok(found);
                }
                if let Some(ambassador) = self.ambassador_card(faction(&self.state, actor)?) {
                    return Ok(vec![ambassador.id.clone()]);
                }
                Ok(self
                    .targets_for(actor, "controlled-character")?
                    .iter()
                    .take(1)
                    .map(|card| card.id.clone())
                    .collect())
            }
        }
    }

    // ts: Engine.locationVictimSeats
    fn location_victim_seats(&self, conflict: &ConflictState) -> std::collections::BTreeSet<&str> {
        let captured = conflict
            .locations_captured_ids
            .iter()
            .filter_map(|id| self.state.instances.get(id)?.captured_from_seat.as_deref())
            .filter(|seat| !seat.is_empty());
        let neutralized = conflict
            .locations_neutralized_ids
            .iter()
            .filter_map(|id| Some(self.state.instances.get(id)?.controller_seat.as_str()));
        captured.chain(neutralized).collect()
    }

    // ts: Engine.friendlessAgendaTarget
    pub(crate) fn friendless_agenda_target(&self, card: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(card)?;
        Ok(definition
            .printed_race
            .as_deref()
            .is_some_and(|race| !race.is_empty() && race != "Neutral")
            && !card.face_down
            && !self.reader().card_irrevocable(card)?
            && !self
                .behavior(card)?
                .and_then(|b| b.agenda.as_ref()?.cannot_be_blanked)
                .unwrap_or(false))
    }

    fn initiator_agenda_targets(
        &self,
        conflict: &ConflictState,
        effect: Option<&AftermathBehavior>,
    ) -> EngineResult<Vec<String>> {
        let led_astray = effect.is_some_and(|e| truthy(e.led_astray));
        let friendless = effect.is_some_and(|e| truthy(e.friendless_forgotten));
        let mut targets = Vec::new();
        for card in controlled(&self.state.instances, &conflict.initiator_seat) {
            if card.zone == ZoneName::Agenda
                && !card.face_down
                && (!friendless || self.friendless_agenda_target(card)?)
                && (!led_astray
                    || conflict.origin == crate::model::ConflictStateOrigin::Agenda
                        && conflict.generated_source.as_ref().and_then(|source| source.entry.as_ref()).is_some_and(
                            |entry| entry.id == card.id && entry.generation == card.entry_generation,
                        ))
            {
                targets.push(card.id.clone());
            }
        }
        Ok(targets)
    }

    fn all_controlled_aftermath_targets(
        &self,
        actor: &str,
        effect: &AftermathBehavior,
    ) -> EngineResult<Vec<String>> {
        let mut found = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card) || self.def(card)?.primary_type != CardType::Character {
                continue;
            }
            if truthy(effect.unique_per_host) && self.holds_same_aftermath(&card.id, effect)? {
                continue;
            }
            if truthy(effect.require_target_supporting_row) && card.zone != ZoneName::Support {
                continue;
            }
            if let Some(wanted) = effect
                .require_bold_trait
                .as_deref()
                .filter(|w| !w.is_empty())
            {
                let wanted = wanted.to_lowercase();
                if !self
                    .effective_bold_traits(card)?
                    .iter()
                    .any(|t| t.to_lowercase().contains(&wanted))
                {
                    continue;
                }
            }
            if truthy(effect.forbid_target_neutralized) && card.neutralized {
                continue;
            }
            if !self.host_text_blanked(card)?
                && self.behavior(card)?.is_some_and(|b| {
                    b.character
                        .as_ref()
                        .is_some_and(|c| truthy(c.cannot_promote))
                })
            {
                continue;
            }
            if self.host_has_aftermath_flag(
                card,
                super::sponsor_sources::AftermathFlag::HostCannotPromote,
            )? {
                continue;
            }
            if let Some(words) = &effect.require_title_words {
                let name = self.def(card)?.name.to_lowercase();
                if !words.iter().any(|word| {
                    let word = word.to_lowercase();
                    name.split(|c: char| !c.is_ascii_alphabetic())
                        .any(|part| part == word)
                }) {
                    continue;
                }
            }
            found.push(card.id.clone());
        }
        Ok(found)
    }

    fn any_ambassador_targets(
        &self,
        conflict: &ConflictState,
        effect: Option<&AftermathBehavior>,
    ) -> EngineResult<Vec<String>> {
        if let Some(policy) = effect.and_then(|e| e.continuity_policy)
            && text(&policy)? == "stops"
        {
            return Ok(faction(&self.state, &conflict.initiator_seat)?
                .ambassador_instance_id
                .iter()
                .filter(|id| !id.is_empty())
                .cloned()
                .collect());
        }
        let mut found = Vec::new();
        for seat in active_factions(&self.state) {
            let Some(card) = seat
                .ambassador_instance_id
                .as_deref()
                .and_then(|id| self.state.instances.get(id))
                .filter(|card| matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle))
            else {
                continue;
            };
            let owner = faction(&self.state, &card.controller_seat)?;
            if let Some(range) = effect.and_then(|e| e.require_target_faction_unrest.as_ref()) {
                let unrest = owner.unrest as f64;
                if unrest < range.min.0 || unrest > range.max.0 {
                    continue;
                }
            }
            if effect.is_some_and(|e| truthy(e.require_target_home_faction_ambassador))
                && !self.loyal_to(card, Some(&owner.race))?
            {
                continue;
            }
            found.push(card.id.clone());
        }
        Ok(found)
    }

    fn any_inner_circle_targets(
        &self,
        effect: Option<&AftermathBehavior>,
    ) -> EngineResult<Vec<String>> {
        let mut found = Vec::new();
        for card in self.state.instances.values() {
            if card.zone != ZoneName::InnerCircle
                || self.def(card)?.primary_type != CardType::Character
            {
                continue;
            }
            let owner = faction(&self.state, &card.controller_seat)?;
            if effect.is_some_and(|e| truthy(e.require_not_ambassador))
                && owner.ambassador_instance_id.as_deref() == Some(card.id.as_str())
            {
                continue;
            }
            if effect.is_some_and(|e| truthy(e.require_target_other_race_than_faction))
                && (self.race(card)?.is_none_or(|race| race.is_empty())
                    || self.loyal_to(card, Some(&owner.race))?)
            {
                continue;
            }
            found.push(card.id.clone());
        }
        Ok(found)
    }

    fn other_faction_targets(
        &self,
        actor: &str,
        conflict: &ConflictState,
        effect: Option<&AftermathBehavior>,
    ) -> EngineResult<Vec<String>> {
        let mut found = Vec::new();
        for entry in active_factions(&self.state) {
            if entry.seat_id == actor {
                continue;
            }
            if let Some(range) = effect.and_then(|e| e.require_target_faction_unrest.as_ref()) {
                let unrest = entry.unrest as f64;
                if unrest < range.min.0 || unrest > range.max.0 {
                    continue;
                }
            }
            if effect.is_some_and(|e| truthy(e.require_target_non_major_agenda)) {
                let agenda = controlled(&self.state.instances, &entry.seat_id)
                    .into_iter()
                    .find(|card| card.zone == ZoneName::Agenda);
                let Some(agenda) = agenda else {
                    continue;
                };
                if self
                    .behavior(agenda)?
                    .is_some_and(|b| b.agenda.as_ref().is_some_and(|a| a.major))
                    || Self::has_op(effect, "discardTargetAgenda") && self.agenda_discard_protected(agenda)?
                {
                    continue;
                }
            }
            if effect.is_some_and(|e| truthy(e.require_target_lost_fleet_in_conflict))
                && !self.faction_lost_fleet_in_conflict(&entry.seat_id, conflict)?
            {
                continue;
            }
            found.push(format!("seat:{}", entry.seat_id));
        }
        Ok(found)
    }

    // ts: Engine.factionLostFleetInConflict
    fn faction_lost_fleet_in_conflict(&self, seat_id: &str, conflict: &ConflictState) -> EngineResult<bool> {
        for commitment in &conflict.commitments {
            if commitment.seat_id != seat_id && commitment.side_seat != seat_id {
                continue;
            }
            let Some(fleet) = self.state.instances.get(&commitment.instance_id) else {
                return Ok(true);
            };
            if self.def(fleet)?.primary_type != CardType::Fleet {
                continue;
            }
            if fleet.neutralized || !matches!(fleet.zone, ZoneName::Support | ZoneName::InnerCircle) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// The `requireTargetSupportedElderConflict` clause of `aftermathTargets`.
    fn supported_elder_conflict(&self, fleet: &CardInstance) -> EngineResult<bool> {
        for conflict in &self.state.conflicts {
            if !matches!(conflict.status, crate::model::ConflictStateStatus::Initiated | crate::model::ConflictStateStatus::Resolved) {
                continue;
            }
            let elder = super::content::get_behavior(Some(&conflict.behavior_id))?
                .as_ref()
                .and_then(|b| b.conflict.as_ref())
                .and_then(|c| c.require_faction_marks.as_ref())
                .is_some_and(|marks| matches!(marks.mark, MarkName::Shadow | MarkName::Vorlon));
            if elder
                && (conflict.commitments.iter().any(|entry| {
                    entry.instance_id == fleet.id
                        && entry.role == CommitmentRole::Support
                        && entry.entry_generation.is_none_or(|generation| generation == fleet.entry_generation)
                }) || conflict.fleet_support_entries.iter().flatten().any(|entry| {
                    entry.id == fleet.id && entry.generation == fleet.entry_generation
                }))
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn participant_fleet_targets(
        &self,
        actor: &str,
        conflict: &ConflictState,
        effect: Option<&AftermathBehavior>,
    ) -> EngineResult<Vec<String>> {
        let race = faction(&self.state, actor)?.race.clone();
        let mut found = Vec::new();
        for fleet in self.participant_fleet_cards(conflict)? {
            if !self.in_play(fleet) {
                continue;
            }
            if let Some(effect) = effect {
                if truthy(effect.require_target_supported_elder_conflict)
                    && !self.supported_elder_conflict(fleet)?
                {
                    continue;
                }
                if truthy(effect.require_target_other_controller) && fleet.controller_seat == actor {
                    continue;
                }
                if truthy(effect.require_target_race_match_actor)
                    && !self.loyal_to(fleet, Some(&race))?
                {
                    continue;
                }
                if let Some(exact) = effect.require_target_military_exact {
                    let definition = self.def(fleet)?;
                    if self.reader().current_ability(
                        fleet,
                        &definition,
                        AbilityName::Military,
                    )? != exact.0
                    {
                        continue;
                    }
                }
                if truthy(effect.require_target_neutralized) && !fleet.neutralized {
                    continue;
                }
                if truthy(effect.require_target_damage_at_least_half_military) {
                    let military = self.repair_base_military(&fleet.id)?;
                    let damage = fleet
                        .normal_damage_taken
                        .as_ref()
                        .filter(|record| record.turn == self.state.turn)
                        .map_or(0, |record| record.amount);
                    if military <= 0.0 || 2.0 * (damage as f64) < military {
                        continue;
                    }
                }
            }
            found.push(fleet.id.clone());
        }
        let every = effect.is_some_and(|e| {
            truthy(e.require_target_neutralized)
                || truthy(e.require_target_damage_at_least_half_military)
        }) || Self::has_op(effect, "rescueNeutralizedFleetLeader")
            || Self::has_op(effect, "discardTarget");
        if !every {
            found.truncate(1);
        }
        Ok(found)
    }

    /// The `asAbility` of a commitment, unless a resolution policy makes it Psi.
    fn used_ability(
        &self,
        commitment: &crate::model::Commitment,
    ) -> EngineResult<AbilityName> {
        // ts: Engine.resolutionPsiApplies; a recorded policy is not translated.
        guard(
            self.state
                .participation_policies
                .iter()
                .flatten()
                .any(|policy| text(&policy.kind).is_ok_and(|kind| kind == "resolution-psi")),
            "resolutionPsiApplies",
        )?;
        Ok(commitment.as_ability)
    }

    // ts: Engine.participatedUsingPsi
    pub(super) fn participated_using_psi(
        &self,
        card: &CardInstance,
        entry: &crate::model::Commitment,
        conflict: &ConflictState,
    ) -> EngineResult<bool> {
        if let Some(used) = entry.used_own_psi {
            return Ok(used);
        }
        let used = if entry.role == CommitmentRole::Leader {
            AbilityName::Leadership
        } else {
            self.resolved_participation_source(entry, conflict)
        };
        if used == AbilityName::Psi {
            return Ok(true);
        }
        let reader = self.reader();
        let definition = self.def(card)?;
        if card.continuous.iter().any(|modifier| {
            modifier.ability == used
                && modifier.family.as_deref() == Some("elder-half-psi")
                && reader.ongoing_action_active(&modifier.source_id, modifier.card_action_id.as_deref(), modifier.until)
        }) {
            return Ok(true);
        }
        for source in self.state.instances.values() {
            let Some(boost) = source.sustained_ability.as_deref() else { continue };
            if self.can_sustain_ability(source)?
                && truthy(boost.spec.target_half_psi)
                && boost.spec.ability == Some(used)
                && boost.targets.iter().any(|target| target.id == card.id && target.generation == card.entry_generation)
                && reader.current_ability(card, &definition, AbilityName::Psi)? > 0.0
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn participant_aftermath_targets(
        &self,
        actor: &str,
        conflict: &ConflictState,
        require_bold_trait: Option<&str>,
    ) -> EngineResult<Vec<String>> {
        for commitment in &conflict.commitments {
            if commitment.seat_id != actor || commitment.role == CommitmentRole::Leader {
                continue;
            }
            let Some(card) = self.state.instances.get(&commitment.instance_id) else {
                continue;
            };
            if !self.in_play(card)
                || self.def(card)?.primary_type != CardType::Character
                || commitment
                    .entry_generation
                    .is_some_and(|g| g != card.entry_generation)
            {
                continue;
            }
            if !self.has_bold_trait_text(card, require_bold_trait)? {
                continue;
            }
            return Ok(vec![commitment.instance_id.clone()]);
        }
        Ok(Vec::new())
    }

    // ts: Engine.usedHighestAbility
    fn used_highest_ability(&self, card: &CardInstance, commitment: &crate::model::Commitment) -> EngineResult<bool> {
        let definition = self.def(card)?;
        let reader = self.reader();
        let value = reader.current_ability(card, &definition, self.used_ability(commitment)?)?;
        let mut highest = f64::NEG_INFINITY;
        for ability in ABILITIES {
            highest = highest.max(reader.current_ability(card, &definition, ability)?);
        }
        Ok(value >= highest)
    }

    fn has_bold_trait_text(
        &self,
        card: &CardInstance,
        wanted: Option<&str>,
    ) -> EngineResult<bool> {
        let Some(wanted) = wanted.filter(|wanted| !wanted.is_empty()) else {
            return Ok(true);
        };
        Ok(self
            .effective_bold_traits(card)?
            .join(" ")
            .to_lowercase()
            .contains(&wanted.to_lowercase()))
    }

    fn any_participant_targets(
        &self,
        actor: &str,
        conflict: &ConflictState,
        require_bold_trait: Option<&str>,
        effect: Option<&AftermathBehavior>,
    ) -> EngineResult<Vec<String>> {
        let mut seen = std::collections::BTreeSet::new();
        let mut found = Vec::new();
        let supports = |role: CommitmentRole| {
            matches!(role, CommitmentRole::Support | CommitmentRole::Oppose)
        };
        for commitment in &conflict.commitments {
            if commitment.role == CommitmentRole::Leader
                && !effect.is_some_and(|e| truthy(e.allow_participant_leaders))
                || effect.is_some_and(|e| truthy(e.require_support_or_oppose))
                    && !supports(commitment.role)
                || seen.contains(commitment.instance_id.as_str())
            {
                continue;
            }
            seen.insert(commitment.instance_id.as_str());
            let Some(card) = self.state.instances.get(&commitment.instance_id) else {
                continue;
            };
            if !self.in_play(card) {
                continue;
            }
            let kind = self.def(card)?.primary_type;
            let allowed = match effect.and_then(|e| e.participant_types.as_ref()) {
                Some(types) => types.contains(&kind),
                None => kind == CardType::Character,
            };
            if !allowed
                || effect.is_some_and(|e| truthy(e.validate_target_entries))
                    && commitment
                        .entry_generation
                        .is_some_and(|g| g != card.entry_generation)
            {
                continue;
            }
            if let Some(effect) = effect
                && !self.participant_matches(actor, conflict, commitment, card, effect)?
            {
                continue;
            }
            if !self.has_bold_trait_text(card, require_bold_trait)? {
                continue;
            }
            if Self::has_op(effect, "purgeChosenMarkFromTarget") && !self.has_any_mark(card)? {
                continue;
            }
            let needs_doom = effect.is_some_and(|e| {
                e.ops.iter().any(|op| {
                    matches!(
                        op.op(),
                        "printedAllAbilitiesPerTargetMarks" | "purgeAllMarksFromTarget"
                    ) && serde_json::to_value(op)
                        .is_ok_and(|op| op.get("mark").and_then(|m| m.as_str()) == Some("doom"))
                })
            });
            if needs_doom && self.mark_total(card, MarkName::Doom)? <= 0.0 {
                continue;
            }
            found.push(card.id.clone());
        }
        Ok(found)
    }

    fn has_any_mark(&self, card: &CardInstance) -> EngineResult<bool> {
        for mark in MARKS {
            if self.mark_total(card, mark)? > 0.0 {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// The card clauses of the `any-participant` walk.
    fn participant_matches(
        &self,
        actor: &str,
        conflict: &ConflictState,
        commitment: &crate::model::Commitment,
        card: &CardInstance,
        effect: &AftermathBehavior,
    ) -> EngineResult<bool> {
        if truthy(effect.unique_per_host) && self.holds_same_aftermath(&card.id, effect)?
            || truthy(effect.require_target_initiator_faction)
                && card.controller_seat != conflict.initiator_seat
            || truthy(effect.require_target_supporting) && commitment.role != CommitmentRole::Support
            || truthy(effect.require_target_neutralized) && !card.neutralized
            || truthy(effect.require_target_inner_circle) && card.zone != ZoneName::InnerCircle
            || truthy(effect.require_target_own_controller) && card.controller_seat != actor
            || truthy(effect.require_target_other_controller) && card.controller_seat == actor
        {
            return Ok(false);
        }
        let turn = Some(self.state.turn);
        if truthy(effect.require_target_damaged_this_turn)
            && card.last_damage_turn != turn
            && card.last_normal_damage_turn != turn
            || truthy(effect.require_target_damaged)
                && card.normal_damage + card.severe_damage <= 0
        {
            return Ok(false);
        }
        if truthy(effect.require_not_ambassador)
            && faction(&self.state, &card.controller_seat)?
                .ambassador_instance_id
                .as_deref()
                == Some(card.id.as_str())
        {
            return Ok(false);
        }
        if let Some(mark) = effect.require_target_mark
            && self.mark_total(card, mark)? <= 0.0
        {
            return Ok(false);
        }
        if let Some(among) = &effect.require_target_marks_among {
            let mut total = 0.0;
            for mark in &among.marks {
                total += self.mark_total(card, *mark)?;
            }
            if total < among.amount.0 {
                return Ok(false);
            }
        }
        if let Some(race) = effect
            .require_target_printed_race
            .as_deref()
            .filter(|race| !race.is_empty())
            && !self.loyal_to(card, Some(race))?
        {
            return Ok(false);
        }
        let definition = self.def(card)?;
        let psi = definition
            .printed_abilities
            .get(AbilityName::Psi)
            .unwrap_or(0);
        if truthy(effect.require_target_mundane) && psi > 0 {
            return Ok(false);
        }
        if truthy(effect.require_target_led_attacking_fleet) {
            let attacking: Vec<&str> = conflict
                .commitments
                .iter()
                .filter(|entry| entry.role == CommitmentRole::Attack)
                .map(|entry| entry.instance_id.as_str())
                .collect();
            if !super::stat_reads::led_fleet_ids(&self.state, card)
                .iter()
                .any(|id| attacking.contains(id))
            {
                return Ok(false);
            }
        }
        if effect
            .ops
            .iter()
            .any(|op| op.op() == "swapAbilitiesFocusEfforts")
        {
            let reader = self.reader();
            let mut reducible = false;
            for ability in ABILITIES {
                if reader.current_ability(card, &definition, ability)? >= 2.0 {
                    reducible = true;
                    break;
                }
            }
            if !reducible {
                return Ok(false);
            }
        }
        if truthy(effect.require_target_printed_psi) && psi <= 0 {
            return Ok(false);
        }
        if truthy(effect.require_ability_used_not_highest) && self.used_highest_ability(card, commitment)? {
            return Ok(false);
        }
        if truthy(effect.unauthorized_scan)
            && (conflict.r#type == "psi" || !self.participated_using_psi(card, commitment, conflict)?)
        {
            return Ok(false);
        }
        if let Some(wanted) = effect.require_ability_used
            && self.used_ability(commitment)? != wanted
        {
            return Ok(false);
        }
        Ok(true)
    }
}
