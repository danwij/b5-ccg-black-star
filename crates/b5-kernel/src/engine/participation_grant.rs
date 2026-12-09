//! Directed participation (ts: Engine.participationGrant): another seat's card joins a conflict on a
//! director's say, through `withParticipationGrant`, `directedJoinLegal` and `recordDirectedJoin`.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, literal},
};
use crate::model::{
    CardInstance, CardInstanceDirectedEventPlan, CardInstanceDirectedEventPlanChoice, CardType, ConflictState,
    CommitmentRole, ConflictStateStatus, IdGeneration, JsNumber, PendingChoice, SupportOrOppose, ZoneName,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// ts: `participationGrant.countFor`: whose participation the joined card counts as.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum GrantCount {
    Owner,
    Director,
}

/// ts: Engine.participationGrant, in TypeScript's field order (it is copied into `pending.resume.grant`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ParticipationGrant {
    pub(crate) director: String,
    pub(crate) owner_seat: String,
    pub(crate) count_for: GrantCount,
    pub(crate) ignore_race_and_faction: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) foreign_fleet: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) reversal_source: Option<IdGeneration>,
}

impl ParticipationGrant {
    pub(crate) fn new(director: &str, owner_seat: &str, count_for: GrantCount, ignore_race_and_faction: bool) -> Self {
        Self {
            director: director.to_owned(),
            owner_seat: owner_seat.to_owned(),
            count_for,
            ignore_race_and_faction,
            foreign_fleet: None,
            reversal_source: None,
        }
    }

    /// The grant of a treaty or mutual defense over another seat's fleet.
    pub(crate) fn foreign_fleet(director: &str, owner_seat: &str) -> Self {
        Self { foreign_fleet: Some(true), ..Self::new(director, owner_seat, GrantCount::Director, false) }
    }

    /// The record as it is copied into `pending.resume.grant`.
    pub(crate) fn to_json(&self) -> EngineResult<Value> {
        serde_json::to_value(self).map_err(|_| EngineError::Invariant("participationGrant: serialize"))
    }

    /// `pending.resume.grant`, absent when the participation was not directed.
    pub(crate) fn from_resume(resume: &crate::model::JsRecord<Value>) -> EngineResult<Option<Self>> {
        match resume.get("grant") {
            None | Some(Value::Null) => Ok(None),
            Some(grant) => Ok(Some(literal(grant.clone())?)),
        }
    }
}

/// ts: Engine.participationChoicePending.
pub(super) fn participation_choice_flow(flow: Option<&str>) -> bool {
    matches!(
        flow,
        Some("conflict-modifier-payment" | "participation-ability" | "participation-side" | "character-ability-use")
    )
}

impl Engine {
    // ts: Engine.withParticipationGrant
    /// The participation read scope of TypeScript only memoizes; the port computes directly.
    pub(crate) fn with_participation_grant<T>(
        &mut self,
        grant: Option<ParticipationGrant>,
        run: impl FnOnce(&mut Self) -> EngineResult<T>,
    ) -> EngineResult<T> {
        let prior = self.context.participation_grant.replace(grant.clone());
        let prior_pending = self.state.pending.clone();
        let outcome = run(self);
        let fresh = self.state.pending.is_some() && self.state.pending != prior_pending;
        if let Some(pending) = self.state.pending.as_mut().filter(|pending| fresh && participation_choice_flow(pending.flow())) {
            match &grant {
                Some(grant) => {
                    pending.resume.insert("grant".to_owned(), grant.to_json()?)
                        .map_err(|_| EngineError::Invariant("withParticipationGrant: resume key"))?;
                }
                // `resume.grant = undefined` drops out of the serialized state.
                None => {
                    pending.resume.remove("grant");
                }
            }
        }
        self.context.participation_grant.replace(prior);
        outcome
    }

    /// ts: `this.participationGrant`.
    pub(crate) fn participation_grant(&self) -> Option<ParticipationGrant> {
        self.context.participation_grant.borrow().clone()
    }

    // ts: Engine.participationAdmissionSeat
    pub(crate) fn participation_admission_seat(&self, card: &CardInstance) -> EngineResult<String> {
        if let Some(grant) = self.participation_grant()
            && grant.count_for == GrantCount::Director
            && grant.foreign_fleet != Some(true)
        {
            return Ok(grant.director);
        }
        Ok(self.character_action_seat(card)?.to_owned())
    }

    /// `participationGrant?.ignoreRaceAndFaction`.
    pub(crate) fn grant_ignores_race(&self) -> bool {
        self.context.participation_grant.borrow().as_ref().is_some_and(|grant| grant.ignore_race_and_faction)
    }

    // ts: Engine.directedJoinLegal
    pub(crate) fn directed_join_legal(
        &self,
        actor: &str,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
        count_for: GrantCount,
        ignore_race_and_faction: bool,
    ) -> EngineResult<bool> {
        if role == SupportOrOppose::Oppose && conflict.multi_side {
            return Ok(false);
        }
        let grant = ParticipationGrant::new(actor, &card.controller_seat, count_for, ignore_race_and_faction);
        // `withParticipationGrant` around a read: no prompt can open, so only the grant is scoped.
        let prior = self.context.participation_grant.replace(Some(grant));
        let legal = self.can_participate(card, conflict, role, actor);
        self.context.participation_grant.replace(prior);
        legal
    }

    // ts: Engine.recordDirectedJoin
    pub(crate) fn record_directed_join(&mut self, actor: &str, card_id: &str, conflict_id: &str) -> EngineResult<()> {
        let Some(reversal) = self.participation_grant().and_then(|grant| grant.reversal_source) else {
            return Ok(());
        };
        if self.state.instances.get(&reversal.id).is_none_or(|source| source.entry_generation != reversal.generation) {
            return Err(EngineError::Rejected("That participation event changed.".to_owned()));
        }
        let card = self.instance(card_id)?.clone();
        let latest = self.latest_card_action(&card.id, card.entry_generation).map(|action| action.id.clone());
        let change_id = format!("directed-{}", self.state.next_serial);
        self.state.next_serial += 1;
        if let Some(added) = self
            .state
            .conflicts
            .iter_mut()
            .find(|conflict| conflict.id == conflict_id)
            .and_then(|conflict| {
                conflict.commitments.iter_mut().find(|entry| entry.instance_id == card.id && entry.card_action_id == latest)
            })
        {
            added.participation_change_id = Some(change_id.clone());
        }
        let start = self.state.operations.len();
        let prior = std::mem::replace(&mut self.context.recording_event_effects, true);
        let turn = self.state.turn;
        let recorded = self
            .record_benefit(json!({
                "kind": "forcedRotation", "seatId": card.controller_seat, "amount": 1, "targetInstanceId": card.id,
                "targetEntryGeneration": card.entry_generation, "effectSequence": card.rotation_sequence, "effectTurn": turn,
            }))
            .and_then(|()| {
                self.record_benefit(json!({
                    "kind": "participationWithdrawal", "seatId": actor, "amount": 0, "addedParticipationId": change_id,
                    "targetInstanceId": card.id, "targetEntryGeneration": card.entry_generation, "effectTurn": turn,
                }))
            });
        self.context.recording_event_effects = prior;
        recorded?;
        // Chained choices finish after the event play was already recorded.
        if !prior {
            let ids: Vec<String> = self.state.operations.iter().skip(start).map(|operation| operation.id.clone()).collect();
            if let Some(play) = self.state.event_plays.iter_mut().rev().find(|play| {
                play.source_instance_id.as_deref() == Some(reversal.id.as_str()) && play.turn == Some(turn) && !play.reversed
            }) {
                play.operation_ids.extend(ids);
            }
        }
        Ok(())
    }

    // ts: Engine.callForHelpOptions
    pub(crate) fn call_for_help_options(&self, actor: &str, seat_id: &str) -> EngineResult<Vec<(String, String)>> {
        let mut options = vec![("decline".to_owned(), "Do not rotate a character".to_owned())];
        for card in controlled(&self.state.instances, seat_id).filter(|card| card.zone == ZoneName::InnerCircle) {
            if self.def(card)?.primary_type != CardType::Character {
                continue;
            }
            for conflict in self.state.conflicts.iter().filter(|conflict| conflict.status == ConflictStateStatus::Initiated) {
                for role in [SupportOrOppose::Support, SupportOrOppose::Oppose] {
                    if !self.directed_join_legal(actor, card, conflict, role, GrantCount::Owner, true)? {
                        continue;
                    }
                    let side = if role == SupportOrOppose::Support { "support" } else { "oppose" };
                    let name = self.def(card)?.name.clone();
                    options.push((
                        format!("join:{}:{}:{side}", card.id, conflict.id),
                        format!("Rotate {name} to {side} {}", self.conflict_title(conflict, actor)?),
                    ));
                }
            }
        }
        Ok(options)
    }

    /// ts: Engine.finishPlay, the A Call for Help steps before the play negation offer, with the call-for-help
    /// part of `monitoredPreflightEvent`. True when the play waits for the directed participation choice.
    pub(crate) fn prepare_call_for_help(&mut self, actor: &str, card_id: &str, target_id: Option<&str>) -> EngineResult<bool> {
        let card = self.instance(card_id)?;
        let generation = card.entry_generation;
        if self.context.directed_completion.is_none()
            && let Some(plan) = card.directed_event_plan.as_ref()
            && plan.generation == generation
            && plan.target_id.as_deref() == target_id
        {
            self.context.directed_completion = Some(plan.choice.clone());
        }
        let target = target_id.ok_or_else(|| EngineError::Rejected("Choose a legal player for this event.".to_owned()))?;
        let seat = self.target_seat(&[target], actor);
        if self.context.directed_completion.is_none() {
            let options = self.call_for_help_options(actor, &seat)?;
            if options.iter().any(|(id, _)| id != "decline") {
                let options: Vec<Value> = options.into_iter().map(|(id, label)| json!({"id": id, "label": label})).collect();
                let resume = literal(json!({
                    "flow": "directed-participation", "mode": "call-for-help", "instanceId": card_id,
                    "targetId": target, "sourceGeneration": generation,
                }))?;
                let choice = self.choice(json!({
                    "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                    "prompt": "You may rotate one Inner Circle character to support or oppose a conflict.",
                    "publicPrompt": format!("{} may rotate an Inner Circle character.", self.name(actor)),
                    "options": options, "min": 1, "max": 1,
                }), resume)?;
                self.prompt(choice);
                return Ok(true);
            }
            self.context.directed_completion = Some(CardInstanceDirectedEventPlanChoice {
                decline: Some(true), character_id: None, generation: None, conflict_id: None, role: None,
                rotator_id: None, rotator_generation: None,
            });
        }
        let choice = self.context.directed_completion.clone()
            .ok_or(EngineError::Invariant("finishPlay: no directed completion"))?;
        if choice.decline != Some(true) {
            let still_legal = match self.state.instances.get(choice.character_id.as_deref().unwrap_or_default()) {
                Some(member) if choice.generation.is_some_and(|value| value.0 == member.entry_generation as f64) => {
                    let id = format!(
                        "join:{}:{}:{}", member.id, choice.conflict_id.as_deref().unwrap_or("undefined"),
                        match choice.role { Some(SupportOrOppose::Support) => "support", Some(SupportOrOppose::Oppose) => "oppose", None => "undefined" },
                    );
                    self.call_for_help_options(actor, &seat)?.iter().any(|(option, _)| *option == id)
                }
                _ => false,
            };
            if !still_legal {
                return Err(EngineError::Rejected("That directed participation is no longer legal.".to_owned()));
            }
        }
        if choice.role == Some(SupportOrOppose::Oppose)
            && let Some(conflict) = choice.conflict_id.as_deref()
        {
            self.monitored_opposition(actor, conflict, crate::model::VoluntaryOrMandatoryOrReversal::Voluntary)?;
        }
        self.instance_mut(card_id)?.directed_event_plan = Some(Box::new(CardInstanceDirectedEventPlan {
            generation, target_id: target_id.map(str::to_owned), choice,
        }));
        Ok(false)
    }

    // ts: Engine.finishDirectedParticipation
    pub(crate) fn finish_directed_participation(&mut self, actor: &str, pending: &PendingChoice, option: &str) -> EngineResult<()> {
        let resume = &pending.resume;
        if resume.get("flow").and_then(Value::as_str) == Some("racial-command") {
            let parts: Vec<&str> = option.split(':').collect();
            let card = self.state.instances.get(parts.get(1).copied().unwrap_or_default());
            let conflict = self.state.conflicts.iter().find(|entry| Some(entry.id.as_str()) == parts.get(2).copied());
            let role = parts.get(3).copied();
            let legal = parts.first() == Some(&"command") && card.is_some() && conflict.is_some()
                && matches!(role, Some("support" | "oppose"))
                && self.racial_command_options(actor)?.iter().any(|(id, _)| id == option);
            let (true, Some(card), Some(conflict), Some(role)) = (legal, card, conflict, role) else {
                return Err(EngineError::Rejected("That commanded participation is no longer legal.".to_owned()));
            };
            let owner = card.controller_seat.clone();
            let join = format!("{role}:{}:{}", card.id, conflict.id);
            if let Some(payment) = self.pay_influence(actor, 5.0)? {
                return Err(EngineError::Rejected(payment));
            }
            let grant = ParticipationGrant::new(actor, &owner, GrantCount::Director, false);
            return self.with_participation_grant(Some(grant), |engine| engine.participate(actor, &join));
        }
        if resume.get("flow").and_then(Value::as_str) == Some("directed-host-role") {
            let source_id = super::zones::js_string(resume.get("instanceId"))?;
            if self.state.instances.get(&source_id).is_none_or(|source| {
                Some(source.entry_generation) != resume.get("generation").and_then(Value::as_i64)
            }) {
                return Err(EngineError::Rejected("That enhancement changed.".to_owned()));
            }
            let role = match option {
                "support" => SupportOrOppose::Support,
                "oppose" => SupportOrOppose::Oppose,
                _ => return Err(EngineError::Rejected("Choose support or opposition.".to_owned())),
            };
            let target = super::zones::js_string(resume.get("targetId"))?;
            self.context.directed_completion = Some(CardInstanceDirectedEventPlanChoice {
                decline: None, character_id: None, generation: None, conflict_id: Some(target.clone()), role: Some(role),
                rotator_id: None, rotator_generation: None,
            });
            return self.finish_direct_host_participation(actor, &source_id, Some(&target));
        }
        let source_id = resume.get("instanceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        if self.state.instances.get(&source_id).is_none_or(|source| {
            Some(source.entry_generation) != resume.get("sourceGeneration").and_then(Value::as_i64) || source.zone != ZoneName::Hand
        }) {
            return Err(EngineError::Rejected("That event changed.".to_owned()));
        }
        if resume.get("mode").and_then(Value::as_str) != Some("call-for-help") {
            return self.finish_hidden_pressure_choice(actor, &source_id, resume, option);
        }
        let target = match resume.get("targetId") {
            Some(Value::String(id)) => id.clone(),
            Some(other) => other.to_string(),
            None => "undefined".to_owned(),
        };
        let mut choice = CardInstanceDirectedEventPlanChoice {
            decline: None, character_id: None, generation: None, conflict_id: None, role: None,
            rotator_id: None, rotator_generation: None,
        };
        if option == "decline" {
            choice.decline = Some(true);
        } else {
            let parts: Vec<&str> = option.split(':').collect();
            let role = match parts.get(3) {
                Some(&"support") => Some(SupportOrOppose::Support),
                Some(&"oppose") => Some(SupportOrOppose::Oppose),
                _ => None,
            };
            let card = self.state.instances.get(parts.get(1).copied().unwrap_or_default());
            let seat = self.target_seat(&[target.as_str()], actor);
            let (Some(card), Some(role)) = (card, role) else {
                return Err(EngineError::Rejected("That participation is no longer legal.".to_owned()));
            };
            if parts.first() != Some(&"join") || !self.call_for_help_options(actor, &seat)?.iter().any(|(id, _)| id == option) {
                return Err(EngineError::Rejected("That participation is no longer legal.".to_owned()));
            }
            choice.character_id = Some(card.id.clone());
            choice.generation = Some(JsNumber(card.entry_generation as f64));
            choice.conflict_id = parts.get(2).map(|id| (*id).to_owned());
            choice.role = Some(role);
        }
        self.context.directed_completion = Some(choice);
        self.finish_play(actor, &source_id, Some(&target))
    }

    // ts: Engine.applyDirectedJoin
    pub(crate) fn apply_directed_join(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let refused = || EngineError::Rejected("That Inner Circle character can no longer participate.".to_owned());
        let choice = self.context.directed_completion.clone().ok_or_else(refused)?;
        let role = choice.role.ok_or_else(refused)?;
        let card = self.state.instances.get(choice.character_id.as_deref().unwrap_or_default()).ok_or_else(refused)?;
        let conflict = self.state.conflicts.iter()
            .find(|conflict| choice.conflict_id.as_deref() == Some(conflict.id.as_str()))
            .ok_or_else(refused)?;
        if choice.generation.is_none_or(|value| value.0 != card.entry_generation as f64)
            || !self.directed_join_legal(actor, card, conflict, role, GrantCount::Owner, true)?
        {
            return Err(refused());
        }
        let source = IdGeneration { id: source_id.to_owned(), generation: self.instance(source_id)?.entry_generation };
        let grant = ParticipationGrant {
            reversal_source: Some(source),
            ..ParticipationGrant::new(actor, &card.controller_seat, GrantCount::Owner, true)
        };
        let side = if role == SupportOrOppose::Support { "support" } else { "oppose" };
        let option = format!("{side}:{}:{}", card.id, conflict.id);
        self.with_participation_grant(Some(grant), |engine| engine.participate_silently(actor, &option, None))
    }

    // ts: Engine.finishDirectHostParticipation
    pub(crate) fn finish_direct_host_participation(
        &mut self,
        actor: &str,
        card_id: &str,
        target_id: Option<&str>,
    ) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        let host = card.attached_to.as_deref().and_then(|id| self.state.instances.get(id));
        let conflict = target_id.and_then(|id| self.state.conflicts.iter().find(|conflict| conflict.id == id));
        let turn = self.state.turn;
        let legal_source = self.in_play(card)
            && card.controller_seat == actor
            && card.converted_card_type == Some(crate::model::EnhancementOrContingencyOrAftermath::Enhancement)
            && !self.host_text_blanked(card)?;
        let (Some(host), Some(conflict)) = (host.filter(|_| legal_source), conflict) else {
            return Err(EngineError::Rejected("That character cannot be directed.".to_owned()));
        };
        if !self.in_play(host)
            || host.rotated
            || host.neutralized
            || host.neutralized_at_turn == Some(turn)
            || conflict.status != ConflictStateStatus::Initiated
        {
            return Err(EngineError::Rejected("That character cannot be directed.".to_owned()));
        }
        let mut roles = Vec::new();
        for role in [SupportOrOppose::Support, SupportOrOppose::Oppose] {
            if self.directed_join_legal(actor, host, conflict, role, GrantCount::Director, false)? {
                roles.push(role);
            }
        }
        if roles.is_empty() {
            return Err(EngineError::Rejected("That character cannot participate in that conflict.".to_owned()));
        }
        let (host_id, host_seat, conflict_id) = (host.id.clone(), host.controller_seat.clone(), conflict.id.clone());
        let card_name = self.def(card)?.name.clone();
        let host_name = self.def(host)?.name.clone();
        let completion = self.context.directed_completion.clone();
        let Some(role) = completion.as_ref().and_then(|choice| choice.role) else {
            let title = self.conflict_title(conflict, actor)?;
            let options: Vec<Value> = roles
                .iter()
                .map(|role| {
                    let name = if *role == SupportOrOppose::Support { "support" } else { "oppose" };
                    json!({"id": name, "label": format!("{host_name} {name}s {title}")})
                })
                .collect();
            let generation = card.entry_generation;
            let choice = self.choice(
                json!({
                    "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                    "prompt": format!("Discard {card_name} and choose how {host_name} participates."),
                    "publicPrompt": format!("{} is directing {host_name}.", self.name(actor)),
                    "options": options, "min": 1, "max": 1,
                }),
                literal(json!({
                    "flow": "directed-host-role", "instanceId": card_id, "generation": generation, "targetId": conflict_id,
                }))?,
            )?;
            self.prompt(choice);
            return Ok(());
        };
        if !roles.contains(&role) || completion.as_ref().and_then(|choice| choice.conflict_id.as_deref()) != Some(conflict_id.as_str()) {
            return Err(EngineError::Rejected("That participation is no longer legal.".to_owned()));
        }
        self.remove_instance(card_id, ZoneName::Discard)?;
        let grant = ParticipationGrant::new(actor, &host_seat, GrantCount::Director, false);
        let side = if role == SupportOrOppose::Support { "support" } else { "oppose" };
        let option = format!("{side}:{host_id}:{conflict_id}");
        self.with_participation_grant(Some(grant), |engine| engine.participate_silently(actor, &option, None))?;
        if participation_choice_flow(self.state.pending.as_ref().and_then(|pending| pending.flow())) {
            return Ok(());
        }
        let summary = format!("{} discards {card_name} and directs {host_name}.", self.name(actor));
        self.log("public", &summary, None)?;
        self.note_chance(actor, true)?;
        if self.state.pending.is_some() {
            self.defer(actor, true, crate::model::PremonitionReplaysResumeStackType::AfterAction)
        } else {
            self.after_action(actor, true)
        }
    }
}

impl Engine {
    // ts: Engine.peakAbility
    fn peak_ability(&self, card: &CardInstance) -> EngineResult<f64> {
        let definition = self.def(card)?;
        let mut peak: f64 = 0.0;
        for ability in [
            crate::model::AbilityName::Diplomacy,
            crate::model::AbilityName::Intrigue,
            crate::model::AbilityName::Psi,
            crate::model::AbilityName::Leadership,
            crate::model::AbilityName::Military,
        ] {
            peak = peak.max(self.reader().current_ability(card, &definition, ability)?);
        }
        Ok(peak)
    }

    // ts: Engine.hiddenPressureOptions
    pub(crate) fn hidden_pressure_options(
        &self,
        actor: &str,
        target: &CardInstance,
    ) -> EngineResult<Vec<(String, String)>> {
        let mut options = Vec::new();
        if !self.in_play(target)
            || target.zone != ZoneName::Support
            || self.def(target)?.primary_type != CardType::Character
            || !target.rotated
        {
            return Ok(options);
        }
        let conflicts: Vec<&ConflictState> = self
            .state
            .conflicts
            .iter()
            .filter(|conflict| {
                conflict.status == ConflictStateStatus::Initiated
                    && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == target.id
                            && matches!(entry.role, CommitmentRole::Support | CommitmentRole::Oppose)
                            && entry.entry_generation.is_none_or(|g| g == target.entry_generation)
                            && super::helpers::action_active(&self.state, entry.card_action_id.as_deref())
                    })
            })
            .collect();
        let target_peak = self.peak_ability(target)?;
        let turn = self.state.turn;
        let target_name = self.def(target)?.name.clone();
        for rotator in controlled(&self.state.instances, actor) {
            if !self.in_play(rotator)
                || self.def(rotator)?.primary_type != CardType::Character
                || rotator.rotated
                || rotator.neutralized
                || rotator.neutralized_at_turn == Some(turn)
                || !self.can_rotate_card(rotator, actor, super::sponsor_sources::RotationPurpose::Cost)?
                || self.peak_ability(rotator)? <= target_peak
            {
                continue;
            }
            let rotator_name = self.def(rotator)?.name.clone();
            for conflict in &conflicts {
                for role in ["support", "oppose"] {
                    if role == "oppose" && conflict.multi_side {
                        continue;
                    }
                    options.push((
                        format!("flip:{}:{}:{role}", rotator.id, conflict.id),
                        format!(
                            "Rotate {rotator_name}: {target_name} {role}s {}",
                            self.conflict_title(conflict, actor)?
                        ),
                    ));
                }
            }
        }
        Ok(options)
    }

    /// The `flip:` option id a stored Hidden Pressures choice names.
    fn hidden_pressure_id(choice: &CardInstanceDirectedEventPlanChoice, rotator: &CardInstance) -> String {
        format!(
            "flip:{}:{}:{}",
            rotator.id,
            choice.conflict_id.as_deref().unwrap_or("undefined"),
            match choice.role {
                Some(SupportOrOppose::Support) => "support",
                Some(SupportOrOppose::Oppose) => "oppose",
                None => "undefined",
            }
        )
    }

    // ts: Engine.finishPlay, the Hidden Pressures prompt and its monitoredPreflightEvent check
    /// True when the redirection prompt is now pending.
    pub(crate) fn prepare_hidden_pressures(
        &mut self,
        actor: &str,
        card_id: &str,
        target_id: Option<&str>,
    ) -> EngineResult<bool> {
        let refused = || EngineError::Rejected("That redirection is no longer legal.".to_owned());
        let card = self.instance(card_id)?;
        let generation = card.entry_generation;
        if self.context.directed_completion.is_none()
            && let Some(plan) = card.directed_event_plan.as_ref()
            && plan.generation == generation
            && plan.target_id.as_deref() == target_id
        {
            self.context.directed_completion = Some(plan.choice.clone());
        }
        let target = target_id.and_then(|id| self.state.instances.get(id));
        let Some(choice) = self.context.directed_completion.clone() else {
            let options = match target {
                Some(target) => self.hidden_pressure_options(actor, target)?,
                None => Vec::new(),
            };
            let Some(target) = target.filter(|_| !options.is_empty()) else {
                return Err(EngineError::Rejected(
                    "That character's participation can no longer be redirected.".to_owned(),
                ));
            };
            let options: Vec<Value> =
                options.into_iter().map(|(id, label)| json!({"id": id, "label": label})).collect();
            let resume = literal(json!({
                "flow": "directed-participation", "mode": "hidden-pressures", "instanceId": card_id,
                "targetId": target.id, "sourceGeneration": generation, "targetGeneration": target.entry_generation,
            }))?;
            let choice = self.choice(json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Rotate a character with a higher ability and choose how the target participates.",
                "publicPrompt": format!("{} is redirecting participation.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }), resume)?;
            self.prompt(choice);
            return Ok(true);
        };
        let rotator = choice.rotator_id.as_deref().and_then(|id| self.state.instances.get(id));
        let (Some(target), Some(rotator)) = (target, rotator) else {
            return Err(refused());
        };
        if Some(rotator.entry_generation) != choice.rotator_generation {
            return Err(refused());
        }
        let id = Self::hidden_pressure_id(&choice, rotator);
        if !self.hidden_pressure_options(actor, target)?.iter().any(|(option, _)| *option == id) {
            return Err(refused());
        }
        if choice.role == Some(SupportOrOppose::Oppose)
            && let Some(conflict) = choice.conflict_id.as_deref()
            && self.state.conflicts.iter().any(|c| c.id == conflict)
        {
            self.monitored_opposition(actor, conflict, crate::model::VoluntaryOrMandatoryOrReversal::Voluntary)?;
        }
        self.instance_mut(card_id)?.directed_event_plan = Some(Box::new(CardInstanceDirectedEventPlan {
            generation, target_id: target_id.map(str::to_owned), choice,
        }));
        Ok(false)
    }

    // ts: Engine.finishDirectedParticipation, the hidden-pressures mode
    fn finish_hidden_pressure_choice(
        &mut self,
        actor: &str,
        source_id: &str,
        resume: &crate::model::JsRecord<Value>,
        option: &str,
    ) -> EngineResult<()> {
        let refused = || EngineError::Rejected("That redirection is no longer legal.".to_owned());
        let target_key = match resume.get("targetId") {
            Some(Value::String(id)) => id.clone(),
            Some(other) => other.to_string(),
            None => "undefined".to_owned(),
        };
        let parts: Vec<&str> = option.split(':').collect();
        let target = self.state.instances.get(&target_key).ok_or_else(refused)?;
        let rotator = self.state.instances.get(parts.get(1).copied().unwrap_or_default());
        let role = match parts.get(3) {
            Some(&"support") => SupportOrOppose::Support,
            Some(&"oppose") => SupportOrOppose::Oppose,
            _ => return Err(refused()),
        };
        let Some(rotator) = rotator else {
            return Err(refused());
        };
        if Some(target.entry_generation) != resume.get("targetGeneration").and_then(Value::as_i64)
            || parts.first() != Some(&"flip")
            || !self.hidden_pressure_options(actor, target)?.iter().any(|(id, _)| id == option)
        {
            return Err(refused());
        }
        let target_id = target.id.clone();
        self.context.directed_completion = Some(CardInstanceDirectedEventPlanChoice {
            decline: None,
            character_id: None,
            generation: None,
            conflict_id: parts.get(2).map(|id| (*id).to_owned()),
            role: Some(role),
            rotator_id: Some(rotator.id.clone()),
            rotator_generation: Some(rotator.entry_generation),
        });
        self.finish_play(actor, source_id, Some(&target_id))
    }

    // ts: Engine.applyHiddenPressure
    pub(crate) fn apply_hidden_pressure(&mut self, actor: &str, target_id: &str) -> EngineResult<()> {
        let refused = || EngineError::Rejected("That redirection is no longer legal.".to_owned());
        let choice = self.context.directed_completion.clone().ok_or_else(refused)?;
        let target = self.instance(target_id)?;
        let role = choice.role.ok_or_else(refused)?;
        let rotator = choice.rotator_id.as_deref().and_then(|id| self.state.instances.get(id)).ok_or_else(refused)?;
        let conflict = self
            .state
            .conflicts
            .iter()
            .find(|c| choice.conflict_id.as_deref() == Some(c.id.as_str()))
            .ok_or_else(refused)?;
        let id = Self::hidden_pressure_id(&choice, rotator);
        if Some(rotator.entry_generation) != choice.rotator_generation
            || !self.hidden_pressure_options(actor, target)?.iter().any(|(option, _)| *option == id)
        {
            return Err(refused());
        }
        let (rotator_id, conflict_id) = (rotator.id.clone(), conflict.id.clone());
        let (target_generation, target_seat) = (target.entry_generation, target.controller_seat.clone());
        if role == SupportOrOppose::Oppose {
            self.monitored_opposition(actor, &conflict_id, crate::model::VoluntaryOrMandatoryOrReversal::Voluntary)?;
        }
        self.rotate_card(&rotator_id, actor, |engine, card| {
            engine.can_rotate_card(card, actor, super::sponsor_sources::RotationPurpose::Effect)
        })?;
        let change = format!("directed-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let responsible = self.monitored_responsible_actor(actor, None);
        let conflict = self.conflict_mut(&conflict_id)?;
        let initiator = conflict.initiator_seat.clone();
        let entry = conflict
            .commitments
            .iter_mut()
            .find(|entry| {
                entry.instance_id == target_id
                    && matches!(entry.role, CommitmentRole::Support | CommitmentRole::Oppose)
                    && entry.entry_generation.is_none_or(|g| g == target_generation)
            })
            .ok_or_else(|| EngineError::Rejected("That character is no longer participating.".to_owned()))?;
        let saved = serde_json::to_value(&*entry)
            .map_err(|error| EngineError::Unrepresentable(format!("a redirected commitment: {error}")))?;
        entry.participation_change_id = Some(change.clone());
        entry.role = if role == SupportOrOppose::Support { CommitmentRole::Support } else { CommitmentRole::Oppose };
        entry.monitored_cause = Some(crate::model::CommitmentMonitoredCause {
            actor: responsible,
            origin: crate::model::VoluntaryOrMandatoryOrReversal::Voluntary,
        });
        entry.side_seat = if role == SupportOrOppose::Support { initiator } else { target_seat };
        let rotator = self.instance(&rotator_id)?;
        let turn = self.state.turn;
        self.record_benefit(json!({
            "kind": "forcedRotation", "seatId": rotator.controller_seat, "amount": 1,
            "targetInstanceId": rotator.id, "targetEntryGeneration": rotator.entry_generation,
            "effectSequence": rotator.rotation_sequence, "effectTurn": turn,
        }))?;
        self.record_benefit(json!({
            "kind": "participationWithdrawal", "seatId": actor, "amount": 0, "addedParticipationId": change,
            "targetInstanceId": target_id, "targetEntryGeneration": target_generation, "effectTurn": turn,
            "withdrawnCommitments": [{"conflictId": conflict_id, "entry": saved}],
        }))
    }
}
