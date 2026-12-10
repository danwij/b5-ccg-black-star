//! Direct influence-rating bookkeeping: Omen-style rating sources, service attachments and the
//! rating bonuses the board grants each seat.

use super::{
    Engine,
    agenda::OmenDirectValue,
    blanking::Reader,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{active_factions, at, at_mut, controlled, faction, literal, safe_integer},
};
use crate::model::{
    AftermathBehaviorRecoveryService, AgendaBehavior, AgendaBehaviorFactionService, CardInstance,
    CardInstanceOmenDirectProviders, CardInstanceRecoveryData, CardType, ContinuityCardPolicy,
    EnhancementOrContingencyOrAftermath,
    EnhancementBehaviorRecoveryService, OpportunityOrRise, ZoneName, js,
};
use serde_json::{Value, json};
use std::borrow::Cow;

impl<'a> Reader<'a> {
    // ts: activeAgendaPolicies (stats.ts), the uncached read
    /// The agenda behaviors of the seat's face-up, unblanked agendas, in instance order.
    pub(crate) fn uncached_active_agenda_policies(
        &self,
        seat_id: &str,
    ) -> EngineResult<Vec<Cow<'static, AgendaBehavior>>> {
        let mut policies = Vec::new();
        for source in self.active_stat_sources() {
            if source.zone != ZoneName::Agenda
                || source.controller_seat != seat_id
                || source.face_down
                || self.card_text_blanked(source)?
            {
                continue;
            }
            let Some(definition) = self.effective_catalog_definition(source)? else {
                continue;
            };
            let reference = definition
                .behavior_refs_by_ruleset
                .get(&self.state.manifest.ruleset_id)
                .map(String::as_str);
            match get_behavior(reference)? {
                Some(Cow::Borrowed(behavior)) => {
                    policies.extend(behavior.agenda.as_deref().map(Cow::Borrowed));
                }
                Some(Cow::Owned(behavior)) => policies.extend(behavior.agenda.map(|agenda| Cow::Owned(*agenda))),
                None => {}
            }
        }
        Ok(policies)
    }
}

/// What `omenDirectValues` returns, by ID, so the state can be changed while it is used.
struct OmenValue {
    source: String,
    seat: String,
    raw: i64,
}

fn owned_values(values: Vec<OmenDirectValue<'_>>) -> EngineResult<Vec<OmenValue>> {
    values
        .into_iter()
        .map(|value| {
            Ok(OmenValue {
                source: value.source.id.clone(),
                seat: value.seat.seat_id.clone(),
                raw: safe_integer(value.raw.0, "omenDirectProviders.raw")?,
            })
        })
        .collect()
}

impl Engine {
    fn card_mut(&mut self, id: &str) -> EngineResult<&mut CardInstance> {
        self.state
            .instances
            .get_mut(id)
            .ok_or_else(|| EngineError::Rejected(format!("Missing instance {id}.")))
    }

    // ts: Engine.omenPrimeDirectProviders
    /// Record each direct rating source's first value for its seat, so later changes are deltas.
    pub(crate) fn omen_prime_direct_providers(&mut self) -> EngineResult<()> {
        for value in owned_values(self.omen_direct_values(None)?)? {
            let source = self.card_mut(&value.source)?;
            let generation = source.entry_generation;
            let grants = source.omen_direct_providers.get_or_insert_with(Vec::new);
            if !grants
                .iter()
                .any(|grant| grant.seat == value.seat && grant.generation == generation)
            {
                grants.push(CardInstanceOmenDirectProviders {
                    seat: value.seat,
                    generation,
                    raw: value.raw,
                    canceled: 0,
                });
            }
        }
        Ok(())
    }

    // ts: Engine.omenDirectCanceled
    /// The part of the direct ratings that Outfoxed cancelled. A rise asks `omenBeforeGain`.
    fn omen_direct_canceled(&mut self, values: Vec<OmenValue>) -> EngineResult<i64> {
        let mut canceled = 0;
        for value in values {
            let source = self.card_mut(&value.source)?;
            let generation = source.entry_generation;
            let grants = source.omen_direct_providers.get_or_insert_with(Vec::new);
            let index = match grants
                .iter()
                .position(|grant| grant.seat == value.seat && grant.generation == generation)
            {
                Some(index) => index,
                None => {
                    grants.push(CardInstanceOmenDirectProviders {
                        seat: value.seat.clone(),
                        generation,
                        raw: 0,
                        canceled: 0,
                    });
                    grants.len() - 1
                }
            };
            let change = value.raw - at_mut(grants, index, "scheduled influence grant")?.raw;
            let accepted = if change > 0 {
                safe_integer(
                    self.omen_before_gain(Some(&value.source), &value.seat, change as f64, true, None)?,
                    "omenBeforeGain",
                )?
            } else {
                0
            };
            let source = self.card_mut(&value.source)?;
            let grants = source.omen_direct_providers.get_or_insert_with(Vec::new);
            let grant = at_mut(grants, index, "scheduled influence grant")?;
            if change < 0 {
                grant.canceled = (grant.canceled + change).max(0);
            } else if change > 0 {
                grant.canceled += change - accepted;
            }
            grant.raw = value.raw;
            canceled += grant.canceled;
        }
        Ok(canceled)
    }

    // ts: Engine.omenSources
    pub(crate) fn omen_sources(&self, kind: ContinuityCardPolicy) -> EngineResult<Vec<String>> {
        let mut sources = Vec::new();
        for card in self.state.instances.values() {
            if self.in_play(card)
                && card.face_down
                && !self.host_text_blanked(card)?
                && self.continuity_kind(card)? == Some(kind)
                && self.contingency_host_live(card).is_some()
                && self.payment_spendable(faction(&self.state, &card.controller_seat)?)?
                    >= self.agenda_round_fee(&card.controller_seat)?
            {
                sources.push(card.id.clone());
            }
        }
        Ok(sources)
    }

    // ts: Engine.omenSecondary
    /// The operations a revealed omen makes are final and belong to no conflict or aftermath.
    pub(super) fn omen_secondary(&mut self, run: impl FnOnce(&mut Self) -> EngineResult<()>) -> EngineResult<()> {
        let start = self.state.operations.len();
        let result = run(self);
        for operation in self.state.operations.iter_mut().skip(start) {
            operation.reversible = false;
            operation.conflict_id = None;
            operation.aftermath_play_id = None;
        }
        result
    }

    // ts: Engine.omenReveal
    pub(super) fn omen_reveal(&mut self, source_id: &str, key: Vec<Value>) -> EngineResult<()> {
        if self.continuity_kind(self.instance(source_id)?)? == Some(ContinuityCardPolicy::Zog) {
            // The same reveal with Zog!'s paid return to hand.
            return self.reveal_zog(source_id, key);
        }
        let controller = self.instance(source_id)?.controller_seat.clone();
        self.agenda_round_reveal(source_id, &controller)?;
        self.instance_mut(source_id)?.face_down = false;
        let name = self.def(self.instance(source_id)?)?.name.clone();
        self.log("public", &format!("{} reveals {name}.", self.name(&controller)), None)?;
        self.remove_instance(source_id, ZoneName::Discard)
    }

    /// The enhancements and aftermaths in play on a card.
    fn tunnel_attachments(&self, card_id: &str) -> EngineResult<Vec<String>> {
        let mut attached = Vec::new();
        for card in self.state.instances.values() {
            if card.attached_to.as_deref() == Some(card_id)
                && self.in_play(card)
                && match card.converted_card_type {
                    Some(converted) => converted != EnhancementOrContingencyOrAftermath::Contingency,
                    None => matches!(self.def(card)?.primary_type, CardType::Enhancement | CardType::Aftermath),
                }
            {
                attached.push(card.id.clone());
            }
        }
        Ok(attached)
    }

    // ts: Engine.omenBeforeDiscard
    /// A face-down Tunnel may move cards attached to a discarded character to its own host.
    pub(super) fn omen_before_discard(&mut self, card_id: &str) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        if !self.in_play(card) || self.def(card)?.primary_type != CardType::Character {
            return Ok(());
        }
        let (controller, generation) = (card.controller_seat.clone(), card.entry_generation);
        for source_id in self.omen_sources(ContinuityCardPolicy::Tunnel)? {
            let source = self.instance(&source_id)?;
            let Some(host) = self.contingency_host_live(source).filter(|host| host.id != card_id) else {
                continue;
            };
            if source.controller_seat != controller {
                continue;
            }
            let (host_id, host_generation) = (host.id.clone(), host.entry_generation);
            let definition = self.def(host)?;
            let psi = self.reader().current_ability(host, &definition, crate::model::AbilityName::Psi)?;
            let capacity = safe_integer((psi / 4.0).floor(), "omenBeforeDiscard")?;
            if capacity <= 0 || self.tunnel_attachments(card_id)?.is_empty() {
                continue;
            }
            let key = vec![
                json!(card_id), json!(generation), json!(host_id), json!(host_generation), json!(self.state.turn),
            ];
            let options = vec![
                json!({"id": "decline", "label": "Do not transfer attached cards"}),
                json!({"id": "reveal", "label": format!("Reveal and transfer up to {capacity} attached cards")}),
            ];
            let answer =
                self.continuity_rule_decision(&controller, &source_id, "omen-tunnel", key.clone(), options, false)?;
            if answer.as_deref() != Some("reveal") {
                continue;
            }
            self.omen_reveal(&source_id, key.clone())?;
            for step in 0..capacity {
                let candidates = self.tunnel_attachments(card_id)?;
                if candidates.is_empty() {
                    break;
                }
                let mut options = vec![json!({"id": "done", "label": "Finish transferring"})];
                for id in &candidates {
                    options.push(json!({"id": id, "label": self.def(self.instance(id)?)?.name}));
                }
                let mut parts = key.clone();
                parts.push(json!(step));
                let answer = self.continuity_rule_decision(
                    &controller, &source_id, "omen-tunnel-transfer", parts, options, false,
                )?;
                let Some(moved) = answer.filter(|id| !id.is_empty() && id != "done") else {
                    break;
                };
                if !candidates.contains(&moved) {
                    return Err(EngineError::Rejected(
                        "Choose a currently attached aftermath or enhancement.".to_owned(),
                    ));
                }
                self.attach_with_mark_gain(&moved, &host_id)?;
                let host_generation = self.instance(&host_id)?.entry_generation;
                let moved = self.instance_mut(&moved)?;
                if let Some(selection) = moved.host_ability_selection.as_mut() {
                    selection.host_generation = host_generation;
                }
                if let Some(snapshot) = moved.host_ability_snapshot.as_mut() {
                    snapshot.host_generation = host_generation;
                }
                if let Some(control) = moved.aftermath_control.as_mut() {
                    control.host_generation = host_generation;
                }
            }
            // Each seat reveals at most one, and only this controller qualifies.
            return Ok(());
        }
        Ok(())
    }

    // ts: Engine.omenBeforeGain
    /// Outfoxed may cancel an influence increase from an event, contingency or non-race agenda
    /// outside a conflict; the amount accepted, 0 when cancelled.
    pub(crate) fn omen_before_gain(
        &mut self,
        source_id: Option<&str>,
        recipient: &str,
        amount: f64,
        direct: bool,
        conflict_id: Option<&str>,
    ) -> EngineResult<f64> {
        let Some(source) = source_id.and_then(|id| self.state.instances.get(id)) else {
            return Ok(amount);
        };
        if amount <= 0.0
            || conflict_id.is_some()
            || (self.context.conflict_reward_context_id.is_some()
                && self.context.aftermath_play_context_id.is_none())
        {
            return Ok(amount);
        }
        let definition = self.def(source)?;
        let eligible = match source.converted_card_type {
            Some(converted) => converted == EnhancementOrContingencyOrAftermath::Contingency,
            None => match definition.primary_type {
                CardType::Event | CardType::Contingency => true,
                CardType::Agenda => definition.printed_race.as_deref().is_none_or(|race| race == "Neutral"),
                CardType::Character | CardType::Group | CardType::Fleet | CardType::Location
                | CardType::Enhancement | CardType::Conflict | CardType::Aftermath => false,
            },
        };
        if !eligible {
            return Ok(amount);
        }
        let (source_id, generation) = (source.id.clone(), source.entry_generation);
        for fox_id in self.omen_sources(ContinuityCardPolicy::Outfoxed)? {
            let fox = self.instance(&fox_id)?;
            let actor = fox.controller_seat.clone();
            let Some(host_id) = self.contingency_host_live(fox).map(|host| host.id.clone()) else {
                continue;
            };
            if actor == recipient {
                continue;
            }
            let key = vec![
                json!(source_id), json!(generation), json!(recipient),
                json!(safe_integer(amount, "omenBeforeGain")?), json!(direct),
                json!(self.state.operations.len()), json!(self.state.turn),
            ];
            let options = vec![
                json!({"id": "decline", "label": "Allow the influence increase"}),
                json!({"id": "reveal", "label": "Reveal Outfoxed to cancel this increase"}),
            ];
            let answer = self.continuity_rule_decision(&actor, &fox_id, "omen-outfoxed", key.clone(), options, false)?;
            if answer.as_deref() != Some("reveal") {
                continue;
            }
            self.omen_secondary(|engine| {
                engine.omen_reveal(&fox_id, key.clone())?;
                let marks = ["destiny", "conspiracy", "strife"]
                    .iter()
                    .map(|id| json!({"id": id, "label": format!("Gain a {id} Mark")}))
                    .collect();
                let mark = engine.continuity_rule_decision(&actor, &fox_id, "omen-outfoxed-mark", key, marks, false)?;
                if let Some(mark) = mark {
                    let op = literal(json!({"op": "addMark", "mark": mark, "amount": 1}))?;
                    engine.apply_ops(&actor, &fox_id, &[op], &[host_id])?;
                }
                Ok(())
            })?;
            return Ok(0.0);
        }
        Ok(amount)
    }

    // ts: Engine.reconcileServiceAttachments
    /// A Cult aftermath leaves a neutralized host; a Luxuries enhancement tracks its host's
    /// recovery goal and leaves once the host recovers from it.
    pub(crate) fn reconcile_service_attachments(&mut self) -> EngineResult<()> {
        let ids: Vec<String> = self.state.instances.keys().cloned().collect();
        for id in ids {
            let Some(source) = self.state.instances.get(&id) else {
                continue;
            };
            let Some(host_id) = source
                .attached_to
                .as_deref()
                .filter(|host| !host.is_empty())
            else {
                continue;
            };
            if !self.in_play(source) {
                continue;
            }
            let behavior = self.behavior(source)?;
            let enhancement = behavior
                .as_ref()
                .and_then(|behavior| behavior.enhancement.as_deref()?.recovery_service);
            let aftermath = behavior
                .as_ref()
                .and_then(|behavior| behavior.aftermath.as_deref()?.recovery_service);
            let Some(host) = self.state.instances.get(host_id) else {
                continue;
            };
            if !self.in_play(host) {
                continue;
            }
            let cult =
                enhancement.is_none() && aftermath == Some(AftermathBehaviorRecoveryService::Cult);
            if cult && host.neutralized {
                self.remove_instance(&id, ZoneName::Discard)?;
                continue;
            }
            if enhancement != Some(EnhancementBehaviorRecoveryService::Luxuries) {
                continue;
            }
            let blanked = self.host_text_blanked(source)?;
            let (host_generation, host_neutralized) = (host.entry_generation, host.neutralized);
            let source = self.card_mut(&id)?;
            if source
                .recovery_data
                .as_ref()
                .and_then(|data| data.host_generation)
                != Some(host_generation)
            {
                let goal = if host_neutralized { "missed" } else { "acting" };
                source.recovery_data = Some(Box::new(literal::<CardInstanceRecoveryData>(
                    json!({ "hostGeneration": host_generation, "goal": goal }),
                )?));
            }
            if let Some(data) = source.recovery_data.as_mut() {
                if host_neutralized && data.goal.as_deref() == Some("acting") {
                    data.goal = Some(if blanked { "missed" } else { "healing" }.to_owned());
                }
                if !host_neutralized && matches!(data.goal.as_deref(), Some("healing" | "missed")) {
                    self.remove_instance(&id, ZoneName::Discard)?;
                }
            }
        }
        Ok(())
    }

    // ts: Engine.reconcileDirectRating
    /// Bring each seat's influence rating in line with the direct rating bonuses the board grants
    /// (character and Eye bonuses, host-controller influence, Rise aftermaths, sponsor bonuses
    /// and per-location agendas), less what Outfoxed cancelled.
    pub(crate) fn reconcile_direct_rating(&mut self) -> EngineResult<()> {
        // The declaration is suspended; its captured root command will reconcile on replay.
        let suspended = self
            .state
            .pending
            .as_ref()
            .is_some_and(|pending| pending.flow() == Some("continuity-rule-choice"))
            && self
                .state
                .continuity_rule_choice
                .as_ref()
                .is_some_and(|choice| choice.kind.starts_with("omen-outfoxed"));
        if suspended {
            return Ok(());
        }
        self.reconcile_service_attachments()?;
        self.reconcile_finite_influence()?;
        // Rating reconciliation changes faction fields, never membership of this board list.
        let board: Vec<String> = self
            .state
            .instances
            .values()
            .filter(|source| self.in_play(source))
            .map(|source| source.id.clone())
            .collect();
        for seat_index in 0..self.state.factions.len() {
            let (seat_id, race) = {
                let seat = at(&self.state.factions, seat_index, "direct rating seat")?;
                (seat.seat_id.clone(), seat.race.clone())
            };
            let (mut character_bonus, mut host_bonus, mut retained, mut sponsor_bonus) =
                (0.0, 0.0, 0.0, 0.0);
            for id in &board {
                let source = self
                    .state
                    .instances
                    .get(id)
                    .ok_or_else(|| EngineError::Rejected(format!("Missing instance {id}.")))?;
                let behavior = self.behavior(source)?;
                let own = source.controller_seat == seat_id;
                let eye = if own
                    && behavior
                        .as_ref()
                        .and_then(|behavior| behavior.agenda.as_deref()?.faction_service)
                        == Some(AgendaBehaviorFactionService::Eye)
                {
                    active_factions(&self.state)
                        .filter(|rival| rival.seat_id != seat_id && rival.unrest >= 4)
                        .count() as f64
                } else {
                    0.0
                };
                // `(own && !uncontrolledGlobal && bonus) || eye`: a falsy bonus gives the Eye count.
                let direct = behavior
                    .as_ref()
                    .and_then(|behavior| behavior.character.as_deref()?.direct_influence_rating_bonus)
                    .map_or(0.0, |bonus| bonus.0);
                let character =
                    if own && source.uncontrolled_global != Some(true) && js::truthy_number(direct)
                    {
                        direct
                    } else {
                        eye
                    };
                let host_influence = behavior
                    .as_ref()
                    .and_then(|behavior| behavior.enhancement.as_deref()?.host_controller_influence)
                    .map_or(0.0, |amount| amount.0);
                let host = source
                    .attached_to
                    .as_deref()
                    .filter(|host| !host.is_empty())
                    .and_then(|host| self.state.instances.get(host));
                let attached = !source.neutralized
                    && js::truthy_number(host_influence)
                    && host
                        .is_some_and(|host| host.controller_seat == seat_id && self.in_play(host));
                let rise = behavior
                    .as_ref()
                    .and_then(|behavior| behavior.aftermath.as_deref()?.benefit_settlement)
                    == Some(OpportunityOrRise::Rise);
                let sponsored = if own {
                    behavior
                        .as_ref()
                        .and_then(|behavior| {
                            behavior.enhancement.as_deref()?.direct_sponsor_rating_bonus
                        })
                        .map_or(0.0, |bonus| bonus.0)
                } else {
                    0.0
                };
                if !(js::truthy_number(character)
                    || attached
                    || rise
                    || js::truthy_number(sponsored))
                    || self.host_text_blanked(source)?
                {
                    continue;
                }
                character_bonus += character;
                if attached {
                    host_bonus += host_influence;
                }
                if rise && self.faction_enhancement_targets(source)?.contains(&seat_id) {
                    retained += source.aftermath_influence_amount.unwrap_or(0) as f64;
                }
                sponsor_bonus += sponsored;
            }
            let per_location: f64 = self
                .reader()
                .active_agenda_policies(&seat_id)?
                .iter()
                .map(|policy| {
                    policy
                        .direct_rating_per_own_race_location
                        .map_or(0.0, |n| n.0)
                })
                .sum();
            let locations = if per_location == 0.0 {
                0.0
            } else {
                let mut count = 0_u32;
                for card in controlled(&self.state.instances, &seat_id) {
                    if self.in_play(card)
                        && self.def(card)?.primary_type == CardType::Location
                        && self.loyal_to(card, Some(&race))?
                    {
                        count += 1;
                    }
                }
                per_location * f64::from(count)
            };
            let omen = owned_values(self.omen_direct_values(Some(&seat_id))?)?;
            let suppressed = self.omen_direct_canceled(omen)? as f64;
            let desired = character_bonus + host_bonus;
            let total = desired + retained + sponsor_bonus + locations - suppressed;
            let seat = at_mut(&mut self.state.factions, seat_index, "direct rating seat")?;
            let delta = total - seat.direct_rating_bonus_applied.unwrap_or(0) as f64;
            if js::truthy_number(delta) {
                let rating = js::max(3.0, seat.influence_rating as f64 + delta);
                seat.influence_rating = safe_integer(rating, "influenceRating")?;
                seat.applied_influence = seat.applied_influence.min(seat.influence_rating);
            }
            seat.direct_rating_bonus_applied =
                Some(safe_integer(total, "directRatingBonusApplied")?);
        }
        Ok(())
    }
}
