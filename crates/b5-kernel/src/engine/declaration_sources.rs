//! Conflicts that cards in play, or returning from play, let a seat declare: the victory agendas,
//! Nanotech Plague's repeat, perpetual war, and enhancements discarded by winning a conflict. At a
//! Standstill's cost and Corporations Go On's protection apply to these and other declarations.

use super::{
    Engine,
    attack_choices::rejected,
    error::EngineResult,
    helpers::{active_factions, controlled, faction, literal},
};
use crate::model::{
    AftermathBehaviorGeneratedDiscardConflict, CardInstance, CardType, ConflictStateOrigin,
    ConflictStateRecurringKind, ConflictStateStatus, ContinuityCardPolicy,
    EnhancementBehaviorGeneratedDiscardConflict, EnhancementOrContingencyOrAftermath, PendingChoice, PhaseName,
    ZoneName,
};
use serde_json::{Map, Value, json};

fn counter(card: &CardInstance, key: &str) -> Option<i64> {
    card.effect_counters.as_ref()?.get(key).copied()
}

/// The card id, entry generation and last part of `prefix:<id>:<generation>[:<rest>]`.
pub(super) fn option_entry(option: &str) -> (&str, Option<i64>, &str) {
    let mut parts = option.split(':').skip(1);
    let id = parts.next().unwrap_or_default();
    let generation = parts.next().and_then(|part| part.parse().ok());
    (id, generation, parts.next().unwrap_or_default())
}

impl Engine {
    fn stamp_turn(&mut self, id: &str, key: &str) -> EngineResult<()> {
        let turn = self.state.turn;
        self.instance_mut(id)?.effect_counters.get_or_insert_default().insert(key.to_owned(), turn)?;
        Ok(())
    }

    // ts: Engine.agendaVictorySources
    pub(super) fn agenda_victory_sources(
        &self,
        kind: ContinuityCardPolicy,
        actor: Option<&str>,
    ) -> EngineResult<Vec<&CardInstance>> {
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if source.zone == ZoneName::Agenda
                && !source.face_down
                && !source.neutralized
                && actor.is_none_or(|actor| source.controller_seat == actor)
                && self.continuity_kind(source)? == Some(kind)
                && !self.host_text_blanked(source)?
            {
                sources.push(source);
            }
        }
        Ok(sources)
    }

    // ts: Engine.agendaVictoryPeopleTargets
    pub(super) fn agenda_victory_people_targets(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let race = &faction(&self.state, actor)?.race;
        let mut targets = Vec::new();
        for card in self.state.instances.values() {
            if self.in_play(card)
                && (!card.face_down || card.neutralized)
                && card.converted_card_type.is_none()
                && matches!(self.def(card)?.primary_type, CardType::Character | CardType::Fleet)
                && self.loyal_to(card, Some(race))?
                && !self.effect_untargetable(card)?
            {
                targets.push(card);
            }
        }
        Ok(targets)
    }

    /// Whether an At a Standstill on the ambassador makes this seat rotate an Inner Circle
    /// character to initiate.
    fn standstill_gate(&self, actor: &str, live: fn(&CardInstance) -> bool) -> EngineResult<bool> {
        let Some(ambassador) = self.ambassador_card(faction(&self.state, actor)?) else {
            return Ok(false);
        };
        for attached in self.state.instances.values() {
            if attached.attached_to.as_deref() == Some(ambassador.id.as_str())
                && !attached.neutralized
                && live(attached)
                && self.behavior(attached)?.is_some_and(|b| {
                    b.aftermath.as_ref().is_some_and(|a| a.host_faction_must_rotate_ic_to_initiate == Some(true))
                })
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn ready_inner_circle(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut ready = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if card.zone == ZoneName::InnerCircle
                && !card.rotated
                && !card.neutralized
                && self.def(card)?.primary_type == CardType::Character
            {
                ready.push(card);
            }
        }
        Ok(ready)
    }

    // ts: Engine.payStandstillInitiateCost
    pub(super) fn pay_standstill_initiate_cost(&mut self, actor: &str) -> EngineResult<()> {
        if !self.standstill_gate(actor, |card| matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle))? {
            return Ok(());
        }
        let ambassador = faction(&self.state, actor)?.ambassador_instance_id.as_deref();
        let ready = self.ready_inner_circle(actor)?;
        let pick = ready.iter().find(|card| ambassador == Some(card.id.as_str())).or_else(|| ready.first());
        let Some(pick) = pick else {
            return rejected("At a Standstill requires a ready Inner Circle character to rotate.");
        };
        let (id, seat, name) = (pick.id.clone(), pick.controller_seat.clone(), self.def(pick)?.name.clone());
        self.rotate_for_cost(&id, &seat)?;
        self.log("public", &format!("{} rotates {name} (At a Standstill).", self.name(actor)), None)
    }

    // ts: Engine.controlConverted("alien")
    /// The Alien Takeover aftermaths in play.
    pub(super) fn alien_takeovers(&self) -> EngineResult<Vec<&CardInstance>> {
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            let alien = self.behavior(source)?.is_some_and(|behavior| {
                behavior.aftermath.as_ref().is_some_and(|aftermath| {
                    aftermath.conflict_control == Some(crate::model::AftermathBehaviorConflictControl::Alien)
                })
            });
            if !alien || !self.in_play(source) || source.face_down || self.host_text_blanked(source)? {
                continue;
            }
            let aftermath = match source.converted_card_type {
                Some(kind) => kind == EnhancementOrContingencyOrAftermath::Aftermath,
                None => self.def(source)?.primary_type == CardType::Aftermath,
            };
            if aftermath {
                sources.push(source);
            }
        }
        Ok(sources)
    }

    /// The factions an Alien Takeover conflict of `actor` may target.
    fn alien_targets(&self, actor: &str) -> EngineResult<Vec<String>> {
        let mut targets = Vec::new();
        for target in active_factions(&self.state) {
            if target.seat_id != actor
                && self.isa_declaration_allowed(
                    actor, "leadership", "conflict.alien-takeover", Some(&target.seat_id), None,
                )?
            {
                targets.push(target.seat_id.clone());
            }
        }
        Ok(targets)
    }

    // ts: Engine.alienDeclarations
    pub(super) fn alien_declarations(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut options = Vec::new();
        let seat = faction(&self.state, actor)?;
        if self.state.phase != PhaseName::Conflict
            || seat.conflict_declared
            || self.no_conflicts_rule()
            || self.only_initiator_blocks(actor)
            || !self.agenda_victory_standstill_allowed(actor)?
        {
            return Ok(options);
        }
        for source in self.alien_takeovers()? {
            if source.enhanced_faction_seat.as_deref() != Some(actor)
                || source.rotated
                || source.neutralized
                || self.stored_conflict_forbidden(actor, &*self.def(source)?)?
                || self.action_banned(source, "alien-declare")?
                || !self.can_rotate_card_for_cost(source)?
                || self.payment_spendable(seat)? < self.host_rotate_influence_cost(source)?
                || self.alien_targets(actor)?.is_empty()
            {
                continue;
            }
            options.push(json!({
                "id": format!("alien-declare:{}:{}", source.id, source.entry_generation),
                "label": "Rotate Alien Takeover to initiate a Leadership conflict",
            }));
        }
        Ok(options)
    }

    // ts: Engine.declareAlien
    pub(super) fn declare_alien(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let (id, generation, _) = option_entry(option);
        let offered = self.state.instances.get(id).is_some_and(|source| Some(source.entry_generation) == generation)
            && self.alien_declarations(actor)?.iter()
                .any(|choice| choice.get("id").and_then(Value::as_str) == Some(option));
        if !offered {
            return rejected("That Alien Takeover declaration changed.");
        }
        let options = self.alien_targets(actor)?.into_iter()
            .map(|seat| json!({"id": seat, "label": self.name(&seat)}))
            .collect();
        let parts = vec![json!(self.state.turn), json!(actor)];
        let target = self.continuity_rule_decision(actor, id, "alien-target", parts, options, false)?;
        let Some(target) = target.filter(|target| !target.is_empty()) else {
            return rejected("Choose another faction.");
        };
        self.pay_standstill_initiate_cost(actor)?;
        self.rotate_for_cost(id, actor)?;
        self.begin_card_action(id, "alien-declare")?;
        let source = self.instance(id)?;
        let mut transfer = literal::<Map<String, Value>>(json!({
            "sourceId": source.id, "generation": source.entry_generation, "from": actor,
        }))?;
        if let Some(stamp) = source.alien_transfer_stamp.as_ref() {
            transfer.insert("stamp".to_owned(), json!(stamp));
        }
        let generated = self.conflict_source(source)?;
        let partial = literal(json!({
            "generatedSource": generated, "origin": "aftermath", "initiatorSeat": actor, "type": "leadership",
            "cardInstanceId": null, "behaviorId": "conflict.alien-takeover", "faceDown": false, "resolveFirst": false,
            "rewardMargin": null, "multiSide": false, "war": false, "automaticOpposition": 0,
            "alternateParticipationAbilities": ["intrigue"], "alternateOppositionAbilities": ["intrigue"],
            "alienTransfer": transfer,
        }))?;
        let conflict = self.add_conflict(&partial)?;
        self.conflict_mut(&conflict)?.target_faction_seat = Some(target);
        self.faction_mut(actor)?.conflict_declared = true;
        self.state.cursor += 1;
        self.prompt_conflict()
    }

    // ts: Engine.agendaVictoryDeclarations
    pub(super) fn agenda_victory_declarations(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut options = Vec::new();
        if self.state.phase != PhaseName::Conflict
            || self.state.immediate_declaration.is_some()
            || self.no_conflicts_rule()
            || self.only_initiator_blocks(actor)
        {
            return Ok(options);
        }
        let turn = Some(self.state.turn);
        let declined = format!("agv-declined:{actor}");
        for source in self.agenda_victory_sources(ContinuityCardPolicy::PeopleFirst, Some(actor))? {
            if self.agenda_conflict_blocked(&source.id)?
                || counter(source, "people-declared") == turn
                || counter(source, &declined) == turn
                || self.agenda_victory_people_targets(actor)?.is_empty()
            {
                continue;
            }
            for kind in ["diplomacy", "intrigue"] {
                if self.isa_declaration_allowed(actor, kind, &format!("conflict.people-first-{kind}"), None, None)? {
                    options.push(json!({
                        "id": format!("declare-people-first:{}:{}:{kind}", source.id, source.entry_generation),
                        "label": format!("Our Own People First: {kind} conflict"),
                    }));
                }
            }
        }
        let feasts = self.agenda_victory_sources(ContinuityCardPolicy::Feast, None)?;
        if !feasts.is_empty()
            && self.at_war(actor)
            && !self
                .state
                .agenda_victory_feast_wars
                .iter()
                .flatten()
                .any(|war| war.actor == actor && Some(war.turn) == turn)
            && !self.war_conflict_enemy_seats(actor)?.is_empty()
            && self.war_targets_affordable(actor)?
        {
            for source in feasts {
                if !self.agenda_conflict_blocked(&source.id)? && counter(source, &declined) != turn {
                    options.push(json!({
                        "id": format!("declare-feast-war:{}:{}", source.id, source.entry_generation),
                        "label": "Declare Feast of Strife's additional War conflict",
                    }));
                }
            }
        }
        if !faction(&self.state, actor)?.conflict_declared {
            for source in self.agenda_victory_sources(ContinuityCardPolicy::Onslaught, Some(actor))? {
                // ts: Engine.agendaVictoryActionLegal, for Onslaught
                if !source.rotated
                    && !self.action_banned(source, "activate")?
                    && self.can_rotate_card_for_cost(source)?
                    && self.agenda_victory_ready_military(actor)? >= 50.0
                    && !self.agenda_conflict_blocked(&source.id)?
                    && self.isa_declaration_allowed(actor, "military", "conflict.onslaught", None, None)?
                    && self.agenda_victory_standstill_allowed(actor)?
                {
                    options.push(json!({
                        "id": format!("declare-onslaught:{}:{}", source.id, source.entry_generation),
                        "label": "Rotate Onslaught: initiate its Military conflict",
                    }));
                }
            }
        }
        Ok(options)
    }

    /// A decline stops this turn's extra wars and victory agenda conflicts.
    pub(super) fn decline_declaration_sources(&mut self, actor: &str) -> EngineResult<()> {
        let wars: Vec<String> = self.perpetual_war_sources(actor)?.into_iter().map(|card| card.id.clone()).collect();
        for id in wars {
            self.stamp_turn(&id, "extra-war-declined")?;
        }
        let mut agendas = self.agenda_victory_sources(ContinuityCardPolicy::PeopleFirst, Some(actor))?;
        agendas.extend(self.agenda_victory_sources(ContinuityCardPolicy::Feast, None)?);
        agendas.extend(self.agenda_victory_sources(ContinuityCardPolicy::Onslaught, Some(actor))?);
        let agendas: Vec<String> = agendas.into_iter().map(|card| card.id.clone()).collect();
        for id in agendas {
            self.stamp_turn(&id, &format!("agv-declined:{actor}"))?;
        }
        Ok(())
    }

    // ts: Engine.agendaVictoryDeclare
    /// Whether the option was one of the victory agendas' conflicts.
    pub(super) fn agenda_victory_declare(&mut self, actor: &str, option: &str) -> EngineResult<bool> {
        let prefix = option.split_once(':').map_or("", |(prefix, _)| prefix);
        if !matches!(prefix, "declare-people-first" | "declare-feast-war" | "declare-onslaught") {
            return Ok(false);
        }
        if !self
            .agenda_victory_declarations(actor)?
            .iter()
            .any(|choice| choice.get("id").and_then(Value::as_str) == Some(option))
        {
            return rejected("That agenda conflict permission changed.");
        }
        let (id, generation, kind) = option_entry(option);
        if prefix == "declare-feast-war" {
            let generated = self.conflict_source(self.instance(id)?)?;
            let war = literal(json!({"actor": actor, "turn": self.state.turn}))?;
            self.state.agenda_victory_feast_wars.get_or_insert_default().push(war);
            self.pay_standstill_initiate_cost(actor)?;
            self.state.repeat_conflict_seat = Some(actor.to_owned());
            let partial = literal(json!({
                "origin": "war", "generatedSource": generated,
                "agendaVictorySource": {"id": id, "generation": generation, "kind": "feast"},
                "initiatorSeat": actor, "type": "military", "cardInstanceId": null, "behaviorId": "conflict.war",
                "faceDown": false, "resolveFirst": false, "rewardMargin": null, "multiSide": false, "war": true,
                "automaticOpposition": 0, "additionalDeclaration": true,
            }))?;
            self.prompt_war_target(actor, partial)?;
            return Ok(true);
        }
        if prefix == "declare-onslaught" {
            self.pay_standstill_initiate_cost(actor)?;
            self.rotate_for_cost(id, actor)?;
            self.begin_card_action(id, "agenda-victory-declare")?;
            self.faction_mut(actor)?.conflict_declared = true;
            self.agenda_victory_create(actor, id, "military", "conflict.onslaught", None)?;
        } else if self.defer_now() {
            // Bug 12: declared now, its loyal target named at initiation.
            let behavior_id = format!("conflict.people-first-{kind}");
            let mut any = false;
            for target in self.agenda_victory_people_targets(actor)? {
                let seat = Some(target.controller_seat.as_str());
                if self.isa_declaration_allowed(actor, kind, &behavior_id, seat, Some(&target.id))? {
                    any = true;
                    break;
                }
            }
            if !any {
                return rejected("There is no loyal target.");
            }
            self.pay_standstill_initiate_cost(actor)?;
            self.stamp_turn(id, "people-declared")?;
            let conflict = self.agenda_victory_create(actor, id, kind, &behavior_id, None)?;
            let record = self.conflict_mut(&conflict)?;
            record.status = ConflictStateStatus::Declared;
            record.initiated_turn = None;
            record.target_pending = Some("people-first".to_owned());
            self.record_declaration_paid(actor, &conflict)?;
        } else {
            let behavior_id = format!("conflict.people-first-{kind}");
            let mut candidates = Vec::new();
            let mut options = Vec::new();
            for target in self.agenda_victory_people_targets(actor)? {
                let seat = Some(target.controller_seat.as_str());
                if self.isa_declaration_allowed(actor, kind, &behavior_id, seat, Some(&target.id))? {
                    candidates.push(target.id.clone());
                    options.push(json!({"id": target.id, "label": self.def(target)?.name}));
                }
            }
            let parts = vec![json!(self.state.turn), json!(kind)];
            let Some(target) = self.continuity_rule_decision(actor, id, "people-target", parts, options, false)?
            else {
                return Ok(true);
            };
            if !candidates.contains(&target) {
                return rejected("That loyal target changed.");
            }
            self.pay_standstill_initiate_cost(actor)?;
            self.stamp_turn(id, "people-declared")?;
            let conflict = self.agenda_victory_create(actor, id, kind, &behavior_id, Some(&target))?;
            self.finalize_isa_declaration(&conflict)?;
        }
        self.state.repeat_conflict_seat = Some(actor.to_owned());
        self.next_declaration()?;
        Ok(true)
    }

    // ts: Engine.agendaVictoryCreate
    /// Only Our Own People First names a target, and only its conflict is an additional one.
    fn agenda_victory_create(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: &str,
        behavior_id: &str,
        target: Option<&str>,
    ) -> EngineResult<String> {
        let partial = literal(json!({
            "origin": "agenda", "generatedSource": self.conflict_source(self.instance(source_id)?)?,
            "initiatorSeat": actor, "type": kind, "behaviorId": behavior_id, "cardInstanceId": null,
            "status": "initiated", "faceDown": false, "resolveFirst": false, "rewardMargin": null,
            "multiSide": false, "war": false, "automaticOpposition": 0, "additionalDeclaration": target.is_some(),
        }))?;
        let id = self.add_conflict(&partial)?;
        if let Some(target) = target {
            let generation = self.instance(target)?.entry_generation;
            let conflict = self.conflict_mut(&id)?;
            conflict.target_card_id = Some(target.to_owned());
            conflict.target_card_generation = Some(generation);
        }
        if self.defer_now() && (behavior_id == "conflict.onslaught" || target.is_none()) {
            if behavior_id != "conflict.onslaught" {
                return Ok(id);
            }
            let conflict = self.conflict_mut(&id)?;
            conflict.status = ConflictStateStatus::Declared;
            conflict.initiated_turn = None;
            conflict.target_pending = Some("agenda-victory".to_owned());
            self.record_declaration_paid(actor, &id)?;
            return Ok(id);
        }
        self.apply_initiation_support(&id)?;
        Ok(id)
    }

    // ts: Engine.recurringPlagueChoices
    pub(super) fn recurring_plague_choices(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut choices = Vec::new();
        if self.state.phase != PhaseName::Conflict || self.no_conflicts_rule() || self.only_initiator_blocks(actor) {
            return Ok(choices);
        }
        let turn = self.state.turn;
        for card in self.hand(actor)? {
            let Some(plague) = card.plague_return.as_ref() else {
                continue;
            };
            if plague.turn == turn
                && plague.generation == card.entry_generation
                && !crate::model::js::truthy_str(plague.used_conflict_id.as_deref())
                && counter(card, "plague-declined") != Some(turn)
                && self.behavior(card)?.is_some_and(|b| {
                    b.conflict
                        .as_ref()
                        .is_some_and(|c| c.recurring_kind == Some(ConflictStateRecurringKind::Plague))
                })
                && plague.target != actor
                && active_factions(&self.state).any(|seat| seat.seat_id == plague.target)
                && !self.blocked_military(actor, Some(&plague.target))?
                && self.isa_declaration_allowed(
                    actor,
                    "military",
                    "conflict.nanotech-plague",
                    Some(&plague.target),
                    None,
                )?
            {
                choices.push(card);
            }
        }
        Ok(choices)
    }

    pub(super) fn decline_plague_repeats(&mut self, actor: &str) -> EngineResult<()> {
        let cards: Vec<String> =
            self.recurring_plague_choices(actor)?.into_iter().map(|card| card.id.clone()).collect();
        for id in cards {
            self.stamp_turn(&id, "plague-declined")?;
        }
        Ok(())
    }

    // ts: Engine.recurringPlagueDeclare
    pub(super) fn recurring_plague_declare(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        let plague = self
            .recurring_plague_choices(actor)?
            .into_iter()
            .find(|card| card.id == id)
            .and_then(|card| card.plague_return.clone());
        let Some(mut plague) = plague else {
            return rejected("That exact next-turn Nanotech return is unavailable.");
        };
        self.move_zone(id, ZoneName::Support)?;
        let card = self.instance_mut(id)?;
        card.controller_seat = actor.to_owned();
        card.face_down = true;
        let partial = literal(json!({
            "origin": "card", "initiatorSeat": actor, "type": "military", "cardInstanceId": id,
            "behaviorId": "conflict.nanotech-plague", "faceDown": true, "resolveFirst": false, "rewardMargin": null,
            "multiSide": false, "war": false, "automaticOpposition": 0, "initiationTextCostPaid": true,
            "additionalDeclaration": true, "agendaRoundSeparateReveal": true,
        }))?;
        let conflict = self.add_conflict(&partial)?;
        if self.defer_now() {
            self.conflict_mut(&conflict)?.target_pending = Some("plague".to_owned());
        } else {
            self.conflict_mut(&conflict)?.target_faction_seat = Some(plague.target.clone());
        }
        let card = self.instance_mut(id)?;
        plague.generation = card.entry_generation;
        plague.used_conflict_id = Some(conflict);
        card.plague_return = Some(plague);
        self.state.repeat_conflict_seat = Some(actor.to_owned());
        self.next_declaration()
    }

    /// An enhancement in play that gives this seat an extra war after a conflict card.
    fn perpetual_war_source(&self, source: &CardInstance, actor: &str) -> EngineResult<bool> {
        Ok(source.converted_card_type == Some(EnhancementOrContingencyOrAftermath::Enhancement)
            && self.in_play(source)
            && self.behavior(source)?.is_some_and(|b| {
                b.enhancement.as_ref().is_some_and(|e| e.extra_war_after_card_conflict == Some(true))
            })
            && !self.host_text_blanked(source)?
            && self.faction_enhancement_targets(source)?.iter().any(|seat| seat == actor))
    }

    // ts: Engine.perpetualWarSources
    pub(super) fn perpetual_war_sources(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut sources = Vec::new();
        let turn = Some(self.state.turn);
        if self.state.phase != PhaseName::Conflict
            || self.no_conflicts_rule()
            || self.only_initiator_blocks(actor)
            || !self.state.conflicts.iter().any(|conflict| {
                conflict.initiator_seat == actor
                    && conflict.declared_turn == turn
                    && conflict.origin == ConflictStateOrigin::Card
                    && conflict.status != ConflictStateStatus::Canceled
            })
        {
            return Ok(sources);
        }
        for source in self.state.instances.values() {
            if self.perpetual_war_source(source, actor)?
                && counter(source, "extra-war-used") != turn
                && counter(source, "extra-war-declined") != turn
                && !self.war_conflict_enemy_seats(actor)?.is_empty()
                && self.war_targets_affordable(actor)?
            {
                sources.push(source);
            }
        }
        Ok(sources)
    }

    // ts: the declare-perpetual-war branch of Engine.resolveDeclareWithBudgetQuote
    pub(super) fn declare_perpetual_war(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let (id, generation, _) = option_entry(option);
        if !self
            .perpetual_war_sources(actor)?
            .iter()
            .any(|source| source.id == id && Some(source.entry_generation) == generation)
        {
            return rejected("That additional war permission changed.");
        }
        self.pay_standstill_initiate_cost(actor)?;
        self.stamp_turn(id, "extra-war-used")?;
        let partial = literal(json!({
            "origin": "war", "initiatorSeat": actor, "type": "military", "cardInstanceId": null,
            "behaviorId": "conflict.war", "faceDown": false, "resolveFirst": false, "rewardMargin": null,
            "multiSide": false, "war": true, "automaticOpposition": 0, "additionalDeclaration": true,
            "perpetualSource": {"id": id, "generation": generation},
        }))?;
        self.prompt_war_target(actor, partial)
    }

    /// The source checks of `resolveWarTarget`: an extra war still needs its permission.
    pub(super) fn check_war_permission(&self, actor: &str, partial: &Map<String, Value>) -> EngineResult<()> {
        let live = |reference: &Value| {
            self.state
                .instances
                .get(reference.get("id").and_then(Value::as_str)?)
                .filter(|card| reference.get("generation").and_then(Value::as_i64) == Some(card.entry_generation))
        };
        if let Some(reference) = partial.get("agendaVictorySource") {
            let permitted = match live(reference) {
                Some(source) => {
                    reference.get("kind").and_then(Value::as_str) == Some("feast")
                        && self
                            .agenda_victory_sources(ContinuityCardPolicy::Feast, None)?
                            .iter()
                            .any(|card| card.id == source.id)
                        && !self.agenda_conflict_blocked(&source.id)?
                }
                None => false,
            };
            if !permitted {
                return rejected("The Feast of Strife war permission changed.");
            }
        }
        if let Some(reference) = partial.get("perpetualSource") {
            let permitted = match live(reference) {
                Some(source) => self.perpetual_war_source(source, actor)?,
                None => false,
            };
            if !permitted {
                return rejected("That additional war source changed.");
            }
        }
        Ok(())
    }

    // ts: Engine.generatedDiscardSpec
    /// Outer `None` without a permission; inner `None` for the plain `true` permission.
    pub(super) fn generated_discard_spec(
        &self,
        source: &CardInstance,
    ) -> EngineResult<Option<Option<AftermathBehaviorGeneratedDiscardConflict>>> {
        use EnhancementBehaviorGeneratedDiscardConflict as Spec;
        let Some(behavior) = self.behavior(source)? else {
            return Ok(None);
        };
        Ok(match behavior.enhancement.as_ref().and_then(|effect| effect.generated_discard_conflict.as_ref()) {
            Some(Spec::Bool(allowed)) => allowed.then_some(None),
            Some(Spec::Object(spec)) => Some(Some(spec.clone())),
            None if source.converted_card_type == Some(EnhancementOrContingencyOrAftermath::Aftermath) => {
                behavior.aftermath.as_ref().and_then(|effect| effect.generated_discard_conflict.clone()).map(Some)
            }
            None => None,
        })
    }

    // ts: the declare-discard branch of Engine.resolveDeclareWithBudgetQuote
    pub(super) fn prompt_generated_discard(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let (id, generation, _) = option_entry(option);
        let legal = match self.state.instances.get(id) {
            Some(source) => {
                Some(source.entry_generation) == generation
                    && self.in_play(source)
                    && !self.host_text_blanked(source)?
                    && self.generated_discard_spec(source)?.is_some()
            }
            None => false,
        };
        if !legal {
            return rejected("That generated conflict source changed.");
        }
        let options: Vec<Value> = self
            .generated_discard_types(actor, self.instance(id)?)?
            .into_iter()
            .map(|kind| json!({"id": kind, "label": kind}))
            .collect();
        let resume = literal(json!({
            "flow": "generated-discard-type", "sourceId": id, "sourceGeneration": generation,
        }))?;
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Choose the generated conflict's ability type.",
                "publicPrompt": format!("{} is choosing a conflict type.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: the generated-discard-type answer of Engine.resolveOptionNative
    pub(super) fn finish_generated_discard(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let id = pending.resume.get("sourceId").and_then(Value::as_str).unwrap_or_default();
        let generation = pending.resume.get("sourceGeneration").and_then(Value::as_i64);
        let source = self.state.instances.get(id).filter(|source| Some(source.entry_generation) == generation);
        let Some(source) = source else {
            return rejected("That generated conflict source changed.");
        };
        if !self.generated_discard_types(actor, source)?.iter().any(|kind| kind == option) {
            return rejected("That generated conflict source changed.");
        }
        let spec = self.generated_discard_spec(source)?.flatten();
        let aftermath = self.behavior(source)?.is_some_and(|b| b.aftermath.is_some());
        let host = source
            .attached_to
            .as_deref()
            .and_then(|host| self.state.instances.get(host))
            .filter(|_| spec.as_ref().is_some_and(|spec| spec.host_military == Some(true)))
            .map(|host| json!({"id": host.id, "generation": host.entry_generation}));
        let partial = literal(json!({
            "generatedSource": self.conflict_source(source)?,
            "origin": if aftermath { "aftermath" } else { "enhancement" }, "initiatorSeat": actor,
            "type": option, "cardInstanceId": null, "behaviorId": "enhancement.generated-discard",
            "alternateParticipationAbilities": [], "locationsCapturedIds": [], "locationsNeutralizedIds": [],
            "revealedCardId": null, "faceDown": false, "resolveFirst": false, "rewardMargin": null,
            "multiSide": false, "war": false,
            "automaticOpposition": spec.map_or(json!(0), |spec| json!(spec.automatic_opposition)),
            "discardSourceOnWin": {"id": id, "generation": generation},
        }))?;
        let conflict = self.add_conflict(&partial)?;
        if let Some(host) = host {
            let conflict = self.conflict_mut(&conflict)?;
            conflict.host_military_opposition = Some(literal(host)?);
            conflict.target_card_id = Some(id.to_owned());
            conflict.target_card_generation = generation;
        }
        self.next_declaration()
    }

    // ts: Engine.corporateProtection, with timingEnhancements
    pub(crate) fn corporate_protection(&self, seat_id: &str, race_wide: bool) -> EngineResult<bool> {
        let locations = |seat: &str| -> EngineResult<usize> {
            let mut count = 0;
            for card in controlled(&self.state.instances, seat) {
                if self.in_play(card) && self.def(card)?.primary_type == CardType::Location {
                    count += 1;
                }
            }
            Ok(count)
        };
        'sources: for source in self.state.instances.values() {
            if !self.in_play(source)
                || source.face_down
                || source.neutralized
                || !self
                    .behavior(source)?
                    .is_some_and(|b| b.enhancement.as_ref().is_some_and(|e| e.corporations_go_on == Some(true)))
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let targets = self.faction_enhancement_targets(source)?;
            let Some(beneficiary) = targets.first() else {
                continue;
            };
            let covered = if race_wide {
                self.political_race(faction(&self.state, beneficiary)?)
                    == self.political_race(faction(&self.state, seat_id)?)
            } else {
                beneficiary == seat_id
            };
            if !covered {
                continue;
            }
            let held = locations(beneficiary)?;
            for seat in active_factions(&self.state) {
                if seat.seat_id != *beneficiary && held <= locations(&seat.seat_id)? {
                    continue 'sources;
                }
            }
            return Ok(true);
        }
        Ok(false)
    }
}
