//! The effect ops and ability fields an activation adds to `applyOps` and the target checks
//! (gameplay spine, milestone 35).

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal},
    sponsor_costs::tension_key,
};
use crate::model::{
    CardInstance, CardType, ConflictStateStatus, DirectedChangeRecord, DirectedChangeRecordKind,
    TurnRuleKind, js,
};
use serde_json::{Value, json};

fn unsupported<T>(path: &'static str) -> EngineResult<T> {
    Err(EngineError::Unsupported(path))
}

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.responseKulanFleets, as `.length > 0`
    pub(super) fn kulan_fleet_listed(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<bool> {
        for card in self.state.instances.values() {
            if card.zone != crate::model::ZoneName::Discard {
                continue;
            }
            let definition = self.def(card)?;
            if definition.primary_type == CardType::Fleet
                && definition.printed_abilities.military.unwrap_or(0) <= 4
                && self.identity_allows(&definition, Some(actor))?
                && self.flagship_control_allowed(card, actor)?
                && self.play_definition_allowed(&definition, Some(actor))?
                && self.fleet_leader_admission_allowed(source, card)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.continuitySheridan with Engine.otherCharacterVersion
    fn continuity_sheridan(&self, card: &CardInstance) -> EngineResult<bool> {
        let Some(base) = self.content.definition("owner:735") else {
            return Ok(false);
        };
        let definition = self.def(card)?;
        if definition.identity_key == base.identity_key {
            return Ok(true);
        }
        if definition.primary_type != CardType::Character
            || base.primary_type != CardType::Character
        {
            return Ok(false);
        }
        if definition
            .personality_key
            .as_deref()
            .is_some_and(|key| !key.is_empty() && base.personality_key.as_deref() == Some(key))
        {
            return Ok(true);
        }
        let first = self.definition_behavior(&definition)?;
        let second = self.definition_behavior(base)?;
        let group = first
            .as_ref()
            .and_then(|b| b.character.as_ref()?.personality_group.as_deref());
        Ok(group.is_some_and(|group| {
            !group.is_empty()
                && second
                    .as_ref()
                    .and_then(|b| b.character.as_ref()?.personality_group.as_deref())
                    == Some(group)
        }))
    }

    /// The `legend` clause of `activatedTargetLegal`: a card is attached to a Sheridan in play.
    pub(super) fn legend_has_sheridan(&self) -> EngineResult<bool> {
        for card in self.state.instances.values() {
            if !self.in_play(card) {
                continue;
            }
            if let Some(host) = card
                .attached_to
                .as_deref()
                .and_then(|id| self.state.instances.get(id))
                && self.in_play(host)
                && self.continuity_sheridan(host)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.fixedRaceTensionDestinations
    pub(super) fn fixed_race_tension_destinations(&self, race: &str) -> Vec<String> {
        let mut destinations: Vec<String> = Vec::new();
        if self.state.civil_war_races.iter().any(|war| war == race) {
            for seat in active_factions(&self.state).filter(|seat| seat.race == race) {
                let political = self.political_race(seat);
                if !destinations.contains(&political) {
                    destinations.push(political);
                }
            }
        }
        if destinations.is_empty() {
            destinations.push(race.to_owned());
        }
        destinations
    }

    // ts: Engine.setTension with Engine.previewTension
    /// A war by overflow, a tension-discard source, an air-tension partner, a diplomatic state
    /// and a defense treaty are refused.
    pub(super) fn set_tension(&mut self, key: &str, proposed: f64) -> EngineResult<()> {
        let proposed = if self
            .state
            .babylon_destroyed_count
            .is_some_and(|count| js::truthy_number(count.0))
        {
            js::max(2.0, proposed)
        } else {
            proposed
        };
        let before = self.state.tensions.get(key).copied().unwrap_or(2) as f64;
        if proposed > 5.0 {
            return unsupported("setTension: above five");
        }
        for card in self.state.instances.values() {
            if !self.in_play(card) {
                continue;
            }
            let behavior = self.behavior(card)?;
            let Some(enhancement) = behavior.as_ref().and_then(|b| b.enhancement.as_ref()) else {
                continue;
            };
            if proposed > before
                && enhancement.tension_discard.is_some()
                && !self.host_text_blanked(card)?
            {
                return unsupported("setTension: a tension discard");
            }
            if enhancement.something_in_air == Some(true) && card.designated_player.is_some() {
                return unsupported("setTension: reconcileAirTensions");
            }
        }
        if self
            .state
            .relations
            .iter()
            .any(|relation| matches!(relation.kind.as_str(), "non-aggression" | "officer-exchange"))
        {
            return unsupported("setTension: expireDiplomaticStates");
        }
        if self
            .state
            .instances
            .values()
            .any(|card| card.defense_treaty.is_some())
        {
            return unsupported("setTension: reconcileDefenseTreaties");
        }
        let after = self.preview_tension(key, before, proposed)?;
        let after = super::helpers::safe_integer(after, "a tension")?;
        self.state.tensions.insert(key.to_owned(), after)?;
        Ok(())
    }

    fn preview_tension(&self, key: &str, before: f64, proposed: f64) -> EngineResult<f64> {
        let (origin, target) = key.split_once("->").unwrap_or((key, ""));
        let race_of = |id: &str| {
            self.state
                .factions
                .iter()
                .find(|seat| seat.faction_id == id)
                .map_or_else(|| id.to_owned(), |seat| seat.race.clone())
        };
        let (from_race, race) = (race_of(origin), race_of(target));
        let averted = proposed > before
            && self
                .active_turn_rules(TurnRuleKind::AvertTension)
                .iter()
                .any(|effect| {
                    effect.race.as_deref() == Some(race.as_str())
                        && effect
                            .from_race
                            .as_deref()
                            .is_none_or(|from| from.is_empty() || from == from_race)
                });
        // ts: clampTension
        let after = if averted {
            before
        } else {
            js::max(1.0, js::min(5.0, proposed))
        };
        if after <= before {
            return Ok(after);
        }
        let mut capped = after;
        for card in self.state.instances.values() {
            if !self.in_play(card) || self.host_text_blanked(card)? {
                continue;
            }
            let behavior = self.behavior(card)?;
            if let Some(cap) = behavior
                .as_ref()
                .and_then(|b| b.enhancement.as_ref()?.tension_cap.as_ref())
                && cap.from == from_race
                && cap.toward == race
            {
                capped = js::min(capped, cap.max.0);
            }
        }
        Ok(js::max(before, capped))
    }

    // ts: Engine.recordTensionChange
    fn record_tension_change(&mut self, key: &str, amount: i64) -> EngineResult<()> {
        if amount == 0 {
            return Ok(());
        }
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let current = self.state.tensions.get(key).copied().unwrap_or(2);
        let record: DirectedChangeRecord = literal(json!({
            "id": format!("chg-{serial}"),
            "kind": "tension",
            "turn": self.state.turn,
            "before": current - amount,
            "tensionKey": key,
            "amount": amount,
            "sequence": self.state.sequence,
            "reversed": false,
        }))?;
        self.state.change_log.push(record);
        Ok(())
    }

    // ts: the raiseTensionRace branch of Engine.finishActivate
    pub(super) fn raise_race_tension(
        &mut self,
        actor: &str,
        race: &str,
    ) -> EngineResult<()> {
        let from = self.political_race(faction(&self.state, actor)?);
        let to = self
            .fixed_race_tension_destinations(race)
            .into_iter()
            .next()
            .ok_or(EngineError::Invariant("a tension destination"))?;
        let key = tension_key(&from, &to);
        let before = self.state.tensions.get(&key).copied().unwrap_or(2);
        self.set_tension(&key, before as f64 + 1.0)?;
        let after = self.state.tensions.get(&key).copied().unwrap_or(2);
        self.record_tension_change(&key, after - before)
    }

    /// The newest change of this kind since the actor's last substantive action.
    fn reversible_change(
        &self,
        actor: &str,
        kind: DirectedChangeRecordKind,
        race: Option<&str>,
    ) -> EngineResult<Option<usize>> {
        let since = faction(&self.state, actor)?.last_substantive_sequence;
        for (index, change) in self.state.change_log.iter().enumerate().rev() {
            if change.kind != kind || change.reversed || change.sequence <= since {
                continue;
            }
            if kind == DirectedChangeRecordKind::Tension {
                if change.tension_key.as_deref().is_some_and(|key| !key.is_empty()) {
                    return Ok(Some(index));
                }
                continue;
            }
            let Some(seat) = change.unrest_seat_id.as_deref().filter(|seat| !seat.is_empty())
            else {
                continue;
            };
            if let Some(race) = race
                && faction(&self.state, seat)?.race != race
            {
                continue;
            }
            return Ok(Some(index));
        }
        Ok(None)
    }

    // ts: the reverseLastTensionChange op of Engine.applyApplicableOps
    pub(super) fn reverse_last_tension_change(&mut self, actor: &str) -> EngineResult<()> {
        let Some(index) =
            self.reversible_change(actor, DirectedChangeRecordKind::Tension, None)?
        else {
            return rejected("There is no tension change to reverse.");
        };
        let change = self
            .state
            .change_log
            .get(index)
            .ok_or(EngineError::Invariant("a tension change"))?;
        let (key, amount) = (
            change
                .tension_key
                .clone()
                .ok_or(EngineError::Invariant("a tension change key"))?,
            change.amount,
        );
        let before = self.state.tensions.get(&key).copied().unwrap_or(2);
        self.set_tension(&key, (before - amount) as f64)?;
        self.mark_change_reversed(index)?;
        let summary = format!("{} reverses a tension change.", self.name(actor));
        self.log("public", &summary, None)
    }

    // ts: the reverseLastUnrestChange op of Engine.applyApplicableOps
    pub(super) fn reverse_last_unrest_change(
        &mut self,
        actor: &str,
        source_id: &str,
        race: Option<&str>,
    ) -> EngineResult<()> {
        let race = race.filter(|race| !race.is_empty());
        let Some(index) =
            self.reversible_change(actor, DirectedChangeRecordKind::Unrest, race)?
        else {
            return rejected("There is no unrest change to reverse.");
        };
        let change = self
            .state
            .change_log
            .get(index)
            .ok_or(EngineError::Invariant("an unrest change"))?;
        let (seat, amount) = (
            change
                .unrest_seat_id
                .clone()
                .ok_or(EngineError::Invariant("an unrest change seat"))?,
            change.amount,
        );
        let proposed = (faction(&self.state, &seat)?.unrest - amount) as f64;
        self.set_unrest(&seat, proposed, source_id, actor)?;
        self.mark_change_reversed(index)?;
        let summary = format!("{} reverses an unrest change.", self.name(actor));
        self.log("public", &summary, None)
    }

    fn mark_change_reversed(&mut self, index: usize) -> EngineResult<()> {
        self.state
            .change_log
            .get_mut(index)
            .ok_or(EngineError::Invariant("a reversed change"))?
            .reversed = true;
        Ok(())
    }

    /// The conflict a conflict op names, or the first initiated one.
    fn op_conflict(&self, targets: &[String]) -> Option<usize> {
        let conflicts = &self.state.conflicts;
        conflicts
            .iter()
            .position(|conflict| Some(&conflict.id) == targets.first())
            .or_else(|| {
                conflicts
                    .iter()
                    .position(|conflict| conflict.status == ConflictStateStatus::Initiated)
            })
    }

    // ts: the grantParticipantHalfDamage op of Engine.applyApplicableOps
    pub(super) fn grant_participant_half_damage(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let Some(index) = self.op_conflict(targets) else {
            return rejected("Choose a conflict.");
        };
        let action_id = self.ongoing_action_id(source_id)?;
        let turn = self.state.turn;
        let conflict = self
            .state
            .conflicts
            .get_mut(index)
            .ok_or(EngineError::Invariant("a conflict"))?;
        if let Some(action_id) = action_id.filter(|id| !id.is_empty()) {
            let grant = literal(json!({
                "actionId": action_id,
                "targetId": conflict.id,
                "generation": 0,
                "turn": turn,
                "kind": "participantHalfDamage",
                "seatId": actor,
            }))?;
            self.state.action_grants.get_or_insert_default().push(grant);
        } else if !conflict.participant_half_damage_seats.iter().any(|seat| seat == actor) {
            conflict.participant_half_damage_seats.push(actor.to_owned());
        }
        Ok(())
    }

    // ts: the cancelConflict op of Engine.applyApplicableOps, with cancelChosenConflict
    pub(super) fn cancel_effect_conflict(&mut self, targets: &[String]) -> EngineResult<()> {
        let Some(index) = self.op_conflict(targets) else {
            return Ok(());
        };
        let conflict = self
            .state
            .conflicts
            .get_mut(index)
            .ok_or(EngineError::Invariant("a conflict"))?;
        if conflict
            .late_conflict_root_id
            .as_deref()
            .is_some_and(|root| !root.is_empty())
        {
            return unsupported("cancelChosenConflict: a late conflict");
        }
        conflict.status = ConflictStateStatus::Canceled;
        conflict.won = None;
        self.log("public", "The conflict is canceled.", None)
    }

    // ts: the suppressTextUntilEot op of Engine.applyApplicableOps
    pub(super) fn suppress_text(
        &mut self,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let any_card = op.get("anyCard").and_then(Value::as_bool) == Some(true);
        let target = targets.first().and_then(|id| self.state.instances.get(id));
        let Some(target) = target else {
            return rejected("Choose a matching card in play.");
        };
        if !self.in_play(target) || (!any_card && !self.is_effective_enhancement(target)?) {
            return rejected("Choose a matching card in play.");
        }
        let behavior = self.behavior(target)?;
        let protected = self.reader().card_irrevocable(target)?
            || behavior.as_ref().is_some_and(|b| {
                b.enhancement.as_ref().is_some_and(|e| {
                    e.presidential_coup == Some(true) || e.cannot_be_blanked == Some(true)
                }) || b
                    .character
                    .as_ref()
                    .is_some_and(|c| c.cannot_be_blanked == Some(true))
            });
        if protected {
            if !any_card {
                return rejected("That enhancement cannot be negated.");
            }
            let summary = format!("{} cannot be blanked.", self.def(target)?.name);
            return self.log("public", &summary, None);
        }
        let (id, seat, generation, host) = (
            target.id.clone(),
            target.controller_seat.clone(),
            target.entry_generation,
            target.attached_to.clone(),
        );
        let serial = self.state.next_serial;
        self.state.next_serial += 1;
        let suppression = format!("text-suppression-{serial}");
        let mut entry = json!({
            "id": suppression,
            "sourceId": source_id,
            "turn": self.state.turn,
            "generation": generation,
        });
        if let Some(action_id) = self.ongoing_action_id(source_id)?
            && let Some(fields) = entry.as_object_mut()
        {
            fields.insert("cardActionId".to_owned(), json!(action_id));
        }
        let entry = literal(entry)?;
        self.state
            .instances
            .get_mut(&id)
            .ok_or(EngineError::Invariant("a suppressed card"))?
            .text_suppressions
            .get_or_insert_default()
            .push(entry);
        self.reconcile_attached_mark_purges()?;
        self.record_benefit(json!({
            "kind": "textSuppression",
            "seatId": seat,
            "amount": 1,
            "targetInstanceId": id,
            "targetEntryGeneration": generation,
            "combatRestrictionId": suppression,
        }))?;
        if let Some(host) = host
            && self.state.instances.get(&host).is_some_and(|card| self.in_play(card))
        {
            self.check_neutralization(&host)?;
        }
        Ok(())
    }

    // ts: Engine.participantWeapons
    pub(super) fn participant_weapons(&self, conflict_id: &str) -> EngineResult<Vec<String>> {
        let conflict = self
            .state
            .conflicts
            .iter()
            .find(|conflict| conflict.id == conflict_id)
            .ok_or(EngineError::Invariant("a weapons conflict"))?;
        let mut hosts = Vec::new();
        for entry in &conflict.commitments {
            if let Some(host) = self.state.instances.get(&entry.instance_id)
                && self.in_play(host)
                && self.def(host)?.primary_type == CardType::Character
                && entry
                    .entry_generation
                    .is_none_or(|generation| generation == host.entry_generation)
                && super::helpers::action_active(&self.state, entry.card_action_id.as_deref())
            {
                hosts.push(entry.instance_id.as_str());
            }
        }
        let mut weapons = Vec::new();
        for card in self.state.instances.values() {
            if card
                .attached_to
                .as_deref()
                .is_some_and(|host| hosts.contains(&host))
                && self.in_play(card)
            {
                let definition = self.def(card)?;
                // `/\bweapon\b/i`
                if definition.primary_type == CardType::Enhancement
                    && definition.bold_traits.iter().any(|name| {
                        name.to_lowercase()
                            .split(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
                            .any(|word| word == "weapon")
                    })
                {
                    weapons.push(card.id.clone());
                }
            }
        }
        Ok(weapons)
    }
}
