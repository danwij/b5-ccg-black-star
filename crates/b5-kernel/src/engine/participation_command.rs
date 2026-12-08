//! The Action Round's `support:` and `oppose:` answers (gameplay spine, milestone 17):
//! `participate`, the rotation it makes, the leaders who join a fleet, and the Psi Arbitrators
//! offer a monitored fulfillment's rotation queues. A monitored fulfillment submits this path.
//!
//! `canParticipate` runs first, so every mechanism its scope guard refuses (participation
//! effects, admissions, conflict modifiers, Master Manipulation, the special
//! conflicts and the guarded printed card texts) is absent after it. The other card-specific
//! branches are guarded where a source of the mechanism is present at all, which is stricter than
//! TypeScript, never looser.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal, safe_integer},
    monitored_contracts::{Action, wire},
    participation::{
        Chosen, ability_named, ability_text, conflict_part, printed_conflict, role_text,
    },
    participation_grant::{GrantCount, ParticipationGrant},
    stat_reads::led_fleet_ids,
};
use crate::model::{
    AftermathBehaviorRecoveryService, CardInstance, CardType, CombatSearchPolicy, Commitment,
    CommitmentRole, ConflictBehaviorInspectionReward, ConflictModifierKind, ConflictState, ConflictStateModifiers, HoloPaymentQueue,
    ConflictStateFirstRotatedSupporter,
    ContingencyBehaviorRecoveryService, ContinuityCardPolicy, EventBehaviorRoundEvent, IdGeneration,
    MonitoredPsi, MonitoredPsiEntries, NativeCharacterActionKind, PendingActiveSeat, PendingChoice, PhaseName,
    SupportOrOppose, ZoneName,
};
use serde_json::{Map, Value, json};

/// The option id of a participation permission.
fn permission_key(permission: Chosen) -> String {
    format!(
        "{}:{}:{}",
        ability_text(permission.counts_as),
        ability_text(permission.source),
        if permission.half { "half" } else { "full" }
    )
}

fn unsupported<T>(path: &'static str) -> EngineResult<T> {
    Err(EngineError::Unsupported(path))
}

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition { unsupported(path) } else { Ok(()) }
}

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    fn joiner(&self, id: &str) -> EngineResult<&CardInstance> {
        self.state
            .instances
            .get(id)
            .ok_or_else(|| EngineError::Rejected("That participation is not legal.".to_owned()))
    }

    // ts: Engine.participate, without a participation grant, a selected ability or side, a
    // resolution reaction or a silent join
    /// The option is `role:instance:conflict`.
    pub(crate) fn participate(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        self.participate_with(actor, option, None, &Map::new(), None, false, false)
    }

    /// `participate`, with the ability a `participation-ability` answer selected.
    #[expect(clippy::too_many_arguments, reason = "mirrors the TypeScript participate parameters")]
    fn participate_with(
        &mut self,
        actor: &str,
        option: &str,
        selected: Option<Chosen>,
        holo_payments: &Map<String, Value>,
        selected_side: Option<&str>,
        resolution_reaction: bool,
        silent: bool,
    ) -> EngineResult<()> {
        let mut parts = option.split(':');
        let role = match parts.next() {
            Some("support") => SupportOrOppose::Support,
            Some(_) | None => SupportOrOppose::Oppose,
        };
        let id = parts.next().unwrap_or("").to_owned();
        let conflict_id = parts.next().map(str::to_owned);
        // `collarGunPermission`
        for source in self.state.instances.values() {
            guard(
                self.in_play(source)
                    && source.attached_to.as_deref() == Some(id.as_str())
                    && self.behavior(source)?.is_some_and(|b| {
                        b.aftermath
                            .as_ref()
                            .is_some_and(|a| a.collar_gun == Some(true))
                    }),
                "collarGunPermission",
            )?;
        }
        if let Some(card) = self.state.instances.get(&id)
            && self.def(card)?.primary_type == CardType::Character
            && !self
                .context
                .native_character_actor
                .as_ref()
                .is_some_and(|native| {
                    native.id == card.id
                        && native.generation == card.entry_generation
                        && native.kind == NativeCharacterActionKind::Participate
                })
        {
            let performer = super::NativeOffer {
                actor: actor.to_owned(),
                id: card.id.clone(),
                generation: card.entry_generation,
                kind: NativeCharacterActionKind::Participate,
                conflict_id: conflict_id.clone(),
                payment_key: None,
            };
            return self.with_native_character_actor(performer, None, |engine| {
                engine.participate_with(actor, option, selected, holo_payments, selected_side, resolution_reaction, silent)
            });
        }
        let card = self.state.instances.get(&id);
        let conflict = self
            .state
            .conflicts
            .iter()
            .find(|conflict| Some(conflict.id.as_str()) == conflict_id.as_deref());
        let (Some(card), Some(conflict)) = (card, conflict) else {
            return rejected("That participation is not legal.");
        };
        let grant = self.participation_grant();
        // `characterActionAuthority` and `foreignFleetAuthority` grant another seat's card.
        guard(
            grant.is_none() && card.controller_seat != actor,
            "participate: another controller",
        )?;
        guard(grant.as_ref().is_some_and(|grant| grant.foreign_fleet == Some(true)), "participate: a foreign fleet grant")?;
        let seat_legal = match &grant {
            Some(grant) => actor == grant.director && card.controller_seat == grant.owner_seat,
            None => card.controller_seat == actor,
        };
        let payer = grant.as_ref().map_or(card.controller_seat.as_str(), |grant| grant.director.as_str());
        if !seat_legal || !self.can_participate(card, conflict, role, payer)? {
            return rejected("That participation is not legal.");
        }
        let conflict = conflict.clone();
        let card = card.clone();
        if role == SupportOrOppose::Oppose {
            let responsible = self.monitored_responsible_actor(actor, Some(&card));
            self.monitored_assert(
                &responsible,
                &Action::Oppose {
                    initiator_seat: conflict.initiator_seat.clone(),
                },
            )?;
        }
        // `ensureMasterPermission`: without a Master Manipulation source, which `canParticipate`
        // refused, its strict check is the one that just passed.
        self.media_permission_guard(actor, &conflict)?;
        let permissions = self.contextual_participation_options(&card, &conflict, role)?;
        let mut ability = match selected {
            Some(selected) => {
                self.selected_permission_check(&card, &conflict, role, selected, &permissions)?;
                selected
            }
            None if permissions.len() > 1 => {
                return self.prompt_participation_ability(actor, &card, option, &permissions);
            }
            None => self.participation_choice(&card, &conflict, role, &permissions)?,
        };
        if !self.ability_use_allowed(&card, ability.source, role, &conflict, ability.counts_as)? {
            return rejected("That ability cannot be used for this participation.");
        }
        let printed = printed_conflict(&conflict)?;
        let rule = conflict_part(&printed);
        if rule.is_some_and(|rule| {
            rule.inspection_reward == Some(ConflictBehaviorInspectionReward::FirstPsiHandDiscard)
        }) && actor == conflict.initiator_seat
            && role == SupportOrOppose::Support
            && self.def(&card)?.primary_type == CardType::Character
            && conflict.first_rotated_supporter.is_none()
        {
            let base_psi = safe_integer(
                self.resting_ability(&card, crate::model::AbilityName::Psi)?,
                "basePsi",
            )?;
            self.conflict_mut(&conflict.id)?.first_rotated_supporter =
                Some(ConflictStateFirstRotatedSupporter {
                    id: card.id.clone(),
                    generation: card.entry_generation,
                    base_psi,
                });
        }
        let choose_side = role == SupportOrOppose::Support && conflict.multi_side
            && rule.is_some_and(|rule| rule.choose_supported_side == Some(true));
        if choose_side {
            // Other multilateral families have different seat admission and are separately guarded.
            guard(rule.is_some_and(|rule| rule.multilateral_outcome.is_some()), "participation-side: special seats")?;
            if let Some(side) = selected_side {
                if !active_factions(&self.state).any(|seat| seat.seat_id == side) {
                    return rejected("Choose an active supported player.");
                }
            } else {
                return self.prompt_participation_side(actor, &card, &conflict, option, ability);
            }
        } else if selected_side.is_some() {
            return rejected("Choose an active supported player.");
        }
        // The trace binding of an extraordinary ability needs ability admissions, which
        // `canParticipate` refused.
        self.bind_participant_policies(&card, &conflict, role, ability)?;
        self.round_sneak_guard(actor, &card, role)?;
        let mut unpaid = Vec::new();
        if role == SupportOrOppose::Oppose && matches!(self.def(&card)?.primary_type, CardType::Character | CardType::Fleet) {
            let demons: Vec<_> = conflict.modifiers.iter().flatten().filter(|modifier| {
                modifier.kind == ConflictModifierKind::Demons && modifier.turn == self.state.turn
                    && modifier.canceled != Some(true)
            }).collect();
            if !demons.is_empty() {
                for source in self.state.instances.values() {
                    guard(
                        source.attached_to.as_deref() == Some(card.id.as_str())
                            && self.in_play(source) && !source.neutralized
                            && !self.host_text_blanked(source)?
                            && self.behavior(source)?.and_then(|b| {
                                b.aftermath.as_ref().and_then(|a| a.recovery_constraint)
                            })
                                == Some(crate::model::AftermathBehaviorRecoveryConstraint::Futility),
                        "Holo-Demons: Futility participation cost",
                    )?;
                    guard(
                        self.state.vorlon_influence > 0 && self.in_play(source)
                            && self.ongoing_kind(source)? == Some(crate::model::OngoingCardPolicy::Irrelevant),
                        "Holo-Demons: ongoing participation fee",
                    )?;
                }
            }
            for modifier in &demons {
                if !holo_payments.contains_key(&modifier.id) {
                    let reserved = 2.0 * holo_payments.values().filter(|answer| answer.as_bool() == Some(true)).count() as f64;
                    let mut options = vec![json!({"id":"decline", "label":"Do not apply opposition at resolution"})];
                    if self.actor_spendable(actor)? >= 2.0 + reserved + self.host_rotate_influence_cost(&card)? {
                        options.push(json!({"id":"pay", "label":"Apply 2 influence"}));
                    }
                    let mut permission = Map::from_iter([("source".into(), json!(ability_text(ability.source))), ("as".into(), json!(ability_text(ability.counts_as)))]);
                    if ability.half { permission.insert("half".into(), Value::Bool(true)); }
                    let mut resume = json!({
                        "flow":"conflict-modifier-payment","action":option,
                        "instanceId":card.id,"generation":card.entry_generation,"permission":permission,
                        "resolutionReaction":false,"silent":silent,"holoPayments":holo_payments,"modifierId":modifier.id,
                    });
                    if let (Some(grant), Some(fields)) = (self.participation_grant(), resume.as_object_mut()) {
                        fields.insert("grant".to_owned(), grant.to_json()?);
                    }
                    let pending = self.choice(json!({
                        "questionSourceId":modifier.source_id,"chooserSeat":actor,"kind":"list",
                        "optional":false,"visibility":"public",
                        "prompt":"Apply 2 influence for Holo-Demons, or supply no opposition at resolution?",
                        "publicPrompt":format!("{} is choosing whether to pay for opposition.", self.name(actor)),
                        "options":options,"min":1,"max":1,
                    }), literal(resume)?)?;
                    self.prompt(pending);
                    return Ok(());
                }
            }
            for modifier in demons {
                if holo_payments.get(&modifier.id).and_then(Value::as_bool) == Some(true) {
                    self.pay_holo_modifier(actor, modifier)?;
                } else {
                    unpaid.push(modifier.id.clone());
                }
            }
        }
        if ability.half && self.snapshot_half_psi(&card.id, ability.counts_as)? {
            ability = Chosen {
                source: ability.counts_as,
                counts_as: ability.counts_as,
                half: false,
            };
        }
        let supplying = self.supply_only(&card)?;
        self.rotate_participant(&card.id, actor, role, &conflict)?;
        let fleet = self.def(&card)?.primary_type == CardType::Fleet;
        let rotated = self.joiner(&card.id)?;
        if fleet && (rotated.neutralized || !self.in_play(rotated)) {
            if resolution_reaction {
                return Ok(());
            }
            self.note_chance(actor, true)?;
            return self.after_action(actor, true);
        }
        self.commit_participant(actor, &card, &conflict, role, ability, &unpaid, selected_side)?;
        // `psychedelicParticipation`
        for source in self.state.instances.values() {
            guard(
                self.in_play(source)
                    && !source.face_down
                    && source.attached_to.as_deref() == Some(card.id.as_str())
                    && self.behavior(source)?.is_some_and(|b| {
                        b.aftermath
                            .as_ref()
                            .is_some_and(|a| a.conflict_control.is_some())
                    }),
                "psychedelicParticipation",
            )?;
        }
        self.record_directed_join(actor, &card.id, &conflict.id)?;
        let index = self
            .state
            .conflicts
            .iter()
            .position(|entry| entry.id == conflict.id)
            .ok_or(EngineError::Invariant("participate: the conflict is gone"))?;
        if !supplying {
            self.apply_participation_entry(
                index,
                &card.id,
                Some(match role {
                    SupportOrOppose::Support => CommitmentRole::Support,
                    SupportOrOppose::Oppose => CommitmentRole::Oppose,
                }),
            )?;
            self.join_fleet_leaders(index, &card.id)?;
        }
        if resolution_reaction {
            return Ok(());
        }
        self.after_participation(actor, &card.id, index, role, ability, supplying, silent)
    }

    /// `participate(actor, option, undefined, permission, undefined, false, true)`: a silent directed join.
    pub(super) fn participate_silently(&mut self, actor: &str, option: &str, ability: Option<Chosen>) -> EngineResult<()> {
        self.participate_with(actor, option, ability, &Map::new(), None, false, true)
    }

    pub(super) fn commit_resolution_join(
        &mut self, actor: &str, action: &str, ability: Chosen,
    ) -> EngineResult<()> {
        self.participate_with(actor, action, Some(ability), &Map::new(), None, true, false)
    }

    fn prompt_participation_side(
        &mut self,
        actor: &str,
        card: &CardInstance,
        conflict: &ConflictState,
        action: &str,
        ability: Chosen,
    ) -> EngineResult<()> {
        let title = self.conflict_title(conflict, actor)?;
        let short = self.conflict_short_name(conflict, actor)?;
        let name = self.def(card)?.name.clone();
        let hidden = self.conflict_estimate_blocked(conflict);
        let mut totals: crate::model::JsRecord<f64> = crate::model::JsRecord::new();
        if !hidden {
            let mut add = |side: &str, amount: f64| {
                let total = totals.get(side).copied().unwrap_or(0.0) + amount;
                totals.insert(side.to_owned(), total)
            };
            for (effect, amount) in self.active_strength_adjustments(conflict)? {
                if effect.role == SupportOrOppose::Support
                    && let Some(side) = effect.side_seat.as_deref().filter(|side| !side.is_empty())
                {
                    add(side, amount)?;
                }
            }
            if let Some(automatic) = conflict.initiation_automatic_support {
                add(&conflict.initiator_seat, automatic as f64)?;
            }
            for entry in conflict.commitments.iter().chain(conflict.supplied_strength.iter().flatten()) {
                add(&entry.side_seat, self.contribution(entry, conflict)?)?;
            }
            if let Some(base) = &conflict.prolonged_base {
                for (seat, amount) in base.sides.iter() {
                    add(seat, amount.0)?;
                }
            }
        }
        let options: Vec<_> = active_factions(&self.state).map(|seat| {
            let faction = self.name(&seat.seat_id);
            let name = if faction.get(..3).is_some_and(|word| word.eq_ignore_ascii_case("the"))
                && faction.get(3..).and_then(|tail| tail.chars().next()).is_some_and(char::is_whitespace) {
                faction
            } else {
                format!("the {faction}")
            };
            let standing = if hidden { "standing concealed".to_owned() } else {
                let total = totals.get(&seat.seat_id).copied().unwrap_or(0.0);
                format!("that side is {}", crate::model::js::number_to_string(total))
            };
            json!({"id": seat.seat_id, "conflictId": conflict.id,
                "label": format!("Support {name} in {title} — {standing}")})
        }).collect();
        let mut permission = json!({"source": ability_text(ability.source), "as": ability_text(ability.counts_as)});
        if ability.half && let Some(fields) = permission.as_object_mut() {
            fields.insert("half".to_owned(), Value::Bool(true));
        }
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": format!("Choose which side {name} supports in {title}."),
            "publicPrompt": format!("{} is choosing which side {name} supports in {short}.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), literal(json!({
            "flow": "participation-side", "instanceId": card.id, "generation": card.entry_generation,
            "action": action, "permission": permission,
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn finish_participation_side(
        &mut self,
        actor: &str,
        side: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let text = |field| pending.resume.get(field).and_then(Value::as_str);
        let id = text("instanceId").ok_or(EngineError::Invariant("participation-side: missing participant"))?;
        let action = text("action").ok_or(EngineError::Invariant("participation-side: missing action"))?;
        let generation = pending.resume.get("generation").and_then(Value::as_i64);
        if generation.is_none() || self.state.instances.get(id).map(|card| card.entry_generation) != generation
            || action.split(':').nth(1) != Some(id)
        {
            return rejected("That participant changed.");
        }
        let permission = pending.resume.get("permission")
            .ok_or(EngineError::Invariant("participation-side: missing permission"))?;
        let ability = |field| permission.get(field).and_then(Value::as_str).and_then(ability_named);
        let chosen = Chosen {
            source: ability("source").ok_or(EngineError::Invariant("participation-side: source ability"))?,
            counts_as: ability("as").ok_or(EngineError::Invariant("participation-side: effective ability"))?,
            half: permission.get("half").and_then(Value::as_bool).unwrap_or(false),
        };
        let grant = ParticipationGrant::from_resume(&pending.resume)?;
        self.with_participation_grant(grant, |engine| {
            engine.participate_with(actor, action, Some(chosen), &Map::new(), Some(side), false, false)
        })
    }

    pub(super) fn finish_holo_payment(&mut self, actor: &str, answer: &str, pending: &PendingChoice)
        -> EngineResult<()>
    {
        let action = pending.resume.get("action").and_then(Value::as_str)
            .ok_or(EngineError::Invariant("Holo-Demons: action"))?;
        let conflict = action.split(':').nth(2)
            .and_then(|id| self.state.conflicts.iter().find(|conflict| conflict.id == id));
        let card = pending.resume.get("instanceId").and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id));
        let modifier = pending.resume.get("modifierId").and_then(Value::as_str);
        if !card.is_some_and(|card| {
            Some(card.entry_generation) == pending.resume.get("generation").and_then(Value::as_i64)
        }) || !conflict.is_some_and(|conflict| conflict.modifiers.iter().flatten().any(|record| {
            Some(record.id.as_str()) == modifier && record.kind == ConflictModifierKind::Demons
                && record.turn == self.state.turn && record.canceled != Some(true)
        })) {
            return rejected("That opposition payment changed.");
        }
        let permission = pending.resume.get("permission")
            .ok_or(EngineError::Invariant("Holo-Demons: selected permission"))?;
        let selected = Chosen {
            source: permission.get("source").and_then(Value::as_str).and_then(ability_named)
                .ok_or(EngineError::Invariant("Holo-Demons: source ability"))?,
            counts_as: permission.get("as").and_then(Value::as_str).and_then(ability_named)
                .ok_or(EngineError::Invariant("Holo-Demons: effective ability"))?,
            half: permission.get("half").and_then(Value::as_bool).unwrap_or(false),
        };
        let mut payments = pending.resume.get("holoPayments").and_then(Value::as_object).cloned().unwrap_or_default();
        let modifier = modifier.ok_or(EngineError::Invariant("Holo-Demons: modifier"))?;
        payments.insert(modifier.to_owned(), Value::Bool(answer == "pay"));
        let silent = pending.resume.get("silent").and_then(Value::as_bool).unwrap_or(false);
        let grant = ParticipationGrant::from_resume(&pending.resume)?;
        self.with_participation_grant(grant, |engine| {
            engine.participate_with(actor, action, Some(selected), &payments, None, false, silent)
        })
    }

    /// The live Holo-Demons modifier and commitment index of a queued payment, if both still stand.
    fn queued_holo_entry(&self, queued: &HoloPaymentQueue) -> Option<(ConflictStateModifiers, usize)> {
        let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == queued.conflict_id)?;
        let entry = conflict.commitments.iter().position(|entry| {
            entry.instance_id == queued.target_id && entry.entry_generation == Some(queued.generation)
                && entry.card_action_id == queued.action_id
        })?;
        let modifier = conflict.modifiers.iter().flatten().find(|modifier| {
            modifier.id == queued.modifier_id && modifier.turn == self.state.turn && modifier.canceled != Some(true)
        })?;
        Some((modifier.clone(), entry))
    }

    /// ts: Engine.applyParticipationEntry, the payments of an opposition that rotated outside `participate`
    pub(super) fn queue_holo_payments(&mut self, index: usize, id: &str) -> EngineResult<()> {
        let turn = self.state.turn;
        let card = self.instance(id)?;
        // `participationGrant?.director ?? joining.controllerSeat`
        let actor = self.participation_grant().map_or_else(|| card.controller_seat.clone(), |grant| grant.director);
        let generation = card.entry_generation;
        let action = self.latest_card_action(id, generation).map(|action| action.id.clone());
        let conflict = self.state.conflicts.get_mut(index).ok_or(EngineError::Invariant("Holo-Demons: conflict"))?;
        let demons: Vec<String> = conflict.modifiers.iter().flatten()
            .filter(|modifier| modifier.kind == ConflictModifierKind::Demons && modifier.turn == turn && modifier.canceled != Some(true))
            .map(|modifier| modifier.id.clone()).collect();
        let Some(entry) = conflict.commitments.iter_mut().rev().find(|entry| {
            entry.instance_id == id && entry.role == CommitmentRole::Oppose
                && (entry.card_action_id == action || entry.card_action_id.is_none())
        }) else {
            return Ok(());
        };
        if demons.is_empty() || entry.unpaid_conflict_modifiers.is_some() {
            return Ok(());
        }
        if entry.card_action_id.is_none() {
            entry.card_action_id = action;
        }
        entry.unpaid_conflict_modifiers = Some(demons.clone());
        let (action_id, conflict_id) = (entry.card_action_id.clone(), conflict.id.clone());
        self.state.holo_payment_queue.get_or_insert_default().extend(demons.into_iter().map(|modifier_id| HoloPaymentQueue {
            actor: actor.clone(), target_id: id.to_owned(), generation, action_id: action_id.clone(),
            conflict_id: conflict_id.clone(), modifier_id,
        }));
        Ok(())
    }

    // ts: Engine.promptQueuedHolo
    pub(crate) fn prompt_queued_holo(&mut self, continuation: &Value) -> EngineResult<bool> {
        if self.state.pending.is_some() {
            return Ok(false);
        }
        while let Some(queued) = self.state.holo_payment_queue.as_ref().and_then(|queue| queue.first()).cloned() {
            let live = self.state.instances.get(&queued.target_id)
                .is_some_and(|target| target.entry_generation == queued.generation && self.in_play(target));
            let Some((modifier, _)) = self.queued_holo_entry(&queued).filter(|_| live) else {
                self.shift_holo_queue();
                continue;
            };
            let mut options = vec![json!({"id":"decline", "label":"Apply no opposition at resolution"})];
            if self.payment_spendable(faction(&self.state, &queued.actor)?)? >= 2.0 {
                options.push(json!({"id":"pay", "label":"Apply 2 influence"}));
            }
            let mut resume = json!({"flow":"queued-holo-payment", "actor":queued.actor, "targetId":queued.target_id,
                "generation":queued.generation, "conflictId":queued.conflict_id, "modifierId":queued.modifier_id,
                "continuation":continuation});
            if let (Some(action), Some(fields)) = (&queued.action_id, resume.as_object_mut()) {
                fields.insert("actionId".to_owned(), json!(action));
            }
            let pending = self.choice(json!({
                "questionSourceId":modifier.source_id,"chooserSeat":queued.actor,"kind":"list",
                "optional":false,"visibility":"public",
                "prompt":"Apply 2 influence for Holo-Demons, or supply no opposition at resolution?",
                "publicPrompt":format!("{} is choosing whether to pay for opposition.", self.name(&queued.actor)),
                "options":options,"min":1,"max":1,
            }), literal(resume)?)?;
            self.prompt(pending);
            return Ok(true);
        }
        Ok(false)
    }

    fn shift_holo_queue(&mut self) {
        if let Some(queue) = self.state.holo_payment_queue.as_mut().filter(|queue| !queue.is_empty()) {
            queue.remove(0);
        }
    }

    // ts: Engine.resolveOption, queued-holo-payment
    pub(super) fn finish_queued_holo(&mut self, actor: &str, answer: &str, pending: &PendingChoice) -> EngineResult<()> {
        let queued = self.state.holo_payment_queue.as_ref().and_then(|queue| queue.first()).cloned().filter(|queued| {
            queued.actor == actor
                && pending.resume.get("modifierId").and_then(Value::as_str) == Some(queued.modifier_id.as_str())
                && self.state.instances.get(&queued.target_id).is_some_and(|target| target.entry_generation == queued.generation)
        });
        let Some((queued, (modifier, entry))) = queued.and_then(|queued| {
            let live = self.queued_holo_entry(&queued)?;
            Some((queued, live))
        }) else {
            return rejected("That Holo-Demons entry changed.");
        };
        if answer == "pay" {
            self.pay_holo_modifier(actor, &modifier)?;
            if let Some(unpaid) = self.state.conflicts.iter_mut().find(|conflict| conflict.id == queued.conflict_id)
                .and_then(|conflict| conflict.commitments.get_mut(entry))
                .and_then(|entry| entry.unpaid_conflict_modifiers.as_mut())
            {
                unpaid.retain(|id| *id != modifier.id);
            }
        }
        self.shift_holo_queue();
        let next = pending.resume.get("continuation").cloned().unwrap_or_default();
        if self.prompt_queued_holo(&next)? {
            return Ok(());
        }
        if next.get("kind").and_then(Value::as_str) == Some("action") {
            let actor = next.get("actor").and_then(Value::as_str).ok_or(EngineError::Invariant("Holo-Demons: the action's actor"))?;
            return self.after_action(actor, next.get("substantive").and_then(Value::as_bool) == Some(true));
        }
        self.resolve_next_conflict()
    }

    fn pay_holo_modifier(&mut self, actor: &str, modifier: &ConflictStateModifiers) -> EngineResult<()> {
        let seat = faction(&self.state, actor)?;
        let (ordinary, temporary) = (seat.applied_influence, seat.temporary_influence);
        if let Some(error) = self.pay_influence(actor, 2.0)? {
            return rejected(&error);
        }
        let seat = faction(&self.state, actor)?;
        let mut benefit = json!({
            "kind":"effectTextApplication","seatId":actor,"amount":2,
            "ordinaryApplied":seat.applied_influence - ordinary,
            "temporaryApplied":temporary - seat.temporary_influence,
            "effectTurn":self.state.turn,"sourceInstanceId":modifier.source_id,
        });
        let start = self.state.operations.len();
        let recording = std::mem::replace(&mut self.context.recording_event_effects, true);
        let result = self.record_benefit(benefit.take());
        self.context.recording_event_effects = recording;
        result?;
        let receipts: Vec<_> = self.state.operations.iter().skip(start)
            .filter(|op| op.causal_rule_id.as_ref().is_none_or(String::is_empty))
            .map(|op| op.id.clone()).collect();
        if let Some(play) = self.state.event_plays.iter_mut().find(|play| {
            play.source_instance_id.as_deref() == Some(modifier.source_id.as_str())
                && play.turn == Some(modifier.turn)
        }) {
            play.operation_ids.extend(receipts);
        }
        Ok(())
    }

    /// `requestMediaPermission`: only a source that grants it asks the initiator.
    pub(super) fn media_permission_guard(&self, actor: &str, conflict: &ConflictState) -> EngineResult<()> {
        if actor == conflict.initiator_seat {
            return Ok(());
        }
        for source in self.state.instances.values() {
            guard(
                self.in_play(source)
                    && self.behavior(source)?.is_some_and(|b| {
                        b.enhancement.as_ref().is_some_and(|e| {
                            e.sponsorship_discount.as_ref().is_some_and(|discount| {
                                discount.media_participation_permission == Some(true)
                            })
                        })
                    }),
                "requestMediaPermission",
            )?;
        }
        Ok(())
    }

    /// The ability `participate` uses when the command names none.
    fn participation_choice(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
        permissions: &[Chosen],
    ) -> EngineResult<Chosen> {
        let effective = ability_named(&conflict.r#type);
        let default = match permissions.first() {
            Some(permission) => *permission,
            None => self.participation_ability(card, conflict, role)?,
        };
        let Some(effective) = effective else {
            return Ok(default);
        };
        if !permissions.is_empty() || self.conversion_sources(card, effective)?.is_empty() {
            return Ok(default);
        }
        // ts: Engine.abilityUseSources, for a participant
        let definition = self.def(card)?;
        let mut sources = vec![effective];
        sources.extend(self.conversion_sources(card, effective)?);
        let mut usable = Vec::new();
        for source in sources {
            if !usable.contains(&source)
                && self.ability_use_allowed(card, source, role, conflict, effective)?
                && self.reader().current_ability(card, &definition, source)? > 0.0
            {
                usable.push(source);
            }
        }
        guard(usable.len() > 1, "promptAbilityUse")?;
        let Some(source) = usable.first() else {
            return unsupported("participate: no usable converted ability");
        };
        Ok(Chosen {
            source: *source,
            counts_as: effective,
            half: false,
        })
    }

    // ts: Engine.participate, its choice of ability
    fn prompt_participation_ability(
        &mut self,
        actor: &str,
        card: &CardInstance,
        option: &str,
        permissions: &[Chosen],
    ) -> EngineResult<()> {
        let options: Vec<Value> = permissions
            .iter()
            .map(|permission| {
                let source = ability_text(permission.source);
                let counts = ability_text(permission.counts_as);
                let half = if permission.half { "Half " } else { "" };
                let label = if source == counts {
                    format!("{half}{source}")
                } else {
                    format!("{half}{source} as {counts}")
                };
                json!({ "id": permission_key(*permission), "label": label })
            })
            .collect();
        let name = self.name(actor);
        let partial = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose the ability used in this conflict.",
            "publicPrompt": format!("{name} is choosing a participation ability."),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("participation-ability"));
        resume.insert("instanceId".to_owned(), Value::from(card.id.as_str()));
        resume.insert("generation".to_owned(), Value::from(card.entry_generation));
        resume.insert("action".to_owned(), Value::from(option));
        if let Some(grant) = self.participation_grant() {
            resume.insert("grant".to_owned(), grant.to_json()?);
        }
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    /// A selected ability must still be offered, or be the one the card would use unasked.
    fn selected_permission_check(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
        selected: Chosen,
        permissions: &[Chosen],
    ) -> EngineResult<()> {
        if permissions.contains(&selected) {
            return Ok(());
        }
        let definition = self.def(card)?;
        let usable = permissions.is_empty()
            && self
                .reader()
                .current_ability(card, &definition, selected.source)?
                > 0.0
            && (selected == self.participation_ability(card, conflict, role)?
                || !selected.half
                    && ability_text(selected.counts_as) == conflict.r#type
                    && self
                        .conversion_sources(card, selected.counts_as)?
                        .contains(&selected.source));
        if usable {
            Ok(())
        } else {
            rejected("That participation ability is no longer legal.")
        }
    }

    // ts: Engine.resolveOptionNative, participation-ability
    pub(crate) fn finish_participation_ability(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        guard(
            resume.get("grant").is_some(),
            "participation-ability: a participation grant",
        )?;
        let field = |name: &str| resume.get(name).and_then(Value::as_str).unwrap_or("");
        let generation = resume.get("generation").and_then(Value::as_i64);
        if self
            .state
            .instances
            .get(field("instanceId"))
            .map(|card| card.entry_generation)
            != generation
        {
            return rejected("That participant entry changed.");
        }
        let mut parts = option.split(':');
        let counts_as = parts.next().and_then(ability_named);
        let source = parts.next().and_then(ability_named);
        let half = parts.next() == Some("half");
        guard(parts.next().is_some(), "participation-ability: the highest ability")?;
        let (Some(counts_as), Some(source)) = (counts_as, source) else {
            return Err(EngineError::Unsupported("participation-ability: another option"));
        };
        let action = field("action").to_owned();
        let selected = Chosen {
            source,
            counts_as,
            half,
        };
        let grant = ParticipationGrant::from_resume(&pending.resume)?;
        self.with_participation_grant(grant, |engine| {
            engine.participate_with(actor, &action, Some(selected), &Map::new(), None, false, false)
        })
    }

    /// `roundSneakInterrupt`: a supporting fleet's own seat may answer with Sneak Attack.
    fn round_sneak_guard(
        &self,
        actor: &str,
        card: &CardInstance,
        role: SupportOrOppose,
    ) -> EngineResult<()> {
        if card.controller_seat != actor
            || self.def(card)?.primary_type != CardType::Fleet
            || role != SupportOrOppose::Support
            || self.state.phase != PhaseName::Action
        {
            return Ok(());
        }
        guard(self.state.round_sneak.is_some(), "roundSneakInterrupt")?;
        for event in self.state.instances.values() {
            guard(
                event.zone == ZoneName::Hand
                    && self.behavior(event)?.is_some_and(|b| {
                        b.event
                            .as_ref()
                            .is_some_and(|e| e.round_event == Some(EventBehaviorRoundEvent::Sneak))
                    }),
                "roundSneakInterrupt",
            )?;
        }
        Ok(())
    }

    // ts: Engine.rotateCard and Engine.markRotated, for a participant
    pub(crate) fn rotate_participant(
        &mut self,
        id: &str,
        actor: &str,
        role: SupportOrOppose,
        conflict: &ConflictState,
    ) -> EngineResult<()> {
        let card = self.joiner(id)?;
        guard(
            self.context.effect_application.is_some(),
            "rotateCard: during an effect",
        )?;
        // `canParticipate` refused a rotated card, and prepaid rotations need a foreign action.
        guard(card.rotated, "rotateCard: a rotated participant")?;
        if !self.can_rotate_to_join(card, conflict, role, actor)? {
            return rejected("That card cannot rotate for this action.");
        }
        guard(
            self.host_rotate_influence_cost(card)? > 0.0,
            "rotateCard: a rotation cost",
        )?;
        guard(
            self.state.phase == PhaseName::Draw,
            "markRotated: the Draw round",
        )?;
        let definition = self.def(card)?;
        let character = card.converted_card_type.map_or(
            definition.primary_type == CardType::Character,
            |converted| serde_json::to_value(converted).is_ok_and(|value| value == "character"),
        );
        if definition.primary_type == CardType::Character && self.is_techno_mage(card)? {
            for source in controlled(&self.state.instances, &card.controller_seat) {
                guard(
                    self.in_play(source)
                        && !self.host_text_blanked(source)?
                        && self.behavior(source)?.is_some_and(|b| {
                            b.character
                                .as_ref()
                                .is_some_and(|c| c.ready_mage_after_action == Some(true))
                        }),
                    "markRotated: a Techno-mage ready offer",
                )?;
            }
        }
        guard(
            self.behavior(card)?.is_some_and(|b| {
                b.fleet
                    .as_ref()
                    .is_some_and(|f| f.gain_influence_when_rotated.is_some())
            }),
            "rotateCard: influence for a rotation",
        )?;
        for attached in self.state.instances.values() {
            guard(
                attached.attached_to.as_deref() == Some(id)
                    && !attached.neutralized
                    && self.in_play(attached)
                    && self.behavior(attached)?.is_some_and(|b| {
                        b.aftermath
                            .as_ref()
                            .and_then(|a| a.host_damage_when_rotated)
                            .is_some()
                    }),
                "applyHostDamageWhenRotated",
            )?;
        }
        // `applyFleetEntryHazards`
        let fleet = definition.primary_type == CardType::Fleet;
        if fleet {
            guard(
                self.state
                    .conflict_entry_policies
                    .as_ref()
                    .is_some_and(|policies| policies.iter().any(|policy| !matches!(
                        policy.kind,
                        crate::model::ConflictEntryPoliciesKind::Gravity
                            | crate::model::ConflictEntryPoliciesKind::Intervention
                    ))),
                "applyFleetEntryHazards: an entry policy",
            )?;
        }
        let sequence = self.state.next_serial;
        self.state.next_serial += 1;
        let turn = self.state.turn;
        let card = self
            .state
            .instances
            .get_mut(id)
            .ok_or(EngineError::Invariant("rotateCard: the card"))?;
        card.rotated = true;
        card.rotation_sequence = Some(sequence);
        let generation = card.entry_generation;
        if character {
            let rotation = literal(json!({
                "id": id,
                "generation": generation,
                "turn": turn,
                "sequence": sequence,
            }))?;
            let rotations = self.state.native_character_rotations.get_or_insert_default();
            rotations.retain(|rotation| rotation.turn >= turn - 1);
            rotations.push(rotation);
        }
        let fulfilled = self
            .state
            .monitored_fulfillment
            .as_ref()
            .and_then(|fulfillment| fulfillment.entry.as_ref())
            .is_some_and(|entry| entry.id == id && entry.generation == generation);
        if fulfilled {
            self.queue_monitored_psi(id)?;
            self.state.monitored_fulfillment = None;
        }
        if fleet {
            self.apply_gravity_wells(conflict, id)?;
            if conflict.war {
                self.apply_participation_minefields(conflict, id)?;
            }
        }
        self.apply_doom_rotation_damage(id)?;
        Ok(())
    }

    pub(super) fn apply_gravity_wells(&mut self, conflict: &ConflictState, joining: &str) -> EngineResult<()> {
        let joining = self.instance(joining)?;
        let Some(sequence) = joining.rotation_sequence else { return Ok(()); };
        let key = format!("{}:{}:{sequence}", joining.id, joining.entry_generation);
        let policies: Vec<_> = self.entry_policies(crate::model::ConflictEntryPoliciesKind::Gravity)
            .into_iter().filter(|policy| {
                policy.conflict_id.as_deref() == Some(conflict.id.as_str())
                    && !policy.seen.contains(&key)
            }).cloned().collect();
        if policies.is_empty() {
            return Ok(());
        }
        let mut fleets = Vec::new();
        for entry in &conflict.commitments {
            let Some(card) = self.state.instances.get(&entry.instance_id) else { continue; };
            if entry.entry_generation.is_none_or(|generation| generation == card.entry_generation)
                && super::helpers::action_active(&self.state, entry.card_action_id.as_deref())
                && self.in_play(card) && self.def(card)?.primary_type == CardType::Fleet
                && !fleets.contains(&card.id)
            {
                fleets.push(card.id.clone());
            }
        }
        for policy in policies {
            let live = self.state.conflict_entry_policies.iter_mut().flatten()
                .find(|live| live.id == policy.id)
                .ok_or(EngineError::Invariant("a Gravity Well policy disappeared"))?;
            live.seen.push(key.clone());
            guard(!self.state.instances.contains_key(&policy.source.id), "Gravity Well: detached source")?;
            self.record_conflict_entry_policy_effects(&policy.id, |engine| {
                engine.with_discard_batch(|engine| {
                    let damage = literal(json!({"op":"dealDamage","amount":1,"attack":false}))?;
                    for id in &fleets {
                        if engine.state.instances.get(id).is_some_and(|card| engine.in_play(card)) {
                            engine.apply_ops(&policy.actor, &policy.source.id, std::slice::from_ref(&damage), std::slice::from_ref(id))?;
                        }
                    }
                    Ok(())
                })
            })?;
        }
        Ok(())
    }

    pub(super) fn apply_participation_minefields(&mut self, conflict: &ConflictState, joining: &str) -> EngineResult<()> {
        let damage = literal(json!({"op":"dealDamage","amount":1,"attack":false}))?;
        let sources = self.instance_ids();
        for id in sources {
            let Some(source) = self.state.instances.get(&id) else { continue; };
            if !self.in_play(source) || source.neutralized || self.host_text_blanked(source)?
                || !self.behavior(source)?.is_some_and(|behavior| {
                    behavior.enhancement.as_ref().is_some_and(|effect| effect.mines == Some(true))
                })
            {
                continue;
            }
            let seat = source.enhanced_faction_seat.as_deref().unwrap_or(&source.controller_seat);
            if seat == conflict.initiator_seat || !self.conflict_targets_controller(conflict, seat)? {
                continue;
            }
            let fleet = self.joiner(joining)?;
            if self.in_play(fleet) && !self.loyal_to(fleet, Some(faction(&self.state, seat)?.race.as_str()))? {
                let actor = seat.to_owned();
                self.apply_ops(&actor, &id, std::slice::from_ref(&damage), &[joining.to_owned()])?;
            }
        }
        Ok(())
    }

    /// `beginCardAction` and the commitment `participate` pushes.
    #[expect(clippy::too_many_arguments, reason = "mirrors the TypeScript signature")]
    fn commit_participant(
        &mut self,
        actor: &str,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
        ability: Chosen,
        unpaid: &[String],
        selected_side: Option<&str>,
    ) -> EngineResult<()> {
        // ts: `supplying`, read before the rotation; rotating keeps the entry generation.
        let supplying = self.supply_only(card)?;
        let action = self.begin_card_action(&card.id, role_text(role))?;
        let card = self.joiner(&card.id)?;
        // `grant?.countFor === "owner" ? card.controllerSeat : actor`
        let counted = match self.participation_grant() {
            Some(grant) if grant.count_for == GrantCount::Owner => card.controller_seat.as_str(),
            Some(_) | None => actor,
        };
        let mut value = json!({
            "monitoredCause": {
                "actor": self.monitored_responsible_actor(actor, Some(card)),
                "origin": "voluntary",
            },
            "unpaidConflictModifiers": unpaid,
            "entryGeneration": card.entry_generation,
            "cardActionId": action,
            "instanceId": card.id,
            "seatId": counted,
            "sideSeat": match role {
                SupportOrOppose::Support => selected_side.unwrap_or(conflict.initiator_seat.as_str()),
                SupportOrOppose::Oppose => counted,
            },
            "role": role_text(role),
            "sourceAbility": ability_text(ability.source),
            "asAbility": ability_text(ability.counts_as),
        });
        if ability.half
            && let Some(fields) = value.as_object_mut()
        {
            fields.insert("halfContribution".to_owned(), Value::Bool(true));
        }
        let commitment: Commitment = literal(value)?;
        let psi_attack = !supplying
            && role == SupportOrOppose::Support
            && actor == conflict.initiator_seat
            && self.def(card)?.primary_type == CardType::Character
            && conflict_part(&printed_conflict(conflict)?).is_some_and(|rule| rule.psi_attack_sustain == Some(true));
        let psi_support = crate::model::ConflictStatePsiInitialSupport {
            id: card.id.clone(),
            generation: card.entry_generation,
            action_id: action.clone(),
        };
        let entry = self
            .state
            .conflicts
            .iter_mut()
            .find(|entry| entry.id == conflict.id)
            .ok_or(EngineError::Invariant("participate: the conflict is gone"))?;
        if supplying {
            entry.supplied_strength.get_or_insert_with(Vec::new).push(commitment);
        } else {
            entry.commitments.push(commitment);
        }
        if psi_attack && entry.psi_initial_support.is_none() {
            entry.psi_initial_support = Some(psi_support);
        }
        Ok(())
    }

    // ts: Engine.joinFleetLeaders
    pub(super) fn join_fleet_leaders(&mut self, index: usize, fleet_id: &str) -> EngineResult<()> {
        let fleet = self.joiner(fleet_id)?;
        if self.def(fleet)?.primary_type != CardType::Fleet {
            return Ok(());
        }
        let leaders: Vec<String> = self
            .state
            .instances
            .values()
            .filter(|card| {
                led_fleet_ids(&self.state, card).contains(&fleet_id)
                    && self.in_play(card)
                    && !card.neutralized
            })
            .map(|card| card.id.clone())
            .collect();
        for id in leaders {
            let conflict = self
                .state
                .conflicts
                .get(index)
                .ok_or(EngineError::Invariant("joinFleetLeaders: the conflict"))?;
            if conflict.commitments.iter().any(|commitment| {
                commitment.instance_id == id
                    && commitment.leading_fleet_id.as_deref() == Some(fleet_id)
            }) {
                continue;
            }
            // `noteRecoveryParticipant` here runs again inside the participation entry.
            let leader = self.joiner(&id)?;
            let generation = leader.entry_generation;
            let controller = leader.controller_seat.clone();
            let ability = self
                .state
                .source_actions
                .iter()
                .flatten()
                .rev()
                .find(|action| {
                    action.source_id == id
                        && action.generation == generation
                        && action.leading_fleet_id.as_deref() == Some(fleet_id)
                        && action.stopped != Some(true)
                        && super::helpers::action_active(&self.state, Some(&action.id))
                })
                .and_then(|action| action.lead_ability);
            let ability = match ability {
                Some(ability) => wire(&ability)?,
                None => "leadership".to_owned(),
            };
            let commitment: Commitment = literal(json!({
                "instanceId": id,
                "seatId": controller,
                "sideSeat": controller,
                "role": "leader",
                "leadingFleetId": fleet_id,
                "entryGeneration": generation,
                "sourceAbility": ability,
                "asAbility": "leadership",
            }))?;
            self.state
                .conflicts
                .get_mut(index)
                .ok_or(EngineError::Invariant("joinFleetLeaders: the conflict"))?
                .commitments
                .push(commitment);
            self.apply_participation_entry(index, &id, None)?;
        }
        Ok(())
    }

    /// The reactions, the chance bookkeeping and the end of the action after a participation.
    #[expect(clippy::too_many_arguments, reason = "mirrors the TypeScript participate parameters")]
    fn after_participation(
        &mut self,
        actor: &str,
        id: &str,
        index: usize,
        role: SupportOrOppose,
        ability: Chosen,
        supplying: bool,
        silent: bool,
    ) -> EngineResult<()> {
        let conflict = self
            .state
            .conflicts
            .get(index)
            .ok_or(EngineError::Invariant("participate: the conflict is gone"))?;
        let initiator = conflict.initiator_seat.clone();
        let source_card = conflict.card_instance_id.clone();
        // `combatSearchTrauma`
        if !supplying && role == SupportOrOppose::Oppose && ability.source == crate::model::AbilityName::Psi {
            for source in self.state.instances.values() {
                guard(
                    source.face_down
                        && self.in_play(source)
                        && source.attached_to.as_deref() == Some(id)
                        && self.behavior(source)?.is_some_and(|b| {
                            b.contingency
                                .as_ref()
                                .is_some_and(|c| c.combat_search_policy == Some(CombatSearchPolicy::Trauma))
                                || b.aftermath.as_ref().is_some_and(|a| {
                                    a.combat_search_policy == Some(CombatSearchPolicy::Trauma)
                                })
                                || b.enhancement.as_ref().is_some_and(|e| {
                                    e.combat_search_policy == Some(CombatSearchPolicy::Trauma)
                                })
                                || b.event.as_ref().is_some_and(|e| {
                                    e.combat_search_policy == Some(CombatSearchPolicy::Trauma)
                                })
                        }),
                    "combatSearchTrauma",
                )?;
            }
        }
        if silent {
            return Ok(());
        }
        self.note_chance(actor, true)?;
        // `checkRelationship`
        if role == SupportOrOppose::Oppose {
            for source in self.state.instances.values() {
                guard(
                    self.in_play(source)
                        && source.attached_to.as_deref() == Some(id)
                        && source.controller_seat == initiator
                        && self.behavior(source)?.is_some_and(|b| {
                            b.aftermath.as_ref().is_some_and(|a| {
                                a.recovery_service
                                    == Some(AftermathBehaviorRecoveryService::Relationship)
                            })
                        }),
                    "checkRelationship",
                )?;
            }
        }
        // `promptResponseParticipation`: only a fleet, and only with a card that could answer.
        if self.def(self.joiner(id)?)?.primary_type == CardType::Fleet {
            for source in self.state.instances.values() {
                guard(
                    source.face_down
                        && self.in_play(source)
                        && (role == SupportOrOppose::Oppose && source.attached_to == source_card
                            || self.continuity_kind(source)?
                                == Some(ContinuityCardPolicy::NoReturn)),
                    "promptResponseParticipation",
                )?;
            }
            self.state.response_participation = None;
        }
        // `promptHomunculus`
        if role == SupportOrOppose::Support {
            for source in self.state.instances.values() {
                guard(
                    source.face_down
                        && self.in_play(source)
                        && source.attached_to.as_deref() == Some(id)
                        && self.behavior(source)?.is_some_and(|b| {
                            b.contingency.as_ref().is_some_and(|c| {
                                c.recovery_service
                                    == Some(ContingencyBehaviorRecoveryService::Homunculus)
                            })
                        }),
                    "promptHomunculus",
                )?;
            }
        }
        self.after_action(actor, true)
    }

    // ts: Engine.readyTargetLegal, for a rotated character of any controller, without preserving
    /// Psi Arbitrators' check: `{ preserve: false, own: false }`.
    fn arbitrators_target_legal(&self, target: &CardInstance) -> EngineResult<bool> {
        if !self.in_play(target) || self.host_readying_blocked(target)? || !target.rotated {
            return Ok(false);
        }
        // `hostReadyingBlocked`'s clause for a card that readies only in the Ready round.
        guard(
            self.state.phase != PhaseName::Ready
                && !self.host_text_blanked(target)?
                && self.behavior(target)?.is_some_and(|b| {
                    b.character
                        .as_ref()
                        .is_some_and(|c| c.ready_only_during_ready == Some(true))
                }),
            "hostReadyingBlocked: only during the Ready round",
        )?;
        if self.def(target)?.primary_type != CardType::Character && target.neutralized {
            return Ok(false);
        }
        for source in self.state.instances.values() {
            if source.attached_to.as_deref() == Some(target.id.as_str())
                && self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.aftermath.as_ref().is_some_and(|a| {
                        a.host_ready_double_printed_cost_and_discard == Some(true)
                    })
                })
            {
                return Ok(false);
            }
        }
        Ok(true)
    }

    /// Whether a Psi Arbitrators group can act on the target now.
    fn arbitrators(&self, source: &CardInstance) -> EngineResult<bool> {
        Ok(self.in_play(source)
            && !source.neutralized
            && !self.host_text_blanked(source)?
            && self.behavior(source)?.is_some_and(|b| {
                b.group
                    .as_ref()
                    .is_some_and(|g| g.psi_arbitrators == Some(true))
            }))
    }

    // ts: Engine.queueMonitoredPsi
    pub(crate) fn queue_monitored_psi(&mut self, id: &str) -> EngineResult<()> {
        let card = self.joiner(id)?;
        if self.def(card)?.primary_type != CardType::Character || !card.rotated {
            return Ok(());
        }
        let Some(rotation) = card.rotation_sequence else {
            return Ok(());
        };
        let mut groups = Vec::new();
        for source in self.state.instances.values() {
            if self.arbitrators(source)? && self.arbitrators_target_legal(card)? {
                groups.push(IdGeneration {
                    id: source.id.clone(),
                    generation: source.entry_generation,
                });
            }
        }
        if groups.is_empty() {
            return Ok(());
        }
        let target = IdGeneration {
            id: card.id.clone(),
            generation: card.entry_generation,
        };
        let queue = self.state.monitored_psi.get_or_insert_with(|| MonitoredPsi {
            entries: Vec::new(),
            saved: None,
            readying: None,
        });
        if !queue.entries.iter().any(|entry| {
            entry.target.id == target.id
                && entry.target.generation == target.generation
                && entry.rotation_sequence == rotation
        }) {
            queue.entries.push(MonitoredPsiEntries {
                target,
                rotation_sequence: rotation,
                groups,
            });
        }
        Ok(())
    }

    // ts: Engine.promptMonitoredPsi
    pub(crate) fn prompt_monitored_psi(&mut self) -> EngineResult<()> {
        let flow = self.state.pending.as_ref().and_then(|pending| pending.flow());
        let at_prompt = flow == Some("monitored-psi");
        let saved = PendingActiveSeat {
            pending: self.state.pending.clone(),
            active_seat: self.state.active_seat.clone(),
        };
        let Some(queue) = self.state.monitored_psi.as_mut() else {
            return Ok(());
        };
        if queue.readying == Some(true) || at_prompt {
            return Ok(());
        }
        if queue.saved.is_none() {
            queue.saved = Some(saved);
        }
        while let Some(entry) = self
            .state
            .monitored_psi
            .as_ref()
            .and_then(|queue| queue.entries.first())
            .cloned()
        {
            let Some(target) = self.state.instances.get(&entry.target.id).filter(|target| {
                target.entry_generation == entry.target.generation
                    && target.rotated
                    && target.rotation_sequence == Some(entry.rotation_sequence)
            }) else {
                self.shift_psi_entry();
                continue;
            };
            let source = match entry.groups.first() {
                Some(reference) => self.state.instances.get(&reference.id).filter(|source| {
                    source.entry_generation == reference.generation
                }),
                None => None,
            };
            let usable = match source {
                Some(source) => {
                    self.arbitrators(source)? && self.arbitrators_target_legal(target)?
                }
                None => false,
            };
            let Some(source) = source.filter(|_| usable) else {
                if entry.groups.is_empty() {
                    self.shift_psi_entry();
                } else if let Some(first) = self
                    .state
                    .monitored_psi
                    .as_mut()
                    .and_then(|queue| queue.entries.first_mut())
                {
                    first.groups.remove(0);
                }
                continue;
            };
            let name = self.def(target)?.name.clone();
            let chooser = source.controller_seat.clone();
            let partial = json!({
                "questionSourceId": source.id,
                "chooserSeat": chooser,
                "kind": "list",
                "optional": false,
                "visibility": "public",
                "prompt": format!("Use Psi Arbitrators to ready {name}?"),
                "publicPrompt": format!("{} may use Psi Arbitrators.", self.name(&chooser)),
                "options": [
                    { "id": "decline", "label": "Leave the character rotated" },
                    { "id": "ready", "label": format!("Ready {name}; normal ready costs apply") },
                ],
                "min": 1,
                "max": 1,
            });
            let mut resume = Map::new();
            resume.insert("flow".to_owned(), Value::from("monitored-psi"));
            resume.insert("sourceId".to_owned(), Value::from(source.id.as_str()));
            resume.insert(
                "sourceGeneration".to_owned(),
                Value::from(source.entry_generation),
            );
            resume.insert("targetId".to_owned(), Value::from(target.id.as_str()));
            resume.insert(
                "targetGeneration".to_owned(),
                Value::from(target.entry_generation),
            );
            resume.insert(
                "rotationSequence".to_owned(),
                Value::from(entry.rotation_sequence),
            );
            let choice = self.choice(partial, resume)?;
            self.prompt(choice);
            return Ok(());
        }
        let saved = self.state.monitored_psi.take().and_then(|queue| queue.saved);
        if let Some(saved) = saved {
            self.state.pending = saved.pending;
            self.state.active_seat = saved.active_seat;
        }
        Ok(())
    }

    // ts: Engine.finishMonitoredPsi
    pub(crate) fn finish_monitored_psi(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let text = |key: &str| resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let number = |key: &str| resume.get(key).and_then(Value::as_i64);
        let (source_id, target_id) = (text("sourceId"), text("targetId"));
        let has_entry = self
            .state
            .monitored_psi
            .as_ref()
            .is_some_and(|queue| !queue.entries.is_empty());
        let source_ok = match self.state.instances.get(&source_id) {
            Some(source) => {
                source.controller_seat == actor
                    && Some(source.entry_generation) == number("sourceGeneration")
                    && self.arbitrators(source)?
            }
            None => false,
        };
        let target_ok = self.state.instances.get(&target_id).is_some_and(|target| {
            Some(target.entry_generation) == number("targetGeneration")
                && target.rotation_sequence.is_some()
                && target.rotation_sequence == number("rotationSequence")
                && target.rotated
        });
        if !has_entry || !source_ok || !target_ok {
            return rejected("That Psi Arbitrators response changed.");
        }
        match option {
            "decline" => {
                if let Some(entry) = self
                    .state
                    .monitored_psi
                    .as_mut()
                    .and_then(|queue| queue.entries.first_mut())
                    && !entry.groups.is_empty()
                {
                    entry.groups.remove(0);
                }
            }
            "ready" => {
                if let Some(queue) = self.state.monitored_psi.as_mut() {
                    queue.readying = Some(true);
                }
                let spec = literal(json!({ "preserve": false, "own": false }))?;
                self.begin_ready_action(actor, &source_id, &target_id, &spec)?;
                if let Some(next) = self.state.pending.as_mut()
                    && next.flow() == Some("ready-action-cost")
                {
                    next.resume.insert("monitoredPsi".to_owned(), Value::from(true))?;
                    return Ok(());
                }
                if let Some(queue) = self.state.monitored_psi.as_mut() {
                    queue.readying = Some(false);
                }
                self.shift_psi_entry();
            }
            _ => return rejected("Choose ready or decline."),
        }
        self.prompt_monitored_psi()
    }

    fn shift_psi_entry(&mut self) {
        if let Some(queue) = self.state.monitored_psi.as_mut()
            && !queue.entries.is_empty()
        {
            queue.entries.remove(0);
        }
    }
}
