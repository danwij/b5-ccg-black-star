//! Reversing an event play (Not Meant to Be; gameplay spine, milestone 27): which plays can be
//! reversed, the menu and prompt previews, and the reversal of the recorded operations. An
//! operation of a kind that is not translated is refused.

use super::{
    Engine,
    conflict_rewards::DISCARDED_ENTRY_FIELDS,
    error::{EngineError, EngineResult},
    declare_choices::set_mark,
    helpers::faction,
};
use crate::model::{
    AbilityName, CardInstance, EventPlayRecord, OperationKind, OperationRecord,
    OperationRecordSponsorActionReceipt, OperationRecordSponsorActionReceiptFromZone,
    OperationRecordSponsorActionReceiptMode, ZoneName,
};
use serde_json::{Value, json};

fn rejected<T>(message: impl Into<String>) -> EngineResult<T> {
    Err(EngineError::Rejected(message.into()))
}

// ts: Engine.entryReversalOperation
pub(crate) fn entry_reversal_operation(op: &OperationRecord) -> bool {
    let origin = op
        .entry_origin
        .and_then(|origin| super::sponsor_costs::js_name(&origin));
    let origin = origin.as_deref();
    matches!(
        op.kind,
        OperationKind::MonitoredSource
            | OperationKind::HandReductionReversal
            | OperationKind::EventEntry
            | OperationKind::EventRotation
            | OperationKind::CardReturn
    ) || op.kind == OperationKind::EventZoneChange && origin == Some("discard")
        || origin == Some("hand")
            && matches!(
                op.kind,
                OperationKind::HandDiscard | OperationKind::DiscardRetrieval
            )
}

impl Engine {
    fn operation(&self, id: &str) -> Option<&OperationRecord> {
        self.state.operations.iter().find(|op| op.id == id)
    }

    // ts: Engine.eventIrreversibleReason
    pub(super) fn event_irreversible_reason(&self, play: &EventPlayRecord) -> EngineResult<Option<String>> {
        let mut protected = false;
        for id in &play.operation_ids {
            if let Some(op) = self.operation(id)
                && op.kind == OperationKind::MarkGrant
                && op.amount > 0
                && let Some(mark) = op.mark
                && self.purge_mark_blocked(mark)?
            {
                protected = true;
            }
        }
        if let Some(reason) = play.irreversible_reason.clone() {
            return Ok(Some(reason));
        }
        if protected {
            return Ok(Some("A granted mark cannot be purged (R2:p82:e6).".to_owned()));
        }
        if let Some(seat) = play
            .irrevocable_while_target_drakh_seat
            .as_deref()
            .filter(|seat| !seat.is_empty())
            && play.turn == Some(self.state.turn)
            && faction(&self.state, seat)?.drakh
        {
            return Ok(Some("Irrevocable while targeting a Drakh player.".to_owned()));
        }
        Ok(None)
    }

    // ts: Engine.eligibleReversiblePlays
    pub(crate) fn eligible_reversible_plays(
        &self,
        actor: &str,
    ) -> EngineResult<Vec<&EventPlayRecord>> {
        let since = self
            .state
            .last_chance_sequence
            .get(actor)
            .copied()
            .unwrap_or(-1);
        let mut plays = Vec::new();
        for play in &self.state.event_plays {
            if play.sequence > since
                && !play.reversed
                && self
                    .event_irreversible_reason(play)?
                    .is_none_or(|reason| reason.is_empty())
            {
                plays.push(play);
            }
        }
        Ok(plays)
    }

    // ts: Engine.reversalChoices
    pub(crate) fn reversal_choices(
        &self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<Vec<&EventPlayRecord>> {
        let mut plays = self.eligible_reversible_plays(actor)?;
        plays.retain(|play| {
            play.definition_id != card.definition_id
                || play
                    .operation_ids
                    .iter()
                    .any(|id| self.operation(id).is_some_and(entry_reversal_operation))
        });
        Ok(plays)
    }

    // ts: Engine.reversalOperationPreview
    #[expect(
        clippy::wildcard_enum_match_arm,
        reason = "every other kind leaves the preview incomplete"
    )]
    pub(super) fn reversal_operation_preview(&self, ids: &[String]) -> EngineResult<(Vec<Value>, bool)> {
        let mut effects = Vec::new();
        let mut fully = true;
        for op in ids.iter().filter_map(|id| self.operation(id)) {
            if op.reversed || !op.reversible {
                continue;
            }
            let target = op
                .target_instance_id
                .as_deref()
                .and_then(|id| self.state.instances.get(id));
            match op.kind {
                OperationKind::GainInfluence => {
                    let rating = faction(&self.state, &op.seat_id)?.influence_rating;
                    effects.push(json!({
                        "kind": "influence",
                        "seatId": op.seat_id,
                        "amount": -op.amount.min((rating - 3).max(0)),
                    }));
                }
                OperationKind::LoseInfluence => effects.push(
                    json!({ "kind": "influence", "seatId": op.seat_id, "amount": op.amount }),
                ),
                OperationKind::PowerBonus => effects.push(
                    json!({ "kind": "power", "seatId": op.seat_id, "amount": -op.amount }),
                ),
                OperationKind::ShadowInfluence | OperationKind::VorlonInfluence => {
                    let shadow = op.kind == OperationKind::ShadowInfluence;
                    let recorded = self
                        .state
                        .temporary_elder_influence
                        .iter()
                        .flatten()
                        .any(|entry| entry.operation_id.as_deref() == Some(op.id.as_str()));
                    if op.temporary_elder != Some(true) || recorded {
                        let total = if shadow {
                            self.state.shadow_influence
                        } else {
                            self.state.vorlon_influence
                        };
                        effects.push(json!({
                            "kind": "elder",
                            "seatId": op.seat_id,
                            "mark": if shadow { "shadow" } else { "vorlon" },
                            "amount": -op.amount.min(total),
                        }));
                    }
                }
                OperationKind::MarkGrant if op.mark.is_some() => {
                    let mark = op.mark.ok_or(EngineError::Invariant("a mark grant"))?;
                    match target {
                        Some(card)
                            if self.in_play(card)
                                && !card.face_down
                                && op
                                    .target_entry_generation
                                    .is_none_or(|entry| card.entry_generation == entry) =>
                        {
                            if op.removed_printed.is_some_and(|amount| amount != 0) {
                                fully = false;
                            } else {
                                let held = card.marks.get(mark).unwrap_or(0);
                                effects.push(json!({
                                    "kind": "mark",
                                    "seatId": card.controller_seat,
                                    "targetRef": card.id,
                                    "mark": mark,
                                    "amount": -op.amount.min(held),
                                }));
                            }
                        }
                        Some(card) if card.face_down => fully = false,
                        _ => {}
                    }
                }
                OperationKind::Damage | OperationKind::DamageRemoval => {
                    if let Some(card) = target
                        && self.in_play(card)
                        && !card.face_down
                        && Some(card.entry_generation) == op.target_entry_generation
                    {
                        let amount = if op.kind == OperationKind::DamageRemoval {
                            op.amount
                        } else {
                            let held = if op.severe_damage == Some(true) {
                                card.severe_damage
                            } else {
                                card.normal_damage
                            };
                            -op.amount.min(held)
                        };
                        effects.push(json!({
                            "kind": "damage",
                            "seatId": card.controller_seat,
                            "targetRef": card.id,
                            "amount": amount,
                        }));
                    }
                }
                _ => fully = false,
            }
        }
        Ok((effects, fully))
    }

    // ts: Engine.reversalPreviews
    /// `None` for an event that reverses nothing.
    pub(crate) fn reversal_previews(
        &self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<Option<Vec<Value>>> {
        let reverses = self.behavior(card)?.is_some_and(|b| {
            b.event
                .as_ref()
                .is_some_and(|e| e.ops.iter().any(|op| op.op() == "reverseEventPlay"))
        });
        if !reverses {
            return Ok(None);
        }
        let mut quotes = Vec::new();
        for play in self.reversal_choices(actor, card)? {
            let (effects, fully) = self.reversal_operation_preview(&play.operation_ids)?;
            let cost = self.event_influence_cost(actor, card, Some(&play.id))?;
            quotes.push(json!({
                "playId": play.id,
                "influenceCost": super::participation::number(cost)?,
                "fullyModeled": fully,
                "effects": effects,
            }));
        }
        Ok(Some(quotes))
    }

    // ts: Engine.reverseEventPlay
    pub(crate) fn reverse_event_play(
        &mut self,
        actor: &str,
        play_id: Option<&str>,
        source_id: Option<&str>,
    ) -> EngineResult<()> {
        let found = self
            .state
            .event_plays
            .iter()
            .find(|play| Some(play.id.as_str()) == play_id && !play.reversed);
        let Some(play) = found.cloned() else {
            return rejected("That event play cannot be reversed.");
        };
        if let Some(reason) = self
            .event_irreversible_reason(&play)?
            .filter(|reason| !reason.is_empty())
        {
            return rejected(reason);
        }
        if !self
            .eligible_reversible_plays(actor)?
            .iter()
            .any(|entry| entry.id == play.id)
        {
            return rejected("That event was not played since your last act.");
        }
        let mut recipients: Vec<String> = Vec::new();
        for id in &play.operation_ids {
            let Some(op) = self.operation(id) else {
                continue;
            };
            if let Some(target) = op.target_instance_id.as_ref()
                && !recipients.contains(target)
            {
                recipients.push(target.clone());
            }
            if op.reversed || !op.reversible {
                continue;
            }
            if op.kind == OperationKind::GainInfluence {
                let (seat, amount) = (op.seat_id.clone(), op.amount);
                self.lose_rating(&seat, amount as f64, 3.0)?;
                self.mark_reversed(id)?;
                continue;
            }
            let start = self.state.operations.len();
            self.reverse_benefit(id, true)?;
            let turn = self.state.turn;
            if let Some(source_id) = source_id {
                for gain in self.state.operations.iter_mut().skip(start) {
                    if gain.kind == OperationKind::GainInfluence {
                        gain.source_instance_id = Some(source_id.to_owned());
                        gain.effect_turn = Some(turn);
                    }
                }
            }
        }
        self.release_stale_leaderships(&play)?;
        for id in &recipients {
            if self.state.instances.get(id).is_some_and(|card| {
                matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
            }) {
                self.check_neutralization(id)?;
            }
        }
        if let Some(entry) = self
            .state
            .event_plays
            .iter_mut()
            .find(|entry| entry.id == play.id)
        {
            entry.reversed = true;
        }
        if play.recycled_to_hand == Some(true)
            && let Some(id) = play.source_instance_id.as_deref().filter(|id| !id.is_empty())
            && self.state.instances.get(id).is_some_and(|recycled| {
                recycled.zone == ZoneName::Hand
                    && recycled.owner_seat == play.player_seat
                    && Some(recycled.entry_generation) == play.source_entry_generation
                    && play.recycled_hand_key.as_ref() == Some(&recycled.secret_key)
            })
        {
            self.move_zone(id, ZoneName::Discard)?;
            let recycled = self.instance_mut(id)?;
            recycled.face_down = false;
            recycled.controller_seat = recycled.owner_seat.clone();
        }
        if play.hand_reduction_seat.as_deref().is_some_and(|seat| !seat.is_empty()) {
            self.record_benefit(json!({
                "kind": "handReductionReversal", "seatId": play.player_seat, "amount": 1, "ruleEffectId": play.id,
            }))?;
        }
        self.discard_reversed_lasting_event(&play)?;
        let name = self
            .content
            .definition(&play.definition_id)
            .map_or_else(|| "an event".to_owned(), |definition| definition.name.clone());
        let summary = format!("{} reverses {name} (Not Meant to Be).", self.name(actor));
        self.log("public", &summary, None)
    }

    /// A reversed event that stayed in play until the end of the turn is discarded.
    fn discard_reversed_lasting_event(&mut self, play: &EventPlayRecord) -> EngineResult<()> {
        let Some(source) = play
            .source_instance_id
            .as_deref()
            .and_then(|id| self.state.instances.get(id))
        else {
            return Ok(());
        };
        let latest = self
            .state
            .event_plays
            .iter()
            .rev()
            .find(|entry| entry.source_instance_id.as_deref() == Some(source.id.as_str()));
        let stays = latest.is_some_and(|entry| entry.id == play.id)
            && play.source_entry_generation == Some(source.entry_generation)
            && self.behavior(source)?.is_some_and(|b| {
                b.event
                    .as_ref()
                    .is_some_and(|e| e.stays_until_end_of_turn == Some(true))
            })
            && self.in_play(source);
        if stays {
            let id = source.id.clone();
            self.remove_instance(&id, ZoneName::Discard)?;
        }
        Ok(())
    }

    // ts: reverseActionDisposition (action-lifetime.ts).
    pub(super) fn reverse_ready_disposition(&mut self, receipt: &crate::model::ReadyActionReceiptDispositions) -> bool {
        if self.state.instances.get(&receipt.source_id)
            .is_none_or(|source| source.entry_generation != receipt.generation)
        {
            return false;
        }
        let Some(action) = self.state.source_actions.iter_mut().flatten()
            .find(|action| action.id == receipt.action_id)
        else {
            return false;
        };
        if action.source_id != receipt.source_id || action.generation != receipt.generation
            || action.disposition_revision != Some(receipt.revision)
            || action.canceled != receipt.after.canceled || action.preserved != receipt.after.preserved
        {
            return false;
        }
        action.disposition_revision = Some(receipt.revision + 1);
        action.canceled = receipt.before.canceled;
        action.preserved = receipt.before.preserved;
        true
    }

    // ts: Engine.reverseReadyAction. Restore only effects recorded by the current entry.
    pub(super) fn reverse_ready_action(&mut self, receipt: &crate::model::ReadyActionReceipt) -> EngineResult<()> {
        if !receipt.applied || receipt.turn != self.state.turn
            || !self.state.instances.get(&receipt.target_id).is_some_and(|target|
                target.entry_generation == receipt.generation && self.in_play(target))
        {
            return Ok(());
        }
        if let Some(id) = receipt.guard_id.as_deref()
            && let Some(guards) = self.instance_mut(&receipt.target_id)?.participation_guards.as_mut()
        {
            guards.retain(|guard| guard.id != id);
        }
        if let Some(id) = receipt.ban_id.as_deref()
            && let Some(bans) = self.state.action_bans.as_mut()
        {
            bans.retain(|ban| ban.id != id);
        }
        let restored: std::collections::BTreeSet<&str> = receipt.dispositions.iter()
            .filter(|disposition| self.reverse_ready_disposition(disposition))
            .map(|disposition| disposition.action_id.as_str())
            .collect();
        for saved in receipt.canceled_commitments.iter().flatten() {
            let entry = &saved.entry;
            let member_live = self.state.instances.get(&entry.instance_id).is_some_and(|member|
                self.in_play(member) && entry.entry_generation.is_none_or(|generation| member.entry_generation == generation)
            );
            if !member_live || entry.card_action_id.as_deref().is_some_and(|id|
                !id.is_empty() && !restored.contains(id)
                    && !(receipt.withdrawn == Some(true)
                        && receipt.latest_action_id.as_deref().is_some_and(|latest| restored.contains(latest))
                        && super::helpers::action_active(&self.state, Some(id)))
            ) {
                continue;
            }
            if let Some(conflict) = self.state.conflicts.iter_mut().find(|conflict| conflict.id == saved.conflict_id)
                && !conflict.commitments.iter().any(|other| other.instance_id == entry.instance_id
                    && other.role == entry.role && other.leading_fleet_id == entry.leading_fleet_id)
            {
                conflict.commitments.push(entry.clone());
            }
        }
        let latest = self.latest_card_action(&receipt.target_id, receipt.generation);
        if latest.map(|record| record.id.as_str()) == receipt.latest_action_id.as_deref()
            && self.instance(&receipt.target_id)?.rotation_sequence == receipt.rotation_sequence
        {
            let boost = latest.and_then(|record| record.boost.clone());
            let target = self.instance_mut(&receipt.target_id)?;
            target.rotated = true;
            if target.sustained_ability.is_none() {
                target.sustained_ability = boost.map(Box::new);
            }
        }
        Ok(())
    }

    fn mark_reversed(&mut self, id: &str) -> EngineResult<()> {
        self.state
            .operations
            .iter_mut()
            .find(|op| op.id == id)
            .ok_or(EngineError::Invariant("a reversed operation is missing"))?
            .reversed = true;
        Ok(())
    }

    // ts: Engine.reverseBenefit, with eventRestorationGain and no seat to grant to
    /// `restoration` is TypeScript's `eventRestorationGain`: an event reversal records the
    /// restored entries and rotations as gains of its own.
    pub(super) fn reverse_benefit(&mut self, id: &str, restoration: bool) -> EngineResult<()> {
        let Some(op) = self.operation(id).cloned() else {
            return Ok(());
        };
        if self.reverse_entry(op, restoration, None)? {
            self.mark_reversed(id)?;
        }
        Ok(())
    }

    // ts: Engine.reverseBenefit(entry, grantToSeat): the benefit goes to `grant` (Stealing the Spotlight).
    pub(super) fn steal_benefit(&mut self, id: &str, grant: &str) -> EngineResult<()> {
        let Some(op) = self.operation(id).cloned() else {
            return Ok(());
        };
        if self.reverse_entry(op, false, Some(grant))? {
            self.mark_reversed(id)?;
        }
        Ok(())
    }

    // ts: Engine.resolveStealInitiatorNonInfluenceBenefits
    pub(super) fn steal_initiator_non_influence_benefits(&mut self, actor: &str) -> EngineResult<()> {
        let conflict = self.current_resolving()?.or_else(|| {
            self.state.conflicts.iter().find(|conflict| conflict.status == crate::model::ConflictStateStatus::Resolved)
        }).ok_or_else(|| EngineError::Rejected("There is no resolving conflict.".to_owned()))?;
        let (conflict_id, initiator) = (conflict.id.clone(), conflict.initiator_seat.clone());
        let ids: Vec<String> = self.state.operations.iter().map(|op| op.id.clone()).collect();
        let mut count = 0;
        for id in ids {
            let Some(op) = self.operation(&id) else { continue };
            // ts: Engine.isInfluenceBenefitKind
            let influence = matches!(
                op.kind,
                OperationKind::GainInfluence | OperationKind::LoseInfluence | OperationKind::BabylonInfluence
                    | OperationKind::ShadowInfluence | OperationKind::VorlonInfluence
            );
            // ts: Engine.benefitBelongsToConflict
            let belongs = op.conflict_id.as_deref() == Some(conflict_id.as_str())
                || op.aftermath_play_id.as_ref().is_some_and(|play_id| {
                    self.state.aftermath_plays.iter().any(|play| &play.id == play_id && play.conflict_id == conflict_id)
                });
            if op.reversed || !op.reversible || op.reaction_faction_ready_skip.is_some() || influence
                || op.seat_id != initiator || !belongs
            {
                continue;
            }
            self.steal_benefit(&id, actor)?;
            count += 1;
        }
        let name = self.name(actor);
        let message = if count > 0 {
            format!("{name} steals {count} non-influence benefit(s) from the initiator.")
        } else {
            format!("{name} finds no non-influence benefits to steal.")
        };
        self.log("public", &message, None)
    }

    /// reverseBenefit on a record that is not in the state (a case passes one inline): TypeScript sets
    /// `reversed` on that object only, so no stored operation is marked.
    pub(super) fn reverse_detached_benefit(&mut self, op: OperationRecord) -> EngineResult<()> {
        self.reverse_entry(op, false, None).map(|_| ())
    }

    /// Returns whether the operation is now reversed.
    #[expect(
        clippy::wildcard_enum_match_arm,
        reason = "every other kind is refused"
    )]
    fn reverse_entry(&mut self, op: OperationRecord, restoration: bool, grant: Option<&str>) -> EngineResult<bool> {
        if op.reversed || !op.reversible {
            return Ok(false);
        }
        if op.kind == OperationKind::ReadyAction && let Some(receipt) = op.ready_receipt.as_ref() {
            self.reverse_ready_action(receipt)?;
            return Ok(true);
        }
        if op.kind == OperationKind::SponsorAction
            && let Some(receipt) = op.sponsor_action_receipt.as_ref()
        {
            self.reverse_sponsor_action(&op, receipt)?;
            return Ok(true);
        }
        let turn = self.state.turn;
        let target = op.target_instance_id.as_deref();
        let same_entry = |card: &CardInstance| {
            op.target_entry_generation == Some(card.entry_generation)
        };
        let any_entry = |card: &CardInstance| {
            op.target_entry_generation
                .is_none_or(|entry| entry == card.entry_generation)
        };
        let live = target.and_then(|id| self.state.instances.get(id));
        match op.kind {
            OperationKind::GainInfluence => {
                let origin = if op.aftermath_play_id.is_some() { None } else { op.conflict_id.clone() };
                self.lose_rating_from(&op.seat_id, op.amount as f64, 3.0, Some(origin))?;
            }
            OperationKind::LoseInfluence => {
                let intercepted = self.state.phase == crate::model::PhaseName::Action
                    && self.state.zathras_effects.iter().flatten().any(|effect| {
                        effect.kind == crate::model::NextCardCostOrRestoreTextOrInterceptInfluence::InterceptInfluence
                            && effect.turn == turn
                            && super::helpers::action_active(&self.state, effect.card_action_id.as_deref())
                    });
                if restoration || intercepted {
                    self.gain_under_policies(&op.seat_id, op.amount as f64, None, None)?;
                } else {
                    self.faction_mut(&op.seat_id)?.influence_rating += op.amount;
                }
                let applied = op.ordinary_applied.unwrap_or(0);
                self.faction_mut(&op.seat_id)?.applied_influence += applied;
            }
            OperationKind::OppositionPermission => {
                if let (Some(conflict_id), Some(ability)) = (op.target_conflict_id.as_deref(), op.ability) {
                    let remaining = self.state.operations.iter().filter(|entry| {
                        entry.id != op.id && entry.kind == OperationKind::OppositionPermission
                            && entry.target_conflict_id.as_deref() == Some(conflict_id)
                            && entry.ability == Some(ability) && !entry.reversed
                    });
                    let opposition = op.opposition_baseline == Some(true) || remaining.clone().next().is_some();
                    let half = op.half_opposition_baseline == Some(true)
                        || remaining.clone().any(|entry| entry.half_opposition_grant == Some(true));
                    if let Some(conflict) = self.state.conflicts.iter_mut().find(|conflict| conflict.id == conflict_id) {
                        for (abilities, keep) in [
                            (&mut conflict.alternate_opposition_abilities, opposition),
                            (&mut conflict.half_alternate_opposition_abilities, half),
                        ] {
                            let abilities = abilities.get_or_insert_default();
                            abilities.retain(|candidate| *candidate != ability);
                            if keep {
                                abilities.push(ability);
                            }
                        }
                    }
                }
            }
            OperationKind::ConflictParticipationMark => {
                if let Some(grant_id) = op.combat_restriction_id.as_deref() {
                    if let Some(conflict) = self.state.conflicts.iter_mut()
                        .find(|conflict| Some(conflict.id.as_str()) == op.target_conflict_id.as_deref())
                    {
                        conflict.participation_mark_grants.get_or_insert_default().retain(|grant| grant.id != grant_id);
                    }
                    for host in self.state.instances.values_mut() {
                        if let Some(grants) = host.contextual_mark_grants.as_mut() {
                            grants.retain(|grant| grant.id != grant_id && grant.origin_id.as_deref() != Some(grant_id));
                        }
                    }
                }
            }
            OperationKind::ConflictDiscard => {
                if let (Some(saved), Some(card)) = (op.discarded_conflict.as_ref(), live)
                    && card.zone == ZoneName::Discard
                    && self.state.conflicts.iter().any(|conflict| {
                        conflict.id == saved.id && conflict.status == crate::model::ConflictStateStatus::Canceled
                    })
                {
                    let id = card.id.clone();
                    self.conflict_mut(&saved.id)?.status = saved.status;
                    self.move_zone(&id, saved.zone)?;
                    self.instance_mut(&id)?.face_down = saved.face_down;
                }
            }
            OperationKind::Chaos if target.is_some() => {
                if let Some(card) = live.filter(|card| same_entry(card) && self.in_play(card)) {
                    let id = card.id.clone();
                    let host = self.instance_mut(&id)?;
                    host.chaos = (host.chaos - op.amount).max(0);
                }
            }
            OperationKind::AttackResistance if target.is_some() => {
                if let Some(card) = live.filter(|card| same_entry(card) && self.in_play(card))
                    && op.effect_turn == Some(turn)
                {
                    let id = card.id.clone();
                    let host = self.instance_mut(&id)?;
                    host.attack_damage_resist_until_eot = Some((host.attack_damage_resist_until_eot.unwrap_or(0) - op.amount).max(0));
                }
            }
            OperationKind::ForcedRotation => {
                let restore = live.is_some_and(|card| {
                    self.in_play(card)
                        && same_entry(card)
                        && op.effect_sequence == card.rotation_sequence
                        && op.effect_turn == Some(turn)
                });
                if restore && let Some(id) = target {
                    self.instance_mut(id)?.rotated = false;
                }
            }
            OperationKind::ConflictModifier => {
                let modifier = self.state.conflicts.iter_mut()
                    .find(|conflict| Some(conflict.id.as_str()) == op.target_conflict_id.as_deref())
                    .and_then(|conflict| conflict.modifiers.iter_mut().flatten()
                        .find(|modifier| Some(modifier.id.as_str()) == op.rule_effect_id.as_deref()));
                if let Some(modifier) = modifier {
                    modifier.canceled = Some(op.amount > 0);
                    self.record_benefit(json!({
                        "kind": "conflictModifier", "seatId": op.seat_id, "amount": -op.amount,
                        "ruleEffectId": op.rule_effect_id, "targetConflictId": op.target_conflict_id,
                    }))?;
                }
            }
            OperationKind::ConflictStrength => {
                if let Some(conflict) = self.state.conflicts.iter_mut().find(|c| {
                    Some(c.id.as_str()) == op.target_conflict_id.as_deref()
                }) {
                    let kept = conflict
                        .strength_adjustments
                        .take()
                        .unwrap_or_default()
                        .into_iter()
                        .filter(|effect| Some(effect.id.as_str()) != op.rule_effect_id.as_deref())
                        .collect();
                    conflict.strength_adjustments = Some(kept);
                }
            }
            OperationKind::Damage if target.is_some() => {
                if live.is_some_and(|card| same_entry(card) && self.in_play(card))
                    && let Some(id) = target
                {
                    let card = self.instance_mut(id)?;
                    if op.severe_damage == Some(true) {
                        card.severe_damage = (card.severe_damage - op.amount).max(0);
                    } else {
                        card.normal_damage = (card.normal_damage - op.amount).max(0);
                    }
                }
            }
            OperationKind::TextSuppression => {
                if let Some(id) = target.filter(|id| !id.is_empty())
                    && live.is_some_and(same_entry)
                {
                    let receipt_id = op.combat_restriction_id.as_deref();
                    self.instance_mut(id)?
                        .text_suppressions
                        .get_or_insert_default()
                        .retain(|effect| Some(effect.id.as_str()) != receipt_id);
                }
            }
            OperationKind::NeutralizationState => {
                if let Some(id) = target
                    && live.is_some_and(|card| {
                        self.in_play(card)
                            && same_entry(card)
                            && Some(card.neutralized) == op.neutralization_after
                            && card.neutralized_at_sequence == op.neutralization_sequence
                    })
                {
                    let before = op.neutralization_before.ok_or({
                        EngineError::Invariant("a neutralization reversal without its prior state")
                    })?;
                    self.instance_mut(id)?.neutralized = before;
                }
            }
            OperationKind::DamageRemoval if target.is_some() => {
                if live.is_some_and(|card| self.in_play(card) && same_entry(card))
                    && let Some(id) = target
                {
                    let card = self.instance_mut(id)?;
                    if op.severe_removal == Some(true) {
                        card.severe_damage += op.amount;
                    } else {
                        card.normal_damage += op.amount;
                        card.last_normal_damage_turn = Some(turn);
                    }
                    if op.repair_removal == Some(true) && op.effect_turn == Some(turn) {
                        let removed = card.normal_damage_removed_this_turn.unwrap_or(0);
                        card.normal_damage_removed_this_turn = Some((removed - op.amount).max(0));
                    }
                    self.check_neutralization(id)?;
                }
            }
            OperationKind::HandDiscard if target.is_some() => {
                let back = live.is_some_and(|card| {
                    card.zone == ZoneName::Discard
                        && card.owner_seat == op.seat_id
                        && same_entry(card)
                });
                if back && let Some(id) = target {
                    self.return_discarded_card(id, &op, restoration)?;
                }
            }
            OperationKind::EventZoneChange if target.is_some() => {
                self.reverse_zone_change(&op, restoration)?;
            }
            OperationKind::PowerBonus => {
                self.faction_mut(&op.seat_id)?.power_bonus -= op.amount;
                if let Some(grant) = grant {
                    self.faction_mut(grant)?.power_bonus += op.amount;
                }
            }
            OperationKind::MarkGrant if op.mark.is_some() && target.is_some() => {
                let mark = op.mark.ok_or(EngineError::Invariant("a mark grant"))?;
                if live.is_some_and(any_entry)
                    && let Some(id) = target
                {
                    let printed = op.removed_printed.unwrap_or(0);
                    let card = self.instance_mut(id)?;
                    let held = card.marks.get(mark).unwrap_or(0);
                    set_mark(&mut card.marks, mark, (held - op.amount - printed).max(0));
                    if printed != 0 {
                        let purged = card.purged_printed_marks.get_or_insert_with(|| Box::new(crate::model::PublicCardMarks {
                            conspiracy: None, destiny: None, doom: None, strife: None, shadow: None, vorlon: None,
                        }));
                        let held = purged.get(mark).unwrap_or(0);
                        set_mark(purged, mark, (held - printed).max(0));
                    }
                }
                if let Some(grant) = grant {
                    let ambassador = self.ambassador_card(faction(&self.state, grant)?).map(|card| card.id.clone());
                    let dest = match ambassador {
                        Some(id) => Some(id),
                        None => {
                            let mut found = None;
                            for card in super::helpers::controlled(&self.state.instances, grant) {
                                if self.def(card)?.primary_type == crate::model::CardType::Character {
                                    found = Some(card.id.clone());
                                    break;
                                }
                            }
                            found
                        }
                    };
                    if let Some(dest) = dest {
                        let source = op.source_instance_id.as_deref()
                            .filter(|source| self.state.instances.contains_key(*source))
                            .unwrap_or(&dest).to_owned();
                        let add = super::helpers::literal(json!({"op": "addMark", "mark": mark, "amount": op.amount}))?;
                        self.apply_ops(grant, &source, &[add], &[dest])?;
                    }
                }
            }
            OperationKind::ContinuousAbility
                if op.ability.is_some()
                    && target.is_some()
                    && !(super::sponsor_costs::js_name(&op.until).as_deref()
                        == Some("endOfTurn")
                        && op.effect_turn.is_some_and(|effect| effect != turn)) =>
            {
                if live.is_some_and(any_entry)
                    && let Some(id) = target
                {
                    let card = self.instance_mut(id)?;
                    let index = card.continuous.iter().position(|modifier| {
                        Some(modifier.ability) == op.ability
                            && modifier.amount == op.amount
                            && Some(&modifier.source_id) == op.source_instance_id.as_ref()
                    });
                    if let Some(index) = index {
                        card.continuous.remove(index);
                    }
                }
                if let Some(grant) = grant
                    && let Some(dest) = self.ambassador_card(faction(&self.state, grant)?).map(|card| card.id.clone())
                    && let Some(ability) = op.ability
                {
                    let modifier = crate::model::ContinuousMod {
                        assistant_printed_extra: None, card_action_id: None, after_modifiers: op.after_modifiers,
                        family: None, requires_existing_psi: None, sustain_action_id: None, source_generation: None,
                        ability, amount: op.amount,
                        until: op.until.unwrap_or(crate::model::ContinuousModUntil::EndOfTurn),
                        source_id: op.source_instance_id.clone().unwrap_or_else(|| dest.clone()),
                        creates_psi: op.creates_psi == Some(true), per_mark: None, per_mark_amount: None,
                    };
                    self.instance_mut(&dest)?.continuous.push(modifier);
                }
            }
            OperationKind::PrintedAbility if op.ability.is_some() && target.is_some() => {
                let ability = op.ability.ok_or(EngineError::Invariant("an ability"))?;
                if live.is_some_and(any_entry)
                    && let Some(id) = target
                {
                    let card = self.instance_mut(id)?;
                    let delta = &mut card.printed_delta;
                    let slot = match ability {
                        AbilityName::Diplomacy => &mut delta.diplomacy,
                        AbilityName::Intrigue => &mut delta.intrigue,
                        AbilityName::Military => &mut delta.military,
                        AbilityName::Psi => &mut delta.psi,
                        AbilityName::Leadership => &mut delta.leadership,
                    };
                    *slot = Some(slot.unwrap_or(0) - op.amount);
                }
                if let Some(grant) = grant
                    && let Some(dest) = self.ambassador_card(faction(&self.state, grant)?).map(|card| card.id.clone())
                {
                    let delta = &mut self.instance_mut(&dest)?.printed_delta;
                    let slot = match ability {
                        AbilityName::Diplomacy => &mut delta.diplomacy,
                        AbilityName::Intrigue => &mut delta.intrigue,
                        AbilityName::Military => &mut delta.military,
                        AbilityName::Psi => &mut delta.psi,
                        AbilityName::Leadership => &mut delta.leadership,
                    };
                    *slot = Some(slot.unwrap_or(0) + op.amount);
                }
            }
            OperationKind::ScheduledInfluence => {
                let seat = self.faction_mut(&op.seat_id)?;
                let rule = op.rule_effect_id.as_deref();
                let spent = seat
                    .scheduled_influence
                    .iter()
                    .flatten()
                    .find(|grant| Some(grant.id.as_str()) == rule)
                    .filter(|grant| {
                        grant.activated == Some(true)
                            && grant.purpose.is_none()
                            && grant.turn == turn
                    })
                    .map(|grant| grant.remaining.unwrap_or(grant.amount));
                if let Some(spent) = spent {
                    seat.temporary_influence = (seat.temporary_influence - spent).max(0);
                }
                let kept = seat
                    .scheduled_influence
                    .take()
                    .unwrap_or_default()
                    .into_iter()
                    .filter(|grant| Some(grant.id.as_str()) != rule)
                    .collect();
                seat.scheduled_influence = Some(kept);
            }
            OperationKind::TraitGrant => {
                if let Some(target) = live.filter(|card| same_entry(card)) {
                    let target_id = target.id.clone();
                    if let Some(grants) = self.instance_mut(&target_id)?.acquired_traits.as_mut() {
                        grants.retain(|grant| Some(grant.id.as_str()) != op.rule_effect_id.as_deref());
                    }
                }
            }
            OperationKind::CouncilSuccessPenalty => {
                if let Some(penalties) = self.state.council_conflict_penalties.as_mut() {
                    penalties.retain(|penalty| Some(penalty.id.as_str()) != op.rule_effect_id.as_deref());
                }
            }
            OperationKind::CouncilAbstention => {
                if let Some(rules) = self.state.council_abstentions.as_mut() {
                    rules.retain(|rule| Some(rule.id.as_str()) != op.rule_effect_id.as_deref());
                }
            }
            OperationKind::ConflictControl => {
                let Some(receipt) = op.conflict_control_receipt.as_ref() else {
                    return Ok(true);
                };
                let discard = receipt.mode == crate::model::CancelOrRetargetOrDiscardEmpty::DiscardEmpty;
                let expected_status = if receipt.mode == crate::model::CancelOrRetargetOrDiscardEmpty::Retarget {
                    receipt.status
                } else {
                    crate::model::ConflictStateStatus::Canceled
                };
                let restorable = receipt.card_id.as_deref().is_some_and(|id| {
                    self.state.instances.get(id).is_some_and(|card| {
                        card.zone == ZoneName::Discard && Some(card.entry_generation) == receipt.generation
                    })
                });
                if receipt.turn == self.state.turn && self.state.phase == crate::model::PhaseName::Action
                    && (!discard || restorable)
                    && let Some(conflict) = self.state.conflicts.iter_mut().find(|conflict| conflict.id == receipt.id)
                    && conflict.control_revision == Some(receipt.revision)
                    && conflict.status == expected_status && conflict.target_faction_seat == receipt.after_target
                {
                    conflict.target_faction_seat.clone_from(&receipt.target);
                    conflict.status = receipt.status;
                    conflict.control_revision = Some(receipt.revision.checked_add(1)
                        .ok_or(EngineError::Invariant("a conflict control revision overflowed"))?);
                    if let Some((id, zone)) = receipt.card_id.as_deref().zip(receipt.zone)
                        && self.state.instances.contains_key(id)
                    {
                        self.move_zone(id, zone)?;
                        self.instance_mut(id)?.face_down = false;
                    }
                    self.restore_negated_initiation(receipt.negated.as_deref().unwrap_or_default())?;
                }
            }
            OperationKind::EntryPolicy => {
                if let Some(policy) = self.state.conflict_entry_policies.iter_mut().flatten()
                    .find(|policy| Some(policy.id.as_str()) == op.entry_policy_id.as_deref())
                {
                    policy.canceled = Some(true);
                }
                if let Some(retaliations) = self.state.entry_retaliations.as_mut() {
                    retaliations.retain(|entry| Some(entry.policy_id.as_str()) != op.entry_policy_id.as_deref());
                }
            }
            OperationKind::ConflictPolicy => {
                self.state.conflict_policies.get_or_insert_default().retain(|policy| {
                    Some(&policy.id) != op.rule_effect_id.as_ref()
                });
            }
            OperationKind::ConflictCardTarget => {
                if let Some(record) = op.conflict_card_target.as_ref()
                    && record.turn == self.state.turn
                    && let Some(revision) = record.revision.to_safe_integer()
                    && let Some(before_generation) = record.before_generation.to_safe_integer()
                    && self.state.instances.get(&record.before_id)
                        .is_some_and(|card| card.entry_generation == before_generation)
                    && let Some(after_generation) = record.after_generation.to_safe_integer()
                    && let Some(conflict) = self.state.conflicts.iter_mut().find(|conflict| conflict.id == record.id)
                    && conflict.control_revision == Some(revision)
                    && conflict.target_card_id.as_deref() == Some(record.after_id.as_str())
                    && conflict.target_card_generation == Some(after_generation)
                {
                    conflict.target_card_id = Some(record.before_id.clone());
                    conflict.target_card_generation = Some(before_generation);
                    conflict.control_revision = Some(revision + 1);
                }
            }
            OperationKind::LocationHealing => {
                if let Some(id) = op.target_instance_id.as_deref()
                    && let Some(card) = self.state.instances.get(id)
                    && self.in_play(card) && Some(card.entry_generation) == op.target_entry_generation
                    && let Some(grants) = card.location_healing_grants.as_ref()
                    && grants.iter().any(|grant| Some(&grant.id) == op.rule_effect_id.as_ref())
                {
                    let card = self.instance_mut(id)?;
                    let generation = card.entry_generation;
                    if let Some(grants) = card.location_healing_grants.as_mut() {
                        grants.retain(|grant| Some(&grant.id) != op.rule_effect_id.as_ref());
                        if !grants.iter().any(|grant| grant.generation == generation) {
                            card.location_character_healing_generation = None;
                        }
                    }
                }
            }
            OperationKind::ParticipationEffect => {
                let ability_policy = self.state.participation_policies.iter().flatten().any(|policy| {
                    Some(&policy.id) == op.rule_effect_id.as_ref()
                        && matches!(
                            policy.kind,
                            crate::model::ParticipationPolicyKind::LeadershipRisk
                                | crate::model::ParticipationPolicyKind::RacialFleetBonus
                                | crate::model::ParticipationPolicyKind::Abyss
                        )
                });
                if let Some(policies) = self.state.participation_policies.as_mut() {
                    policies.retain(|policy| Some(&policy.id) != op.rule_effect_id.as_ref());
                }
                if ability_policy {
                    self.check_in_play_neutralization()?;
                }
                self.state.participation_effects.get_or_insert_default().retain(|effect| {
                    Some(&effect.id) != op.rule_effect_id.as_ref()
                });
            }
            OperationKind::RelationCreation => {
                self.state.relations.retain(|relation| Some(&relation.id) != op.rule_effect_id.as_ref());
            }
            OperationKind::CivilWarEnd => {
                if let Some(race) = op.rule_effect_id.as_ref()
                    && !self.state.civil_war_races.contains(race)
                {
                    self.state.civil_war_races.push(race.clone());
                }
            }
            OperationKind::DirectedChange => {
                if let Some(change) = self.state.change_log.iter()
                    .find(|change| Some(&change.id) == op.rule_effect_id.as_ref() && !change.reversed)
                    .cloned()
                {
                    if let Some(key) = change.tension_key.as_deref() {
                        let amount = self.state.tensions.get(key).copied().unwrap_or(2) - change.amount;
                        self.set_tension(key, amount as f64, None)?;
                    } else if let Some(seat) = change.unrest_seat_id.as_deref() {
                        let amount = faction(&self.state, seat)?.unrest - change.amount;
                        self.set_unrest(seat, amount as f64, "", seat)?;
                        self.discard_unrest_aftermaths(seat)?;
                    }
                    if let Some(entry) = self.state.change_log.iter_mut().find(|entry| entry.id == change.id) {
                        entry.reversed = true;
                    }
                }
            }
            OperationKind::RelationRemoval => {
                if let Some(relation) = op.removed_relation.as_ref()
                    && !self.state.relations.iter().any(|current| {
                        current.id == relation.id || current.kind == relation.kind
                            && current.parties.len() == relation.parties.len()
                            && current.parties.iter().all(|id| relation.parties.contains(id))
                    })
                {
                    self.state.relations.push(relation.clone());
                }
            }
            OperationKind::PoliticalSchedule => {
                if let Some(rules) = self.state.deferred_political_rules.as_mut() {
                    rules.retain(|rule| Some(&rule.id) != op.rule_effect_id.as_ref());
                }
            }
            OperationKind::PairRule => {
                if let Some(rules) = self.state.pair_conflict_rules.as_mut() {
                    rules.retain(|rule| Some(rule.id.as_str()) != op.rule_effect_id.as_deref());
                }
            }
            OperationKind::CouncilVoteControl => {
                if let Some(rules) = self.state.council_vote_controls.as_mut() {
                    rules.retain(|rule| Some(rule.id.as_str()) != op.rule_effect_id.as_deref());
                }
            }
            OperationKind::ReadySkip => {
                if let Some(target) = live.filter(|card| same_entry(card)) {
                    let target_id = target.id.clone();
                    let receipt_id = op.combat_restriction_id.as_deref();
                    self.instance_mut(&target_id)?
                        .ready_skips
                        .get_or_insert_default()
                        .retain(|skip| Some(skip.id.as_str()) != receipt_id);
                }
            }
            OperationKind::DrawObligation => {
                let rule = op.rule_effect_id.as_deref();
                let kept = self
                    .state
                    .draw_obligations
                    .take()
                    .unwrap_or_default()
                    .into_iter()
                    .filter(|item| Some(item.id.as_str()) != rule)
                    .collect();
                self.state.draw_obligations = Some(kept);
            }
            OperationKind::TurnRule => {
                let rule = op.rule_effect_id.as_deref();
                let condition_id = self
                    .state
                    .condition_rules
                    .iter()
                    .flatten()
                    .find(|effect| Some(effect.id.as_str()) == rule)
                    .map(|effect| effect.id.clone());
                if let Some(id) = condition_id
                    && let Some(admissions) = self.state.ability_admissions.as_mut()
                {
                    admissions.retain(|admission| admission.rule_id.as_deref() != Some(id.as_str()));
                }
                if let Some(list) = self.state.world_gone_mad.as_mut() {
                    list.retain(|effect| Some(effect.id.as_str()) != rule);
                }
                if let Some(list) = self.state.condition_rules.as_mut() {
                    list.retain(|effect| Some(effect.id.as_str()) != rule);
                }
                let kept = self
                    .state
                    .turn_rules
                    .take()
                    .unwrap_or_default()
                    .into_iter()
                    .filter(|effect| Some(effect.id.as_str()) != rule)
                    .collect();
                self.state.turn_rules = Some(kept);
                if let Some(duties) = self.state.ongoing_duties.as_mut() {
                    duties.retain(|duty| Some(duty.id.as_str()) != rule);
                }
                if let Some(bans) = self.state.ongoing_sponsor_bans.as_mut() {
                    bans.retain(|ban| Some(ban.id.as_str()) != rule);
                }
            }
            OperationKind::RestrictedRestoration => {
                let seat = self.faction_mut(&op.seat_id)?;
                if let Some(grant) = seat
                    .restricted_restorations
                    .iter_mut()
                    .flatten()
                    .find(|grant| Some(grant.id.as_str()) == op.rule_effect_id.as_deref())
                {
                    let unapplied = (seat.influence_rating - seat.applied_influence).max(0);
                    seat.applied_influence += grant.remaining.min(unapplied);
                    grant.remaining = 0;
                }
            }
            OperationKind::EventRotation => {
                if let Some(card) = live.filter(|card| {
                    self.in_play(card) && op.target_entry_generation == Some(card.entry_generation)
                        && op.effect_sequence == card.rotation_sequence && op.effect_turn == Some(turn)
                        && Some(card.rotated) != op.rotation_before
                }) {
                    let mut receipt = serde_json::Map::from_iter([
                        ("kind".into(), json!("eventRotation")),
                        ("rotationBefore".into(), json!(card.rotated)),
                        ("seatId".into(), json!(op.seat_id)),
                        ("amount".into(), json!(1)),
                        ("targetInstanceId".into(), json!(card.id)),
                        ("targetEntryGeneration".into(), json!(card.entry_generation)),
                        ("effectTurn".into(), json!(turn)),
                        ("sourceInstanceId".into(), json!(op.source_instance_id)),
                    ]);
                    if let Some(sequence) = card.rotation_sequence {
                        receipt.insert("effectSequence".into(), json!(sequence));
                    }
                    let id = card.id.clone();
                    self.instance_mut(&id)?.rotated = op.rotation_before.unwrap_or(false);
                    if restoration {
                        self.record_benefit(Value::Object(receipt))?;
                    }
                }
            }
            OperationKind::EventEntry => {
                if let Some(id) = target
                    && live.is_some_and(|card| same_entry(card) && self.in_play(card))
                {
                    let hand = op.entry_origin.and_then(|origin| super::sponsor_costs::js_name(&origin)).as_deref() == Some("hand");
                    if hand {
                        // returnRankedCharacter records its card return only for an event reversal.
                        let source = op.source_instance_id.clone().unwrap_or_default();
                        self.return_ranked_character_recorded(&op.seat_id, id, &source, restoration)?;
                    } else if !restoration {
                        self.remove_instance(id, ZoneName::Discard)?;
                    } else {
                        let source = op.source_instance_id.as_deref()
                            .filter(|source| self.state.instances.contains_key(*source))
                            .unwrap_or(id).to_owned();
                        let start = self.state.operations.len();
                        let discard = super::helpers::literal(json!({"op": "discardEnhancementReversibly"}))?;
                        self.apply_ops(&op.seat_id, &source, &[discard], &[id.to_owned()])?;
                        for inverse in self.state.operations.iter_mut().skip(start) {
                            if inverse.kind == OperationKind::EventZoneChange && inverse.target_instance_id.as_deref() == Some(id) {
                                inverse.entry_origin = Some(crate::model::OperationRecordEntryOrigin::Discard);
                            }
                        }
                    }
                }
            }
            OperationKind::CardReturn => {
                if let (Some(receipt), Some(id)) = (op.card_return.as_ref(), target)
                    && live.is_some_and(|card| {
                        card.entry_generation == receipt.after_generation && card.zone == receipt.after_zone
                            && card.secret_key == receipt.hand_key
                    })
                {
                    self.move_zone(id, receipt.before.zone)?;
                    *self.instance_mut(id)? = receipt.before.clone();
                    for child in &receipt.children {
                        if self.state.instances.get(&child.id)
                            .is_some_and(|live| live.zone == ZoneName::Discard && live.entry_generation == child.entry_generation)
                        {
                            self.move_zone(&child.id, child.zone)?;
                            *self.instance_mut(&child.id)? = child.clone();
                        }
                    }
                    for link in &receipt.links {
                        let generation = if link.source_instance_id == id {
                            Some(receipt.before.entry_generation)
                        } else {
                            receipt.children.iter().find(|child| child.id == link.source_instance_id).map(|child| child.entry_generation)
                        };
                        let restorable = self.state.instances.get(&link.source_instance_id)
                            .is_some_and(|source| self.in_play(source) && Some(source.entry_generation) == generation)
                            && !self.state.grant_links.iter().any(|current| {
                                current.source_instance_id == link.source_instance_id
                                    && current.recipient_seat == link.recipient_seat && current.mark == link.mark
                            });
                        if !restorable {
                            continue;
                        }
                        self.state.grant_links.push(link.clone());
                        let host = self.ambassador_card(faction(&self.state, &link.recipient_seat)?)
                            .map(|host| self.mark_gain_allowed(host, link.mark).map(|allowed| allowed.then(|| host.id.clone())))
                            .transpose()?
                            .flatten();
                        if let Some(host) = host {
                            let card = self.instance_mut(&host)?;
                            let held = card.marks.get(link.mark).unwrap_or(0);
                            let total = super::helpers::safe_integer(held as f64 + link.amount.0, "a restored grant link")?;
                            set_mark(&mut card.marks, link.mark, total);
                        }
                    }
                    self.reconcile_attached_mark_purges()?;
                    self.check_neutralization(id)?;
                    if restoration {
                        let generation = self.instance(id)?.entry_generation;
                        let mut record = json!({
                            "kind": "eventEntry", "entryOrigin": "hand", "seatId": op.seat_id, "amount": 1,
                            "targetInstanceId": id, "targetEntryGeneration": generation,
                        });
                        if let (Some(fields), Some(source)) = (record.as_object_mut(), op.source_instance_id.as_ref()) {
                            fields.insert("sourceInstanceId".into(), json!(source));
                        }
                        self.record_benefit(record)?;
                    }
                }
            }
            OperationKind::DiscardRetrieval if op.target_instance_id.is_some() => {
                if let Some(card) = live.filter(|card| {
                    card.zone == ZoneName::Hand
                        && card.owner_seat == op.seat_id
                        && any_entry(card)
                        && op.retrieval_hand_key.as_ref().is_none_or(|key| key.as_ref() == Some(&card.secret_key))
                }) {
                    let card_id = card.id.clone();
                    let name = self.def(card)?.name.clone();
                    self.move_zone(&card_id, ZoneName::Discard)?;
                    self.instance_mut(&card_id)?.face_down = false;
                    if restoration && op.entry_origin == Some(crate::model::OperationRecordEntryOrigin::Hand) {
                        let generation = self.instance(&card_id)?.entry_generation;
                        let mut record = json!({
                            "kind": "handDiscard", "entryOrigin": "hand", "seatId": op.seat_id, "amount": 1,
                            "targetInstanceId": card_id, "targetEntryGeneration": generation,
                        });
                        if let (Some(fields), Some(source)) = (record.as_object_mut(), op.source_instance_id.as_ref()) {
                            fields.insert("sourceInstanceId".into(), json!(source));
                        }
                        self.record_benefit(record)?;
                    }
                    self.log("public", &format!("{name} returns to discard (event reversed)."), None)?;
                }
            }
            OperationKind::ForcedApplication | OperationKind::EffectTextApplication => {
                self.refund_effect_application(&op)?;
            }
            OperationKind::ShadowInfluence | OperationKind::VorlonInfluence => {
                let temporary = self
                    .state
                    .temporary_elder_influence
                    .iter()
                    .flatten()
                    .any(|entry| entry.operation_id.as_deref() == Some(op.id.as_str()));
                if op.temporary_elder != Some(true) || temporary {
                    let total = if op.kind == OperationKind::ShadowInfluence {
                        &mut self.state.shadow_influence
                    } else {
                        &mut self.state.vorlon_influence
                    };
                    *total = (*total - op.amount).max(0);
                }
                if let Some(entries) = self.state.temporary_elder_influence.take() {
                    let kept = entries
                        .into_iter()
                        .filter(|entry| entry.operation_id.as_deref() != Some(op.id.as_str()))
                        .collect();
                    self.state.temporary_elder_influence = Some(kept);
                } else {
                    // `this.state.temporaryElderInfluence = undefined?.filter(…)` leaves it unset.
                    self.state.temporary_elder_influence = None;
                }
            }
            OperationKind::BabylonInfluence => {
                self.state.babylon5_influence =
                    (self.state.babylon5_influence - op.amount).max(0);
            }
            OperationKind::Feint => {
                let mut linked = false;
                if let Some(duty) = self.state.feint_duties.iter_mut().flatten()
                    .find(|duty| Some(&duty.id) == op.rule_effect_id.as_ref())
                {
                    duty.canceled = Some(true);
                    linked = crate::model::js::truthy_str(duty.conflict_id.as_deref());
                }
                if let Some(saved) = op.feint_before.as_ref().filter(|_| !linked) {
                    let card_unchanged = saved.card.as_ref().is_none_or(|card| {
                        self.state.instances.get(&card.id).is_some_and(|live| {
                            live.zone == ZoneName::Hand && Some(live.entry_generation) == saved.generation_after
                        })
                    });
                    if card_unchanged
                        && let Some(conflict) = self.state.conflicts.iter_mut().find(|c| {
                            c.id == saved.conflict.id && c.status == crate::model::ConflictStateStatus::Canceled
                        })
                    {
                        *conflict = saved.conflict.clone();
                    }
                }
            }
            // TypeScript marks the remaining kinds (buildInfluence, uniqueUse, other, monitoredPenalty...) reversed with no other change.
            _ => {
                self.reverse_benefit_record(&op, grant)?;
            }
        }
        Ok(true)
    }

    // ts: Engine.reverseControlBenefit
    /// Returns false for a kind it does not handle; `grant` is TypeScript's `grantToSeat`.
    #[expect(clippy::wildcard_enum_match_arm, reason = "every other kind is not a control benefit")]
    fn reverse_control_benefit(&mut self, op: &OperationRecord, grant: Option<&str>) -> EngineResult<bool> {
        let target = op.target_instance_id.as_deref().unwrap_or("");
        let live = |engine: &Self| {
            engine.state.instances.get(target).filter(|card| {
                engine.in_play(card) && Some(card.entry_generation) == op.target_entry_generation
            }).is_some()
        };
        match op.kind {
            OperationKind::ControlAlienTransfer => {
                if let Some(change) = op.control_alien_targets.as_ref()
                    && live(self)
                    && let Some(source) = self.state.instances.get_mut(target)
                    && source.enhanced_faction_seat.as_deref() == Some(change.after.as_str())
                    && source.alien_transfer_stamp.as_deref() == Some(change.after_stamp.as_str())
                {
                    source.enhanced_faction_seat = Some(change.before.clone());
                    source.alien_transfer_stamp.clone_from(&change.before_stamp);
                }
            }
            OperationKind::ControlAmbassador => {
                let Some(receipt) = op.control_ambassador.as_ref() else { return Ok(true) };
                let (before, after) = (&receipt.before, &receipt.after);
                let current = |id: &crate::model::IdGeneration| {
                    self.state.instances.get(&id.id)
                        .is_some_and(|card| self.in_play(card) && card.entry_generation == id.generation)
                };
                if current(before) && current(after)
                    && faction(&self.state, &receipt.actor)?.ambassador_instance_id.as_deref() == Some(after.id.as_str())
                {
                    self.faction_mut(&receipt.actor)?.ambassador_instance_id = Some(before.id.clone());
                    for reference in &receipt.attachments {
                        let attached = self.state.instances.get(&reference.id).is_some_and(|source| {
                            self.in_play(source) && source.entry_generation == reference.generation
                                && source.attached_to.as_deref() == Some(after.id.as_str())
                        });
                        if !attached {
                            continue;
                        }
                        let source = self.instance_mut(&reference.id)?;
                        source.attached_to = Some(before.id.clone());
                        if let Some(state) = source.provided_host_marks_state.as_mut()
                            && state.host_id == after.id && state.host_generation == after.generation
                        {
                            state.host_id.clone_from(&before.id);
                            state.host_generation = before.generation;
                        }
                    }
                    for reference in &receipt.providers {
                        let provides = self.state.instances.get(&reference.id).is_some_and(|source| {
                            self.in_play(source) && source.entry_generation == reference.generation
                        });
                        if !provides {
                            continue;
                        }
                        if let Some(grant) = self.instance_mut(&reference.id)?.provided_ambassador_marks.as_mut()
                            .and_then(|marks| marks.get_mut(&receipt.actor))
                            && grant.host_id == after.id && grant.host_generation == after.generation
                        {
                            grant.host_id.clone_from(&before.id);
                            grant.host_generation = before.generation;
                        }
                    }
                    self.check_neutralization(&before.id)?;
                    self.check_neutralization(&after.id)?;
                }
            }
            OperationKind::ControlConversion => {
                let expected = op.control_conversion_controller.as_deref().unwrap_or(&op.seat_id);
                let converted = live(self) && self.state.instances.get(target).is_some_and(|card| {
                    card.converted_card_type.is_some() && card.controller_seat == expected
                });
                if !converted {
                    return Ok(true);
                }
                if let Some(grant) = grant {
                    let kind = {
                        let card = self.instance(target)?;
                        self.behavior(card)?.and_then(|behavior| {
                            behavior.enhancement.as_ref().and_then(|spec| super::sponsor_costs::js_name(&spec.conflict_control?))
                                .or_else(|| behavior.aftermath.as_ref().and_then(|spec| super::sponsor_costs::js_name(&spec.conflict_control?)))
                                .or_else(|| behavior.conflict.as_ref().and_then(|spec| super::sponsor_costs::js_name(&spec.conflict_control?)))
                        })
                    };
                    let source = self.instance_mut(target)?;
                    // TypeScript leaves the undefined fields out.
                    let mut before = serde_json::Map::from_iter([("controller".to_owned(), json!(source.controller_seat))]);
                    for (key, value) in [
                        ("factionSeat", json!(source.enhanced_faction_seat)),
                        ("beneficiaries", json!(source.defense_treaty.as_ref().and_then(|treaty| treaty.beneficiaries.clone()))),
                        ("psychedelic", json!(source.psychedelic_beneficiary)),
                    ] {
                        if !value.is_null() {
                            before.insert(key.to_owned(), value);
                        }
                    }
                    before.insert("operationId".to_owned(), json!(op.id));
                    source.controller_seat = grant.to_owned();
                    if matches!(kind.as_deref(), Some("weakness" | "treaty")) {
                        source.enhanced_faction_seat = Some(grant.to_owned());
                    }
                    if let Some(treaty) = source.defense_treaty.as_mut() {
                        let (first, second) = treaty.beneficiaries.clone().unwrap_or_else(|| treaty.seats.clone());
                        let swap = |seat: String| if seat == op.seat_id { grant.to_owned() } else { seat };
                        treaty.beneficiaries = Some((swap(first), swap(second)));
                    }
                    if kind.as_deref() == Some("psychedelic") {
                        source.psychedelic_beneficiary = Some(Box::new(crate::model::CardInstancePsychedelicBeneficiary {
                            generation: source.entry_generation, seat: grant.to_owned(),
                        }));
                    }
                    let generation = source.entry_generation;
                    let mut record = json!({
                        "kind": "controlConversion", "seatId": grant, "amount": 1,
                        "targetInstanceId": target, "targetEntryGeneration": generation,
                        "controlConversionController": grant, "controlConversionBefore": before,
                    });
                    if let (Some(fields), Some(conflict)) = (record.as_object_mut(), op.conflict_id.as_ref()) {
                        fields.insert("conflictId".into(), json!(conflict));
                    }
                    self.record_benefit(record)?;
                } else if let Some(before) = op.control_conversion_before.as_ref() {
                    let source = self.instance_mut(target)?;
                    source.controller_seat.clone_from(&before.controller);
                    source.enhanced_faction_seat.clone_from(&before.faction_seat);
                    if let Some(treaty) = source.defense_treaty.as_mut() {
                        treaty.beneficiaries.clone_from(&before.beneficiaries);
                    }
                    source.psychedelic_beneficiary = before.psychedelic.clone().map(Box::new);
                    let original = before.operation_id.clone();
                    self.restore_operation(&original);
                } else {
                    self.remove_instance(target, ZoneName::Discard)?;
                }
            }
            _ => return Ok(false),
        }
        Ok(true)
    }

    fn set_play_reversed(&mut self, id: &str, reversed: bool) {
        if let Some(play) = self.state.event_plays.iter_mut().find(|play| play.id == id) {
            play.reversed = reversed;
        }
    }

    /// A transfer's reversal makes the operation it replaced reversible again.
    fn restore_operation(&mut self, id: &str) {
        if let Some(original) = self.state.operations.iter_mut().find(|op| op.id == id) {
            original.reversed = false;
        }
    }

    // ts: Engine.refundEntryPurse
    /// Give this turn's Shadow purse back the restricted influence the operation used.
    fn refund_entry_purse(&mut self, op: &OperationRecord) -> EngineResult<()> {
        let turn = self.state.turn;
        let seat = self.faction_mut(&op.seat_id)?;
        for paid in op.reaction_purse.iter().flatten().filter(|paid| paid.turn == turn) {
            if let Some(grant) = seat.reaction_shadow_uses.iter_mut().flatten().find(|grant| {
                grant.id == paid.id
                    && grant.source_id == paid.source_id
                    && grant.generation == paid.generation
                    && grant.turn == paid.turn
                    && grant.amount >= paid.amount
            }) {
                grant.amount -= paid.amount;
            }
        }
        Ok(())
    }

    // ts: Engine.reverseBenefit, the record kinds that cancel or remove one rule or grant
    /// Returns false for a kind this port does not translate.
    // ts: Engine.reverseBenefit, reactionFactionReadySkip / reactionAttachment / reactionRetarget
    fn reverse_reaction_change(&mut self, op: &OperationRecord, grant: Option<&str>) -> EngineResult<bool> {
        use crate::model::OperationRecordReactionRetargetKey as Key;
        if let Some(skip) = op.reaction_faction_ready_skip.as_ref() {
            if let Some(skips) = self.faction_mut(&skip.actor)?.reaction_ready_skips.as_mut()
                && let Some(index) = skips.iter().position(|turn| *turn == skip.turn)
            {
                skips.remove(index);
            }
            return Ok(true);
        }
        if let Some(moved) = op.reaction_attachment.as_ref() {
            let unchanged = |engine: &Self| engine.state.instances.get(&moved.id).is_some_and(|president| {
                president.entry_generation == moved.generation
                    && president.attached_to.as_deref() == Some(moved.after.host.as_str())
                    && president.controller_seat == moved.after.controller
            });
            if let Some(seat) = grant && unchanged(self) {
                let source = op.source_instance_id.clone().filter(|id| self.state.instances.contains_key(id));
                let targets = self.reaction_president_targets(self.instance(&moved.id)?)?;
                if let Some(source) = source && !targets.is_empty() {
                    let generation = self.instance(&moved.id)?.entry_generation;
                    let mut options = Vec::new();
                    for host in &targets {
                        let name = &self.def(self.instance(host)?)?.name;
                        options.push(json!({"id": host, "label": format!("Move the ISA Presidency to {name}")}));
                    }
                    let parts = vec![json!(op.id), json!(moved.id), json!(generation), json!(self.state.turn)];
                    let answer = self.continuity_rule_decision(seat, &source, "stolen-president", parts, options, false)?;
                    let host = answer.filter(|id| targets.contains(id)).ok_or_else(|| {
                        EngineError::Rejected("Choose a legal ISA ambassador for the stolen Presidency benefit.".to_owned())
                    })?;
                    let host_controller = self.instance(&host)?.controller_seat.clone();
                    let president = self.instance(&moved.id)?;
                    let mut before = serde_json::Map::new();
                    before.insert("zone".to_owned(), json!(president.zone));
                    before.insert("controller".to_owned(), json!(president.controller_seat));
                    before.insert("host".to_owned(), json!(president.attached_to));
                    if let Some(old) = president.attached_to.as_deref().and_then(|id| self.state.instances.get(id)) {
                        before.insert("hostGeneration".to_owned(), json!(old.entry_generation));
                    }
                    let president = self.instance_mut(&moved.id)?;
                    president.controller_seat.clone_from(&host_controller);
                    president.attached_to = Some(host.clone());
                    let mut record = json!({
                        "kind": "reactionChange", "sourceInstanceId": source, "seatId": host_controller, "amount": 1,
                        "reactionAttachment": {"id": moved.id, "generation": generation, "before": before,
                            "after": {"controller": host_controller, "host": host}},
                    });
                    if let (Some(fields), Some(conflict)) = (record.as_object_mut(), op.conflict_id.as_ref()) {
                        fields.insert("conflictId".into(), json!(conflict));
                    }
                    self.record_benefit(record)?;
                    return Ok(true);
                }
            }
            if unchanged(self) {
                let old_live = moved.before.host.as_deref().is_none_or(|host| {
                    self.state.instances.get(host).is_some_and(|old| {
                        self.in_play(old) && Some(old.entry_generation) == moved.before.host_generation
                    })
                });
                if old_live {
                    self.move_zone(&moved.id, moved.before.zone)?;
                    let president = self.instance_mut(&moved.id)?;
                    president.controller_seat.clone_from(&moved.before.controller);
                    president.attached_to.clone_from(&moved.before.host);
                } else {
                    self.remove_instance(&moved.id, ZoneName::Discard)?;
                }
            }
            return Ok(true);
        }
        let Some(retarget) = op.reaction_retarget.as_ref() else { return Ok(false) };
        if let Some(conflict) = self.state.conflicts.iter_mut().find(|conflict| conflict.id == retarget.id)
            && conflict.control_revision.map(|revision| revision as f64) == Some(retarget.revision.0)
        {
            let slot = match retarget.key {
                Key::TargetCardId => &mut conflict.target_card_id,
                Key::TargetLocationId => &mut conflict.target_location_id,
                Key::TargetFactionSeat => &mut conflict.target_faction_seat,
                Key::TargetRace => &mut conflict.target_race,
                Key::TargetConflictId => &mut conflict.target_conflict_id,
            };
            if slot.as_deref() == Some(retarget.after.as_str()) {
                *slot = Some(retarget.before.clone());
                let before_generation = retarget.before_generation
                    .map(|generation| super::helpers::safe_integer(generation.0, "a retarget generation")).transpose()?;
                if retarget.key == Key::TargetCardId {
                    conflict.target_card_generation = before_generation;
                }
                if retarget.key == Key::TargetLocationId {
                    conflict.target_location_generation = before_generation;
                }
                conflict.control_revision = Some(super::helpers::safe_integer((retarget.revision.0 - 1.0).max(0.0), "a control revision")?);
            }
        }
        Ok(true)
    }

    // ts: Engine.reverseMonitoredSource
    fn reverse_monitored_source(&mut self, op: &OperationRecord) -> EngineResult<()> {
        let Some(receipt) = op.monitored_source.as_ref() else { return Ok(()) };
        if let Some(deals) = self.state.monitored_deals.as_ref() {
            let facts = self.monitored_deal_facts()?;
            let result = super::monitored_contracts::set_source_reversed(deals, &receipt.source_play_id, receipt.to_reversed, &facts)?;
            self.monitored_apply(result)?;
        }
        let monitor = &receipt.monitor;
        let same = self.state.instances.get(&monitor.id).is_some_and(|target| {
            target.entry_generation == monitor.generation && self.in_play(target)
                && target.rotation_sequence == Some(receipt.rotation_sequence) && self.state.turn == receipt.rotation_turn
                && self.latest_card_action(&target.id, target.entry_generation).map(|action| action.id.as_str())
                    == receipt.rotation_action_id.as_deref()
        });
        let mut restore_rotation = false;
        if receipt.to_reversed {
            if same && self.instance(&monitor.id)?.rotated {
                self.instance_mut(&monitor.id)?.rotated = false;
                restore_rotation = true;
            }
        } else if receipt.restore_rotation == Some(true) && same && !self.instance(&monitor.id)?.rotated {
            self.instance_mut(&monitor.id)?.rotated = true;
        }
        if let Some(play) = self.state.event_plays.iter_mut().find(|play| play.id == receipt.source_play_id) {
            play.reversed = receipt.to_reversed;
        }
        if let Some(original) = receipt.restores_operation_id.as_deref() {
            self.restore_operation(original);
        }
        let mut next = receipt.clone();
        next.to_reversed = !receipt.to_reversed;
        next.restores_operation_id = Some(op.id.clone());
        next.restore_rotation = Some(restore_rotation);
        let mut record = json!({"kind": "monitoredSource", "seatId": op.seat_id, "amount": 1, "monitoredSource": next});
        if let (Some(fields), Some(source)) = (record.as_object_mut(), op.source_instance_id.as_ref()) {
            fields.insert("sourceInstanceId".into(), json!(source));
        }
        self.record_benefit(record)
    }

    // ts: Engine.reverseProlongedTalks with grantToSeat
    fn steal_prolonged_talks(&mut self, op: &OperationRecord, seat: &str) -> EngineResult<()> {
        let Some(record) = self.state.prolonged_talks.iter().flatten()
            .find(|record| Some(&record.id) == op.rule_effect_id.as_ref() && record.revoked != Some(true))
        else {
            return Ok(());
        };
        let (id, conflict) = (record.id.clone(), record.conflict_id.clone());
        let previous = record.beneficiary.clone()
            .or_else(|| self.state.conflicts.iter().find(|entry| entry.id == conflict).map(|entry| entry.initiator_seat.clone()))
            .unwrap_or_else(|| record.actor.clone());
        if let Some(record) = self.state.prolonged_talks.iter_mut().flatten().find(|record| record.id == id) {
            record.beneficiary = Some(seat.to_owned());
        }
        let mut benefit = json!({
            "kind": "prolongedTalks", "seatId": seat, "amount": 1, "ruleEffectId": id, "conflictId": conflict,
            "prolongedTransfer": {"beneficiary": previous, "operationId": op.id},
        });
        if let (Some(fields), Some(turn)) = (benefit.as_object_mut(), op.effect_turn) {
            fields.insert("effectTurn".into(), json!(turn));
        }
        self.record_benefit(benefit)
    }

    // ts: Engine.politicsReverse, a stolen pacification boost
    fn steal_pacification(&mut self, op: &OperationRecord, seat: &str) -> EngineResult<bool> {
        let Some(action) = self.state.source_actions.iter().flatten()
            .find(|action| action.boost.as_ref().is_some_and(|boost| Some(&boost.id) == op.rule_effect_id.as_ref()))
            .cloned()
        else {
            return Ok(false);
        };
        let Some(before) = action.boost.clone().filter(|boost| boost.spec.pacification.is_some()) else { return Ok(false) };
        let Some(host) = self.state.instances.get(&action.source_id)
            .filter(|host| host.entry_generation == action.generation)
            .map(|host| (host.id.clone(), host.entry_generation))
        else {
            return Ok(false);
        };
        if !super::helpers::action_active(&self.state, Some(&action.id)) {
            return Ok(false);
        }
        let mut boost = before.clone();
        boost.id = format!("pacification-stolen-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let race = self.political_race(faction(&self.state, seat)?);
        if let Some(pacification) = boost.spec.pacification.as_mut() {
            pacification.race = race;
        }
        if let Some(entry) = self.state.source_actions.iter_mut().flatten().find(|entry| entry.id == action.id) {
            entry.boost = Some(boost.clone());
        }
        let card = self.instance_mut(&host.0)?;
        if card.sustained_ability.as_ref().is_some_and(|ability| ability.id == before.id) {
            card.sustained_ability = Some(Box::new(boost.clone()));
        }
        let mut record = json!({
            "kind": "readyLock", "seatId": seat, "amount": op.amount, "targetInstanceId": host.0,
            "targetEntryGeneration": host.1, "ruleEffectId": boost.id,
            "pacificationTransfer": {"actionId": action.id, "before": before, "afterId": boost.id, "operationId": op.id},
        });
        if let (Some(fields), Some(conflict)) = (record.as_object_mut(), op.conflict_id.as_ref()) {
            fields.insert("conflictId".into(), json!(conflict));
        }
        self.record_benefit(record)?;
        Ok(true)
    }

    /// TS reverseBenefit conflictControl: restore the initiation effects This Was a Mistake negated.
    fn restore_negated_initiation(
        &mut self, negated: &[crate::model::ConflictStateInitiationOperations],
    ) -> EngineResult<()> {
        use crate::model::ConflictStateInitiationOperations as Effect;
        for effect in negated {
            match effect {
                Effect::Mark(mark) => {
                    if let Some(card) = self.state.instances.get_mut(&mark.target_id)
                        .filter(|card| card.entry_generation == mark.generation)
                    {
                        let current = super::declare_choices::mark_value(&card.marks, mark.mark).unwrap_or(0);
                        set_mark(&mut card.marks, mark.mark, current + mark.amount);
                    }
                }
                Effect::Tension(tension) => {
                    let before = self.state.tensions.get(&tension.key).copied().unwrap_or(2);
                    let after = self.set_tension(&tension.key, (before + tension.amount) as f64, None)?;
                    self.record_tension_change(&tension.key, (after - before) as f64)?;
                }
                Effect::War(war) => {
                    if !self.state.relations.iter().any(|relation| relation.id == war.relation_id) {
                        self.state.relations.push(crate::model::Relations {
                            question_source_id: None, id: war.relation_id.clone(), kind: "war".to_owned(),
                            parties: war.parties.clone(), during_civil_war: Some(war.during_civil_war.unwrap_or(false)),
                            civil_war_races_at_creation: Some(war.civil_war_races_at_creation.clone().unwrap_or_default()),
                            treaty: None, rating_bonus: None,
                        });
                    }
                }
                Effect::Babylon(babylon) => {
                    self.state.babylon5_influence = (self.state.babylon5_influence + babylon.amount).max(0);
                }
                Effect::CivilWar(civil) => {
                    if !self.state.civil_war_races.contains(&civil.race) {
                        self.state.civil_war_races.push(civil.race.clone());
                    }
                }
                Effect::Unrest(unrest) => {
                    let before = faction(&self.state, &unrest.seat_id)?.unrest;
                    self.set_unrest(&unrest.seat_id, (before + unrest.amount) as f64, "", &unrest.seat_id)?;
                    let after = faction(&self.state, &unrest.seat_id)?.unrest;
                    self.record_unrest_change(&unrest.seat_id, after - before)?;
                }
            }
        }
        Ok(())
    }

    fn reverse_benefit_record(&mut self, op: &OperationRecord, grant: Option<&str>) -> EngineResult<bool> {
        use crate::model::{ActionBans, CommitmentRole, ConflictStateStatus, DeckOrHand, JsNumber};
        let turn = self.state.turn;
        let rule = op.rule_effect_id.as_deref();
        let target = op.target_instance_id.as_deref().unwrap_or("");
        let same_entry = |card: &CardInstance| op.target_entry_generation == Some(card.entry_generation);
        if self.reverse_control_benefit(op, grant)? {
            return Ok(true);
        }
        match op.kind {
            // ts: Engine.reverseProlongedTalks
            OperationKind::ProlongedTalks => match grant {
                Some(seat) => self.steal_prolonged_talks(op, seat)?,
                None => self.reverse_prolonged_talks(op)?,
            },
            OperationKind::MajorVictory => {
                if let Some(records) = self.state.ongoing_major_victories.as_mut() {
                    records.retain(|record| Some(record.id.as_str()) != rule);
                }
                if let Some(seat) = grant {
                    let id = format!("master-victory-{}", self.state.next_serial);
                    self.state.next_serial += 1;
                    let victory = super::helpers::literal(json!({"id": id, "actor": seat, "turn": op.effect_turn.unwrap_or(turn)}))?;
                    self.state.ongoing_major_victories.get_or_insert_default().push(victory);
                    let mut record = json!({"kind": "majorVictory", "ruleEffectId": id, "seatId": seat, "amount": 1});
                    if let Some(fields) = record.as_object_mut() {
                        if let Some(effect_turn) = op.effect_turn {
                            fields.insert("effectTurn".into(), json!(effect_turn));
                        }
                        if let Some(conflict) = op.conflict_id.as_ref() {
                            fields.insert("conflictId".into(), json!(conflict));
                        }
                    }
                    self.record_benefit(record)?;
                }
            }
            // ts: Engine.lateConflictReversePresident
            OperationKind::LateConflictPresident => {
                if let (Some(after), Some(before)) = (op.late_president_after.as_ref(), op.late_president_before.as_ref())
                    && self.state.instances.get(target).is_some_and(|president| {
                        same_entry(president) && president.attached_to.as_deref() == Some(after.host.as_str())
                            && president.controller_seat == op.seat_id
                    })
                {
                    let host = match grant {
                        Some(seat) => self.ambassador_card(faction(&self.state, seat)?).map(|card| card.id.clone()),
                        None => Some(before.host.clone()),
                    };
                    if let Some(host) = host
                        && self.state.instances.get(&host).is_some_and(|card| {
                            self.in_play(card) && (grant.is_some() || card.entry_generation == before.generation)
                        })
                    {
                        let saved = json!({"host": after.host, "generation": after.generation, "controller": op.seat_id});
                        self.attach_with_mark_gain(target, &host)?;
                        let president = self.instance_mut(target)?;
                        president.controller_seat = grant.unwrap_or(&before.controller).to_owned();
                        let generation = president.entry_generation;
                        if let Some(seat) = grant {
                            let host_generation = self.instance(&host)?.entry_generation;
                            let mut record = json!({
                                "kind": "lateConflictPresident", "seatId": seat, "amount": 1, "targetInstanceId": target,
                                "targetEntryGeneration": generation, "latePresidentBefore": saved,
                                "latePresidentAfter": {"host": host, "generation": host_generation},
                                "latePresidentTransfer": op.id,
                            });
                            if let (Some(fields), Some(conflict)) = (record.as_object_mut(), op.conflict_id.as_ref()) {
                                fields.insert("conflictId".into(), json!(conflict));
                            }
                            self.record_benefit(record)?;
                        } else if let Some(original) = op.late_president_transfer.as_deref() {
                            self.restore_operation(original);
                        }
                    }
                }
            }
            // ts: Engine.politicsReverse, politicsUnrest
            OperationKind::PoliticsUnrest => {
                let before = faction(&self.state, &op.seat_id)?.unrest;
                self.set_unrest(&op.seat_id, (before - op.amount) as f64, "", &op.seat_id)?;
                let delta = faction(&self.state, &op.seat_id)?.unrest - before;
                if let Some(change) = self.state.change_log.iter_mut().find(|change| Some(change.id.as_str()) == rule) {
                    change.reversed = true;
                }
                if let Some(prior) = op.politics_unrest_transfer.as_ref().filter(|_| grant.is_none()) {
                    let unrest = faction(&self.state, &prior.prior_seat)?.unrest;
                    self.set_unrest(&prior.prior_seat, (unrest - prior.prior_delta) as f64, "", &prior.prior_seat)?;
                    self.restore_operation(&prior.operation_id);
                }
                if let Some(seat) = grant {
                    let prior = faction(&self.state, seat)?.unrest;
                    let start = self.state.change_log.len();
                    self.set_unrest(seat, (prior + op.amount) as f64, "", seat)?;
                    let after = faction(&self.state, seat)?.unrest;
                    self.record_unrest_change(seat, after - prior)?;
                    let changes: Vec<(String, i64)> = self.state.change_log.get(start..).unwrap_or_default()
                        .iter().map(|change| (change.id.clone(), change.amount)).collect();
                    for (id, amount) in changes {
                        let mut record = json!({
                            "kind": "politicsUnrest", "seatId": seat, "amount": amount, "ruleEffectId": id,
                            "politicsUnrestTransfer": {"priorSeat": op.seat_id, "priorDelta": delta, "operationId": op.id},
                        });
                        if let (Some(fields), Some(conflict)) = (record.as_object_mut(), op.conflict_id.as_ref()) {
                            fields.insert("conflictId".into(), json!(conflict));
                        }
                        self.record_benefit(record)?;
                    }
                }
            }
            OperationKind::CopyAgendaEntry => {
                let live = self.state.instances.get(target).filter(|source| {
                    same_entry(source) && source.controller_seat == op.seat_id && source.zone == ZoneName::Agenda
                        && source.copied_card.as_ref()
                            .is_some_and(|copied| copied.scope == crate::model::CardInstanceCopiedCardScope::All)
                }).cloned();
                if let Some(source) = live {
                    let mut allowed = false;
                    if let (Some(seat), Some(copied)) = (grant, source.copied_card.as_ref()) {
                        allowed = self.copy_agenda_formation_allowed(seat, &copied.definition, &source)?;
                    }
                    match grant {
                        Some(seat) if allowed => {
                            let transfers = self.remove_prior_agendas_for_replacement(seat, target)?;
                            self.transfer_control(target, seat, &super::control_transfer::ControlTransfer::default())?;
                            for attachment in transfers {
                                self.instance_mut(&attachment)?.attached_to = Some(target.to_owned());
                            }
                            let generation = self.instance(target)?.entry_generation;
                            let mut record = json!({
                                "kind": "copyAgendaEntry", "seatId": seat, "amount": 1,
                                "targetInstanceId": target, "targetEntryGeneration": generation,
                            });
                            if let (Some(fields), Some(conflict)) = (record.as_object_mut(), op.conflict_id.as_ref()) {
                                fields.insert("conflictId".into(), json!(conflict));
                            }
                            self.record_benefit(record)?;
                        }
                        _ => self.remove_instance_forcing(target, ZoneName::Discard, true)?,
                    }
                }
            }
            OperationKind::LateConflictSanction => {
                if let Some(rules) = self.state.late_conflict_sanctions.as_mut() {
                    rules.retain(|item| Some(item.id.as_str()) != rule);
                }
            }
            OperationKind::BabylonDestroyed => {
                let count = self.state.babylon_destroyed_count.map_or(0.0, |count| count.0);
                self.state.babylon_destroyed_count = Some(JsNumber((count - op.amount as f64).max(0.0)));
            }
            OperationKind::HeroicLeadership => {
                let fleet = rule.unwrap_or("");
                let leads = self.state.instances.get(target).is_some_and(|card| {
                    same_entry(card) && card.leader_of.as_deref() == Some(fleet)
                }) && self.state.instances.get(fleet).is_some_and(|card| Some(card.entry_generation) == op.effect_sequence);
                if leads {
                    self.instance_mut(target)?.leader_of = None;
                    for conflict in &mut self.state.conflicts {
                        conflict.commitments.retain(|entry| {
                            !(entry.instance_id == target && entry.role == CommitmentRole::Leader
                                && entry.leading_fleet_id.as_deref() == Some(fleet))
                        });
                    }
                }
            }
            OperationKind::TacticalAction => {
                let card = self.state.instances.get(target).filter(|card| same_entry(card))
                    .map(|card| (card.id.clone(), card.entry_generation));
                if let Some((target_id, generation)) = card
                    && let Some(action) = self.state.source_actions.iter_mut().flatten()
                        .find(|action| Some(action.id.as_str()) == rule)
                    && action.turn == turn
                    && Some(action.disposition_revision.unwrap_or(0)) == op.effect_sequence
                {
                    action.canceled = op.amount > 0;
                    let revision = action.disposition_revision.unwrap_or(0) + 1;
                    action.disposition_revision = Some(revision);
                    let (action_id, canceled) = (action.id.clone(), action.canceled);
                    let ban = format!("event-attack-ban-{action_id}");
                    if let Some(bans) = self.state.action_bans.as_mut() {
                        bans.retain(|item| item.id != ban);
                    }
                    if canceled {
                        self.state.action_bans.get_or_insert_default().push(ActionBans {
                            id: ban, source_id: target_id.clone(), generation, turn, key: "attack".to_owned(),
                        });
                    }
                    self.record_benefit(json!({
                        "kind": "tacticalAction", "seatId": op.seat_id, "amount": -op.amount,
                        "ruleEffectId": action_id, "targetInstanceId": target_id,
                        "targetEntryGeneration": generation, "effectTurn": op.effect_turn,
                        "effectSequence": revision,
                    }))?;
                }
            }
            OperationKind::TacticalRetaliation => {
                if self.state.instances.get(target).is_some_and(same_entry)
                    && let Some(grants) = self.instance_mut(target)?.special_retaliations.as_mut()
                {
                    grants.retain(|grant| grant.event_id.as_deref() != rule);
                }
            }
            OperationKind::AftermathOutcome => {
                if let Some(conflict) = self.state.conflicts.iter_mut()
                    .find(|conflict| Some(conflict.id.as_str()) == op.target_conflict_id.as_deref())
                    && conflict.aftermath_outcome.as_ref().map(|outcome| outcome.id.as_str()) == rule
                    && rule.is_some()
                {
                    conflict.aftermath_outcome.clone_from(&op.aftermath_outcome_before);
                }
            }
            OperationKind::UniqueAgenda => {
                let found = self.state.unique_agenda_effects.iter_mut().flatten()
                    .find(|effect| Some(effect.id.as_str()) == rule);
                if let Some(effect) = found {
                    effect.canceled = Some(op.amount > 0);
                    let effect_id = effect.id.clone();
                    let mut keys: Vec<String> = Vec::new();
                    for effect in self.state.unique_agenda_effects.iter().flatten() {
                        if effect.canceled != Some(true) && !keys.contains(&effect.key) {
                            keys.push(effect.key.clone());
                        }
                    }
                    self.state.unique_agenda_keys = Some(keys);
                    self.record_benefit(json!({
                        "kind": "uniqueAgenda", "seatId": op.seat_id, "amount": -op.amount, "ruleEffectId": effect_id,
                    }))?;
                }
            }
            OperationKind::MarkAbilityEffect | OperationKind::PromotionExpiry => {
                let canceled = if op.kind == OperationKind::MarkAbilityEffect {
                    self.state.mark_ability_effects.iter_mut().flatten()
                        .find(|effect| Some(effect.id.as_str()) == rule)
                        .map(|effect| effect.canceled = Some(op.amount > 0))
                } else {
                    self.state.promotion_expiries.iter_mut().flatten()
                        .find(|effect| Some(effect.id.as_str()) == rule)
                        .map(|effect| effect.canceled = Some(op.amount > 0))
                };
                if canceled.is_some() {
                    let kind = if op.kind == OperationKind::MarkAbilityEffect { "markAbilityEffect" } else { "promotionExpiry" };
                    self.record_benefit(json!({
                        "kind": kind, "seatId": op.seat_id, "amount": -op.amount, "ruleEffectId": rule,
                    }))?;
                }
            }
            OperationKind::EventReadyLock => {
                if let Some(generation) = self.state.instances.get(target).filter(|card| same_entry(card))
                    .map(|card| card.entry_generation)
                {
                    let id = rule.unwrap_or("").to_owned();
                    let card = self.instance_mut(target)?;
                    if op.amount > 0 {
                        if let Some(locks) = card.event_ready_locks.as_mut() {
                            locks.retain(|lock| lock.id != id);
                        }
                        if let Some(skips) = card.ready_skips.as_mut() {
                            skips.retain(|skip| skip.id != id);
                        }
                    } else {
                        let until = op.effect_turn.ok_or(EngineError::Invariant("an event ready lock without its turn"))?;
                        card.event_ready_locks.get_or_insert_default().push(crate::model::CardInstanceEventReadyLocks {
                            id: id.clone(), generation, until_turn: until,
                        });
                        for next in turn + 1..=until {
                            card.ready_skips.get_or_insert_default().push(crate::model::CardInstanceReadySkips {
                                id: id.clone(), turn: next, generation,
                            });
                        }
                    }
                    self.record_benefit(json!({
                        "kind": "eventReadyLock", "seatId": op.seat_id, "amount": -op.amount, "ruleEffectId": rule,
                        "targetInstanceId": target, "targetEntryGeneration": generation, "effectTurn": op.effect_turn,
                    }))?;
                }
            }
            OperationKind::AftermathBan => {
                if self.state.instances.contains_key(target)
                    && let Some(bans) = self.instance_mut(target)?.aftermath_bans.as_mut()
                {
                    bans.retain(|ban| Some(ban.id.as_str()) != rule);
                }
            }
            OperationKind::ConflictIncomeRedirect => {
                if let Some(grant) = self.state.conflict_income_redirects.iter_mut().flatten()
                    .find(|grant| Some(grant.id.as_str()) == rule)
                {
                    grant.canceled = Some(true);
                }
            }
            OperationKind::PawnPermission => {
                let grant = self.state.pawn_permissions.iter_mut().flatten()
                    .find(|grant| Some(grant.id.as_str()) == rule && grant.canceled != Some(true));
                if let Some(grant) = grant {
                    grant.canceled = Some(true);
                    let (host, generation) = (grant.target_id.clone(), grant.generation);
                    if self.state.instances.get(&host).is_some_and(|card| card.entry_generation == generation) {
                        let counters = self.instance_mut(&host)?.effect_counters.get_or_insert_default();
                        let pawn = counters.get("pawn").copied().unwrap_or(0);
                        counters.insert("pawn".to_owned(), (pawn - 1).max(0))?;
                    }
                }
            }
            OperationKind::ConflictConversion => {
                if self.state.instances.get(target).is_some_and(|card| {
                    same_entry(card) && self.in_play(card) && card.converted_card_type.is_some()
                }) {
                    self.remove_instance(target, ZoneName::Discard)?;
                }
            }
            OperationKind::ReadyLock => {
                // ts: Engine.politicsReverse, readyLock
                if let Some(transfer) = op.pacification_transfer.as_ref().filter(|_| grant.is_none()) {
                    let action = self.state.source_actions.iter().flatten()
                        .find(|action| action.id == transfer.action_id).cloned();
                    if let Some(action) = action
                        && self.state.instances.get(&action.source_id)
                            .is_some_and(|host| host.entry_generation == action.generation)
                        && super::helpers::action_active(&self.state, Some(&action.id))
                        && action.boost.as_ref().is_some_and(|boost| boost.id == transfer.after_id)
                    {
                        if let Some(entry) = self.state.source_actions.iter_mut().flatten()
                            .find(|entry| entry.id == action.id)
                        {
                            entry.boost = Some(transfer.before.clone());
                        }
                        let host = self.instance_mut(&action.source_id)?;
                        if host.sustained_ability.as_ref().is_some_and(|ability| ability.id == transfer.after_id) {
                            host.sustained_ability = Some(Box::new(transfer.before.clone()));
                        }
                        self.restore_operation(&transfer.operation_id);
                    }
                    return Ok(true);
                }
                if let Some(seat) = grant
                    && self.steal_pacification(op, seat)?
                {
                    return Ok(true);
                }
                for action in self.state.source_actions.iter_mut().flatten() {
                    if action.boost.as_ref().is_some_and(|boost| Some(boost.id.as_str()) == rule) {
                        action.stopped = Some(true);
                    }
                }
                if let Some(source) = self.state.instances.get_mut(target)
                    && source.sustained_ability.as_ref().is_some_and(|ability| Some(ability.id.as_str()) == rule)
                {
                    source.sustained_ability = None;
                }
            }
            OperationKind::UnexpectedActivity => {
                if let Some(grant) = self.state.unexpected_activities.iter_mut().flatten()
                    .find(|grant| Some(grant.id.as_str()) == rule)
                {
                    grant.canceled = Some(true);
                }
            }
            OperationKind::DoomedReturn => {
                if let Some(row) = self.state.doomed_returns.iter_mut().flatten().find(|row| Some(row.id.as_str()) == rule) {
                    row.canceled = Some(true);
                }
            }
            OperationKind::TacticsThree => {
                if let Some(grant) = self.state.tactics_three.iter_mut().flatten().find(|grant| Some(grant.id.as_str()) == rule) {
                    grant.canceled = Some(true);
                }
            }
            OperationKind::Gestalt => {
                if let Some(grant) = self.state.gestalts.iter_mut().flatten().find(|grant| Some(grant.id.as_str()) == rule) {
                    grant.canceled = Some(true);
                }
            }
            OperationKind::AttachmentMove => {
                let Some(movement) = op.attachment_move.as_ref() else {
                    return Ok(false);
                };
                let moved = self.state.instances.get(target).is_some_and(|card| {
                    same_entry(card) && self.in_play(card) && card.attached_to.as_deref() == Some(movement.to.as_str())
                }) && self.state.instances.get(&movement.from).is_some_and(|old| {
                    self.in_play(old) && old.entry_generation == movement.from_generation
                }) && self.state.instances.get(&movement.to)
                    .is_some_and(|host| host.entry_generation == movement.to_generation);
                if moved {
                    let card = self.instance_mut(target)?;
                    card.attached_to = Some(movement.from.clone());
                    if let Some(protected) = card.protected_character.as_mut() {
                        protected.host_generation = movement.from_generation;
                    }
                    self.reconcile_attached_mark_purges()?;
                    self.check_neutralization(&movement.from)?;
                    self.check_neutralization(&movement.to)?;
                }
            }
            OperationKind::MedicalFaceUp => {
                if self.state.instances.get(target).is_some_and(|card| self.in_play(card) && same_entry(card) && !card.face_down) {
                    self.instance_mut(target)?.face_down = true;
                }
            }
            OperationKind::NeutralizationBlanking => {
                if self.state.instances.get(target).is_some_and(same_entry)
                    && let Some(effects) = self.instance_mut(target)?.neutralization_blanking.as_mut()
                {
                    effects.retain(|effect| Some(effect.id.as_str()) != rule);
                }
            }
            OperationKind::CasualtyReady => {
                if self.state.instances.get(target).is_some_and(|card| {
                    self.in_play(card) && same_entry(card) && !card.rotated
                        && card.rotation_sequence == op.effect_sequence && op.effect_turn == Some(turn)
                }) {
                    self.instance_mut(target)?.rotated = true;
                }
            }
            OperationKind::CasualtyDiscard => {
                if let Some(before) = op.casualty_discard.as_ref()
                    && self.state.instances.get(target).is_some_and(|card| card.zone == ZoneName::Discard && same_entry(card))
                {
                    self.move_zone(target, before.zone)?;
                    let card = self.instance_mut(target)?;
                    card.controller_seat.clone_from(&before.controller);
                    card.entry_generation = before.generation;
                    card.face_down = before.face_down;
                }
            }
            OperationKind::ForeignCharacterAction => {
                let action = self.state.source_actions.iter().flatten().find(|action| Some(action.id.as_str()) == rule);
                let live = self.state.instances.get(target).filter(|card| same_entry(card));
                if let (Some(action), Some(card)) = (action, live)
                    && action.source_id == card.id && action.generation == card.entry_generation && action.turn == turn
                    && Some(action.disposition_revision.unwrap_or(0)) == op.effect_sequence
                    && !action.canceled && action.stopped != Some(true)
                {
                    let action_id = action.id.clone();
                    let key = action.key.clone();
                    let (card_id, generation) = (card.id.clone(), card.entry_generation);
                    let acts = |id: Option<&String>| id == Some(&action_id);
                    let ongoing = ["support", "oppose", "lead"].contains(&key.as_str()) || action.boost.is_some()
                        || self.state.conflicts.iter().any(|conflict| {
                            conflict.status == ConflictStateStatus::Initiated
                                && (conflict.supplied_strength.iter().flatten().any(|effect| acts(effect.card_action_id.as_ref()))
                                    || conflict.strength_adjustments.iter().flatten().any(|effect| acts(effect.card_action_id.as_ref())))
                        })
                        || self.state.instances.values().any(|card| card.continuous.iter().any(|modifier| {
                            acts(modifier.card_action_id.as_ref())
                                && modifier.until != crate::model::ContinuousModUntil::Permanent
                        }));
                    if ongoing {
                        if let Some(action) = self.state.source_actions.iter_mut().flatten().find(|action| action.id == action_id) {
                            action.canceled = true;
                            action.disposition_revision = Some(action.disposition_revision.unwrap_or(0) + 1);
                        }
                        self.state.action_bans.get_or_insert_default().push(ActionBans {
                            id: format!("foreign-action-ban-{}", op.id), source_id: card_id, generation, turn, key,
                        });
                        for conflict in &mut self.state.conflicts {
                            if conflict.status != ConflictStateStatus::Initiated {
                                continue;
                            }
                            conflict.commitments.retain(|entry| entry.card_action_id.as_ref() != Some(&action_id));
                            if let Some(supplied) = conflict.supplied_strength.as_mut() {
                                supplied.retain(|effect| effect.card_action_id.as_ref() != Some(&action_id));
                            }
                            if let Some(adjustments) = conflict.strength_adjustments.as_mut() {
                                adjustments.retain(|effect| effect.card_action_id.as_ref() != Some(&action_id));
                            }
                        }
                    }
                }
            }
            OperationKind::ParticipationWithdrawal => {
                for conflict in &mut self.state.conflicts {
                    if let Some(added) = op.added_participation_id.as_ref() {
                        conflict.commitments.retain(|entry| entry.participation_change_id.as_ref() != Some(added));
                    }
                    if let Some(suppression) = op.contest_suppression_id.as_ref() {
                        for member in &mut conflict.commitments {
                            if let Some(by) = member.contest_suppressed_by.as_mut() {
                                by.retain(|id| id != suppression);
                            }
                        }
                    }
                }
                if self.state.instances.get(target).is_some_and(|card| self.in_play(card) && same_entry(card))
                    && op.effect_turn == Some(turn)
                {
                    for saved in op.withdrawn_commitments.iter().flatten() {
                        let entry = &saved.entry;
                        let present = self.state.instances.get(&entry.instance_id).is_some_and(|card| {
                            self.in_play(card) && entry.entry_generation.is_none_or(|generation| generation == card.entry_generation)
                        });
                        let active = super::helpers::action_active(&self.state, entry.card_action_id.as_deref());
                        if let Some(conflict) = self.state.conflicts.iter_mut().find(|conflict| conflict.id == saved.conflict_id)
                            && conflict.status == ConflictStateStatus::Initiated && present && active
                            && !conflict.commitments.iter().any(|current| {
                                current.instance_id == entry.instance_id && current.role == entry.role
                                    && current.leading_fleet_id == entry.leading_fleet_id
                            })
                        {
                            conflict.commitments.push(entry.clone());
                        }
                    }
                }
            }
            OperationKind::ConflictGeneration => {
                if op.effect_turn == Some(turn) {
                    for saved in op.generated_conflicts.iter().flatten() {
                        let Some(conflict) = self.state.conflicts.iter_mut().find(|conflict| conflict.id == saved.id) else {
                            continue;
                        };
                        if !matches!(conflict.status, ConflictStateStatus::Initiated | ConflictStateStatus::Declared) {
                            continue;
                        }
                        conflict.status = ConflictStateStatus::Canceled;
                        conflict.won = None;
                        conflict.control_revision = Some(conflict.control_revision.unwrap_or(0) + 1);
                        if let Some(card_id) = saved.card_id.as_deref()
                            && self.state.instances.get(card_id).is_some_and(|card| {
                                self.in_play(card) && Some(card.entry_generation) == saved.generation
                            })
                        {
                            self.move_zone(card_id, ZoneName::Discard)?;
                            self.instance_mut(card_id)?.face_down = false;
                        }
                    }
                }
            }
            OperationKind::EventRecovery => {
                let item = self.state.end_turn_event_returns.iter().flatten().find(|item| Some(item.id.as_str()) == rule);
                if let Some(item) = item
                    && item.resolved
                    && let Some(destination) = item.destination
                    && let Some(card) = self.state.instances.get(&item.source_id)
                    && card.entry_generation == item.generation
                    && card.zone == if destination == DeckOrHand::Deck { ZoneName::Deck } else { ZoneName::Hand }
                    && item.return_secret_key.as_ref() == Some(&card.secret_key)
                    && (destination != DeckOrHand::Deck
                        || self.state.deck_order.get(&item.actor).and_then(|order| order.first()) == Some(&card.id))
                {
                    let (card_id, actor) = (card.id.clone(), item.actor.clone());
                    if destination == DeckOrHand::Deck {
                        let order = self.state.deck_order.get(&actor).into_iter().flatten()
                            .filter(|id| **id != card_id).cloned().collect();
                        self.set_deck_order(&actor, order)?;
                    }
                    self.move_zone(&card_id, ZoneName::Discard)?;
                }
                if let Some(items) = self.state.end_turn_event_returns.as_mut() {
                    items.retain(|item| Some(item.id.as_str()) != rule);
                }
            }
            OperationKind::RowTransition => {
                if let Some(row) = op.row_receipt.as_ref()
                    && self.state.instances.get(target).is_some_and(|card| {
                        same_entry(card) && card.controller_seat == row.controller && card.zone == row.after
                            && card.row_revision == Some(row.revision)
                    })
                {
                    self.move_zone(target, row.before)?;
                }
            }
            OperationKind::AgendaVictoryStandard => {
                let rule_id = rule.unwrap_or("").to_owned();
                let restore = op.agenda_victory_transfer.clone();
                if let Some(conflict) = self.state.conflicts.iter_mut().find(|conflict| conflict.id == rule_id)
                    && conflict.agenda_victory_win.as_ref()
                        .is_some_and(|win| Some(win.turn) == op.effect_turn && win.actor == op.seat_id)
                {
                    match (restore, grant, conflict.agenda_victory_win.as_mut()) {
                        (Some(transfer), None, Some(win)) => {
                            win.actor = transfer.actor;
                            self.restore_operation(&transfer.operation_id);
                        }
                        (_, Some(grant), Some(win)) => {
                            win.actor = grant.to_owned();
                            let effect_turn = win.turn;
                            self.record_benefit(json!({
                                "kind": "agendaVictoryStandard", "seatId": grant, "amount": 1, "ruleEffectId": rule_id,
                                "effectTurn": effect_turn, "conflictId": rule_id,
                                "agendaVictoryTransfer": {"actor": op.seat_id, "operationId": op.id},
                            }))?;
                        }
                        _ => conflict.agenda_victory_win = None,
                    }
                }
            }
            OperationKind::TimeJumpPermission => {
                let steal = grant;
                let mut stolen = None;
                if let Some(grant) = self.state.time_jump_grants.iter_mut().flatten()
                    .find(|grant| Some(grant.id.as_str()) == rule)
                    && grant.used != Some(true) && grant.revoked != Some(true) && grant.actor == op.seat_id
                {
                    if let Some(seat) = steal {
                        let previous = std::mem::replace(&mut grant.actor, seat.to_owned());
                        let mut record = json!({
                            "kind": "timeJumpPermission", "seatId": seat, "amount": 1, "ruleEffectId": grant.id,
                            "timeJumpTransfer": {"actor": previous, "operationId": op.id},
                        });
                        if let (Some(fields), Some(conflict)) = (record.as_object_mut(), op.conflict_id.as_ref()) {
                            fields.insert("conflictId".into(), json!(conflict));
                        }
                        stolen = Some(record);
                    } else if let Some(transfer) = op.time_jump_transfer.as_ref() {
                        grant.actor.clone_from(&transfer.actor);
                        self.restore_operation(&transfer.operation_id);
                    } else {
                        grant.revoked = Some(true);
                    }
                }
                if let Some(record) = stolen {
                    self.record_benefit(record)?;
                }
            }
            OperationKind::LateConflictAftermath => {
                if self.state.instances.get(target).is_some_and(|source| {
                    self.in_play(source) && same_entry(source) && source.controller_seat == op.seat_id
                        && source.converted_card_type == Some(crate::model::EnhancementOrContingencyOrAftermath::Aftermath)
                }) {
                    let legitimacy = self.late_conflict_kind_of(self.instance(target)?)?
                        == Some(crate::model::ConflictBehaviorLateConflictKind::Legitimacy);
                    if let Some(grant) = grant {
                        let source = self.instance_mut(target)?;
                        let ballot = source.designated_player.clone();
                        if legitimacy {
                            source.designated_player = Some(Box::new(crate::model::GenerationSeatId {
                                generation: source.entry_generation, seat_id: grant.to_owned(),
                            }));
                        }
                        source.controller_seat = grant.to_owned();
                        let generation = source.entry_generation;
                        let mut transfer = json!({"controller": op.seat_id, "operationId": op.id});
                        if let (Some(fields), Some(ballot)) = (transfer.as_object_mut(), ballot) {
                            fields.insert("ballotController".into(), json!(ballot));
                        }
                        let mut record = json!({
                            "kind": "lateConflictAftermath", "seatId": grant, "amount": 1,
                            "targetInstanceId": target, "targetEntryGeneration": generation,
                        });
                        if let Some(fields) = record.as_object_mut() {
                            if let Some(conflict) = op.conflict_id.as_ref() {
                                fields.insert("conflictId".into(), json!(conflict));
                            }
                            fields.insert("lateAftermathTransfer".into(), transfer);
                        }
                        self.record_benefit(record)?;
                    } else if let Some(transfer) = op.late_aftermath_transfer.as_ref() {
                        let source = self.instance_mut(target)?;
                        source.controller_seat.clone_from(&transfer.controller);
                        if legitimacy {
                            source.designated_player = transfer.ballot_controller.clone().map(Box::new);
                        }
                        let original = transfer.operation_id.clone();
                        self.restore_operation(&original);
                    } else {
                        self.remove_instance(target, ZoneName::Discard)?;
                    }
                }
            }
            OperationKind::LoyaltyContest => {
                if let Some(contests) = self.state.loyalty_contests.as_mut() {
                    contests.retain(|contest| Some(contest.id.as_str()) != rule);
                }
            }
            OperationKind::ReadyPayment => {
                self.state.ready_payments.get_or_insert_default().retain(|payment| Some(payment.id.as_str()) != rule);
            }
            OperationKind::CombatRestriction => {
                let restriction = op.combat_restriction_id.as_deref();
                if let Some(card) = self.state.instances.get_mut(target).filter(|card| same_entry(card)) {
                    card.combat_restrictions.get_or_insert_default()
                        .retain(|effect| Some(effect.id.as_str()) != restriction);
                }
            }
            OperationKind::TemporaryMarkGrant => {
                let grant = op.combat_restriction_id.as_deref();
                if let Some(card) = self.state.instances.get_mut(target).filter(|card| same_entry(card)) {
                    card.temporary_mark_grants.get_or_insert_default()
                        .retain(|entry| Some(entry.id.as_str()) != grant);
                }
            }
            OperationKind::SupportingControl => {
                if let Some(receipt) = op.control_receipt.as_ref()
                    && self.state.instances.get(target).is_some_and(|card| {
                        self.in_play(card) && same_entry(card) && card.controller_seat == receipt.after
                    })
                {
                    self.transfer_control(target, &receipt.before, &super::control_transfer::ControlTransfer::default())?;
                    let card = self.instance(target)?;
                    if card.zone == ZoneName::Support && card.row_revision.unwrap_or(0) == receipt.row_revision {
                        self.move_zone(target, receipt.zone)?;
                    }
                }
            }
            OperationKind::ContextualMarkPurge if !target.is_empty() => {
                if let Some(card) = self.state.instances.get_mut(target).filter(|card| same_entry(card)) {
                    let generation = card.entry_generation;
                    if let Some(grant) = card.contextual_mark_grants.iter_mut().flatten().find(|grant| {
                        Some(grant.id.as_str()) == op.combat_restriction_id.as_deref()
                            && grant.recipient_generation == generation
                    }) {
                        grant.purged = (grant.purged - op.amount).max(0);
                    }
                }
            }
            OperationKind::AbilityActionGrant => {
                if let Some(grants) = self.state.granted_ability_actions.as_mut() {
                    grants.retain(|grant| Some(grant.id.as_str()) != rule);
                }
            }
            // ts: without a new beneficiary (grantToSeat)
            OperationKind::ContextualMarkGrant if !target.is_empty() => {
                let grant_id = op.combat_restriction_id.as_deref();
                let stolen = self.state.instances.get(target).filter(|host| same_entry(host)).and_then(|host| {
                    host.contextual_mark_grants.iter().flatten().find(|entry| Some(entry.id.as_str()) == grant_id).cloned()
                });
                for card in self.state.instances.values_mut() {
                    if let Some(grants) = card.contextual_mark_grants.as_mut() {
                        grants.retain(|entry| Some(entry.id.as_str()) != grant_id && entry.origin_id.as_deref() != grant_id);
                    }
                }
                if let (Some(seat), Some(mark)) = (grant, stolen)
                    && mark.amount > mark.purged
                    && let Some(dest) = self.ambassador_card(faction(&self.state, seat)?).map(|card| card.id.clone())
                {
                    let id = format!("stolen-mark-{}", self.state.next_serial);
                    self.state.next_serial += 1;
                    let amount = (mark.amount - mark.purged).max(0);
                    let mut value = serde_json::to_value(&mark)
                        .map_err(|error| EngineError::InvalidContent(format!("contextual mark: {error}")))?;
                    if let Some(fields) = value.as_object_mut() {
                        fields.insert("id".into(), json!(id));
                        fields.insert("amount".into(), json!(amount));
                    }
                    self.add_attack_mark(&dest, value)?;
                }
            }
            OperationKind::AttachedMarkPurge if !target.is_empty() && op.mark.is_some() => {
                let mark = op.mark.ok_or(EngineError::Invariant("an attached mark purge"))?;
                let live = self.state.instances.get(target).is_some_and(|card| same_entry(card) && self.in_play(card));
                if live {
                    let card = self.instance_mut(target)?;
                    let purged = card.purged_attached_marks.get_or_insert_with(|| Box::new(crate::model::PublicCardMarks {
                        conspiracy: None, destiny: None, doom: None, strife: None, shadow: None, vorlon: None,
                    }));
                    let held = purged.get(mark).unwrap_or(0);
                    set_mark(purged, mark, (held - op.amount).max(0));
                }
            }
            OperationKind::GarrisonDuty if !target.is_empty() => {
                let before = faction(&self.state, &op.seat_id)?.unrest;
                self.set_unrest(&op.seat_id, (before - op.amount) as f64, "", &op.seat_id)?;
                let after = faction(&self.state, &op.seat_id)?.unrest;
                self.record_unrest_change(&op.seat_id, after - before)?;
                let restore = self.state.instances.get(target).is_some_and(|card| {
                    self.in_play(card) && same_entry(card) && card.neutralized_at_sequence == op.effect_sequence
                });
                if restore {
                    self.instance_mut(target)?.neutralized = false;
                }
            }
            OperationKind::LeadershipClear if !target.is_empty() && op.cleared_leadership.is_some() => {
                let prior = op.cleared_leadership.as_ref().ok_or(EngineError::Invariant("a cleared leadership"))?;
                let (Some(card), Some(fleet)) = (self.state.instances.get(target), self.state.instances.get(&prior.fleet_id)) else {
                    return Ok(true);
                };
                let led = self.state.instances.values()
                    .any(|other| super::stat_reads::led_fleet_ids(&self.state, other).contains(&fleet.id.as_str()));
                if same_entry(card) && fleet.entry_generation == prior.fleet_generation
                    && self.in_play(card) && self.in_play(fleet) && !card.neutralized && !fleet.neutralized
                    && card.controller_seat == fleet.controller_seat && !led
                {
                    let fleet_id = fleet.id.clone();
                    let card = self.instance_mut(target)?;
                    if card.leader_of.is_none() {
                        card.leader_of = Some(fleet_id);
                    } else {
                        card.additional_leader_of.get_or_insert_default().push(fleet_id);
                    }
                    card.sustain_leadership = prior.sustained;
                    for saved in &prior.commitments {
                        if let Some(conflict) = self.state.conflicts.iter_mut().find(|c| c.id == saved.conflict_id)
                            && conflict.status == ConflictStateStatus::Initiated
                            && !conflict.commitments.iter().any(|entry| entry.instance_id == target)
                        {
                            conflict.commitments.push(saved.commitment.clone());
                        }
                    }
                }
            }
            OperationKind::ConflictOrder => {
                if let Some(effects) = self.state.conflict_order_effects.as_mut() {
                    effects.retain(|effect| Some(effect.id.as_str()) != rule);
                }
            }
            // ts: these records without their target fall through every branch.
            OperationKind::ContextualMarkGrant | OperationKind::ContextualMarkPurge | OperationKind::AttachedMarkPurge | OperationKind::LeadershipClear
            | OperationKind::GarrisonDuty | OperationKind::AttackResistance => {}
            // ts: Engine.politicsReverseRefuge, without a new beneficiary (grantToSeat)
            OperationKind::PoliticsRefuge => {
                let Some(receipt) = op.politics_refuge.as_ref() else { return Ok(true) };
                if !self.state.instances.get(target).is_some_and(|card| self.in_play(card) && same_entry(card)) {
                    return Ok(true);
                }
                let mut restored = receipt.prior_controller.is_none();
                let card = self.instance_mut(target)?;
                if let Some(tokens) = card.politics_refuge.as_mut() {
                    tokens.retain(|token| token.id != receipt.id);
                }
                if let Some(prior) = receipt.prior_controller.as_deref()
                    && card.controller_seat == op.seat_id
                    && card.location_control_revision == receipt.capture_revision
                {
                    self.transfer_control(target, prior, &super::control_transfer::ControlTransfer::default())?;
                    let card = self.instance_mut(target)?;
                    card.suppressed = receipt.prior_suppressed.unwrap_or(false);
                    card.captured_from_seat = receipt.prior_captured_from_seat.clone().flatten();
                    card.capture_method = receipt.prior_capture_method.flatten();
                    card.colony_text_permission = receipt.prior_permission.clone().map(Box::new);
                    for saved in receipt.attachments.iter().flatten() {
                        let Some(live) = self.state.instances.get(&saved.id) else { continue };
                        if live.zone != ZoneName::Discard || live.entry_generation as f64 != saved.after_generation.0 {
                            continue;
                        }
                        // `Object.assign(card, structuredClone(before))` keeps the card's other fields.
                        let mut merged = serde_json::to_value(live).map_err(|_| EngineError::Invariant("a refuge attachment"))?;
                        let before = serde_json::to_value(&saved.before).map_err(|_| EngineError::Invariant("a refuge attachment"))?;
                        if let (Some(merged), Value::Object(before)) = (merged.as_object_mut(), before) {
                            merged.extend(before);
                        }
                        let restored = serde_json::from_value(merged).map_err(|_| EngineError::Invariant("a refuge attachment"))?;
                        *self.instance_mut(&saved.id)? = restored;
                    }
                    restored = true;
                }
                if let Some(seat) = grant
                    && restored
                    && let Some(conflict) = op.conflict_id.as_deref()
                        .filter(|id| self.state.conflicts.iter().any(|conflict| conflict.id == *id))
                {
                    let capture = receipt.prior_controller.is_some();
                    self.with_conflict_benefit(conflict, |engine| {
                        engine.politics_grant_refuge(seat, target, conflict, capture)
                    })?;
                }
            }
            // ts: Engine.reverseBenefit, agendaConspiracy
            OperationKind::AgendaConspiracy => {
                if let Some(card) = self.state.instances.get(target).filter(|card| {
                    Some(card.entry_generation) == op.target_entry_generation && card.zone == ZoneName::Agenda
                }) {
                    let target_id = card.id.clone();
                    let counters = self.instance_mut(&target_id)?.effect_counters.get_or_insert_default();
                    let marks = (counters.get("comeJoinMarks").copied().unwrap_or(0) - op.amount).max(0);
                    counters.insert("comeJoinMarks".to_owned(), marks)?;
                }
            }
            OperationKind::ReactionRestriction => {
                if let Some(card) = self.state.instances.get(target).filter(|card| same_entry(card)) {
                    let target_id = card.id.clone();
                    if let Some(list) = self.instance_mut(&target_id)?.reaction_oppose_only.as_mut() {
                        list.retain(|grant| Some(grant.id.as_str()) != rule);
                    }
                }
            }
            OperationKind::RacePsiWard => {
                if let Some(list) = self.state.race_psi_conflict_wards.as_mut() {
                    list.retain(|grant| Some(grant.id.as_str()) != rule);
                }
            }
            OperationKind::ReactionNuclearBlank => {
                if let Some(card) = self.state.instances.get(target).filter(|card| same_entry(card)) {
                    let target_id = card.id.clone();
                    if let Some(list) = self.instance_mut(&target_id)?.reaction_nuclear_blanks.as_mut() {
                        list.retain(|grant| Some(grant.id.as_str()) != rule);
                    }
                }
            }
            // ts: Engine.reverseBenefit, handReductionReversal
            OperationKind::HandReductionReversal => {
                let play = rule.and_then(|id| self.state.event_plays.iter().find(|play| play.id == id));
                if let Some(play) = play
                    && let Some(reduction_seat) = play.hand_reduction_seat.clone()
                {
                    let play_id = play.id.clone();
                    let player = play.player_seat.clone();
                    let source = play.source_instance_id.clone().ok_or(EngineError::Invariant(
                        "a hand reduction play without its source",
                    ))?;
                    let operation_ids = play.operation_ids.clone();
                    if op.amount > 0 {
                        self.set_play_reversed(&play_id, false);
                        self.begin_duplicate_event_inspection(&player, &source, &reduction_seat)?;
                    } else {
                        for id in operation_ids {
                            let open = self.state.operations.iter()
                                .any(|other| other.id == id && other.kind == OperationKind::HandDiscard && !other.reversed);
                            if open {
                                self.reverse_benefit(&id, false)?;
                            }
                        }
                        self.set_play_reversed(&play_id, true);
                    }
                    self.record_benefit(json!({"kind": "handReductionReversal", "seatId": op.seat_id, "amount": -op.amount, "ruleEffectId": play_id}))?;
                }
            }
            OperationKind::ReactionPurse => self.refund_entry_purse(op)?,
            OperationKind::MonitoredSource => self.reverse_monitored_source(op)?,
            OperationKind::ReactionChange => return self.reverse_reaction_change(op, grant),
            OperationKind::InfluenceRestoration => {
                let seat = self.faction_mut(&op.seat_id)?;
                seat.applied_influence = seat.influence_rating.min(seat.applied_influence + op.amount);
            }
            OperationKind::Chaos | OperationKind::Damage | OperationKind::MonitoredPenalty | OperationKind::ControlConversion | OperationKind::ControlAlienTransfer | OperationKind::ControlAmbassador | OperationKind::Feint | OperationKind::ConflictModifier | OperationKind::EventRotation | OperationKind::EventEntry | OperationKind::CardReturn | OperationKind::RestrictedRestoration | OperationKind::LocationHealing | OperationKind::CouncilSuccessPenalty | OperationKind::NeutralizationState | OperationKind::ConflictCardTarget | OperationKind::ConflictControl | OperationKind::TraitGrant | OperationKind::ParticipationEffect | OperationKind::DirectedChange | OperationKind::ReadyAction | OperationKind::ForcedRotation | OperationKind::ScheduledInfluence | OperationKind::CouncilAbstention | OperationKind::DrawObligation | OperationKind::EventZoneChange | OperationKind::ConflictStrength | OperationKind::PairRule | OperationKind::RelationRemoval | OperationKind::CivilWarEnd | OperationKind::PoliticalSchedule | OperationKind::CouncilVoteControl | OperationKind::RelationCreation | OperationKind::ConflictPolicy | OperationKind::ReadySkip | OperationKind::TurnRule | OperationKind::HandDiscard | OperationKind::EffectTextApplication | OperationKind::DamageRemoval | OperationKind::ConflictParticipationMark | OperationKind::ConflictDiscard | OperationKind::OppositionPermission | OperationKind::ForcedApplication | OperationKind::TextSuppression | OperationKind::GainInfluence | OperationKind::LoseInfluence | OperationKind::BuildInfluence | OperationKind::UniqueUse | OperationKind::Other | OperationKind::PowerBonus | OperationKind::MarkGrant | OperationKind::DiscardRetrieval | OperationKind::BabylonInfluence | OperationKind::EntryPolicy | OperationKind::ShadowInfluence | OperationKind::VorlonInfluence | OperationKind::PrintedAbility | OperationKind::ContinuousAbility | OperationKind::SponsorAction => return Ok(false),
        }
        Ok(true)
    }

    // ts: Engine.reverseBenefit, the sponsorship action receipt
    fn reverse_sponsor_action(
        &mut self,
        op: &OperationRecord,
        receipt: &OperationRecordSponsorActionReceipt,
    ) -> EngineResult<()> {
        use OperationRecordSponsorActionReceiptMode as Mode;
        let seat = &op.seat_id;
        if matches!(receipt.mode, Mode::CrawlingChaos | Mode::Hindsight) {
            let unused = receipt.grant_id.as_deref().is_some_and(|grant_id| {
                faction(&self.state, seat).is_ok_and(|seat| {
                    seat.sponsor_action_grants
                        .iter()
                        .flatten()
                        .find(|grant| grant.id == grant_id)
                        .is_some_and(|grant| grant.consumed != Some(true))
                })
            });
            if unused {
                if let Some(grants) = self.faction_mut(seat)?.sponsor_action_grants.as_mut() {
                    grants.retain(|grant| Some(&grant.id) != receipt.grant_id.as_ref());
                }
                if receipt.mode == Mode::CrawlingChaos {
                    for spent in receipt.chaos.iter().flatten() {
                        let held = self.state.instances.get(&spent.id).is_some_and(|card| {
                            card.entry_generation == spent.generation && self.in_play(card)
                        });
                        if held {
                            self.instance_mut(&spent.id)?.chaos += spent.amount;
                        }
                    }
                }
            }
            if receipt.mode == Mode::Hindsight {
                for ready in receipt.readied.iter().flatten() {
                    let held = self.state.instances.get(&ready.id).is_some_and(|card| {
                        card.entry_generation == ready.generation
                            && self.in_play(card)
                            && !card.rotated
                            && card.rotation_sequence == Some(ready.sequence)
                    });
                    if held {
                        self.instance_mut(&ready.id)?.rotated = true;
                    }
                }
            }
            if let Some(drawn) = receipt.drawn.as_ref() {
                let held = self.state.instances.get(&drawn.id).is_some_and(|card| {
                    card.zone == ZoneName::Hand
                        && card.secret_key == drawn.key
                        && card.entry_generation == drawn.generation
                });
                if held {
                    self.move_zone(&drawn.id, ZoneName::Deck)?;
                    self.instance_mut(&drawn.id)?.face_down = true;
                    let mut order = vec![drawn.id.clone()];
                    order.extend(
                        self.deck(seat)
                            .into_iter()
                            .filter(|id| *id != drawn.id),
                    );
                    self.set_deck_order(seat, order)?;
                    let applied = receipt.ordinary_applied.unwrap_or(0);
                    let faction = self.faction_mut(seat)?;
                    faction.applied_influence = (faction.applied_influence - applied).max(0);
                    self.refund_temporary_influence(seat, receipt.temporary_applied.unwrap_or(0))?;
                }
            }
            return Ok(());
        }
        let Some(character_id) = receipt.character_id.as_deref() else {
            return Ok(());
        };
        let from = match receipt.from_zone {
            Some(OperationRecordSponsorActionReceiptFromZone::Hand) => ZoneName::Hand,
            Some(OperationRecordSponsorActionReceiptFromZone::Support) => ZoneName::Support,
            None => return Ok(()),
        };
        let intact = self.state.instances.get(character_id).is_some_and(|card| {
            Some(card.entry_generation) == receipt.character_generation
                && receipt.to_zone.is_some_and(|to| {
                    super::sponsor_costs::js_name(&to)
                        == super::sponsor_costs::js_name(&card.zone)
                })
                && card.controller_seat == *seat
        });
        if !intact {
            return Ok(());
        }
        self.refund_entry_purse(op)?;
        self.move_zone(character_id, from)?;
        if from == ZoneName::Hand {
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(character_id)?;
            card.face_down = true;
            card.controller_seat = card.owner_seat.clone();
            card.secret_key = format!("hand-{character_id}-{serial}");
        }
        let applied = receipt.ordinary_applied.unwrap_or(0);
        let faction = self.faction_mut(seat)?;
        faction.applied_influence = (faction.applied_influence - applied).max(0);
        self.refund_temporary_influence(seat, receipt.temporary_applied.unwrap_or(0))?;
        for rotation in receipt.rotations.iter().flatten() {
            let held = self.state.instances.get(&rotation.id).is_some_and(|card| {
                card.entry_generation == rotation.generation
                    && self.in_play(card)
                    && card.rotated
                    && card.rotation_sequence == Some(rotation.sequence)
            });
            if held {
                self.instance_mut(&rotation.id)?.rotated = false;
            }
        }
        for discarded in receipt.discards.iter().flatten() {
            let held = self.state.instances.get(&discarded.id).is_some_and(|card| {
                card.zone == ZoneName::Discard && card.entry_generation == discarded.generation
            });
            if held {
                self.move_zone(&discarded.id, ZoneName::Hand)?;
                let card = self.instance_mut(&discarded.id)?;
                card.face_down = true;
                card.controller_seat = card.owner_seat.clone();
                card.secret_key = discarded.key.clone();
            }
        }
        Ok(())
    }

    /// A card an event promoted or discarded goes back, if it has not moved on since.
    fn reverse_zone_change(&mut self, op: &OperationRecord, restoration: bool) -> EngineResult<()> {
        let Some(id) = op.target_instance_id.as_deref() else {
            return Ok(());
        };
        let Some(target) = self.state.instances.get(id) else {
            return Ok(());
        };
        let change = op
            .zone_change
            .and_then(|change| super::sponsor_costs::js_name(&change));
        let discard = change.as_deref() == Some("discard");
        let unchanged = Some(target.entry_generation) == op.target_entry_generation
            && (Some(&target.controller_seat) == op.prior_controller.as_ref()
                || discard
                    && target.zone == ZoneName::Discard
                    && target.controller_seat == target.owner_seat);
        if !unchanged {
            return Ok(());
        }
        if change.as_deref() == Some("promote")
            && target.zone == ZoneName::InnerCircle
            && let Some(zone) = op.zone_before
        {
            return self.move_zone(id, zone);
        }
        let Some(removed) = op.discarded_enhancement.as_ref() else {
            return Ok(());
        };
        if !discard || target.zone != ZoneName::Discard {
            return Ok(());
        }
        let saved = serde_json::to_value(removed)
            .map_err(|error| EngineError::Unrepresentable(format!("a discarded entry: {error}")))?;
        let held = |name: &str| {
            saved.get(name).and_then(Value::as_str).filter(|id| !id.is_empty()).map(str::to_owned)
        };
        let store = held("storedOnInstanceId");
        if let Some(host) = held("attachedTo").or_else(|| store.clone())
            && !self.state.instances.get(&host).is_some_and(|host| {
                self.in_play(host) && Some(host.entry_generation) == op.restored_host_generation
            })
        {
            return Ok(());
        }
        let zone: ZoneName = saved
            .get("zone")
            .cloned()
            .ok_or(EngineError::Invariant("a discarded entry without a zone"))
            .and_then(super::helpers::literal)?;
        self.move_zone(id, zone)?;
        // `Object.assign(target, removed)`: the fields removal cleared, over the card's own.
        let mut card = serde_json::to_value(self.instance(id)?)
            .map_err(|error| EngineError::Unrepresentable(format!("a card: {error}")))?;
        // Every kept field is assigned, an absent one as undefined.
        if let (Some(card), Value::Object(saved)) = (card.as_object_mut(), saved) {
            for name in DISCARDED_ENTRY_FIELDS {
                card.remove(name);
            }
            card.extend(saved);
        }
        *self.instance_mut(id)? = super::helpers::literal(card)?;
        if let Some(store) = store
            && let Some(host) = self.state.instances.get_mut(&store)
            && !host.stored_instance_ids.iter().any(|held| held == id)
        {
            host.stored_instance_ids.push(id.to_owned());
        }
        if let Some(grant) = self.instance_mut(id)?.ongoing_promotion.as_mut() {
            grant.active = false;
            self.reconcile_ongoing_promotions()?;
        }
        for child in op.discarded_children.iter().flatten() {
            if self.state.instances.get(&child.id).is_some_and(|live| {
                live.zone == ZoneName::Discard && live.entry_generation == child.generation
            }) {
                self.move_zone(&child.id, child.zone)?;
            }
        }
        self.reconcile_attached_mark_purges()?;
        if !restoration || op
            .entry_origin
            .and_then(|origin| super::sponsor_costs::js_name(&origin))
            .as_deref()
            != Some("discard")
        {
            return Ok(());
        }
        let mut record = json!({
            "kind": "eventEntry",
            "entryOrigin": "discard",
            "seatId": op.seat_id,
            "amount": 1,
            "targetInstanceId": id,
            "targetEntryGeneration": self.instance(id)?.entry_generation,
        });
        if let (Some(source), Some(record)) = (&op.source_instance_id, record.as_object_mut()) {
            record.insert("sourceInstanceId".to_owned(), Value::from(source.as_str()));
        }
        self.record_benefit(record)
    }

    /// A discarded leader must not resume leadership of a later fleet entry.
    fn release_stale_leaderships(&mut self, play: &EventPlayRecord) -> EngineResult<()> {
        let receipts: Vec<(String, i64)> = play
            .operation_ids
            .iter()
            .filter_map(|id| self.operation(id))
            .filter(|op| {
                op.kind == OperationKind::EventZoneChange
                    && op
                        .zone_change
                        .and_then(|change| super::sponsor_costs::js_name(&change))
                        .as_deref()
                        == Some("discard")
            })
            .filter_map(|op| {
                Some((
                    op.target_instance_id.clone()?,
                    op.discarded_enhancement.as_ref()?.entry_generation,
                ))
            })
            .collect();
        for (leader_id, generation) in &receipts {
            let Some(leader) = self.state.instances.get(leader_id) else {
                continue;
            };
            if leader.entry_generation != *generation {
                continue;
            }
            let valid = |fleet: &str| {
                receipts
                    .iter()
                    .find(|(id, _)| id == fleet)
                    .is_none_or(|(_, generation)| {
                        self.state.instances.get(fleet).is_some_and(|card| {
                            self.in_play(card) && card.entry_generation == *generation
                        })
                    })
            };
            let keeps = leader
                .leader_of
                .as_deref()
                .is_none_or(&valid);
            let additional = leader.additional_leader_of.as_ref().map(|fleets| {
                fleets
                    .iter()
                    .filter(|fleet| valid(fleet))
                    .cloned()
                    .collect::<Vec<_>>()
            });
            let leader = self.instance_mut(leader_id)?;
            if !keeps {
                leader.leader_of = None;
            }
            if additional.is_some() {
                leader.additional_leader_of = additional;
            }
        }
        Ok(())
    }

    /// A discarded hand card goes back, concealed under a new key, and the return is recorded.
    fn return_discarded_card(&mut self, id: &str, op: &OperationRecord, restoration: bool) -> EngineResult<()> {
        self.move_zone(id, ZoneName::Hand)?;
        let key = format!("hand-{id}-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let card = self.instance_mut(id)?;
        card.face_down = true;
        card.controller_seat = card.owner_seat.clone();
        card.secret_key = key.clone();
        let generation = card.entry_generation;
        if !restoration || op
            .entry_origin
            .and_then(|origin| super::sponsor_costs::js_name(&origin))
            .as_deref()
            != Some("hand")
        {
            return Ok(());
        }
        let mut record = json!({
            "kind": "discardRetrieval",
            "entryOrigin": "hand",
            "seatId": op.seat_id,
            "amount": 1,
            "targetInstanceId": id,
            "targetEntryGeneration": generation,
            "retrievalHandKey": key,
        });
        if let (Some(source), Some(record)) = (&op.source_instance_id, record.as_object_mut()) {
            record.insert("sourceInstanceId".to_owned(), Value::from(source.as_str()));
        }
        self.record_benefit(record)
    }

    /// The refund of an effect's own payment, which only a payment of this turn gets back.
    fn refund_effect_application(&mut self, op: &OperationRecord) -> EngineResult<()> {
        if op.effect_turn != Some(self.state.turn) {
            return Ok(());
        }
        match op.application_payments.as_deref() {
            Some(payments) if !payments.is_empty() => {
                for payment in payments {
                    self.refund_payment(
                        &payment.payer,
                        payment.ordinary,
                        payment.temporary,
                        &payment.restricted,
                    )?;
                }
                Ok(())
            }
            _ => self.refund_payment(
                &op.seat_id,
                op.ordinary_applied.unwrap_or(0),
                op.temporary_applied.unwrap_or(0),
                op.restricted_applied.as_deref().unwrap_or_default(),
            ),
        }
    }

    fn refund_payment(
        &mut self,
        seat_id: &str,
        ordinary: i64,
        temporary: i64,
        restricted: &[crate::model::IdAmount],
    ) -> EngineResult<()> {
        let turn = self.state.turn;
        let seat = self.faction_mut(seat_id)?;
        seat.applied_influence = (seat.applied_influence - ordinary).max(0);
        self.refund_temporary_influence(seat_id, temporary)?;
        let seat = self.faction_mut(seat_id)?;
        for paid in restricted {
            if let Some(grant) = seat
                .restricted_restorations
                .iter_mut()
                .flatten()
                .find(|grant| grant.id == paid.id && grant.turn == turn)
            {
                // TypeScript builds these amounts as integer differences of grant remainders.
                let amount = paid
                    .amount
                    .to_safe_integer()
                    .ok_or(EngineError::Invariant("a restricted refund amount is not an integer"))?;
                let restored = amount.min(seat.applied_influence);
                seat.applied_influence -= restored;
                grant.remaining += restored;
            }
        }
        Ok(())
    }

    // ts: Engine.refundTemporaryInfluence
    pub(super) fn refund_temporary_influence(&mut self, seat_id: &str, temporary: i64) -> EngineResult<()> {
        let turn = self.state.turn;
        let seat = self.faction_mut(seat_id)?;
        let mut refund = temporary;
        for grant in seat.scheduled_influence.iter_mut().flatten() {
            if grant.turn != turn
                || grant.activated != Some(true)
                || grant.purpose.is_some()
                || refund <= 0
            {
                continue;
            }
            if let Some(spent) = grant.allowance_spent {
                let used = refund.min(spent);
                let before = grant.remaining.unwrap_or(0);
                let spent_after = spent - used;
                grant.allowance_spent = Some(spent_after);
                let remaining = (grant.amount - spent_after).max(0);
                grant.remaining = Some(remaining);
                if grant.suspended != Some(true) {
                    seat.temporary_influence += remaining - before;
                }
                refund -= used;
            } else if grant.suspended != Some(true) {
                let remaining = grant.remaining.unwrap_or(grant.amount);
                let restored = refund.min(grant.amount - remaining);
                grant.remaining = Some(remaining + restored);
                seat.temporary_influence += restored;
                refund -= restored;
            }
        }
        seat.temporary_influence += refund;
        Ok(())
    }
}
