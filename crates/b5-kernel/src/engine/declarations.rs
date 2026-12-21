//! The Conflict Round's declaration prompt (`Engine.promptConflict`) and the reads that build its
//! options (gameplay spine, milestone 1).
//!
//! Each option family is translated where a starting board reaches it and guarded elsewhere: a
//! guard returns "no options" only when a necessary condition of the TypeScript predicate fails,
//! and `Unsupported` otherwise. The TypeScript predicates are pure, so testing a necessary
//! condition first gives the same answer as TypeScript's evaluation order.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, active_factions, faction},
};
use crate::model::{
    DeckDeclarationUses,
    DeckDeclaration,
    HiddenAgentSchedule, HiddenAgentScheduleStack,
    AgendaBehaviorAgendaRoundPolicy, CardInstance, CardType, ConflictStateStatus,
    ContinuityCardPolicy, FactionStateFirstFreeDrawDeclaration, JsNumber, OngoingCardPolicy, PhaseName,
    PendingChoice, ProlongedTalksStage, TurnRuleKind, UnexpectedDeclaration, ZoneName,
};
use serde_json::{Map, Value, json};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum InspectionDeclaration {
    PsiCorps,
    UnderutilizedResources,
}

impl InspectionDeclaration {
    fn conflict_type(self) -> &'static str {
        match self {
            Self::PsiCorps => "psi",
            Self::UnderutilizedResources => "intrigue",
        }
    }

    pub(super) fn label(self) -> &'static str {
        match self {
            Self::PsiCorps => "Psi",
            Self::UnderutilizedResources => "Intrigue",
        }
    }

    fn behavior_id(self) -> &'static str {
        match self {
            Self::PsiCorps => "conflict.psi-corps-inspection",
            Self::UnderutilizedResources => "conflict.underutilized-resources",
        }
    }
}

impl Engine {
    /// `onlyInitiatorMayDeclareUntilTurn !== null && turn <= until && onlyInitiatorMayDeclareSeat !== actor`.
    /// A missing value (`undefined`) fails the comparison, as `null` fails the first test.
    pub(super) fn only_initiator_blocks(&self, actor: &str) -> bool {
        self.state
            .only_initiator_may_declare_until_turn
            .is_some_and(|until| (self.state.turn as f64) <= f64::from(until))
            && self.state.only_initiator_may_declare_seat.as_deref() != Some(actor)
    }

    pub(crate) fn no_conflicts_rule(&self) -> bool {
        !self.active_turn_rules(TurnRuleKind::NoConflicts).is_empty()
    }

    // ts: Engine.printedConflictKind
    pub(super) fn printed_conflict_kind(&self, source: &CardInstance) -> EngineResult<Option<&'static str>> {
        use crate::model::{
            CharacterBehaviorAdditionalConflictSource as Character,
            EnhancementBehaviorAdditionalConflictSource as Enhancement,
            GroupBehaviorAdditionalConflictSource as Group,
        };
        let Some(behavior) = self.behavior(source)? else {
            return Ok(None);
        };
        Ok(behavior
            .character
            .as_ref()
            .and_then(|c| c.additional_conflict_source)
            .map(|kind| match kind {
                Character::Arthur => "arthur",
                Character::Sebastian => "sebastian",
            })
            .or_else(|| {
                behavior
                    .group
                    .as_ref()
                    .and_then(|g| g.additional_conflict_source)
                    .map(|Group::MediaCircus| "media-circus")
            })
            .or_else(|| {
                behavior
                    .enhancement
                    .as_ref()
                    .and_then(|e| e.additional_conflict_source)
                    .map(|Enhancement::Knowledge| "knowledge")
            }))
    }

    // ts: Engine.resolveDeclare, declare-printed
    pub(super) fn begin_printed_conflict(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That additional conflict source is not legal.".to_owned());
        let (id, generation) = option.strip_prefix("declare-printed:")
            .and_then(|value| value.rsplit_once(':')).ok_or_else(changed)?;
        let source = self.state.instances.get(id).ok_or_else(changed)?;
        if generation.parse::<i64>().ok() != Some(source.entry_generation)
            || !self.can_declare_printed_conflict(actor, source)?
        {
            return Err(changed());
        }
        let kind = self.printed_conflict_kind(source)?.ok_or_else(changed)?;
        if kind == "arthur" || kind == "knowledge" || self.defer_now() {
            let id = id.to_owned();
            return self.finish_printed_conflict(actor, &id, None);
        }
        let source_generation = source.entry_generation;
        let mut options = Vec::new();
        let mut entries = Map::new();
        for card in self.printed_conflict_target_cards(kind)? {
            options.push(json!({"id": card.id, "label": self.def(card)?.name}));
            entries.insert(card.id.clone(), json!(card.entry_generation));
        }
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "target", "optional": false, "visibility": "public",
                "prompt": "Choose the additional conflict's character target.",
                "publicPrompt": format!("{} is choosing a character.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            super::helpers::literal(json!({
                "flow": "printed-conflict-target", "sourceId": id,
                "generation": source_generation, "entries": entries,
            }))?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    fn answer_printed_conflict_target(
        &mut self, actor: &str, target: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That additional conflict entry changed.".to_owned());
        let id = pending.resume.get("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let source = self.state.instances.get(id).ok_or_else(changed)?;
        let card = self.state.instances.get(target).ok_or_else(changed)?;
        if pending.resume.get("generation").and_then(Value::as_i64) != Some(source.entry_generation)
            || pending.resume.get("entries").and_then(|entries| entries.get(target))
                .and_then(Value::as_i64) != Some(card.entry_generation)
        {
            return Err(changed());
        }
        let id = id.to_owned();
        self.finish_printed_conflict(actor, &id, Some(target))
    }

    // ts: Engine.finishPrintedConflict
    pub(super) fn finish_printed_conflict(
        &mut self, actor: &str, source_id: &str, target: Option<&str>,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That additional conflict source changed.".to_owned());
        if let Some(named) = self.initiating_conflict(Some("printed")) {
            let source = self.state.instances.get(source_id).ok_or_else(changed)?;
            let kind = self.printed_conflict_kind(source)?.ok_or_else(changed)?;
            let card = target.and_then(|id| self.state.instances.get(id));
            let legal = card.is_some_and(|card| {
                self.printed_conflict_target_cards(kind).is_ok_and(|cards| cards.iter().any(|c| c.id == card.id))
            });
            let Some(card) = card.filter(|_| legal && self.conflict(&named).is_ok_and(|c| c.initiator_seat == actor))
            else {
                return Err(EngineError::Rejected("Choose a legal character target.".to_owned()));
            };
            let (card_id, generation, name) = (card.id.clone(), card.entry_generation, self.def(card)?.name.clone());
            let conflict = self.conflict_mut(&named)?;
            conflict.target_card_id = Some(card_id);
            conflict.target_card_generation = Some(generation);
            let message = format!("{} targets {name}.", self.name(actor));
            self.log("public", &message, None)?;
            self.complete_named_target(&named)?;
            return self.prompt_conflict();
        }
        let source = self.state.instances.get(source_id).ok_or_else(changed)?;
        if !self.can_declare_printed_conflict(actor, source)? {
            return Err(changed());
        }
        let kind = self.printed_conflict_kind(source)?.ok_or_else(changed)?;
        let target_card = target.and_then(|id| self.state.instances.get(id));
        let defer = self.defer_now();
        if !defer && kind != "arthur" && kind != "knowledge" {
            let legal = target_card.is_some_and(|card| {
                self.printed_conflict_target_cards(kind)
                    .is_ok_and(|cards| cards.iter().any(|c| c.id == card.id))
            });
            if !legal {
                return Err(EngineError::Rejected("Choose a legal character target.".to_owned()));
            }
        }
        let target_info = target_card.map(|card| (card.id.clone(), card.entry_generation));
        self.pay_standstill_initiate_cost(actor)?;
        self.rotate_for_cost(source_id, actor)?;
        let action_id = self.begin_card_action(source_id, "declare-printed")?;
        let source = self.instance(source_id)?;
        let snapshot = serde_json::to_value(source)
            .map_err(|_| EngineError::Invariant("a printed conflict source snapshot"))?;
        let generation = source.entry_generation;
        let generated = self.conflict_source(source)?;
        let partial: Map<String, Value> = super::helpers::literal(json!({
            "generatedSource": generated,
            "origin": match kind { "knowledge" => "enhancement", "media-circus" => "group", _ => "character" },
            "initiatorSeat": actor,
            "type": if kind == "arthur" { "intrigue" } else { "diplomacy" },
            "cardInstanceId": null,
            "behaviorId": format!("conflict.printed-{kind}"),
            "faceDown": false, "status": if defer { "declared" } else { "initiated" }, "resolveFirst": false, "rewardMargin": null,
            "multiSide": false, "war": false, "automaticOpposition": 0,
            "alternateParticipationAbilities": [], "locationsCapturedIds": [],
            "locationsNeutralizedIds": [], "revealedCardId": null, "initiationInfluenceCost": 0,
            "initiatingCardTraits": if kind == "media-circus" { json!(["Media"]) } else { json!([]) },
            "printedSource": {"id": source_id, "generation": generation, "kind": kind, "snapshot": snapshot},
        }))?;
        let conflict_id = self.add_conflict(&partial)?;
        if let Some((id, target_generation)) = target_info {
            let conflict = self.conflict_mut(&conflict_id)?;
            conflict.target_card_id = Some(id);
            conflict.target_card_generation = Some(target_generation);
        }
        if kind == "arthur" {
            let entry = super::helpers::literal(json!({
                "instanceId": source_id, "entryGeneration": generation, "cardActionId": action_id,
                "seatId": actor, "sideSeat": actor, "role": "support",
                "sourceAbility": "intrigue", "asAbility": "intrigue",
            }))?;
            self.conflict_mut(&conflict_id)?.commitments.push(entry);
        }
        if defer {
            self.conflict_mut(&conflict_id)?.target_pending = Some("printed".to_owned());
            self.record_declaration_paid(actor, &conflict_id)?;
        }
        self.state.repeat_conflict_seat = Some(actor.to_owned());
        self.state.cursor += 1;
        self.prompt_conflict()
    }

    // ts: Engine.resolveDeclare, declare-recapture
    pub(super) fn begin_recapture_conflict(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That recapture conflict source changed.".to_owned());
        let mut parts = option.split(':').skip(1);
        let id = parts.next().unwrap_or_default();
        let generation = parts.next().unwrap_or_default();
        let source = self.state.instances.get(id).ok_or_else(changed)?;
        if generation.parse::<f64>().ok() != Some(source.entry_generation as f64)
            || !self.can_declare_recapture(actor, source)?
        {
            return Err(changed());
        }
        let location = self.instance(source.attached_to.as_deref().unwrap_or_default())?;
        let (location_id, location_generation, location_seat) =
            (location.id.clone(), location.entry_generation, location.controller_seat.clone());
        let source_id = source.id.clone();
        let source_generation = source.entry_generation;
        self.pay_standstill_initiate_cost(actor)?;
        let defer = self.defer_now();
        let generated = self.conflict_source(self.instance(&source_id)?)?;
        let partial: Map<String, Value> = super::helpers::literal(json!({
            "generatedSource": generated,
            "origin": "enhancement",
            "initiatorSeat": actor,
            "type": "intrigue",
            "cardInstanceId": null,
            "behaviorId": "conflict.armed-resistance",
            "faceDown": false, "status": if defer { "declared" } else { "initiated" }, "resolveFirst": false, "rewardMargin": 10,
            "multiSide": false, "war": false, "automaticOpposition": 0,
            "alternateParticipationAbilities": [], "locationsCapturedIds": [],
            "locationsNeutralizedIds": [], "revealedCardId": null,
            "recaptureSource": {
                "id": source_id, "generation": source_generation,
                "locationId": location_id, "locationGeneration": location_generation,
            },
        }))?;
        let conflict_id = self.add_conflict(&partial)?;
        let conflict = self.conflict_mut(&conflict_id)?;
        if defer {
            conflict.target_pending = Some("recapture".to_owned());
            self.record_declaration_paid(actor, &conflict_id)?;
        } else {
            conflict.target_location_id = Some(location_id);
            conflict.target_faction_seat = Some(location_seat);
        }
        self.state.repeat_conflict_seat = Some(actor.to_owned());
        self.state.cursor += 1;
        self.prompt_conflict()
    }

    // ts: Engine.printedConflictTargets
    pub(super) fn printed_conflict_target_cards(&self, kind: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut found = Vec::new();
        for card in self.state.instances.values() {
            if !self.in_play(card) || self.def(card)?.primary_type != CardType::Character {
                continue;
            }
            if kind == "media-circus"
                && !self
                    .effective_bold_traits(card)?
                    .iter()
                    .any(|trait_name| has_media_word(trait_name))
            {
                continue;
            }
            found.push(card);
        }
        Ok(found)
    }

    // ts: Engine.canDeclarePrintedConflict
    pub(crate) fn can_declare_printed_conflict(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<bool> {
        if self.only_initiator_blocks(actor) {
            return Ok(false);
        }
        let Some(kind) = self.printed_conflict_kind(source)? else {
            return Ok(false);
        };
        if kind == "knowledge" && self.at_war(actor) {
            return Ok(false);
        }
        let option = format!("declare-printed:{}:{}", source.id, source.entry_generation);
        if !self.declaration_source_available(actor, &option)? {
            return Ok(false);
        }
        if self.state.phase != PhaseName::Conflict
            || source.controller_seat != actor
            || !self.in_play(source)
            || source.rotated
            || source.neutralized
            || source.neutralized_at_turn == Some(self.state.turn)
            || self.host_text_blanked(source)?
            || self.action_banned(source, "declare-printed")?
            || self.no_conflicts_rule()
            || !self.can_rotate_card_for_cost(source)?
            || self.payment_spendable(faction(&self.state, actor)?)?
                < self.host_rotate_influence_cost(source)?
            || (kind == "sebastian" && self.def(source)?.name != "Sebastian")
        {
            return Ok(false);
        }
        let (conflict_type, behavior_id) = if kind == "arthur" {
            ("intrigue", "conflict.printed-arthur".to_owned())
        } else {
            ("diplomacy", format!("conflict.printed-{kind}"))
        };
        if !self.isa_declaration_allowed(actor, conflict_type, &behavior_id, None, None)? {
            return Ok(false);
        }
        Ok(kind == "arthur"
            || kind == "knowledge"
            || !self.printed_conflict_target_cards(kind)?.is_empty())
    }

    // ts: Engine.canDeclareRecapture
    pub(crate) fn can_declare_recapture(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<bool> {
        if self.state.phase != PhaseName::Conflict
            || source.controller_seat != actor
            || !self.in_play(source)
            || source.neutralized
            || self.host_text_blanked(source)?
            || !self.behavior(source)?.is_some_and(|behavior| {
                behavior.enhancement.as_ref().is_some_and(|enhancement| {
                    enhancement.recapture_location_conflict == Some(true)
                })
            })
        {
            return Ok(false);
        }
        let Some(host) = source
            .attached_to
            .as_deref()
            .and_then(|host_id| self.state.instances.get(host_id))
            .filter(|host| self.in_play(host) && host.controller_seat != actor)
        else {
            return Ok(false);
        };
        if self.no_conflicts_rule()
            || !self.isa_declaration_allowed(
                actor,
                "intrigue",
                "conflict.armed-resistance",
                Some(&host.controller_seat),
                None,
            )?
            || self.only_initiator_blocks(actor)
            || self.state.conflicts.iter().any(|conflict| {
                conflict.declared_turn == Some(self.state.turn)
                    && conflict.recapture_source.as_ref().is_some_and(|recapture| {
                        recapture.id == source.id && recapture.generation == source.entry_generation
                    })
            })
        {
            return Ok(false);
        }
        Ok(true)
    }

    // ts: Engine.generatedDiscardTypes
    pub(crate) fn generated_discard_types(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<Vec<String>> {
        use crate::model::ABILITIES;
        let Some(spec) = self.generated_discard_spec(source)? else {
            return Ok(Vec::new());
        };
        let spec = spec.as_ref();
        if spec.is_some_and(|spec| spec.controller_of_host_only == Some(true))
            && !source.attached_to.as_deref().and_then(|id| self.state.instances.get(id))
                .is_some_and(|host| self.in_play(host) && host.controller_seat == actor)
        {
            return Ok(Vec::new());
        }
        let option = format!("declare-discard:{}:{}", source.id, source.entry_generation);
        if !self.in_play(source) || self.host_text_blanked(source)? || self.no_conflicts_rule()
            || self.only_initiator_blocks(actor) || !self.declaration_source_available(actor, &option)?
        {
            return Ok(Vec::new());
        }
        let single = spec.filter(|spec| spec.r#type != "any");
        let choices = single.map_or_else(
            || ABILITIES.into_iter().map(super::participation::ability_text).collect::<Vec<_>>(),
            |spec| vec![spec.r#type.as_str()],
        );
        let mut allowed = Vec::new();
        for kind in choices {
            if self.isa_declaration_allowed(actor, kind, "enhancement.generated-discard", None, None)? {
                allowed.push(kind.to_owned());
            }
        }
        Ok(allowed)
    }

    // ts: Engine.canDeclareFromDeck
    pub(crate) fn can_declare_from_deck(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<bool> {
        if self.state.phase != PhaseName::Conflict
            || source.controller_seat != actor
            || !self.in_play(source)
            || source.rotated
            || source.neutralized
            || source.neutralized_at_turn == Some(self.state.turn)
            || self.host_text_blanked(source)?
            || !self.behavior(source)?.is_some_and(|behavior| {
                behavior
                    .character
                    .as_ref()
                    .is_some_and(|character| character.deck_conflict_instead_of_declaration == Some(true))
            })
        {
            return Ok(false);
        }
        let seat = faction(&self.state, actor)?;
        if seat.conflict_declared
            || self.state.conflicts.iter().any(|conflict| {
                conflict.initiator_seat == actor
                    && conflict.declared_turn == Some(self.state.turn)
            })
            || !self.declaration_source_available(actor, "deck-conflict")?
            || self.no_conflicts_rule()
            || !self.can_rotate_card_for_cost(source)?
        {
            return Ok(false);
        }
        Ok(self.payment_spendable(seat)? >= self.host_rotate_influence_cost(source)?)
    }

    // ts: Engine.hiddenAgentSources
    /// Face-up hidden agents attached to the seat's ambassador, watching an active seat.
    pub(crate) fn hidden_agent_sources(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let ambassador = faction(&self.state, actor)?.ambassador_instance_id.clone();
        let mut sources = Vec::new();
        for card in self.state.instances.values() {
            let Some(target) = card.hidden_agent_target.as_deref().filter(|t| !t.is_empty()) else {
                continue;
            };
            if card.controller_seat != actor || !self.in_play(card) || card.face_down {
                continue;
            }
            // `instances[attachedTo ?? ""]?.id === ambassadorInstanceId`
            let host_id = self
                .state
                .instances
                .get(card.attached_to.as_deref().unwrap_or(""))
                .map(|host| host.id.as_str());
            if host_id != ambassador.as_deref() {
                continue;
            }
            if !active_factions(&self.state).any(|seat| seat.seat_id == target) {
                continue;
            }
            let hidden = self.behavior(card)?.is_some_and(|behavior| {
                behavior
                    .aftermath
                    .as_ref()
                    .is_some_and(|aftermath| aftermath.hidden_agent == Some(true))
            });
            if hidden && !self.host_text_blanked(card)? {
                sources.push(card);
            }
        }
        Ok(sources)
    }

    // ts: Engine.hiddenAgentState
    fn hidden_agent_state(&mut self) -> &mut HiddenAgentSchedule {
        let turn = self.state.turn;
        let fresh = || HiddenAgentSchedule { turn, settled: Vec::new(), checked: Vec::new(), stack: Vec::new() };
        let schedule = self.state.hidden_agent_schedule.get_or_insert_with(fresh);
        if schedule.turn != turn {
            *schedule = fresh();
        }
        schedule
    }

    // ts: Engine.hiddenAgentCycle
    fn hidden_agent_cycle(&mut self, actor: &str, path: &mut Vec<String>) -> EngineResult<bool> {
        let schedule = self.hidden_agent_state().clone();
        if schedule.settled.iter().any(|seat| seat == actor) {
            return Ok(false);
        }
        if path.iter().any(|seat| seat == actor) {
            return Ok(true);
        }
        let watched: Vec<String> = self
            .hidden_agent_sources(actor)?
            .into_iter()
            .filter(|source| !schedule.checked.contains(&format!("{}:{}", source.id, source.entry_generation)))
            .filter_map(|source| source.hidden_agent_target.clone())
            .collect();
        path.push(actor.to_owned());
        for target in watched {
            if self.hidden_agent_cycle(&target, path)? {
                path.pop();
                return Ok(true);
            }
        }
        path.pop();
        Ok(false)
    }

    // ts: Engine.hiddenAgentDeclarationAllowed
    pub(super) fn hidden_agent_declaration_allowed(&mut self, actor: &str) -> EngineResult<bool> {
        let keys: Vec<String> = self
            .hidden_agent_sources(actor)?
            .into_iter()
            .map(|source| format!("{}:{}", source.id, source.entry_generation))
            .collect();
        if keys.is_empty() {
            return Ok(true);
        }
        let schedule = self.hidden_agent_state();
        Ok(keys.iter().all(|key| schedule.checked.contains(key)))
    }

    /// The face-down conflicts a watched seat declared this turn, shown to the watching seat.
    /// With none, or no review prompt, the declaration continues.
    fn hidden_agent_inspection(&mut self, observer: &str, watched: &str, source_id: &str) -> EngineResult<()> {
        let mut cards = Vec::new();
        let mut names = Vec::new();
        for conflict in &self.state.conflicts {
            if conflict.initiator_seat == watched
                && conflict.declared_turn == Some(self.state.turn)
                && conflict.face_down
                && let Some(id) = conflict.card_instance_id.as_deref().filter(|id| !id.is_empty())
            {
                let card = self.instance(id)?;
                names.push(self.def(card)?.name.clone());
                cards.push(json!({"id":card.id,"key":card.secret_key,"generation":card.entry_generation}));
            }
        }
        if cards.is_empty() {
            return self.prompt_conflict();
        }
        self.log("chooser", &format!("Shown cards: {}.", names.join(", ")), Some(observer))?;
        self.prompt_hidden_agent_review(observer, source_id, &cards, 0)
    }

    // ts: Engine.promptHandInspection, for a hidden agent's `support` review
    pub(super) fn prompt_hidden_agent_review(
        &mut self,
        actor: &str,
        source_id: &str,
        cards: &[Value],
        page: usize,
    ) -> EngineResult<()> {
        let pages = cards.len().div_ceil(3);
        if page >= pages {
            return Err(EngineError::Rejected("Choose a hand page.".to_owned()));
        }
        let mut options = Vec::new();
        if page > 0 {
            options.push(json!({"id":format!("page:{}", page - 1),"label":"Previous cards"}));
        }
        if page + 1 < pages {
            options.push(json!({"id":format!("page:{}", page + 1),"label":"Next cards"}));
        }
        options.push(json!({"id":"done","label":"Finished reviewing"}));
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("hand-inspection"));
        resume.insert("sourceId".to_owned(), json!(source_id));
        resume.insert("cards".to_owned(), json!(cards));
        resume.insert("page".to_owned(), json!(page));
        resume.insert("zone".to_owned(), json!("support"));
        let mut choice = self.choice(
            json!({
                "chooserSeat":actor,"kind":"hand-inspection","optional":false,"visibility":"chooser",
                "prompt":format!("Review the shown contingency (page {} of {pages}). Tap a card to inspect it.", page + 1),
                "publicPrompt":format!("{} is reviewing shown cards.", self.name(actor)),
                "options":options,"min":1,"max":1,
            }),
            resume,
        )?;
        choice.resume.insert("inspectionNext".to_owned(), json!({"kind":"hidden-agent"}))?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.hiddenAgentBeforeDeclaration
    fn hidden_agent_before_declaration(&mut self, previous: Option<&str>) -> EngineResult<bool> {
        let mut any = false;
        for seat in active_factions(&self.state) {
            any = any || !self.hidden_agent_sources(&seat.seat_id)?.is_empty();
        }
        if !any {
            self.state.hidden_agent_schedule = None;
            return Ok(false);
        }
        let seats = self.turn_order();
        let position = |seat: &str| seats.iter().position(|id| id == seat).map_or(-1, |at| i64::try_from(at).unwrap_or(i64::MAX));
        let cursor = self.state.cursor;
        let schedule = self.hidden_agent_state();
        if let Some(previous) = previous
            && cursor > position(previous)
            && schedule.stack.last().is_none_or(|top| top.watched == previous)
            && !schedule.settled.iter().any(|seat| seat == previous)
        {
            schedule.settled.push(previous.to_owned());
        }
        let top = schedule.stack.last().cloned();
        if let Some(top) = top.as_ref()
            && cursor != position(&top.watched)
        {
            if !schedule.settled.contains(&top.watched) {
                schedule.settled.push(top.watched.clone());
            }
            schedule.stack.pop();
            schedule.checked.push(format!("{}:{}", top.source_id, top.generation));
            self.state.cursor = top.cursor;
            let live = self.state.instances.get(&top.source_id).is_some_and(|source| {
                source.entry_generation == top.generation && self.in_play(source)
            });
            if live {
                self.hidden_agent_inspection(&top.observer, &top.watched, &top.source_id)?;
            } else {
                self.prompt_conflict()?;
            }
            return Ok(true);
        }
        let Some(actor) = usize::try_from(cursor).ok().and_then(|at| seats.get(at)).cloned() else {
            return Ok(false);
        };
        let schedule = self.hidden_agent_state().clone();
        if schedule.settled.contains(&actor) && schedule.stack.is_empty() {
            self.state.cursor += 1;
            self.prompt_conflict()?;
            return Ok(true);
        }
        let source = self
            .hidden_agent_sources(&actor)?
            .into_iter()
            .find(|source| !schedule.checked.contains(&format!("{}:{}", source.id, source.entry_generation)))
            .map(|source| (source.id.clone(), source.entry_generation, source.hidden_agent_target.clone()));
        let Some((source_id, generation, Some(watched))) = source else {
            return Ok(false);
        };
        if self.hidden_agent_cycle(&actor, &mut Vec::new())? {
            return Ok(false);
        }
        if schedule.settled.contains(&watched) {
            self.hidden_agent_state().checked.push(format!("{source_id}:{generation}"));
            self.hidden_agent_inspection(&actor, &watched, &source_id)?;
            return Ok(true);
        }
        let watched_cursor = position(&watched);
        self.hidden_agent_state().stack.push(HiddenAgentScheduleStack {
            observer: actor, watched, source_id, generation, cursor,
        });
        self.state.cursor = watched_cursor;
        self.prompt_conflict()?;
        Ok(true)
    }

    // ts: Engine.prepareProlongedConflicts
    /// A postponed conflict returns as a new one with its recorded totals and no participants.
    fn prepare_prolonged_conflicts(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        for index in 0..self.state.prolonged_talks.as_ref().map_or(0, Vec::len) {
            let Some(record) = self.state.prolonged_talks.as_ref().and_then(|list| list.get(index)).cloned() else {
                continue;
            };
            if record.revoked == Some(true) || record.stage != ProlongedTalksStage::Postponed || record.due_turn > turn {
                continue;
            }
            if self.no_conflicts_rule() {
                if let Some(live) = self.state.prolonged_talks.as_mut().and_then(|list| list.get_mut(index)) {
                    live.due_turn = turn + 1;
                }
                continue;
            }
            let old = self.state.conflicts.iter().find(|conflict| conflict.id == record.conflict_id).cloned();
            let returning = old.as_ref().zip(record.totals.as_ref()).filter(|(old, _)| {
                old.status == ConflictStateStatus::Postponed
                    && active_factions(&self.state).any(|seat| seat.seat_id == old.initiator_seat)
                    && old.card_instance_id.as_deref().filter(|id| !id.is_empty()).is_none_or(|id| {
                        self.state.instances.get(id).is_some_and(|source| {
                            self.in_play(source) && Some(source.entry_generation) == record.physical_generation
                        })
                    })
            });
            let Some((old, totals)) = returning else {
                if let Some(live) = self.state.prolonged_talks.as_mut().and_then(|list| list.get_mut(index)) {
                    live.stage = ProlongedTalksStage::Expired;
                }
                if let Some(old) = self.state.conflicts.iter_mut().find(|conflict| conflict.id == record.conflict_id)
                    && old.status == ConflictStateStatus::Postponed
                {
                    old.status = ConflictStateStatus::Canceled;
                }
                continue;
            };
            let prior: Map<String, Value> = super::helpers::literal(json!(old))?;
            let mut partial = prior.clone();
            for (key, value) in [
                ("status", json!("initiated")), ("faceDown", json!(false)), ("initiatedTurn", json!(turn)),
                ("initiatedPhase", json!(self.state.phase)), ("initiationTextCostPaid", json!(true)),
                ("agendaRoundSeparateReveal", json!(false)), ("additionalDeclaration", json!(true)), ("war", json!(false)),
            ] {
                partial.insert(key.to_owned(), value);
            }
            let fresh_id = self.add_conflict(&partial)?;
            let mut fresh: Map<String, Value> = super::helpers::literal(json!(self.conflict(&fresh_id)?))?;
            for key in [
                "targetLocationId", "targetFactionSeat", "targetCardId", "targetCardGeneration", "targetLocationGeneration",
                "targetRace", "targetConflictId", "targetAgendaId", "targetAgendaGeneration", "targetEnhancementId",
                "targetEnhancementGeneration", "rebellionTargetGeneration", "copyConflictPlan", "chosenParticipationAbility",
                "chosenSide", "declarationBlankedAtReveal", "printedSource", "generatedSource", "lateConflictRootId",
                "lateConflictSibling", "lateConflictInitiationDone", "recurringKind", "recurringIndependent",
            ] {
                if let Some(value) = prior.get(key) {
                    fresh.insert(key.to_owned(), value.clone());
                }
            }
            *self.conflict_mut(&fresh_id)? = super::helpers::literal(Value::Object(fresh))?;
            let fresh = self.conflict(&fresh_id)?;
            let (support, opposition) = self.conflict_strength(fresh)?;
            let base = if fresh.multi_side { self.live_multi_side_totals(fresh)? } else { Vec::new() };
            let mut sides = crate::model::JsRecord::new();
            for seat in totals.sides.keys().chain(base.iter().map(|(seat, _)| seat)) {
                let now = base.iter().find(|(side, _)| side == seat).map_or(0.0, |(_, total)| *total);
                let kept = totals.sides.get(seat).map_or(0.0, |total| total.0);
                sides.insert(seat.clone(), JsNumber(kept - now))?;
            }
            self.conflict_mut(&fresh_id)?.prolonged_base = Some(crate::model::ConflictStateProlongedBase {
                record_id: record.id.clone(),
                support: totals.support - super::helpers::safe_integer(support, "a reinitiated support total")?,
                opposition: totals.opposition - super::helpers::safe_integer(opposition, "a reinitiated opposition total")?,
                sides,
            });
            self.conflict_mut(&old.id)?.prolonged_successor = Some(fresh_id.clone());
            for sibling in self.state.prolonged_talks.iter_mut().flatten() {
                if sibling.conflict_id == old.id && sibling.stage == ProlongedTalksStage::Postponed && sibling.revoked != Some(true) {
                    sibling.stage = ProlongedTalksStage::Reinitiated;
                    sibling.reinitiated_conflict_id = Some(fresh_id.clone());
                }
            }
            self.log("public", "The postponed Diplomacy conflict reinitiates with its recorded totals and no previous participants.", None)?;
        }
        Ok(())
    }

    // ts: Engine.recurringPrepare
    fn recurring_prepare(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        let blocked = self.no_conflicts_rule();
        for card in self.state.instances.values_mut() {
            let Some(plague) = card.plague_return.as_mut() else { continue };
            let delayed = card.effect_counters.as_ref()
                .and_then(|counters| counters.get("plague-delay-turn").copied()).unwrap_or(-1);
            if plague.turn == turn && !crate::model::js::truthy_str(plague.used_conflict_id.as_deref())
                && blocked && delayed != turn
            {
                plague.turn = turn + 1;
                card.effect_counters.get_or_insert_default().insert("plague-delay-turn".to_owned(), turn)?;
            }
        }
        let count = self.state.recurring_conflicts.as_ref().map_or(0, Vec::len);
        for index in 0..count {
            let record = super::helpers::at(self.state.recurring_conflicts.as_deref().unwrap_or_default(), index, "recurring conflicts")?.clone();
            if record.done == Some(true) || record.due_turn > turn {
                continue;
            }
            let done = |engine: &mut Self| -> EngineResult<()> {
                if let Some(entry) = engine.state.recurring_conflicts.as_mut().and_then(|list| list.get_mut(index)) {
                    entry.done = Some(true);
                }
                Ok(())
            };
            if self.no_conflicts_rule() {
                if let Some(entry) = self.state.recurring_conflicts.as_mut().and_then(|list| list.get_mut(index)) {
                    entry.due_turn = turn + 1;
                }
                continue;
            }
            let thirdspace = record.kind == crate::model::RecurringConflictsKind::Thirdspace;
            let source = record.source_id.as_deref().and_then(|id| self.state.instances.get(id))
                .filter(|source| self.in_play(source) && Some(source.entry_generation) == record.generation)
                .map(|source| source.id.clone());
            let Some(source) = source.filter(|_| thirdspace || active_factions(&self.state).any(|seat| seat.seat_id == record.actor)) else {
                done(self)?;
                continue;
            };
            let location_kind = match record.kind {
                crate::model::RecurringConflictsKind::Cloud => Some(crate::model::ConflictStateRecurringKind::Cloud),
                crate::model::RecurringConflictsKind::Killer => Some(crate::model::ConflictStateRecurringKind::Killer),
                crate::model::RecurringConflictsKind::Thirdspace => None,
            };
            let mut targets = Vec::new();
            if let Some(kind) = location_kind {
                let need = super::content::get_behavior(Some(&record.behavior_id))?
                    .and_then(|behavior| behavior.conflict.as_ref().and_then(|rule| rule.require_faction_marks.clone()));
                let met = match need.as_ref() {
                    Some(need) if self.state.shadow_war => self.entry_mark_requirement_met(&record.actor, need, None)?,
                    _ => false,
                };
                if met {
                    targets = self.recurring_location_targets_with(&record.actor, kind, true)?;
                }
                if targets.is_empty() {
                    done(self)?;
                    self.remove_instance(&source, ZoneName::Discard)?;
                    continue;
                }
            }
            let target = if targets.len() > 1 {
                let mut options = Vec::new();
                let mut listed = Vec::new();
                for id in &targets {
                    let card = self.instance(id)?;
                    options.push(serde_json::json!({
                        "id": id, "label": format!("{}: {}", self.name(&card.controller_seat), self.def(card)?.name),
                    }));
                    listed.push(serde_json::json!([id, card.entry_generation]));
                }
                let parts = vec![serde_json::json!(record.id), serde_json::json!(turn), Value::Array(listed)];
                let Some(id) = self.continuity_rule_decision(&record.actor, &source, "recurring-location", parts, options, false)? else {
                    return Ok(());
                };
                if !targets.contains(&id) {
                    return Err(EngineError::Rejected("The recurring location changed.".to_owned()));
                }
                Some(id)
            } else {
                targets.first().cloned()
            };
            done(self)?;
            let partial = super::helpers::literal(serde_json::json!({
                "origin": "card", "initiatorSeat": record.actor, "type": record.r#type, "cardInstanceId": source,
                "behaviorId": record.behavior_id, "faceDown": false, "status": "initiated", "resolveFirst": false,
                "rewardMargin": null, "multiSide": false, "war": false, "automaticOpposition": 0,
                "initiationTextCostPaid": true, "additionalDeclaration": true, "agendaRoundSeparateReveal": false,
            }))?;
            let conflict = self.add_conflict(&partial)?;
            let location = match target.as_deref() {
                Some(id) => Some((id.to_owned(), self.instance(id)?.entry_generation)),
                None => None,
            };
            let conflict = self.conflict_mut(&conflict)?;
            conflict.recurring_independent = Some(true);
            if let Some((id, generation)) = location {
                conflict.target_location_id = Some(id);
                conflict.target_location_generation = Some(generation);
            }
            let name = self.def(self.instance(&source)?)?.name.clone();
            self.log("public", &format!("{name} reinitiates."), None)?;
        }
        Ok(())
    }

    // ts: Engine.completeMuddyDeclaration
    fn complete_muddy_declaration(&mut self) -> EngineResult<bool> {
        let Some(frame) = self.state.muddy_exchange.as_ref() else {
            return Ok(false);
        };
        if f64::from(frame.turn) != self.state.turn as f64 {
            return Ok(false);
        }
        let replaced = self.state.conflicts.iter().any(|conflict| {
            !frame.before_ids.contains(&conflict.id)
                && conflict.card_instance_id.as_deref() == Some(frame.new_card_id.as_str())
        });
        if !replaced {
            return Ok(false);
        }
        let live = match self.state.instances.get(&frame.source_id) {
            Some(source) => {
                source.entry_generation as f64 == frame.source_generation.0
                    && self.in_play(source)
                    && !self.host_text_blanked(source)?
            }
            None => false,
        };
        if !live {
            return Err(EngineError::Rejected("The exchanging source changed during declaration.".to_owned()));
        }
        let source_id = frame.source_id.clone();
        let actor = frame.actor.clone();
        let cursor = super::helpers::safe_integer(frame.cursor.0, "a Muddy the Waters cursor")?;
        let turn = self.state.turn;
        self.instance_mut(&source_id)?.effect_counters.get_or_insert_default()
            .insert("muddyExchangeTurn".to_owned(), turn)?;
        self.state.cursor = cursor;
        self.state.muddy_exchange = None;
        let summary = format!("{} exchanges a conflict through Muddy the Waters.", self.name(&actor));
        self.log("public", &summary, None)?;
        self.reveal_conflicts()?;
        Ok(true)
    }

    // ts: Engine.timeJumpGrant
    fn time_jump_grant_index(&self, actor: &str, card: &CardInstance) -> Option<usize> {
        let turn = self.state.turn;
        self.state.time_jump_grants.iter().flatten().position(|grant| {
            grant.actor == actor
                && grant.used != Some(true)
                && grant.revoked != Some(true)
                && grant.start_turn <= turn
                && grant.end_turn >= turn
                && grant.target_id == card.id
                && grant.target_generation == card.entry_generation
                && card.zone == ZoneName::Discard
        })
    }

    pub(crate) fn time_jump_granted(&self, actor: &str, card: &CardInstance) -> bool {
        self.time_jump_grant_index(actor, card).is_some()
    }

    /// `if (timeGrant) timeGrant.used = true`
    pub(crate) fn use_time_jump_grant(&mut self, actor: &str, card_id: &str) -> EngineResult<()> {
        let index = self
            .time_jump_grant_index(actor, self.instance(card_id)?)
            .ok_or(EngineError::Invariant("a time jump grant is missing"))?;
        let grant = self
            .state
            .time_jump_grants
            .as_mut()
            .and_then(|grants| grants.get_mut(index))
            .ok_or(EngineError::Invariant("a time jump grant is missing"))?;
        grant.used = Some(true);
        Ok(())
    }

    // ts: Engine.agendaRoundConflictCards
    pub(super) fn agenda_round_conflict_cards(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut cards = self.hand(actor)?;
        let seizing = !self
            .agenda_round_sources(AgendaBehaviorAgendaRoundPolicy::Seizing, Some(actor))?
            .is_empty();
        for card in self.state.instances.values() {
            if card.zone == ZoneName::Discard
                && self.def(card)?.primary_type == CardType::Conflict
                && (self.time_jump_granted(actor, card) || (card.owner_seat != actor && seizing))
            {
                cards.push(card);
            }
        }
        Ok(cards)
    }

    // ts: Engine.tableAgendaLegal
    pub(crate) fn table_agenda_legal(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<bool> {
        if self.ongoing_kind(source)? == Some(OngoingCardPolicy::MasterAll)
            && !["diplomacy", "intrigue", "military", "psi"].iter().all(|ability| {
                source
                    .effect_counters
                    .as_ref()
                    .and_then(|counters| counters.get(&format!("master:{ability}")))
                    .is_some_and(|value| *value > 0)
            })
        {
            return Ok(false);
        }
        let Some(behavior) = self.behavior(source)? else {
            return Ok(false);
        };
        let Some(spec) = behavior
            .agenda
            .as_ref()
            .and_then(|agenda| agenda.declaration_conflict.as_ref())
        else {
            return Ok(false);
        };
        // R2:p71:e1: Secret Strike may initiate an agenda conflict in the Action round, but only inside its own immediate declaration.
        let immediate = self.state.phase == PhaseName::Action
            && self.state.immediate_declaration.as_ref().is_some_and(|frame| frame.actor == actor);
        if spec.action_only == Some(true)
            || self.state.phase != PhaseName::Conflict && !immediate
            || source.controller_seat != actor
            || !self.in_play(source)
            || source.face_down
            || self.host_text_blanked(source)?
            || self.no_conflicts_rule()
        {
            return Ok(false);
        }
        let mut discount = 0.0;
        for candidate in self.state.instances.values() {
            if candidate.attached_to.as_deref() != Some(source.id.as_str())
                || !self.in_play(candidate)
                || self.host_text_blanked(candidate)?
                || !self.behavior(candidate)?.is_some_and(|behavior| {
                    behavior
                        .enhancement
                        .as_ref()
                        .is_some_and(|enhancement| enhancement.team_player == Some(true))
                })
            {
                continue;
            }
            if let Some(payment) = candidate.team_player_discount.as_ref()
                && payment.generation == candidate.entry_generation
                && payment.host_id == source.id
                && payment.host_generation == source.entry_generation
                && payment.turn == self.state.turn
            {
                discount += payment.amount as f64;
            }
        }
        let cost = crate::model::js::max(0.0, spec.cost.0 - discount);
        let spendable = self.payment_spendable(faction(&self.state, actor)?)?;
        if spendable.is_nan() || cost.is_nan() || spendable < cost
            || !self.isa_declaration_allowed(actor, &spec.r#type, &spec.behavior_id, None, None)?
            || !self.declaration_source_available(
                actor,
                &format!("declare-table-agenda:{}:{}", source.id, source.entry_generation),
            )?
        {
            return Ok(false);
        }
        Ok(true)
    }

    // ts: Engine.inspectionConflictSpec
    pub(super) fn inspection_declaration_kind(&self, source: &CardInstance) -> EngineResult<Option<InspectionDeclaration>> {
        Ok(self.behavior(source)?.and_then(|behavior| {
            if behavior.group.as_ref().is_some_and(|group| group.additional_psi_inspection == Some(true)) {
                Some(InspectionDeclaration::PsiCorps)
            } else if behavior.enhancement.as_ref()
                .is_some_and(|enhancement| enhancement.additional_hand_inspection_conflict == Some(true))
            {
                Some(InspectionDeclaration::UnderutilizedResources)
            } else {
                None
            }
        }))
    }

    pub(super) fn inspection_declaration_targets(&self, actor: &str, kind: InspectionDeclaration) -> EngineResult<Vec<String>> {
        let mut targets = Vec::new();
        for seat in active_factions(&self.state) {
            if seat.seat_id != actor
                && self.isa_declaration_allowed(
                    actor, kind.conflict_type(), kind.behavior_id(), Some(&seat.seat_id), None,
                )?
            {
                targets.push(seat.seat_id.clone());
            }
        }
        Ok(targets)
    }

    fn inspection_declaration_phase(&self, kind: InspectionDeclaration) -> bool {
        self.state.phase == PhaseName::Conflict
            || (kind == InspectionDeclaration::PsiCorps
                && self.state.phase == PhaseName::Action && self.state.substep != "mercenary")
    }

    // ts: Engine.canDeclarePsiInspection
    fn inspection_declaration_legal(
        &self, actor: &str, source: &CardInstance, kind: InspectionDeclaration,
    ) -> EngineResult<bool> {
        if !self.inspection_declaration_phase(kind) || source.controller_seat != actor
            || !self.in_play(source) || source.rotated || source.neutralized
            || source.neutralized_at_turn == Some(self.state.turn)
            || self.only_initiator_blocks(actor) || self.inspection_declaration_kind(source)? != Some(kind)
        {
            return Ok(false);
        }
        let option = format!("declare-inspection:{}:{}", source.id, source.entry_generation);
        Ok(self.declaration_source_available(actor, &option)?
            && !self.host_text_blanked(source)? && !self.action_banned(source, "declare-inspection")?
            && !self.no_conflicts_rule() && self.can_rotate_card_for_cost(source)?
            && self.payment_spendable(faction(&self.state, actor)?)? >= self.host_rotate_influence_cost(source)?
            && !self.inspection_declaration_targets(actor, kind)?.is_empty())
    }

    pub(super) fn can_declare_inspection(&self, actor: &str, source: &CardInstance) -> EngineResult<bool> {
        let Some(kind) = self.inspection_declaration_kind(source)? else {
            return Ok(false);
        };
        self.inspection_declaration_legal(actor, source, kind)
    }

    pub(super) fn inspection_declaration_options(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut options = Vec::new();
        for source in controlled(&self.state.instances, actor) {
            if let Some(kind) = self.inspection_declaration_kind(source)?
                && self.inspection_declaration_legal(actor, source, kind)?
            {
                options.push(json!({
                    "id":format!("declare-inspection:{}:{}",source.id,source.entry_generation),
                    "influenceCost":JsNumber(self.host_rotate_influence_cost(source)?),
                    "label":format!("Rotate {} to initiate an additional {} conflict",self.def(source)?.name,kind.label())
                }));
            }
        }
        Ok(options)
    }

    pub(super) fn prompt_pci_declaration(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That additional conflict is no longer legal.".to_owned());
        let (id, generation) = option.strip_prefix("declare-inspection:")
            .and_then(|value| value.rsplit_once(':')).ok_or_else(changed)?;
        let source = self.state.instances.get(id).ok_or_else(changed)?;
        let kind = self.inspection_declaration_kind(source)?.ok_or_else(changed)?;
        if generation.parse::<i64>().ok() != Some(source.entry_generation)
            || !self.inspection_declaration_legal(actor, source, kind)?
        {
            return Err(changed());
        }
        if self.defer_now() {
            // Bug 12: declared now, its target named at initiation.
            if self.inspection_declaration_targets(actor, kind)?.is_empty() {
                return Err(changed());
            }
            let id = id.to_owned();
            self.pay_standstill_initiate_cost(actor)?;
            self.rotate_for_cost(&id, actor)?;
            self.begin_card_action(&id, "declare-inspection")?;
            let generated = self.conflict_source(self.instance(&id)?)?;
            let partial: Map<String, Value> = super::helpers::literal(json!({
                "origin":if kind == InspectionDeclaration::PsiCorps { "group" } else { "enhancement" },
                "type":kind.conflict_type(),"behaviorId":kind.behavior_id(),
                "initiatorSeat":actor,"status":"declared","targetPending":"inspection",
                "cardInstanceId":null,"faceDown":false,"resolveFirst":false,"rewardMargin":null,
                "multiSide":false,"war":false,"automaticOpposition":0,"generatedSource":generated,
                "inspectionSourceId":id
            }))?;
            let conflict = self.add_conflict(&partial)?;
            self.record_declaration_paid(actor, &conflict)?;
            return self.prompt_conflict();
        }
        let options: Vec<_> = self.inspection_declaration_targets(actor, kind)?.into_iter()
            .map(|seat| json!({"id":seat,"label":self.name(&seat)})).collect();
        let choice = self.choice(json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
            "prompt":format!("Choose another player for the additional {} conflict.",kind.label()),
            "publicPrompt":format!("{} is choosing a conflict target.",self.name(actor)),
            "options":options,"min":1,"max":1
        }),super::helpers::literal(json!({
            "flow":"declare-psi-inspection","sourceId":id,"generation":source.entry_generation,
            "phase":self.state.phase
        }))?)?;
        self.prompt(choice);
        Ok(())
    }

    fn finish_pci_declaration(
        &mut self, actor: &str, target: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That additional conflict changed.".to_owned());
        let id = pending.resume.get("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let source = self.state.instances.get(id).ok_or_else(changed)?;
        let kind = self.inspection_declaration_kind(source)?.ok_or_else(changed)?;
        if let Some(named) = self.initiating_conflict(Some("inspection")) {
            if pending.resume.get("generation").and_then(Value::as_i64) != Some(source.entry_generation)
                || self.conflict(&named)?.initiator_seat != actor
                || !self.inspection_declaration_targets(actor, kind)?.iter().any(|seat| seat == target)
            {
                return Err(changed());
            }
            let id = id.to_owned();
            let conflict = self.conflict_mut(&named)?;
            conflict.target_faction_seat = Some(target.to_owned());
            if kind == InspectionDeclaration::PsiCorps {
                conflict.deck_inspection_reward =
                    Some(super::helpers::literal(json!({"sourceId":id,"deckSeat":target,"amount":4}))?);
            }
            let message = format!("{} targets {}.", self.name(actor), self.name(target));
            self.log("public", &message, None)?;
            self.complete_named_target(&named)?;
            return self.prompt_conflict();
        }
        let phase = self.state.phase;
        let saved_phase = pending.resume.get("phase").and_then(Value::as_str).unwrap_or("conflict");
        if pending.resume.get("generation").and_then(Value::as_i64) != Some(source.entry_generation)
            || saved_phase != if phase == PhaseName::Action { "action" } else { "conflict" }
            || !self.inspection_declaration_legal(actor, source, kind)?
            || !self.inspection_declaration_targets(actor, kind)?.iter().any(|seat| seat == target)
        {
            return Err(changed());
        }
        self.pay_standstill_initiate_cost(actor)?;
        self.rotate_for_cost(id, actor)?;
        self.begin_card_action(id, "declare-inspection")?;
        let generated = self.conflict_source(self.instance(id)?)?;
        let mut partial: Map<String, Value> = super::helpers::literal(json!({
            "origin":if kind == InspectionDeclaration::PsiCorps { "group" } else { "enhancement" },
            "type":kind.conflict_type(),"behaviorId":kind.behavior_id(),
            "initiatorSeat":actor,"targetFactionSeat":target,
            "status":if phase == PhaseName::Action { "initiated" } else { "declared" },
            "cardInstanceId":null,"faceDown":false,"resolveFirst":false,"rewardMargin":null,
            "multiSide":false,"war":false,"automaticOpposition":0,"generatedSource":generated,
            "inspectionSourceId":id
        }))?;
        if kind == InspectionDeclaration::PsiCorps {
            partial.insert("deckInspectionReward".to_owned(), json!({"sourceId":id,"deckSeat":target,"amount":4}));
        }
        self.add_conflict(&partial)?;
        if phase == PhaseName::Action {
            self.note_chance(actor, true)?;
            return self.after_action(actor, true);
        }
        self.prompt_conflict()
    }

    // ts: Engine.searchReactionRockOpportunity
    pub(super) fn search_reaction_rock_opportunity(&self, actor: &str) -> EngineResult<bool> {
        Ok(self.state.phase == PhaseName::Conflict
            && !faction(&self.state, actor)?.conflict_declared
            && !self.no_conflicts_rule()
            && !self.only_initiator_blocks(actor))
    }

    // ts: Engine.searchReactionRockSources
    pub(super) fn search_reaction_rock_sources(&self, actor: &str) -> EngineResult<Vec<(String, i64)>> {
        let mut found = Vec::new();
        for source in self.continuity_sources(ContinuityCardPolicy::MagicRock, false)? {
            if source.controller_seat != actor {
                continue;
            }
            let Some(host) = source
                .attached_to
                .as_deref()
                .and_then(|id| self.state.instances.get(id))
            else {
                continue;
            };
            if self.in_play(host) && self.def(host)?.primary_type == CardType::Character {
                found.push((source.id.clone(), source.entry_generation));
            }
        }
        Ok(found)
    }

    /// ts: promptConflict's shuffle once a deck-found conflict is declared.
    fn finish_deck_declaration(&mut self) -> EngineResult<()> {
        let Some(frame) = self.state.deck_declaration.as_ref() else {
            return Ok(());
        };
        if !self
            .state
            .conflicts
            .iter()
            .any(|c| c.card_instance_id.as_deref() == Some(frame.card_id.as_str()))
        {
            return Ok(());
        }
        let actor = frame.actor.clone();
        self.shuffle_owned_deck(&actor, "alfred-bester")?;
        let turn = self.state.turn;
        self.state.deck_declaration_uses.get_or_insert_with(Vec::new).push(DeckDeclarationUses {
            actor,
            turn,
            failed: None,
        });
        self.state.deck_declaration = None;
        Ok(())
    }

    // ts: Engine.beginDeckDeclaration
    pub(crate) fn begin_deck_declaration(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let mut first = None;
        for id in self.deck(actor) {
            if self.def(self.instance(&id)?)?.primary_type == CardType::Conflict {
                first = Some(id);
                break;
            }
        }
        self.rotate_for_cost(source_id, actor)?;
        self.begin_card_action(source_id, "declare-deck")?;
        if let Some(first) = first {
            self.move_zone(&first, ZoneName::Hand)?;
            self.instance_mut(&first)?.face_down = true;
            let option = format!("declare:{first}");
            let mut check = self.clone();
            check.state.pending = None;
            let seat = check.turn_order().iter().position(|seat| seat == actor);
            let seat = seat.ok_or(EngineError::Invariant("the declaring seat is missing"))?;
            check.state.cursor = super::helpers::length_i64(seat, "cursor")?;
            check.prompt_conflict()?;
            let mut legal = check
                .state
                .pending
                .as_ref()
                .is_some_and(|pending| pending.options.iter().any(|o| o.id == option));
            if legal {
                match check.resolve_declare(actor, &option) {
                    Ok(()) => {}
                    Err(EngineError::Rejected(_)) => legal = false,
                    Err(error) => return Err(error),
                }
            }
            if legal {
                self.state.deck_declaration = Some(DeckDeclaration {
                    actor: actor.to_owned(),
                    card_id: first,
                    cursor: self.state.cursor,
                });
                return self.resolve_declare(actor, &option);
            }
            self.remove_instance(&first, ZoneName::Discard)?;
            self.instance_mut(&first)?.face_down = false;
        }
        self.shuffle_owned_deck(actor, "alfred-bester")?;
        let index = self.seat_index(actor)?;
        self.state.factions.get_mut(index).ok_or(EngineError::Invariant("the declaring seat is missing"))?.conflict_declared = true;
        let turn = self.state.turn;
        self.state.deck_declaration_uses.get_or_insert_with(Vec::new).push(DeckDeclarationUses {
            actor: actor.to_owned(),
            turn,
            failed: Some(true),
        });
        self.state.cursor += 1;
        self.prompt_conflict()
    }

    // ts: Engine.promptConflict
    /// `planningReadyBoundary` (a next-turn plan's Ready round) stops after the president's seat is
    /// recorded, as does a Time Jump forecast.
    pub(crate) fn prompt_conflict(&mut self) -> EngineResult<()> {
        let turn = self.state.turn;
        if self.state.phase == PhaseName::Conflict
            && self
                .state
                .reaction_president_conflict_seat
                .as_ref()
                .map(|seat| seat.turn)
                != Some(turn)
        {
            let actor = self
                .continuity_sources(ContinuityCardPolicy::IsaPresident, false)?
                .first()
                .map(|president| {
                    self.state
                        .instances
                        .get(president.attached_to.as_deref().unwrap_or(""))
                        .map_or_else(|| president.controller_seat.clone(), |host| host.controller_seat.clone())
                });
            self.state.reaction_president_conflict_seat =
                Some(crate::model::ReactionPresidentConflictSeat { turn, actor });
        }
        if self.context.planning_ready_boundary || self.context.time_jump_forecast_stop {
            return Ok(());
        }
        if self.state.initiating_conflict_id.is_some() {
            return self.continue_initiation();
        }
        self.monitored_declared_targets()?;
        self.prepare_prolonged_conflicts()?;
        self.recurring_prepare()?;
        if let Some(boundary) = self.context.opportunity_declaration_boundary.as_deref()
            && self.state.conflicts.iter().any(|c| c.initiator_seat == boundary && c.declared_turn == Some(turn))
        {
            return Ok(());
        }
        self.finish_deck_declaration()?;
        if self
            .state
            .immediate_declaration
            .as_ref()
            .is_some_and(|frame| !frame.choosing)
        {
            return self.complete_immediate_declaration();
        }
        let unchecked: Vec<String> = self
            .state
            .conflicts
            .iter()
            .filter(|conflict| {
                // Bug 12: a conflict whose target is named at initiation is checked then (complete_named_target).
                conflict.declared_turn == Some(turn)
                    && conflict.isa_declaration_checked != Some(true)
                    && conflict.target_pending.is_none()
            })
            .map(|conflict| conflict.id.clone())
            .collect();
        for id in unchecked {
            self.finalize_isa_declaration(&id)?;
        }
        if self.context.muddy_quote
            && self.state.muddy_exchange.as_ref().is_some_and(|frame| {
                self.state.conflicts.iter().any(|conflict| !frame.before_ids.contains(&conflict.id))
            })
        {
            return Ok(());
        }
        if self.complete_muddy_declaration()? {
            return Ok(());
        }
        let seats = self.turn_order();
        let cursor = self.state.cursor;
        let previous = usize::try_from(cursor - 1)
            .ok()
            .and_then(|index| seats.get(index))
            .cloned();
        if let Some(previous) = previous.as_deref() {
            if self.state.repeat_conflict_seat.as_deref() == Some(previous) {
                self.state.cursor -= 1;
                self.state.repeat_conflict_seat = None;
            } else if self.another_declaration_available(previous)? {
                self.state.cursor -= 1;
            }
        }
        if self.hidden_agent_before_declaration(previous.as_deref())? {
            return Ok(());
        }
        let cursor = usize::try_from(self.state.cursor)
            .map_err(|_| EngineError::Invariant("cursor is negative"))?;
        let Some(seat_id) = seats.get(cursor).cloned() else {
            return self.reveal_conflicts();
        };
        let declared = faction(&self.state, &seat_id)?.conflict_declared;
        let extra = declared && self.extra_card_conflict_available(&seat_id)?;
        let open = self.open_conflict_declarations();
        let unrestricted = !self.no_conflicts_rule();
        // The families that need a declaration still to be made.
        let first = (!declared || open) && (!extra || open);
        let mut options = vec![json!({ "id": "decline", "label": "Decline to declare a conflict" })];
        options.extend(self.alien_declarations(&seat_id)?);
        options.extend(self.agenda_victory_declarations(&seat_id)?);
        for card in self.recurring_plague_choices(&seat_id)? {
            options.push(json!({
                "id": format!("declare-plague-repeat:{}", card.id),
                "label": format!("Reinitiate {} against the same player for free", self.def(card)?.name),
            }));
        }
        for source in self.perpetual_war_sources(&seat_id)? {
            options.push(json!({
                "id": format!("declare-perpetual-war:{}:{}", source.id, source.entry_generation),
                "label": "Declare an additional war conflict",
            }));
        }
        for source in self.team_player_sources(&seat_id)? {
            let host = source.attached_to.as_deref().unwrap_or_default();
            options.push(json!({
                "id": format!("team-player:{}:{}", source.id, source.entry_generation),
                "label": format!("Rotate your ambassador to reduce {}'s conflict cost", self.def(self.instance(host)?)?.name),
            }));
        }
        for source in controlled(&self.state.instances, &seat_id) {
            if self.can_declare_from_deck(&seat_id, source)? {
                options.push(json!({
                    "id": format!("declare-deck:{}:{}", source.id, source.entry_generation),
                    "label": format!(
                        "Rotate {}: initiate the first conflict in your deck",
                        self.def(source)?.name
                    ),
                }));
            }
        }
        for card in self.agenda_round_conflict_cards(&seat_id)? {
            if !self.card_conflict_offer_legal(&seat_id, card, extra, open)? {
                continue;
            }
            let mut option = Map::new();
            option.insert("id".to_owned(), json!(format!("declare:{}", card.id)));
            option.insert(
                "label".to_owned(),
                json!(format!("Declare {}", self.def(card)?.name)),
            );
            if let Some(targets) = self.control_conflict_target_refs(&seat_id, card)? {
                option.insert("targetRefs".to_owned(), json!(targets));
            }
            if let Some(quotes) = self.hate_crime_previews(&seat_id, Some(card), None)? {
                option.insert("hateCrime".to_owned(), quotes);
            }
            options.push(Value::Object(option));
        }
        if first && unrestricted {
            for source in self.state.instances.values() {
                if !self.generated_discard_types(&seat_id, source)?.is_empty() {
                    options.push(json!({
                        "id": format!("declare-discard:{}:{}", source.id, source.entry_generation),
                        "label": format!("Declare a conflict to discard {}", self.def(source)?.name),
                    }));
                }
            }
        }
        options.extend(self.agenda_declaration_options(&seat_id, first, unrestricted)?);
        for source in controlled(&self.state.instances, &seat_id) {
            if self.can_declare_recapture(&seat_id, source)? {
                let host = source.attached_to.as_deref().unwrap_or_default();
                options.push(json!({
                    "id": format!("declare-recapture:{}:{}", source.id, source.entry_generation),
                    "label": format!(
                        "Initiate an extra Intrigue conflict to reconquer {}",
                        self.def(self.instance(host)?)?.name
                    ),
                }));
            }
        }
        let printed_ids: Vec<(String, i64)> = controlled(&self.state.instances, &seat_id)
            .map(|source| (source.id.clone(), source.entry_generation))
            .collect();
        for (id, generation) in printed_ids {
            if self.can_declare_printed_conflict(&seat_id, self.instance(&id)?)? {
                options.push(json!({
                    "id": format!("declare-printed:{id}:{generation}"),
                    "label": format!(
                        "Rotate {} to initiate its additional conflict",
                        self.def(self.instance(&id)?)?.name
                    ),
                }));
            }
        }
        options.extend(self.inspection_declaration_options(&seat_id)?);
        if first
            && unrestricted
            && !self.war_conflict_enemy_seats(&seat_id)?.is_empty()
            && self.war_targets_affordable(&seat_id)?
        {
            let cheapest = self
                .war_target_costs(&seat_id)?
                .into_iter()
                .fold(f64::INFINITY, crate::model::js::min);
            let suffix = if cheapest > 0.0 {
                format!(
                    " (at least {} influence)",
                    crate::model::js::number_to_string(cheapest)
                )
            } else {
                String::new()
            };
            options.push(json!({
                "id": "declare-war",
                "label": format!("Declare a Military war conflict{suffix}"),
            }));
        }
        if self.search_reaction_rock_opportunity(&seat_id)? {
            for (id, generation) in self.search_reaction_rock_sources(&seat_id)? {
                options.push(json!({
                    "id": format!("declare-magic-rock:{id}:{generation}"),
                    "label": "Discard Galen’s Magic Rock and search for a conflict",
                }));
            }
        }
        let watching = !self.hidden_agent_declaration_allowed(&seat_id)?;
        let offered: Vec<String> = options
            .iter()
            .filter_map(|option| option.get("id").and_then(Value::as_str).map(str::to_owned))
            .collect();
        let mut available = Vec::new();
        for option in options {
            let id = option.get("id").and_then(Value::as_str).unwrap_or("");
            if (!watching || id == "decline") && self.declaration_source_available(&seat_id, id)? {
                available.push(option);
            }
        }
        // A feint duty whose card is offered leaves only that card.
        // The requirement is read from the options before the filters above.
        if let Some(duty) = self.feint_duty(&seat_id) {
            let required = format!("declare:{}", duty.card_id);
            if offered.contains(&required) {
                available.retain(|option| option.get("id").and_then(Value::as_str) == Some(&required));
            }
        }
        let partial = json!({
            "chooserSeat": seat_id,
            "kind": "declare",
            "optional": false,
            "visibility": "chooser",
            "prompt": "Declare one conflict or decline.",
            "publicPrompt": format!("{} is declaring a conflict.", self.name(&seat_id)),
            "options": available,
            "min": 1,
            "max": 1,
        });
        self.state.declaration_baseline = None;
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), Value::from("declare"));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    /// TypeScript's condition for returning to the previous seat: it declared, another
    /// declaration is open to it, and it has a conflict this turn.
    fn another_declaration_available(&self, previous: &str) -> EngineResult<bool> {
        let turn = self.state.turn;
        let seat = faction(&self.state, previous)?;
        let open = self.open_conflict_declarations();
        let declined_open = seat.open_declarations_declined_turn == Some(turn);
        if (open && declined_open)
            || !seat.conflict_declared
            || !self.state.conflicts.iter().any(|conflict| {
                conflict.initiator_seat == previous && conflict.declared_turn == Some(turn)
            })
        {
            return Ok(false);
        }
        if (open && !declined_open) || self.extra_card_conflict_available(previous)? {
            return Ok(true);
        }
        if !self.recurring_plague_choices(previous)?.is_empty()
            || !self.perpetual_war_sources(previous)?.is_empty()
            || !self.agenda_victory_declarations(previous)?.is_empty()
        {
            return Ok(true);
        }
        let recapture = seat.recapture_declined_turn != Some(turn);
        let printed = seat.printed_conflict_declined_turn != Some(turn);
        let inspection = seat.psi_inspection_declined_turn != Some(turn);
        for source in self.state.instances.values() {
            let Some(behavior) = self.behavior(source)? else {
                continue;
            };
            let enhancement = behavior.enhancement.as_ref();
            if source.controller_seat != previous || source.uncontrolled_global == Some(true) {
                continue;
            }
            if recapture && self.can_declare_recapture(previous, source)? {
                return Ok(true);
            }
            let has_printed = behavior
                .character
                .as_ref()
                .is_some_and(|c| c.additional_conflict_source.is_some())
                || behavior
                    .group
                    .as_ref()
                    .is_some_and(|g| g.additional_conflict_source.is_some())
                || enhancement.is_some_and(|e| e.additional_conflict_source.is_some());
            if printed && has_printed && self.can_declare_printed_conflict(previous, source)? {
                return Ok(true);
            }
            if inspection
                && let Some(kind) = self.inspection_declaration_kind(source)?
                && self.inspection_declaration_legal(previous, source, kind)?
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.feintDuty
    pub(crate) fn feint_duty(&self, actor: &str) -> Option<&crate::model::FeintDuties> {
        self.state.feint_duties.iter().flatten().find(|duty| {
            let card = self.state.instances.get(&duty.card_id);
            duty.actor == actor
                && duty.canceled != Some(true)
                && !crate::model::js::truthy_str(duty.conflict_id.as_deref())
                && card.is_some_and(|card| {
                    card.zone == ZoneName::Hand
                        && card.owner_seat == actor
                        && card.entry_generation == duty.generation
                })
        })
    }


    // ts: Engine.offerUnexpectedActivity
    /// The holder of an Unexpected Activity grant may play a conflict from hand for this seat;
    /// whether one was played.
    pub(crate) fn offer_unexpected_activity(&mut self, actor: &str) -> EngineResult<bool> {
        if self.state.phase != PhaseName::Conflict || self.state.unexpected_declaration.is_some() {
            return Ok(false);
        }
        if faction(&self.state, actor)?.conflict_declared
            && !self.open_conflict_declarations()
            && !self.extra_card_conflict_available(actor)?
        {
            return Ok(false);
        }
        let turn = self.state.turn;
        let already = self.state.conflicts.iter().any(|conflict| {
            conflict.initiator_seat == actor
                && (conflict.initiated_turn == Some(turn)
                    || (conflict.declared_turn == Some(turn)
                        && matches!(
                            conflict.status,
                            ConflictStateStatus::Declared
                                | ConflictStateStatus::Initiated
                                | ConflictStateStatus::Resolved
                        )))
        });
        if already {
            return Ok(false);
        }
        for index in 0..self.state.unexpected_activities.as_ref().map_or(0, Vec::len) {
            let Some(grant) = self.state.unexpected_activities.as_ref().and_then(|list| list.get(index)).cloned() else {
                continue;
            };
            if grant.target != actor
                || grant.turn != turn
                || grant.used == Some(true)
                || grant.canceled == Some(true)
                || !self.state.instances.contains_key(&grant.source_id)
                || !active_factions(&self.state).any(|seat| seat.seat_id == grant.actor)
            {
                continue;
            }
            let mut options = vec![json!({"id": "decline", "label": "Do not play a conflict for this player"})];
            let mut entries = Vec::new();
            for card in self.hand(&grant.actor)? {
                let definition = self.def(card)?;
                if definition.primary_type == CardType::Conflict
                    && self.behavior(card)?.is_some_and(|behavior| behavior.conflict.is_some())
                {
                    options.push(json!({
                        "id": card.id, "label": format!("Play {} for {}", definition.name, self.name(actor)),
                    }));
                    entries.push((card.id.clone(), card.entry_generation));
                }
            }
            let parts = vec![json!(grant.id), json!(actor), json!(turn), json!(entries)];
            let Some(selected) = self.continuity_rule_decision(
                &grant.actor, &grant.source_id, "unexpected-activity", parts, options, true,
            )? else {
                return Ok(false);
            };
            if let Some(live) = self.state.unexpected_activities.as_mut().and_then(|list| list.get_mut(index)) {
                live.used = Some(true);
            }
            if selected == "decline" {
                continue;
            }
            if !entries.iter().any(|(id, _)| *id == selected) {
                return Err(EngineError::Rejected("Choose a current conflict card from your own hand.".to_owned()));
            }
            let card = self.instance(&selected)?;
            let key = card.secret_key.clone();
            let name = self.def(card)?.name.clone();
            self.state.unexpected_declaration = Some(UnexpectedDeclaration {
                actor: actor.to_owned(),
                owner: grant.actor.clone(),
                card_id: selected.clone(),
                generation: card.entry_generation,
                key: key.clone(),
                source_id: grant.source_id.clone(),
                grant_id: grant.id.clone(),
                turn,
            });
            let open = self.open_conflict_declarations();
            if !self.card_conflict_offer_legal(actor, self.instance(&selected)?, false, open)? {
                return Err(EngineError::Rejected(
                    "The selected conflict cannot validly be initiated by that player.".to_owned(),
                ));
            }
            self.instance_mut(&selected)?.revealed_hand_key = Some(key);
            let summary = format!("{} plays {name} for {} using Unexpected Activity.", self.name(&grant.actor), self.name(actor));
            self.log("public", &summary, None)?;
            self.resolve_declare(actor, &format!("declare:{selected}"))?;
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.resolveOption
    pub(crate) fn resolve_option(
        &mut self,
        actor: &str,
        pending: PendingChoice,
        option_ids: &[String],
    ) -> EngineResult<()> {
        let performer = pending.resume.get("characterActionActor");
        if !super::zones::js_truthy(performer) {
            return self.resolve_option_native(actor, &pending, option_ids);
        }
        // The performer is the record `withNativeCharacterActor` stored. A card that left or
        // re-entered play runs the answer without it.
        let performer: super::NativeOffer = performer
            .cloned()
            .map(serde_json::from_value)
            .transpose()
            .map_err(|error| {
                EngineError::Unrepresentable(format!("a character action actor: {error}"))
            })?
            .ok_or(EngineError::Invariant("a character action actor"))?;
        self.with_native_character_actor(performer, None, |engine| {
            engine.resolve_option_native(actor, &pending, option_ids)
        })
    }

    // ts: Engine.ongoingConsent
    /// Ask the controller of a protected Exodus fleet or Galen's ship before another seat's answer
    /// attacks or targets it. A consent already recorded for this decision lets the answer through.
    fn ongoing_consent(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option_ids: &[String],
    ) -> EngineResult<bool> {
        let flow = pending.flow().unwrap_or("");
        let attacked = option_ids
            .first()
            .filter(|option| flow == "action" && option.starts_with("attack:"))
            .map(|option| option.split(':').nth(2).unwrap_or(""));
        let event =
            flow == "target" && pending.resume.get("mode").and_then(Value::as_str) == Some("event");
        // `/enhancement.*(host|target)|attach-enhancement/`
        let enhancement = flow
            .split_once("enhancement")
            .is_some_and(|(_, rest)| rest.contains("host") || rest.contains("target"))
            || flow.contains("attach-enhancement");
        if flow == "ongoing-consent"
            || !(attacked.is_some()
                || event
                || flow.contains("conflict-target")
                || enhancement
                || flow.contains("aftermath-target"))
        {
            return Ok(false);
        }
        let mut protected = None;
        for card in self.state.instances.values() {
            let named = match attacked {
                Some(target) => card.id == target,
                None => option_ids
                    .iter()
                    .any(|id| *id == card.id || id.ends_with(&format!(":{}", card.id))),
            };
            if !named
                || card.controller_seat == actor
                || !self.in_play(card)
                || self.host_text_blanked(card)?
            {
                continue;
            }
            let protects = match self.ongoing_kind(card)? {
                Some(OngoingCardPolicy::Exodus) => true,
                Some(OngoingCardPolicy::GalenShip) => event || attacked.is_some(),
                _ => false,
            };
            if protects {
                protected = Some(card);
                break;
            }
        }
        let Some(card) = protected else {
            return Ok(false);
        };
        let key = format!("{}|{}|{}", pending.decision_id, card.id, card.entry_generation);
        if self.state.ongoing_consents.iter().flatten().any(|consent| *consent == key) {
            return Ok(false);
        }
        let verb = if attacked.is_some() { "attack" } else { "target" };
        let partial = json!({
            "questionSourceId": card.id, "chooserSeat": card.controller_seat, "kind": "list",
            "optional": false, "visibility": "public",
            "prompt": format!("Allow {} to {verb} {}?", self.name(actor), self.def(card)?.name),
            "publicPrompt": format!(
                "{} is deciding whether to allow a protected fleet to be targeted.",
                self.name(&card.controller_seat)
            ),
            "options": [
                {"id": "deny", "label": "Deny permission"}, {"id": "allow", "label": "Allow this use"},
            ],
            "min": 1, "max": 1,
        });
        let resume = json!({
            "flow": "ongoing-consent", "actor": actor, "priorPending": pending, "ids": option_ids,
            "targetId": card.id, "generation": card.entry_generation, "key": key,
        });
        self.ask(partial, resume)?;
        Ok(true)
    }

    // ts: Engine.resolveOptionNative, the `ongoing-consent` flow
    fn finish_ongoing_consent(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        if !self
            .recorded(pending, "targetId", "generation")
            .is_some_and(|target| target.controller_seat == actor && self.in_play(target))
        {
            return Err(EngineError::Rejected("That permission target changed.".to_owned()));
        }
        let field = |name: &str| pending.resume.get(name).cloned().unwrap_or(Value::Null);
        let mut prior: PendingChoice = super::helpers::literal(field("priorPending"))?;
        match option {
            "allow" => {
                self.state.ongoing_consents.get_or_insert_default().push(super::helpers::literal(field("key"))?);
                let actor: String = super::helpers::literal(field("actor"))?;
                let ids: Vec<String> = super::helpers::literal(field("ids"))?;
                self.resolve_option(&actor, prior, &ids)
            }
            "deny" => {
                prior.optional = true;
                self.state.pending = Some(prior);
                Ok(())
            }
            _ => Err(EngineError::Rejected("Choose allow or deny.".to_owned())),
        }
    }

    fn finish_first_free_type(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option_ids: &[String],
    ) -> EngineResult<()> {
        let [option] = option_ids else {
            return Err(EngineError::Invariant("A card type answer needs one option."));
        };
        let source_id = pending
            .resume
            .get("sourceId")
            .and_then(Value::as_str)
            .ok_or_else(|| EngineError::Unrepresentable("first free type source is missing".to_owned()))?;
        let generation = pending
            .resume
            .get("generation")
            .and_then(Value::as_i64)
            .ok_or_else(|| EngineError::Unrepresentable("first free type generation is missing".to_owned()))?;
        let Some(source) = self.state.instances.get(source_id) else {
            return Err(EngineError::Rejected("That declaration source changed.".to_owned()));
        };
        if source.entry_generation != generation
            || source.controller_seat != actor
            || !self.in_play(source)
            || self.host_text_blanked(source)?
        {
            return Err(EngineError::Rejected("That declaration source changed.".to_owned()));
        }
        if option != "decline" && super::draw::first_free_draw_type(option).is_none() {
            return Err(EngineError::Rejected("That card type is not available.".to_owned()));
        }
        let remaining = pending
            .resume
            .get("remaining")
            .and_then(Value::as_f64)
            .ok_or_else(|| EngineError::Unrepresentable("first free type draw count is missing".to_owned()))?;
        let source_id = source.id.clone();
        let generation = source.entry_generation;
        let turn = self.state.turn;
        self.faction_mut(actor)?.first_free_draw_declaration =
            Some(FactionStateFirstFreeDrawDeclaration {
                turn: JsNumber(turn as f64),
                r#type: option.clone(),
                source_id: Some(source_id),
                generation: Some(JsNumber(generation as f64)),
            });
        self.required_draw(actor, Some(remaining))
    }

    // ts: Engine.resolveOptionNative
    /// The `declare`, `crusade-pile`, `action`, `aftermath`, activation and Draw Round flows are
    /// translated. Every flow test before
    /// them is for another flow, and the three preamble calls that run for every flow
    /// (`finishCorporationRefusal`, `finishFinalEventChoice`, `ongoingConsent`) return `false`
    /// for them without effects, except `ongoingConsent` on an attack and on the target flows.
    pub(crate) fn resolve_option_native(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option_ids: &[String],
    ) -> EngineResult<()> {
        let flow = pending.flow();
        let first = option_ids.first().map_or("", String::as_str);
        if flow == Some("monitored-psi") {
            return self.finish_monitored_psi(actor, first, pending);
        }
        if flow == Some("monitored-breach") {
            let key = pending.resume.get("key").and_then(Value::as_str);
            self.finish_monitored_warning(actor, key, first == "confirm", flow)?;
            return if first == "cancel" { Err(EngineError::Settled) } else { Ok(()) };
        }
        if flow == Some("monitored-deal-start") {
            return self.finish_monitored_opening(actor, first, pending);
        }
        if flow == Some("surrender-negation") {
            return self.finish_surrender_negation(actor, first, pending);
        }
        if flow == Some("aftermath-learn") {
            return self.finish_aftermath_learn(actor, first, pending);
        }
        if matches!(flow, Some("purge-mark-aftermath" | "news-of-defeat-ability" | "focus-efforts-reduce" | "focus-efforts-raise")) {
            return self.answer_aftermath_pick(actor, first, pending);
        }
        if flow == Some("development-ability") {
            return self.finish_development_ability(actor, first, pending);
        }
        if flow == Some("global-paid-draw") {
            return self.finish_global_draw(actor, first, pending);
        }
        if flow == Some("discard-response") {
            return self.finish_discard_response(actor, pending, first);
        }
        if flow == Some("venlesh-prevention") {
            return self.finish_venlesh_prevention(actor, pending, first);
        }
        if flow == Some("resentment-upkeep") {
            return self.finish_resentment_upkeep(actor, pending, first);
        }
        if flow == Some("action-start-payment") {
            return self.finish_action_start_payment(actor, pending, first);
        }
        if flow == Some("ready-healing") {
            return self.finish_ready_healing(actor, pending, first);
        }
        if flow == Some("event-conflict-order") {
            return self.finish_event_conflict_order(actor, pending, first);
        }
        if flow == Some("anti-psi") {
            return self.finish_anti_psi(actor, pending, first);
        }
        if flow == Some("targeted-resolution") {
            return self.finish_targeted_resolution(actor, first, pending);
        }
        if flow == Some("ranked-conflict") {
            return self.finish_ranked_resolution(actor, pending, first);
        }
        if flow == Some("parlay-participant") {
            return self.finish_parlay_participant(actor, pending, first);
        }
        if flow == Some("leaders-roam") {
            return self.leaders_world_finish_roam(actor, pending, first);
        }
        if flow == Some("juphar-draw") {
            return self.finish_juphar_draw(actor, pending, first);
        }
        if flow == Some("zathras-entry-transfer") {
            return self.finish_zathras_entry_transfer(actor, pending, first);
        }
        if flow == Some("entry-mark-purge") {
            return self.finish_entry_mark_purge(actor, pending, first);
        }
        if flow == Some("faction-service") {
            return self.finish_faction_service(actor, first, pending);
        }
        if flow == Some("recovery-service") {
            return self.finish_recovery_choice(actor, first, pending);
        }
        if flow == Some("pressure-hand-discard") {
            return self.finish_pressure_hand_discard(actor, pending, first);
        }
        if flow == Some("transfer-squadrons") {
            return self.finish_transfer_squadrons(actor, first);
        }
        if flow == Some("group-effect-race") {
            return self.finish_group_effect_race(actor, first, pending);
        }
        if !matches!(
            flow,
            Some(
                "declare"
                    | "attack-ability"
                    | "attack-interruption"
                    | "character-ability-use"
                    | "combat-return-ability"
                    | "conquest-response"
                    | "eye-resolution"
                    | "ngrath-service"
                    | "fleet-mode"
                    | "gestalt-allocation"
                    | "mage-attack-reaction"
                    | "ongoing-consent"
                    | "optional-half-fleet"
                    | "special-attack-discard"
                    | "tension-fleet-support"
                    | "conflict-verdict-ability"
                    | "declare-psi-inspection"
                    | "civic-targets"
                    | "gunboat-attack-race"
                    | "knowledge-power-outcome"
                    | "drakh-declaration"
                    | "printed-conflict-target"
                    | "requested-agenda-target"
                    | "participant-tactic-target"
                    | "participant-tactic-ability"
                    | "conflict-modifier-payment"
                    | "queued-holo-payment"
                    | "crusade-pile"
                    | "action"
                    | "aftermath"
                    | "aftermath-target"
                    | "aftermath-recovery"
                    | "aftermath-resolution"
                    | "aftermath-benefit"
                    | "drakh-pawn-target"
                    | "drakh-exchange"
                    | "chaos"
                    | "repair-amount"
                    | "isa-ambassador-repair"
                    | "ready-action-cost"
                    | "recovery-plan"
                    | "recovery-recycle"
                    | "recovery-marks"
                    | "recovery-payment"
                    | "discard-recovery-payment"
                    | "end-turn-event-return"
                    | "variable-influence"
                    | "duel-return"
                    | "homeworld-bonus"
                    | "accommodation-reward"
                    | "zathras-replacement-return"
                    | "casualty-aftermath"
                    | "aftermath-settlement"
                    | "casualty-selection"
                    | "host-tool-elder-loss"
                    | "target"
                    | "event-chosen-influence"
                    | "event-conflict-retarget"
                    | "hand-inspection"
                    | "conflict-verdict-choice"
                    | "income-veto"
                    | "retain-top-entry"
                    | "typed-hand-discard"
                    | "inspected-hand-entry"
                    | "shadow-refresh-offer"
                    | "shadow-refresh-exhaustion"
                    | "cycle-hand-return"
                    | "racial-event-options"
                    | "contingency-inspection-teep-cost"
                    | "killing-us-sponsor"
                    | "hidden-title-guess"
                    | "inspection-payment"
                    | "inspection-paid-offer"
                    | "inspection-order"
                    | "third-age-order"
                    | "revealed-prefix-restore"
                    | "inspection-rotation-costs"
                    | "inspection-hand-target"
                    | "inspection-bottom"
                    | "sustain"
                    | "return-conflict-hand"
                    | "discarded-conflict"
                    | "casualty-reports-discard"
                    | "well-publicized-media"
                    | "purge-disloyal-discard"
                    | "discard-target-group"
                    | "discard-sv-mark-cards"
                    | "babylon4-offer"
                    | "babylon4-remove"
                    | "babylon4-add"
                    | "babylon4-hand"
                    | "draw-bottom-exhaustion"
                    | "ready-round-fee"
                    | "drawn-discard"
                    | "event-draw-exhaustion"
                    | "draw-award-exhaustion"
                    | "knowledge-discard"
                    | "altruism-reward"
                    | "allow-tension"
                    | "favor-recipient"
                    | "directed-host-role"
                    | "bottom-hand-card"
                    | "follow-discard"
                    | "follow-hand-player"
                    | "well-hand"
                    | "cosmic-failure-fleet"
                    | "optional-hand-inspection"
                    | "inspection-keep-event"
                    | "inspection-hand-top"
                    | "host-tool-choice"
                    | "filter"
                    | "destined-filter"
                    | "consumed-choice"
                    | "resolution-service"
                    | "rangers-transfer"
                    | "faction-enhancement-destination"
                    | "good-press-saving"
                    | "vorlon-dream-mark"
                    | "mandatory-fleet-opposition"
                    | "influence-loss-response"
                    | "condition-choice"
                    | "kemmer-location"
                    | "null-field-fleets"
                    | "mercenary-action"
                    | "move-enhancement"
                    | "attachment-action"
                    | "united-fleet"
                    | "participation-ability"
                    | "homunculus-reveal"
                    | "homunculus-return"
                    | "sever-states"
                    | "shadow-assault-win"
                    | "participation-side"
                    | "wush-purge"
                    | "event-strength-choice"
                    | "event-rotation-cost"
                    | "solo-flight-ability"
                    | "solo-flight-recycle"
                    | "player-intervention-prevent"
                    | "player-intervention-discard"
                    | "combat-history-choice"
                    | "event-mark-cost"
                    | "discard"
                    | "enhancement-draw-upkeep"
                    | "air-partner"
                    | "air-restore"
                    | "buy"
                    | "vote"
                    | "council-vote-order"
                    | "leaders-kosh-vote"
                    | "vorlon-proxy-vote"
                    | "league-support-vote"
                    | "leaders-backroom"
                    | "council-discard"
                    | "political-event-pair"
                    | "political-event-amount"
                    | "forfeit-pick"
                    | "corporate-promotion"
                    | "character-reaction"
                    | "reprogram-host"
                    | "policy-action"
                    | "half-hand-discard"
                    | "promotion-fleet-discount"
                    | "ongoing-choice"
                    | "chrysalis-choice"
                    | "build-pick"
                    | "conversion-initiation-rotation"
                    | "replacement-discard-cost"
                    | "replacement-transfer"
                    | "replacement-aftermaths"
                    | "ongoing-counter"
                    | "response-card"
                    | "entry-policy-selection"
                    | "assembly-choice"
                    | "aftermath-attack-mark"
                    | "ability-permission-target"
                    | "faction-event-selection"
                    | "resigned-turns"
                    | "entry-economy-choice"
                    | "entry-economy-cost"
                    | "first-free-type"
                    | "damage-protection"
                    | "discard-command-order"
                    | "damage-command-protection"
                    | "guarded-discard"
                    | "trait-benefit"
                    | "entry-retaliation"
                    | "continuity-rule-choice"
                    | "ordered-discard-ready"
                    | "ordered-discard-target"
                    | "faction-conflict-target"
                    | "character-conflict-target"
                    | "location-conflict-target"
                    | "fleet-conflict-target"
                    | "any-in-play-conflict-target"
                    | "discard-character-conflict-target"
                    | "densha-reveal"
                    | "copy-enhancement-destination"
                    | "copy-entry-drone"
                    | "fleet-copy-return"
                    | "shadow-ship-return"
                    | "copy-entry-net"
                    | "attach-linked-location"
                    | "activate-ability-payment"
                    | "race-conflict-target"
                    | "bluff-target"
                    | "war-target"
                    | "faction-pair-conflict-target"
                    | "agenda-conflict-target"
                    | "dark-legacy"
                    | "target-conversion-ability"
                    | "motive-payment"
                    | "search"
                    | "search-outcome"
                    | "neutralization-restore"
                    | "event-state-targets"
                    | "time-jump-target"
                    | "late-conflict-race"
                    | "psi-bid-sign"
                    | "sponsor-pick"
                    | "sponsor-destination"
                    | "enhance-faction"
                    | "name-vorlon-order"
                    | "sponsor-investment"
                    | "shadow-upgrade-purge"
                    | "dissent-upkeep"
                    | "sponsor-location-discount"
                    | "attach-contingency"
                    | "sponsor-enhancement-host"
                    | "attach-enhancement"
                    | "enhancement-highest-ability"
                    | "sponsorship-race"
                    | "acolyte-use"
                    | "acolyte-discard"
                    | "sponsor-action-target"
                    | "chaos-count"
                    | "chaos-source"
                    | "chaos-draw"
                    | "elder-location-rotate"
                    | "response"
                    | "activate-choice"
                    | "activate-target"
                    | "activate-led-fleet"
                    | "agenda-cycle-hand"
                    | "aftermath-copies"
                    | "location-draw-keep"
                    | "location-damage-restore"
                    | "activated-restoration"
                    | "activated-conflict-strength"
                    | "activate-group-support-side"
                    | "activated-paid-healing"
                    | "initiate-conflict-extra"
                    | "activate-own-tension-race"
                    | "signed-delta"
                    | "free-draw-count"
                    | "flagship-transfer"
                    | "tension-destination"
                    | "purge-mark-aftermath"
                    | "news-of-defeat-ability"
                    | "focus-efforts-reduce"
                    | "focus-efforts-raise"
                    | "brakiri-card" | "brakiri-conflict" | "brakiri-ability" | "brakiri-role"
                    | "activated-service-restore"
                    | "activate-purge-mark"
                    | "draw-rotation-cycle"
                    | "normal-heal-amount"
                    | "activated-mark-payment"
                    | "activated-service-entries"
                    | "filtered-deck-search"
                    | "corps-father-deck"
                    | "tualakh-ability"
                    | "jacob-version"
                    | "alwyn-ability"
                    | "mage-recovery"
                    | "dagool-transfer"
                    | "personal-protection"
                    | "medical-service"
                    | "peace-tension-pair"
                    | "activated-healing-amount"
                    | "corps-sponsor-income"
                    | "activate-named-rotation"
                    | "foreign-character-action"
                    | "continuity-card"
                    | "card-play-negation"
                    | "conscript-entry"
                    | "event-mode"
                    | "event-participant-role"
                    | "after-attack-role"
                    | "sortie-conflict"
                    | "event-ambassador-conversion"
                    | "event-mark-conversion"
                    | "rebuke-attack"
                    | "tactical-plan"
                    | "dragon-rotations"
                    | "event-target-conflict"
                    | "special-attack-ability"
                    | "fleet-withdrawal"
                    | "character-retrieval-cost"
                    | "fleet-recovery-general"
                    | "fleet-recovery-discard"
                    | "character-retrieval-search"
                    | "attack-hand-discard"
                    | "attack-mark-choice"
                    | "final-premonition-replay"
                    | "final-event-copy"
                    | "conflict-verdict"
                    | "conflict-benefit"
                    | "conflict-character-penalty"
                    | "conflict-influence-choice"
                    | "conflict-declaration-tension"
                    | "resolution-reaction-choice"
                    | "character-search-offer"
                    | "character-search-select"
                    | "elder-cancel-target"
                    | "elder-cancel-pay"
                    | "find-focus-agenda"
                    | "corporation-refusal"
                    | "settlement-partner"
                    | "conference-outcome"
                    | "event-selection"
                    | "coordinated-target"
                    | "coordinated-return"
                    | "strength-participation"
                    | "civic-counterpart"
                    | "participant-tension-benefit"
                    | "timing-resolution"
                    | "calling-shots"
                    | "propaganda-race"
                    | "rose-killer"
                    | "red-tape"
                    | "arms-race-target"
                    | "arms-race-response"
                    | "retributive-prepare"
                    | "valens-war"
                    | "cultural-connection"
                    | "nug-destiny"
                    | "generated-discard-type"
                    | "plague-species"
                    | "multilateral-targets"
                    | "force-back-declaration"
                    | "enhancement-ultimatum"
                    | "resolution-reaction-tension"
                    | "council-location"
                    | "ongoing-lead"
                    | "officer-exchange-lead"
                    | "defensive-leadership"
                    | "media-participation"
                    | "mage-ready"
                    | "immediate-declaration-source"
                    | "settlement-reward"
                    | "contingency-action-target"
                    | "directed-participation"
                    | "racial-command"
                    | "source-chaos-bank"
                    | "muddy-exchange"
                    | "vulnerable-ability"
                    | "vulnerable-amount"
                    | "resolution-package"
                    | "fleet-resolution-support"
                    | "resolution-location-opposition"
                    | "resolution-character-opposition"
            )
        ) {
            // Every flow TypeScript answers is listed above; any other falls through to its last line.
            return Err(EngineError::Rejected(format!(
                "Unsupported decision {}.",
                flow.unwrap_or(pending.kind.as_str())
            )));
        }
        if flow == Some("hidden-title-guess") {
            return self.finish_hidden_title_guess(actor, pending, option_ids.first().map_or("", String::as_str));
        }
        if flow == Some("killing-us-sponsor") {
            return self.finish_killing_us(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("contingency-inspection-teep-cost") {
            return self.finish_contingency_teep_inspection(actor, pending, option_ids);
        }
        if flow == Some("racial-event-options") {
            return self.answer_racial_event_options(actor, pending, option_ids);
        }
        if flow == Some("cycle-hand-return") {
            return self.answer_cycle_hand_return(actor, pending, option_ids);
        }
        if flow == Some("inspection-payment") {
            return self.answer_inspection_payment(actor, pending, option_ids.first().map_or("", String::as_str));
        }
        if flow == Some("inspection-paid-offer") {
            return self.answer_inspection_paid_offer(actor, option_ids.first().map_or("", String::as_str));
        }
        if matches!(flow, Some("character-search-offer" | "character-search-select")) {
            return self.finish_character_search(actor, pending, option_ids);
        }
        if matches!(flow, Some("elder-cancel-target" | "elder-cancel-pay")) {
            return self.finish_elder_cancel(actor, pending, option_ids.first().map_or("", String::as_str));
        }
        if flow == Some("immediate-declaration-source") {
            return self.finish_immediate_declaration_source(actor, pending, option_ids.first().map_or("", String::as_str));
        }
        if flow == Some("find-focus-agenda") {
            return self.finish_find_focus(actor, pending, option_ids.first().map_or("", String::as_str));
        }
        if flow == Some("settlement-partner") {
            return self.finish_settlement_partner(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("enhancement-ultimatum") {
            return self.finish_enhancement_ultimatum(actor, pending, option_ids.first().map_or("", String::as_str));
        }
        if flow == Some("conflict-declaration-tension") {
            return self.finish_verdict_tension(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("move-enhancement") {
            return self.answer_move_enhancement(actor, pending, option_ids.first().map_or("", String::as_str));
        }
        if flow == Some("kemmer-location") {
            return self.answer_kemmer_location(actor, pending, option_ids.first().map_or("", String::as_str));
        }
        if flow == Some("null-field-fleets") {
            return self.answer_null_field_fleets(actor, pending, option_ids);
        }
        if flow == Some("condition-choice") && pending.resume.get("kind").and_then(Value::as_str) == Some("schism") {
            return self.answer_schism(actor, pending, option_ids);
        }
        if flow == Some("condition-choice") && pending.resume.get("kind").and_then(Value::as_str) == Some("sanctity") {
            return self.finish_sanctity(actor, pending, option_ids);
        }
        if flow == Some("condition-choice") && pending.resume.get("kind").and_then(Value::as_str) == Some("allegiance") {
            return self.finish_condition_payment(actor, pending, option_ids);
        }
        if flow == Some("inspection-rotation-costs") {
            return self.answer_portents_costs(actor, pending, option_ids);
        }
        if flow == Some("conflict-verdict-ability") {
            return self.finish_question_authority_ability(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("requested-agenda-target") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.finish_requested_agenda(actor, pending, option);
        }
        if flow == Some("printed-conflict-target") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.answer_printed_conflict_target(actor, option, pending);
        }
        if flow == Some("declare-psi-inspection") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.finish_pci_declaration(actor, option, pending);
        }
        if flow == Some("vote") {
            if pending.resume.get("playerVote").and_then(Value::as_bool) == Some(true)
                || pending.resume.get("isa").and_then(Value::as_bool) == Some(true)
            {
                return self.answer_native_seat_vote(actor, pending, option_ids);
            }
            return self.finish_ordinary_council_vote(actor, pending, option_ids);
        }
        if flow == Some("leaders-kosh-vote") {
            return self.answer_kosh_council_vote(actor,pending,option_ids);
        }
        if flow == Some("vorlon-proxy-vote") {
            return self.answer_proxy_council_vote(actor, pending, first);
        }
        if flow == Some("league-support-vote") {
            return self.answer_league_support_vote(actor, option_ids);
        }
        if flow == Some("leaders-backroom") {
            let [option] = option_ids else {
                return Err(EngineError::Invariant("A Backroom Dealing answer needs one option."));
            };
            return self.answer_ordinary_backroom(actor, option, pending);
        }
        if flow == Some("council-vote-order") {
            return self.answer_ordinary_council_order(actor, pending, option_ids);
        }
        if matches!(flow, Some("political-event-pair" | "political-event-amount")) {
            return self.answer_political_pair(actor, pending, option_ids);
        }
        if flow == Some("council-discard") {
            return self.answer_council_discard(actor, pending, option_ids);
        }
        if flow == Some("card-play-negation") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.finish_card_play_negation(actor, pending, option);
        }
        if flow == Some("host-tool-choice") {
            let option = option_ids.first().map_or("", String::as_str);
            // Hosted effects can discover an unsupported interaction after paying or moving cards.
            // Keep the accepted control-flow continuations, but restore the authoritative
            // command snapshot if an interaction is not translated.
            let mut candidate = self.clone();
            let result = candidate.finish_host_tool(actor, pending, option);
            if matches!(&result, Err(EngineError::Unsupported(_))) {
                if let Some(checkpoint) = self.context.command_checkpoint.as_deref() {
                    *self.state = checkpoint.clone();
                }
            } else {
                *self = candidate;
            }
            return result;
        }
        if flow == Some("conscript-entry") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.finish_conscript_entry(actor, pending, option);
        }
        if flow == Some("zathras-replacement-return") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.answer_zathras_return(actor, pending, option);
        }
        if matches!(flow, Some("first-free-type" | "damage-protection")) {
            let mut candidate = self.clone();
            let result = if flow == Some("first-free-type") {
                candidate.finish_first_free_type(actor, pending, option_ids)
            } else {
                candidate.finish_damage_contingency(actor, pending, option_ids)
            };
            // A warning or refusal needs the command the candidate was replaying.
            if matches!(result, Ok(()) | Err(EngineError::Paused | EngineError::Settled | EngineError::Warned(_)
                | EngineError::Refused(_)))
            {
                *self = candidate;
            } else {
                self.state.pending = Some(pending.clone());
            }
            return result;
        }
        if flow == Some("event-conflict-retarget") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.answer_event_conflict_retarget(actor, pending, option);
        }
        if flow == Some("event-target-conflict") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.finish_event_target_conflict(actor, pending, option);
        }
        if flow == Some("rebuke-attack") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.answer_rebuke_attack(actor, pending, option);
        }
        if matches!(flow, Some("tactical-plan" | "dragon-rotations")) {
            return self.finish_tactical_choice(actor, pending, option_ids);
        }
        if flow == Some("sortie-conflict") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.answer_sortie_conflict(actor, pending, option);
        }
        if matches!(flow, Some("event-ambassador-conversion" | "event-mark-conversion")) {
            let option = option_ids.first().map_or("", String::as_str);
            return self.answer_event_conversion(actor, pending, option);
        }
        if flow == Some("after-attack-role") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.answer_after_attack_role(actor, pending, option);
        }
        if flow == Some("event-participant-role") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.answer_event_participant_role(actor, pending, option);
        }
        if flow == Some("event-mode") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.finish_event_mode(actor, pending, option);
        }
        if flow == Some("foreign-character-action") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.finish_foreign_character_action(actor, pending, option);
        }
        // `if (pending.resume.foreignChoiceActor) actor = String(...)`: only a string is written.
        let foreign = pending.resume.get("foreignChoiceActor");
        let actor = match foreign.and_then(Value::as_str).filter(|seat| !seat.is_empty()) {
            Some(seat) => seat,
            None if super::zones::js_truthy(foreign) => {
                return Err(EngineError::Unrepresentable("a foreign choice actor that is not a seat".to_owned()));
            }
            None => actor,
        };
        if flow == Some("corporation-refusal") {
            return self.finish_corporation_refusal(actor, pending, first);
        }
        if flow == Some("ongoing-consent") {
            return self.finish_ongoing_consent(actor, pending, first);
        }
        if self.ongoing_consent(actor, pending, option_ids)? {
            return Ok(());
        }
        if let Some(result) = self.answer_attack_choice(actor, pending, option_ids) {
            return result;
        }
        if flow == Some("united-fleet") {
            return self.finish_united_fleet(actor, pending, option_ids);
        }
        if flow == Some("attachment-action") {
            return self.finish_quarantine_action(actor, pending, option_ids);
        }
        if flow == Some("final-premonition-replay") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.finish_premonition_replay(actor, pending, option);
        }
        if flow == Some("final-event-copy") {
            return self.finish_final_event_copy(actor, pending, option_ids);
        }
        if flow == Some("crusade-pile") {
            return self.finish_crusade_pile(actor, &pending.resume, option_ids);
        }
        if flow == Some("dissent-upkeep") {
            return self.finish_dissent_upkeep(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("ordered-discard-ready") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.answer_ordered_discard_ready(actor, pending, option);
        }
        if flow == Some("ordered-discard-target") {
            let option = option_ids.first().map_or("", String::as_str);
            if self.finish_borrow_discard(actor, pending, option)?
                || self.finish_play_event_discard(actor, pending, option)?
            {
                return Ok(());
            }
            return self.finish_blue_narn_discard(actor, pending, option);
        }
        if flow == Some("guarded-discard") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.finish_guarded_discard(actor, pending, option);
        }
        if flow == Some("continuity-rule-choice") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.finish_continuity_rule_choice(actor, pending, option);
        }
        if flow == Some("damage-command-protection") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.finish_damage_command_protection(actor, pending, option);
        }
        if flow == Some("discard-command-order") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.finish_discard_command_order(actor, pending, option);
        }
        if flow == Some("discard") {
            return self.finish_discard(actor, option_ids, pending);
        }
        if matches!(flow, Some("air-partner" | "air-restore")) {
            let option = option_ids.first().map_or("", String::as_str);
            return if flow == Some("air-partner") {
                self.finish_air_partner(actor, pending, option)
            } else {
                self.finish_air_restoration(actor, pending, option)
            };
        }
        if flow == Some("enhancement-draw-upkeep") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.finish_enhancement_upkeep(actor, option, pending);
        }
        if matches!(flow, Some("attack-hand-discard" | "attack-mark-choice")) {
            return self.finish_attack_reveal_choice(actor, pending, option_ids);
        }
        if flow == Some("conflict-benefit") {
            // ts: any kind but night and ghost takes the squeeze branch
            if !matches!(pending.resume.get("kind").and_then(Value::as_str), Some("night" | "ghost")) {
                return self.finish_squeeze_benefit(actor, pending, option_ids);
            }
            return self.finish_neutralization_benefit(pending, option_ids);
        }
        if flow == Some("council-location") {
            return self.finish_council_recognition(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("resolution-package") {
            if pending.resume.get("kind").and_then(Value::as_str) == Some("arrest-dissidents") {
                return self.finish_arrest_dissidents_reward(actor, option_ids, pending);
            }
            // ts: every kind but these two takes finishResolutionPackage's last branch
            if pending.resume.get("kind").and_then(Value::as_str) != Some("complete-support") {
                return self.finish_make_angry_reward(actor, option_ids, pending);
            }
            return self.finish_complete_support_reward(actor, option_ids, pending);
        }
        if flow == Some("fleet-resolution-support") {
            return self.finish_fleet_resolution_support(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("continuity-card")
            && pending.resume.get("kind").and_then(Value::as_str) == Some("culture-blank")
        {
            return self.answer_culture_blank(actor, option_ids, pending);
        }
        if flow == Some("continuity-card")
            && pending.resume.get("kind").and_then(Value::as_str) == Some("mistaken-target")
        {
            return self.finish_mistaken_identity(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("resolution-location-opposition") {
            return self.finish_resolution_location_opposition(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("resolution-character-opposition") {
            return self.finish_resolution_character_opposition(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("resolution-reaction-tension") {
            return self.finish_treachery_tension(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if matches!(flow, Some("calling-shots" | "propaganda-race")) {
            return self.finish_timing_designation(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("timing-resolution") {
            return self.finish_timing_resolution(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("cultural-connection") {
            return self.finish_cultural_connection(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("valens-war") {
            return self.finish_valens_war(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("retributive-prepare") {
            return self.finish_retributive_preparation(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("arms-race-target") {
            return self.finish_arms_race_target(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("arms-race-response") {
            return self.finish_arms_race_response(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("red-tape") {
            return self.finish_red_tape(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("rose-killer") {
            return self.finish_rose_killer(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("nug-destiny") {
            return self.finish_nug_mark(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("generated-discard-type") {
            return self.finish_generated_discard(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("plague-species") {
            return self.finish_plague_species(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("multilateral-targets") {
            return self.finish_multilateral_targets(actor, option_ids, pending);
        }
        if flow == Some("force-back-declaration") {
            return self.finish_force_back(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("participant-tension-benefit") {
            return self.finish_participant_tension(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("civic-counterpart") {
            return self.finish_civic_counterpart(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("strength-participation") {
            return self.finish_strength_participation(actor, option_ids, pending);
        }
        if flow == Some("event-selection") {
            return self.finish_event_selection(actor, option_ids, pending);
        }
        if flow == Some("conference-outcome") {
            return self.finish_conference_outcome(actor, option_ids, pending);
        }
        if flow == Some("settlement-reward") {
            return self.finish_settlement_reward(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("muddy-exchange") {
            return self.finish_muddy_choice(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("source-chaos-bank") {
            return self.finish_source_chaos_bank(actor, pending, option_ids.first().map_or("", String::as_str));
        }
        if matches!(flow, Some("vulnerable-ability" | "vulnerable-amount")) {
            return self.finish_vulnerable(actor, pending, option_ids.first().map_or("", String::as_str));
        }
        if flow == Some("racial-command") {
            return self.finish_racial_command(actor, option_ids.first().map_or("", String::as_str));
        }
        if matches!(flow, Some("directed-participation" | "directed-host-role")) {
            return self.finish_directed_participation(actor, pending, option_ids.first().map_or("", String::as_str));
        }
        if flow == Some("contingency-action-target") {
            return self.finish_contingency_action_target(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("resolution-reaction-choice") {
            return self.finish_native_resolution_choice(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("conflict-verdict") {
            return self.finish_blackmail_verdict(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("continuity-card") && pending.resume.get("kind").and_then(Value::as_str) == Some("react-misdirection-cost") {
            return self.answer_misdirection_cost(actor, option_ids, pending);
        }
        if flow == Some("continuity-card") && pending.resume.get("kind").and_then(Value::as_str) == Some("react-strike-back") {
            return self.answer_strike_back(actor, option_ids, pending);
        }
        if flow == Some("continuity-card") && pending.resume.get("kind").and_then(Value::as_str) == Some("react-thomas") {
            return self.answer_thomas_end(actor, option_ids, pending);
        }
        if flow == Some("continuity-card") && pending.resume.get("kind").and_then(Value::as_str) == Some("lennier-return") {
            return self.answer_lennier_return(actor, first, pending);
        }
        let option = option_ids.first().map_or("decline", String::as_str).to_owned();
        if flow == Some("search") {
            return self.finish_open_search(actor, pending, &option);
        }
        if flow == Some("conflict-influence-choice") {
            return self.finish_conflict_influence_choice(actor, pending, &option);
        }
        if flow == Some("conflict-character-penalty") {
            return self.finish_character_penalty(actor, pending, &option);
        }
        if flow == Some("neutralization-restore") {
            return self.finish_neutralization_restore(actor, pending, &option);
        }
        if flow == Some("event-state-targets") {
            return self.finish_state_targets(actor, pending, option_ids);
        }
        if flow == Some("search-outcome") {
            return self.finish_raid_outcome(actor, &option, pending);
        }
        if flow == Some("agenda-cycle-hand") {
            return self.finish_cycle_hand(actor, &option, pending);
        }
        if flow == Some("location-draw-keep") {
            return self.finish_draw_keep(actor, option_ids, pending);
        }
        if flow == Some("location-damage-restore") {
            return self.finish_damage_restore(actor, &option, pending);
        }
        if flow == Some("activate-named-rotation") {
            return self.finish_silent_majority(actor, &option, pending);
        }
        if flow == Some("corps-sponsor-income") {
            return self.finish_corps_sponsor_income(actor, pending, &option);
        }
        if flow == Some("entry-retaliation") {
            return self.finish_entry_retaliation(actor, pending, &option);
        }
        if flow == Some("trait-benefit") {
            return self.finish_trait_benefit(actor, pending, &option);
        }
        if flow == Some("activated-healing-amount") {
            return self.finish_stephen_healing(actor, &option, pending);
        }
        if flow == Some("peace-tension-pair") {
            return self.finish_peace_tension(actor, pending, &option);
        }
        if flow == Some("medical-service") {
            return self.finish_medical_service(actor, pending, option_ids);
        }
        if flow == Some("personal-protection") {
            return self.finish_personal_protection(actor, pending, option_ids.first().map_or("", String::as_str));
        }
        if flow == Some("dagool-transfer") {
            return self.finish_dagool_transfer(actor, pending, option_ids.first().map_or("", String::as_str));
        }
        if flow == Some("mage-recovery") {
            return self.finish_mage_recovery(actor, pending, option_ids.first().map_or("", String::as_str));
        }
        if flow == Some("alwyn-ability") {
            return self.finish_alwyn_ability(actor, pending, option_ids.first().map_or("", String::as_str));
        }
        if flow == Some("jacob-version") {
            return self.finish_jacob_search(actor, pending, option_ids.first().map_or("", String::as_str));
        }
        if flow == Some("ngrath-service") {
            return self.finish_ngrath(actor, first, pending);
        }
        if flow == Some("eye-resolution") {
            return self.finish_eye_resolution(actor, first, pending);
        }
        if flow == Some("fleet-mode") {
            return self.finish_fleet_mode(actor, pending, option_ids.first().map_or("", String::as_str));
        }
        if flow == Some("tualakh-ability") {
            return self.finish_tualakh_ability(pending, option_ids.first().map_or("", String::as_str));
        }
        if flow == Some("corps-father-deck") {
            return self.finish_father_search(actor, pending, &option);
        }
        if flow == Some("filtered-deck-search") {
            return self.finish_shadow_medallion_search(actor, &option, pending);
        }
        if flow == Some("retain-top-entry") {
            return self.finish_lethke_retention(pending, &option);
        }
        if flow == Some("activated-service-entries") && self.activation_selects_ready(pending)? {
            return self.finish_group_ready_selection(actor, option_ids, pending);
        }
        if flow == Some("activated-service-entries") {
            return self.finish_resupply_recovery(actor, &option, pending);
        }
        if flow == Some("activated-mark-payment")
            && self.activation_has_mark_cost(pending)?
        {
            return self.finish_activation_mark_cost(actor, option_ids, pending);
        }
        if flow == Some("activated-mark-payment") {
            return self.finish_servants_mark_payment(actor, &option, pending);
        }
        if flow == Some("activated-restoration") {
            return self.answer_watch_restoration(actor,pending,&option);
        }
        if flow == Some("activated-service-restore") {
            return self.finish_service_restore(actor, &option, pending);
        }
        if flow == Some("activate-purge-mark") {
            return self.finish_purge_mark_activation(actor, &option, pending);
        }
        if flow == Some("normal-heal-amount") {
            return self.finish_matheson_healing(actor, &option, pending);
        }
        if matches!(flow, Some("brakiri-card" | "brakiri-conflict" | "brakiri-ability" | "brakiri-role")) {
            return self.finish_brakiri_activation(actor, &option, pending);
        }
        if (flow == Some("activate-own-tension-race") || flow == Some("signed-delta"))
            && self.nightwatch_tension_pending(pending)?
        {
            return self.answer_nightwatch_tension(actor, &option, pending);
        }
        if self.ability_payment_pending(pending)? {
            return self.answer_ability_payment(actor, &option, pending);
        }
        if flow == Some("flagship-transfer") {
            return self.finish_flagship_transfer(actor, &option, pending);
        }
        if flow == Some("free-draw-count") {
            return self.finish_free_draw_count(actor, &option);
        }
        if matches!(flow, Some("signed-delta" | "tension-destination")) {
            if pending.resume.get("mode").and_then(Value::as_str) == Some("activate") {
                let source = pending.resume.get("instanceId").and_then(Value::as_str)
                    .and_then(|id| self.state.instances.get(id));
                if flow == Some("signed-delta")
                    && pending.resume.get("sourceGeneration").is_some_and(|generation| {
                        source.is_none_or(|card| generation.as_i64() != Some(card.entry_generation))
                    })
                {
                    return Err(EngineError::Rejected("That ability source changed.".to_owned()));
                }
                // ts: Engine.finishActivate, its first test
                let available = match source {
                    Some(card) => {
                        self.behavior(card)?.as_deref().and_then(|behavior| super::action_options::activated_of(behavior)).is_some()
                            && !self.host_text_blanked(card)?
                    }
                    None => false,
                };
                if !available {
                    return Err(EngineError::Rejected("That ability is not available.".to_owned()));
                }
                return self.answer_signed_tension(actor, &option, pending);
            }
            if flow == Some("signed-delta") {
                return self.answer_event_signed_amount(actor, pending, &option);
            }
            return self.answer_event_tension_destination(actor, pending, &option);
        }
        if flow == Some("initiate-conflict-extra") {
            let instance = match pending.resume.get("instanceId") {
                Some(Value::String(id)) => id.clone(),
                Some(other) => other.to_string(),
                None => "undefined".to_owned(),
            };
            return self.finish_initiate_conflict_extra(actor, &instance, &option);
        }
        if flow == Some("activated-paid-healing") {
            return self.finish_paid_healing(actor, &option, pending);
        }
        if flow == Some("activate-group-support-side") {
            return self.finish_group_support_side(actor, &option, pending);
        }
        if flow == Some("activated-conflict-strength") {
            return self.finish_conflict_strength(actor, &option, pending);
        }
        if flow == Some("activate-own-tension-race") {
            return self.finish_tension_destination(actor, pending, &option);
        }
        if flow == Some("activate-choice") {
            return self.finish_activation_choice(actor, &option, pending);
        }
        match flow {
            Some("special-attack-ability") => {
                return self.finish_special_attack_ability(actor, &option, pending);
            }
            Some("wush-purge") => {
                return self.finish_attacked_purge(actor, &option, pending);
            }
            Some("coordinated-target") => {
                return self.finish_coordinated_target(actor, pending, &option);
            }
            Some("coordinated-return") => {
                return self.finish_coordinated_return(actor, &option);
            }
            Some("fleet-withdrawal") => {
                return self.finish_fleet_withdrawal(actor, pending, &option);
            }
            Some("character-retrieval-cost" | "character-retrieval-search") => {
                return self.finish_character_retrieval(actor, &option, pending);
            }
            Some("fleet-recovery-general" | "fleet-recovery-discard") => {
                return self.finish_fleet_recovery(actor, &option, pending);
            }
            Some("response-card" | "continuity-card") => {
                return self.finish_card_effect_choice(actor, &option, pending);
            }
            Some("target") => return self.finish_play_target(actor, &option, pending),
            Some("participation-side") => {
                return self.finish_participation_side(actor, &option, pending);
            }
            Some("participation-ability") => {
                return self.finish_participation_ability(actor, &option, pending);
            }
            Some("character-ability-use") => {
                return self.finish_participation_source(actor, &option, pending);
            }
            Some("homunculus-reveal" | "homunculus-return") => {
                return self.finish_homunculus(actor, &option, pending);
            }
            Some("sever-states") => {
                return self.finish_sever_states(option_ids, pending);
            }
            Some("shadow-assault-win") => {
                return self.finish_shadow_assault_win(actor, &option, pending);
            }
            Some("filter") => return self.answer_aftermath_filter(pending, &option),
            Some("destined-filter") => return self.answer_destined_filter(pending, &option),
            Some("enhancement-highest-ability") => {
                return self.answer_enhancement_ability(actor, pending, &option);
            }
            Some("sponsorship-race") => {
                return self.answer_sponsorship_race(actor, pending, &option);
            }
            Some("drawn-discard" | "event-draw-exhaustion") => {
                return self.answer_drawn_discard(actor, pending, &option);
            }
            Some("draw-bottom-exhaustion" | "bottom-hand-card") => {
                return self.answer_bottom_hand(actor, pending, &option);
            }
            Some("ready-round-fee") => {
                return self.answer_ready_round_fee(actor, pending, &option);
            }
            Some(flow @ ("babylon4-offer" | "babylon4-remove" | "babylon4-add" | "babylon4-hand")) => {
                return self.answer_babylon4_rebuild(actor, flow, option_ids);
            }
            Some("return-conflict-hand") => {
                return self.finish_return_conflict_to_hand(actor, &option, pending);
            }
            Some("discarded-conflict") => {
                return self.finish_discarded_conflict(&option, pending);
            }
            Some("casualty-reports-discard") => {
                return self.finish_casualty_reports_discard(actor, &option, pending);
            }
            Some("well-publicized-media") => {
                let conflict = pending.resume.get("conflictId").and_then(Value::as_str).unwrap_or_default().to_owned();
                let amount = match pending.resume.get("amount") {
                    None | Some(Value::Null) => 1.0,
                    Some(value) => value.as_f64().unwrap_or(f64::NAN),
                };
                return self.finish_well_publicized(actor, &option, &conflict, amount, pending.kind == "well-publicized-media");
            }
            Some("purge-disloyal-discard") => {
                return self.finish_purge_disloyal_discard(actor, &option);
            }
            Some("discard-target-group") => {
                return self.finish_discard_target_controlled_group(&option, pending);
            }
            Some("discard-sv-mark-cards") => {
                return self.finish_discard_sv_mark_cards(actor, option_ids, pending);
            }
            Some("sustain") => {
                return self.finish_sustain(actor, pending, option_ids);
            }
            Some("inspection-hand-top") => {
                return self.answer_centauri_hand_top(actor, pending, &option);
            }
            Some("inspection-keep-event") => {
                return self.answer_duplicate_event_keep(actor, pending, &option);
            }
            Some("optional-hand-inspection") => {
                return self.answer_conspiracy_inspection(actor, pending, &option);
            }
            Some("inspection-bottom") => {
                return self.finish_psi_inspected_bottom(actor, pending, &option);
            }
            Some("inspection-hand-target") => {
                return self.answer_portents_hand(actor, pending, &option);
            }
            Some("revealed-prefix-restore") => {
                return self.answer_revealed_prefix(actor, pending, &option);
            }
            Some("inspected-hand-entry") => {
                return self.finish_inspected_hand_entry(actor, pending, &option);
            }
            Some("shadow-refresh-offer" | "shadow-refresh-exhaustion") => {
                return self.answer_shadow_refresh(actor, pending, &option);
            }
            Some("inspection-order") => {
                return self.answer_inspection_order(actor, pending, &option);
            }
            Some("third-age-order") => {
                return self.answer_third_age_order(actor, pending, &option);
            }
            Some("typed-hand-discard") => {
                return self.finish_typed_hand_discard(actor, &option, pending);
            }
            Some("income-veto") => {
                return self.answer_income_veto(actor, pending, &option);
            }
            Some("conflict-verdict-choice") => {
                if matches!(pending.resume.get("mode").and_then(Value::as_str), Some("plans" | "statement")) {
                    return self.answer_agenda_verdict(actor, pending, &option);
                }
                return self.answer_inspection_verdict(actor, pending, &option);
            }
            Some("well-hand") => return self.answer_well_hand(actor, pending, &option),
            Some("cosmic-failure-fleet") => return self.answer_cosmic_failure_fleet(actor, pending, &option),
            Some("follow-hand-player") => {
                return self.answer_precision_strike_hand(actor, pending, &option);
            }
            Some("hand-inspection" | "follow-discard") => {
                return self.answer_telepathic_scan(actor, pending, &option);
            }
            Some("ready-action-cost") => {
                return self.answer_ready_action_cost(actor, pending, &option);
            }
            Some("event-chosen-influence") => {
                return self.finish_event_chosen_influence(actor, &option, pending);
            }
            Some("host-tool-elder-loss") => {
                return self.answer_growing_conspiracy(actor, pending, &option);
            }
            Some("event-strength-choice" | "event-rotation-cost") => {
                return self.finish_event_strength_choice(actor, &option, pending);
            }
            Some("solo-flight-ability" | "solo-flight-recycle") => {
                return self.finish_solo_flight_choice(actor, &option, pending);
            }
            Some("player-intervention-prevent") => {
                return self.finish_intervention_prevent(actor, &option, pending);
            }
            Some("player-intervention-discard") => {
                return self.finish_intervention_discard(&option, pending);
            }
            Some("event-mark-cost") => {
                return self.finish_event_mark_cost(actor, &option, pending);
            }
            Some("combat-history-choice") => {
                return self.finish_combat_history_choice(actor, &option, pending);
            }
            _ => {}
        }
        if flow == Some("aftermath-attack-mark") {
            return self.finish_aftermath_attack_mark(actor, &option, pending);
        }
        if flow == Some("aftermath-target") {
            return self.finish_aftermath_target(actor, &option, pending);
        }
        if flow == Some("isa-ambassador-repair") {
            return self.finish_isa_ambassador_repair(actor, &option, pending);
        }
        if flow == Some("repair-amount") {
            return self.finish_fleet_repair_amount(actor, &option, pending);
        }
        if flow == Some("recovery-recycle") {
            return self.answer_not_dead_yet_recycle(actor, &option, pending);
        }
        if flow == Some("recovery-marks")
            && pending.resume.get("recycle").and_then(Value::as_bool) == Some(true)
        {
            return self.finish_not_dead_yet_recycle(actor, option_ids, pending);
        }
        if flow == Some("recovery-marks")
            && let Some(source) = pending.resume.get("sourceId").and_then(Value::as_str).and_then(|id| self.state.instances.get(id))
            && self.behavior(source)?.is_some_and(|b| b.id == "event.not-dead-yet")
        {
            return self.finish_not_dead_yet_marks(actor, pending, option_ids);
        }
        if matches!(flow, Some("recovery-payment" | "recovery-marks")) {
            return self.finish_paid_recovery_selection(actor, pending, option_ids);
        }
        if flow == Some("recovery-plan") {
            return self.finish_recovery_plan(actor, &option, pending);
        }
        if flow == Some("discard-recovery-payment") {
            if pending.resume.get("actionId").and_then(Value::as_str) == Some("grow") {
                return self.finish_mother_ship_growth(actor, option_ids, pending);
            }
            if pending.resume.get("actionId").and_then(Value::as_str) == Some("recover") {
                return self.finish_mark_discard_recovery(actor, &option, pending);
            }
            return self.finish_empire_builder_war(actor, &option, pending);
        }
        if flow == Some("end-turn-event-return") {
            let id = pending.resume.get("returnId").and_then(Value::as_str)
                .ok_or(EngineError::Invariant("end-turn-event-return: the record"))?;
            return self.finish_paid_recovery_return(actor, id, &option);
        }
        if flow == Some("variable-influence") {
            if pending.resume.get("mode").and_then(Value::as_str) == Some("event") {
                return self.finish_variable_influence(actor, &option, pending);
            }
            return self.finish_hobbs_payment(actor, &option, pending);
        }
        if flow == Some("altruism-reward") {
            return self.finish_altruism_reward(actor, &option, pending);
        }
        if flow == Some("allow-tension") {
            return self.finish_allow_tension(actor, &option, pending);
        }
        if flow == Some("favor-recipient") {
            return self.finish_favor_reward(actor, &option, pending);
        }
        if flow == Some("duel-return") {
            return self.answer_duel_return(actor, &option, pending);
        }
        if flow == Some("homeworld-bonus") {
            return self.finish_homeworld_bonus(actor, &option, pending);
        }
        if flow == Some("accommodation-reward") {
            return self.finish_accommodation_reward(actor, &option, pending);
        }
        if flow == Some("queued-holo-payment") {
            return self.finish_queued_holo(actor, &option, pending);
        }
        if flow == Some("conflict-modifier-payment") {
            return self.finish_holo_payment(actor, &option, pending);
        }
        if matches!(flow, Some("participant-tactic-target" | "participant-tactic-ability")) {
            let option = option_ids.first().map_or("", String::as_str);
            return self.answer_at_any_cost(actor, pending, option);
        }
        if flow == Some("influence-loss-response") {
            return self.finish_influence_loss_response(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("mandatory-fleet-opposition") {
            return self.finish_mandatory_fleet_opposition(actor, option_ids.first().map_or("", String::as_str));
        }
        if flow == Some("vorlon-dream-mark") {
            return self.finish_vorlon_dream_choice(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("good-press-saving") {
            return self.finish_good_press_saving(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("faction-enhancement-destination") {
            return self.finish_faction_enhancement_destination(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("rangers-transfer") {
            return self.finish_rangers_transfer(actor, option_ids.first().map_or("", String::as_str));
        }
        if flow == Some("resolution-service") {
            return self.finish_resolution_service(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("consumed-choice") {
            let option = option_ids.first().map_or("", String::as_str);
            return self.answer_consumed_by_shadows(actor, pending, option);
        }
        if flow == Some("aftermath-recovery") {
            return self.finish_aftermath_discard_recovery(actor, pending, option_ids);
        }
        if flow == Some("aftermath-benefit") {
            return self.finish_aftermath_benefit_choice(actor, pending, option_ids);
        }
        if flow == Some("aftermath-resolution") {
            return self.finish_aftermath_resolution_choice(actor, pending, option_ids);
        }
        if flow == Some("aftermath-settlement") {
            return self.finish_settlement_choice(pending, option_ids);
        }
        if flow == Some("casualty-aftermath") {
            return self.finish_casualty_aftermath_choice(actor, option_ids, pending);
        }
        if flow == Some("casualty-selection") {
            return self.finish_casualty_selection(actor, option_ids, pending);
        }
        if flow == Some("aftermath-copies") {
            return self.finish_aftermath_copies(actor, option_ids, pending);
        }
        if flow == Some("activate-led-fleet") {
            return self.finish_lennan_repair(actor, &option, pending);
        }
        if flow == Some("activate-target") {
            return self.finish_activation_target(actor, &option, pending);
        }
        if flow == Some("knowledge-discard") {
            return self.finish_knowledge_discard(actor, pending, option_ids);
        }
        if flow == Some("draw-award-exhaustion") {
            return self.finish_relaxation_award_exhaustion(actor, &option);
        }
        if flow == Some("buy") {
            return self.finish_buy(actor, &option);
        }
        if matches!(flow, Some("faction-event-selection" | "resigned-turns")) {
            return self.finish_faction_event_choice(actor, pending, option_ids);
        }
        if flow == Some("assembly-choice") {
            return self.finish_assembly(actor, option_ids, pending);
        }
        if matches!(flow, Some("entry-economy-choice" | "entry-economy-cost")) {
            return self.finish_business_entry_choice(actor, pending, option_ids);
        }
        if flow == Some("entry-policy-selection") {
            return self.finish_entry_policy_selection(actor, pending, option_ids);
        }
        if flow == Some("ability-permission-target") {
            return self.finish_ability_action_choice(actor, pending, &option);
        }
        if flow == Some("draw-rotation-cycle") {
            return self.finish_draw_rotation(actor, &option, pending);
        }
        if flow == Some("ongoing-counter") {
            return self.finish_ongoing_counter(actor, pending, &option);
        }
        if flow == Some("replacement-discard-cost") {
            return self.finish_replacement_discard(actor, pending, option_ids);
        }
        if flow == Some("replacement-aftermaths") {
            return self.finish_replacement_aftermaths(actor, pending, option_ids);
        }
        if flow == Some("replacement-transfer") {
            return self.finish_replacement_transfer(actor, pending, option_ids);
        }
        if flow == Some("replacement-aftermaths") {
            return self.finish_replacement_aftermaths(actor, pending, option_ids);
        }
        if flow == Some("conversion-initiation-rotation") {
            return self.finish_initiation_rotation(actor, pending, &option);
        }
        if flow == Some("build-pick") {
            return self.build(actor, Some(&option));
        }
        if flow == Some("chrysalis-choice") {
            return self.finish_chrysalis_choice(actor, pending, &option);
        }
        if flow == Some("ongoing-choice") {
            if pending.resume.get("kind").and_then(Value::as_str) == Some("store") {
                return self.finish_galen_store(actor, pending, &option);
            }
            if pending.resume.get("kind").and_then(Value::as_str) == Some("galen-boost") {
                return self.finish_galen_boost(actor, pending, &option);
            }
            if pending.resume.get("kind").and_then(Value::as_str) == Some("mothership-cost") {
                return self.finish_mothership_payment(actor, pending, &option);
            }
            if pending.resume.get("kind").and_then(Value::as_str) == Some("lobbyists") {
                return self.finish_lobbyists(actor, pending, &option);
            }
            if pending.resume.get("kind").and_then(Value::as_str) == Some("kosh") {
                return self.finish_kosh(actor, pending, &option);
            }
            if pending.resume.get("kind").and_then(Value::as_str) == Some("squadron") {
                return self.finish_squadron(actor, pending, &option);
            }
            if pending.resume.get("kind").and_then(Value::as_str) == Some("lochley-fleet") {
                return self.finish_lochley_fleet(actor, pending, &option);
            }
            if pending.resume.get("kind").and_then(Value::as_str) == Some("repair") {
                return self.finish_jump_repair(actor, pending, &option);
            }
            if pending.resume.get("kind").and_then(Value::as_str) == Some("gear-upkeep") {
                return self.finish_gear_upkeep(pending, &option);
            }
            // TypeScript also answers a `bureaucratic` kind here, which no prompt writes.
            if pending.resume.get("kind").and_then(Value::as_str) != Some("galen-mark") {
                return Err(EngineError::Rejected("Unknown ongoing-card choice.".to_owned()));
            }
            return self.finish_galen_mark(actor, pending, &option);
        }
        if flow == Some("ongoing-lead") {
            return self.finish_ongoing_lead(actor, pending, &option);
        }
        if flow == Some("officer-exchange-lead") {
            return self.finish_officer_exchange_lead(actor, pending, &option);
        }
        if flow == Some("defensive-leadership") {
            return self.finish_defensive_leadership(actor, pending, &option);
        }
        if flow == Some("media-participation") {
            return self.finish_media_permission(actor, pending, &option);
        }
        if flow == Some("mage-ready") {
            return self.finish_mage_ready(actor, pending, &option);
        }
        if flow == Some("promotion-fleet-discount") {
            return self.finish_promotion_fleet(actor,pending,&option);
        }
        if flow == Some("corporate-promotion") {
            return self.finish_corporate_promotion(actor, pending, &option);
        }
        if flow == Some("character-reaction") {
            return self.finish_character_reaction(actor, pending, &option);
        }
        if flow == Some("half-hand-discard") {
            return self.finish_half_hand_discard(actor, pending, option_ids);
        }
        if flow == Some("policy-action") {
            return self.finish_policy_action(actor, pending, &option);
        }
        if flow == Some("reprogram-host") {
            return self.finish_reprogram_host(actor, pending, &option);
        }
        if flow == Some("forfeit-pick") {
            return self.finish_forfeit_pick(actor, &option);
        }
        if matches!(
            flow,
            Some("sponsor-pick" | "sponsor-destination" | "enhance-faction" | "name-vorlon-order" | "sponsor-investment" | "shadow-upgrade-purge" | "sponsor-location-discount")
        ) {
            let resume: Map<String, Value> = pending
                .resume
                .iter()
                .map(|(key, value)| (key.clone(), value.clone()))
                .collect();
            return self.finish_sponsor_choice(actor, &resume, &option);
        }
        if matches!(flow, Some("sponsor-enhancement-host" | "attach-enhancement")) {
            let resume: Map<String, Value> = pending
                .resume
                .iter()
                .map(|(key, value)| (key.clone(), value.clone()))
                .collect();
            return if flow == Some("attach-enhancement") {
                self.finish_attach_enhancement(actor, &resume, &option)
            } else {
                self.finish_sponsor_host(actor, &resume, &option)
            };
        }
        if matches!(flow, Some("acolyte-use" | "acolyte-discard")) {
            let resume: Map<String, Value> = pending
                .resume
                .iter()
                .map(|(key, value)| (key.clone(), value.clone()))
                .collect();
            return self.finish_acolyte_choice(actor, &resume, &option);
        }
        if matches!(
            flow,
            Some("sponsor-action-target" | "chaos-count" | "chaos-source" | "chaos-draw")
        ) {
            let resume: Map<String, Value> = pending
                .resume
                .iter()
                .map(|(key, value)| (key.clone(), value.clone()))
                .collect();
            return self.finish_sponsor_event_choice(actor, &resume, &option);
        }
        if flow == Some("attach-contingency") {
            let resume: Map<String, Value> = pending
                .resume
                .iter()
                .map(|(key, value)| (key.clone(), value.clone()))
                .collect();
            return self.finish_contingency_choice(actor, &resume, &option);
        }
        if flow == Some("tension-fleet-support") {
            return self.finish_tension_fleet_support(actor, pending, &option);
        }
        if flow == Some("conquest-response") {
            return self.finish_conquest_response(actor, pending, &option);
        }
        if flow == Some("elder-location-rotate") {
            let resume: Map<String, Value> = pending
                .resume
                .iter()
                .map(|(key, value)| (key.clone(), value.clone()))
                .collect();
            return self.finish_elder_location_rotate(actor, &option, &resume);
        }
        if flow == Some("response") {
            return self.resolve_response(actor, &option, pending);
        }
        if flow == Some("target-conversion-ability") {
            return self.finish_target_conversion_ability(actor, &option, pending);
        }
        if flow == Some("dark-legacy") {
            return self.finish_dark_legacy(actor, &option, pending);
        }
        if flow == Some("action") {
            return self.resolve_action(actor, &option);
        }
        if flow == Some("mercenary-action") {
            // The winning bidder dictates; the mercenary acts for the faction that controls it (R1 p. 22; R2:p72:e9).
            if !self.mercenary_options(actor)?.iter().any(|entry| entry.get("id").and_then(Value::as_str) == Some(option.as_str())) {
                return Err(EngineError::Rejected("Choose an action of the mercenary you won.".to_owned()));
            }
            let seat = match self.acting_mercenary()? {
                Some(source) if option != "pass" => source.controller_seat.clone(),
                _ => actor.to_owned(),
            };
            return self.resolve_action_as(&seat, &option, true);
        }
        if flow == Some("aftermath") {
            return self.resolve_aftermath(actor, &option);
        }
        if flow == Some("drakh-exchange") {
            return self.finish_drakh_exchange(actor, &option, pending);
        }
        if flow == Some("drakh-pawn-target") {
            return self.finish_drakh_pawn_target(actor, &option, pending);
        }
        if flow == Some("chaos") {
            self.finish_chaos(actor, &option)?;
            return if pending.resume.get("after").and_then(Value::as_str) == Some("action") {
                self.next_opportunity(actor)
            } else {
                Ok(())
            };
        }
        if let Some(
            flow @ ("faction-conflict-target"
            | "agenda-conflict-target"
            | "character-conflict-target"
            | "location-conflict-target"
            | "fleet-conflict-target"
            | "any-in-play-conflict-target"),
        ) = flow
        {
            return self.finish_target_answer(actor, flow, &option, pending);
        }
        if flow == Some("discard-character-conflict-target") {
            return self.finish_discard_character_conflict_target(actor, &option, pending);
        }
        if flow == Some("densha-reveal") {
            return self.finish_densha_reveal(actor, &option, pending);
        }
        if flow == Some("copy-entry-net") {
            return self.copy_entry_net_finish(actor, option_ids, pending);
        }
        if flow == Some("attach-linked-location") {
            let text = |key: &str| pending.resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
            let open = super::zones::js_truthy(pending.resume.get("openResponses"));
            return self.apply_linked_location(actor, &text("instanceId"), &option, open);
        }
        if flow == Some("copy-entry-drone") {
            return self.copy_entry_drone_finish(actor, option_ids, pending);
        }
        if flow == Some("shadow-ship-return") {
            return self.finish_shadow_ship_return(actor, &option, &pending.resume);
        }
        if flow == Some("fleet-copy-return") {
            return self.finish_fleet_copy_return(actor, option_ids);
        }
        if flow == Some("copy-enhancement-destination") {
            return self.finish_copy_enhancement_destination(actor, &option, pending);
        }
        if flow == Some("race-conflict-target") {
            return self.finish_race_conflict_target(actor, &option, pending);
        }
        if flow == Some("drakh-declaration") {
            return self.finish_drakh_declaration(actor, option_ids, pending);
        }
        if flow == Some("gunboat-attack-race") {
            return self.finish_gunboat_race(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("knowledge-power-outcome") {
            return self.finish_knowledge_power(actor, option_ids.first().map_or("", String::as_str), pending);
        }
        if flow == Some("civic-targets") {
            return self.finish_agitation_targets(actor, &option, pending);
        }
        if flow == Some("faction-pair-conflict-target") {
            return self.finish_faction_pair_target(actor, &option, pending);
        }
        if flow == Some("psi-bid-sign") {
            let sign = option_ids.first().map_or("", String::as_str);
            let lyta = pending.resume.get("instanceId").and_then(Value::as_str).unwrap_or("");
            let amount = pending.resume.get("amount").and_then(Value::as_f64).unwrap_or(0.0);
            return self.finish_psi_influence_bid(actor, lyta, amount, sign);
        }
        if flow == Some("late-conflict-race") {
            let id = option_ids.first().map_or("", String::as_str);
            return self.late_conflict_race_finish(actor, id, pending);
        }
        if flow == Some("time-jump-target") {
            let id = option_ids.first().map_or("", String::as_str);
            return self.time_jump_finish(actor, id, pending);
        }
        if flow == Some("motive-payment") {
            return self.finish_motive_payment(actor, &option, pending);
        }
        if flow == Some("bluff-target") {
            return self.finish_bluff_target(actor, &option, pending);
        }
        if flow == Some("war-target") {
            let resume: Map<String, Value> = pending
                .resume
                .iter()
                .map(|(key, value)| (key.clone(), value.clone()))
                .collect();
            return self.finish_war_target(actor, &option, &resume);
        }
        self.resolve_declare(actor, &option)
    }

    /// The `crusade-pile` branch: rerun `selectOpening` with the chosen pile.
    fn finish_crusade_pile(
        &mut self,
        actor: &str,
        resume: &crate::model::JsRecord<Value>,
        pile_ids: &[String],
    ) -> EngineResult<()> {
        let mut opening = Map::new();
        for key in [
            "ambassadorId",
            "otherIds",
            "crusadeId",
            "secondaryAmbassadorId",
        ] {
            if let Some(value) = resume.get(key) {
                opening.insert(key.to_owned(), value.clone());
            }
        }
        opening.insert("pileIds".to_owned(), Value::from(pile_ids.to_vec()));
        // `if(error)throw new Error(error.message)`
        if let Some(error) = self.select_opening(actor, &opening)? {
            return Err(EngineError::Rejected(error.message));
        }
        Ok(())
    }

    pub(crate) fn seat_index(&self, actor: &str) -> EngineResult<usize> {
        self.state
            .factions
            .iter()
            .position(|seat| seat.seat_id == actor)
            .ok_or_else(|| EngineError::Rejected(format!("Unknown seat {actor}")))
    }
}

/// ts: `/Media/i` on a bold trait.
fn has_media_word(text: &str) -> bool {
    let lower = text.to_lowercase();
    lower.match_indices("media").any(|(at, word)| {
        let before = lower.get(..at).and_then(|text| text.chars().next_back());
        let after = lower.get(at + word.len()..).and_then(|text| text.chars().next());
        !before.is_some_and(|c| c.is_alphanumeric() || c == '_')
            && !after.is_some_and(|c| c.is_alphanumeric() || c == '_')
    })
}

impl Engine {
    // ts: Engine.canDeclareAgainstFirstOnes
    pub(super) fn can_declare_against_first_ones(&self, actor: &str, source: &CardInstance) -> EngineResult<bool> {
        if source.controller_seat != actor
            || source.zone != ZoneName::Agenda
            || source.face_down
            || self.host_text_blanked(source)?
            || !self.behavior(source)?.is_some_and(|b| {
                b.agenda.as_ref().is_some_and(|a| a.declare_against_first_ones == Some(true))
            })
            || !(self.state.shadow_war
                || self.state.shadow_war_has_begun == Some(true)
                || self.state.shadow_vorlon_influence_locked)
        {
            return Ok(false);
        }
        let seat = faction(&self.state, actor)?;
        Ok(self.faction_mark_total(seat, crate::model::MarkName::Shadow)? == 0.0
            && self.faction_mark_total(seat, crate::model::MarkName::Vorlon)? == 0.0)
    }

    /// `promptConflict`'s First One and table agenda options.
    fn agenda_declaration_options(&self, seat_id: &str, first: bool, unrestricted: bool) -> EngineResult<Vec<Value>> {
        let mut options = Vec::new();
        if !first {
            return Ok(options);
        }
        if unrestricted {
            for source in controlled(&self.state.instances, seat_id) {
                if source.zone == ZoneName::Agenda && self.can_declare_against_first_ones(seat_id, source)? {
                    for (target, name) in [("shadow", "Shadows"), ("vorlon", "Vorlons")] {
                        options.push(json!({
                            "id": format!("declare-first-one:{}:{}:{target}", source.id, source.entry_generation),
                            "label": format!("Declare a Military conflict against the {name}"),
                        }));
                    }
                }
            }
        }
        for source in controlled(&self.state.instances, seat_id) {
            if source.zone == ZoneName::Agenda && self.table_agenda_legal(seat_id, source)? {
                let cost = self.agenda_declaration_cost(source)?;
                options.push(json!({
                    "id": format!("declare-table-agenda:{}:{}", source.id, source.entry_generation),
                    "influenceCost": JsNumber(cost),
                    "label": format!("Apply {} influence: initiate {}",
                        crate::model::js::number_to_string(cost), self.def(source)?.name),
                }));
            }
        }
        Ok(options)
    }

    // ts: Engine.resolveDeclare, declare-table-agenda
    pub(super) fn begin_table_agenda(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let illegal = || EngineError::Rejected("That agenda conflict is not legal.".to_owned());
        let mut parts = option.split(':').skip(1);
        let id = parts.next().unwrap_or("");
        let generation = parts.next().unwrap_or("");
        let source = self.state.instances.get(id).ok_or_else(illegal)?;
        if generation.parse::<f64>().ok() != Some(source.entry_generation as f64)
            || !self.table_agenda_legal(actor, source)?
        {
            return Err(illegal());
        }
        let behavior = self.behavior(source)?.ok_or_else(illegal)?;
        let agenda = behavior.agenda.as_ref().ok_or_else(illegal)?;
        let spec = agenda.declaration_conflict.as_ref().ok_or_else(illegal)?;
        if spec.targeted == Some(true) && self.defer_now() {
            // Bug 12: the targeted agenda conflict is declared now and its target named at initiation.
            let meddle = self.continuity_kind(source)? == Some(ContinuityCardPolicy::Meddle);
            let none = if meddle {
                self.meddling_options(actor)?.is_empty()
            } else {
                !active_factions(&self.state).any(|seat| seat.seat_id != actor)
            };
            if none {
                return Err(EngineError::Rejected("No legal agenda conflict targets.".to_owned()));
            }
            let (kind, behavior_id) = (spec.r#type.clone(), spec.behavior_id.clone());
            let master = !meddle && self.ongoing_kind(source)? == Some(OngoingCardPolicy::MasterAll);
            let cost = self.agenda_declaration_cost(source)?;
            let generated = self.conflict_source(source)?;
            if let Some(error) = self.pay_influence(actor, cost)? {
                return Err(EngineError::Rejected(error));
            }
            let partial: Map<String, Value> = super::helpers::literal(json!({
                "generatedSource": generated, "origin": "agenda", "initiatorSeat": actor, "type": kind,
                "alternateParticipationAbilities": if master { json!(["diplomacy", "intrigue", "psi", "military", "leadership"]) } else { json!([]) },
                "cardInstanceId": null, "behaviorId": behavior_id, "faceDown": false, "resolveFirst": false,
                "rewardMargin": if meddle { Value::Null } else { json!(5) }, "multiSide": false, "war": false,
                "automaticOpposition": 0, "initiationInfluenceCost": JsNumber(cost),
                "targetPending": "requested-agenda",
            }))?;
            let conflict = self.add_conflict(&partial)?;
            self.record_declaration_paid(actor, &conflict)?;
            self.state.cursor += 1;
            return self.prompt_conflict();
        }
        if spec.targeted == Some(true) {
            let source = source.clone();
            return self.prompt_requested_agenda(actor, &source);
        }
        let eyes = agenda.condition_agenda.as_ref()
            .and_then(|kind| serde_json::to_value(kind).ok())
            .is_some_and(|kind| kind == "eyes");
        let (kind, behavior_id) = (spec.r#type.clone(), spec.behavior_id.clone());
        let master = self.ongoing_kind(source)? == Some(OngoingCardPolicy::MasterAll);
        let cost = self.agenda_declaration_cost(source)?;
        let generated = self.conflict_source(source)?;
        if let Some(error) = self.pay_influence(actor, cost)? {
            return Err(EngineError::Rejected(error));
        }
        // TypeScript reads the cost again after paying; payment does not change it.
        let cost = self.agenda_declaration_cost(self.instance(id)?)?;
        let partial: Map<String, Value> = super::helpers::literal(json!({
            "generatedSource": generated, "origin": "agenda", "initiatorSeat": actor, "type": kind,
            "alternateParticipationAbilities": if master { json!(["diplomacy", "intrigue", "psi", "military", "leadership"]) } else { json!([]) },
            "cardInstanceId": null, "behaviorId": behavior_id, "faceDown": false, "resolveFirst": false,
            "rewardMargin": null, "multiSide": !eyes && !master, "war": false, "automaticOpposition": 0,
            "initiationInfluenceCost": JsNumber(cost),
        }))?;
        self.add_conflict(&partial)?;
        self.state.cursor += 1;
        self.prompt_conflict()
    }

    // ts: Engine.meddlingOptions
    fn meddling_options(&self, actor: &str) -> EngineResult<Vec<(String, String)>> {
        let own = faction(&self.state, actor)?.race.clone();
        let mut races: Vec<String> = Vec::new();
        for seat in active_factions(&self.state) {
            if seat.race != own && !races.contains(&seat.race) {
                races.push(seat.race.clone());
            }
        }
        let mut options = Vec::new();
        for kind in ["intrigue", "diplomacy", "military"] {
            let behavior_id = format!("conflict.meddling-{kind}");
            for race in &races {
                let seats: Vec<String> = active_factions(&self.state)
                    .filter(|seat| &seat.race == race)
                    .map(|seat| seat.seat_id.clone())
                    .collect();
                let mut allowed = true;
                for seat in &seats {
                    allowed = allowed && self.isa_declaration_allowed(actor, kind, &behavior_id, Some(seat), None)?;
                }
                if allowed {
                    options.push((format!("{kind}:{race}"), format!("{kind} conflict targeting {race}")));
                }
            }
        }
        Ok(options)
    }

    // ts: Engine.finishContinuityCard, meddle-type
    pub(crate) fn finish_meddle_type(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let resume = &pending.resume;
        let id = resume.get("sourceId").and_then(Value::as_str).unwrap_or_default();
        let source = self.state.instances.get(id)
            .filter(|source| resume.get("generation").and_then(Value::as_f64) == Some(source.entry_generation as f64)
                && resume.get("turn").and_then(Value::as_f64) == Some(self.state.turn as f64))
            .ok_or_else(|| EngineError::Rejected("That effect entry expired.".to_owned()))?;
        if let Some(named) = self.initiating_conflict(Some("requested-agenda")) {
            let changed = || EngineError::Rejected("That agenda conflict choice changed.".to_owned());
            if self.conflict(&named)?.initiator_seat != actor
                || !self.meddling_options(actor)?.iter().any(|(choice, _)| choice == option)
            {
                return Err(changed());
            }
            let (kind, race) = option.split_once(':').ok_or_else(changed)?;
            let conflict = self.conflict_mut(&named)?;
            conflict.r#type = kind.to_owned();
            conflict.behavior_id = format!("conflict.meddling-{kind}");
            conflict.target_race = Some(race.to_owned());
            let message = format!("{} targets {race}.", self.name(actor));
            self.log("public", &message, None)?;
            self.complete_named_target(&named)?;
            return self.prompt_conflict();
        }
        if !self.table_agenda_legal(actor, source)?
            || !self.meddling_options(actor)?.iter().any(|(choice, _)| choice == option)
        {
            return Err(EngineError::Rejected("That agenda conflict choice changed.".to_owned()));
        }
        let (kind, race) = option.split_once(':')
            .ok_or_else(|| EngineError::Rejected("That agenda conflict choice changed.".to_owned()))?;
        let cost = self.agenda_declaration_cost(source)?;
        let generated = self.conflict_source(source)?;
        if let Some(error) = self.pay_influence(actor, cost)? {
            return Err(EngineError::Rejected(error));
        }
        let partial: Map<String, Value> = super::helpers::literal(json!({
            "generatedSource": generated, "origin": "agenda", "initiatorSeat": actor, "type": kind,
            "cardInstanceId": null, "behaviorId": format!("conflict.meddling-{kind}"), "faceDown": false,
            "resolveFirst": false, "rewardMargin": null, "multiSide": false, "war": false,
            "automaticOpposition": 0, "initiationInfluenceCost": JsNumber(cost),
        }))?;
        let conflict_id = self.add_conflict(&partial)?;
        self.conflict_mut(&conflict_id)?.target_race = Some(race.to_owned());
        self.state.cursor += 1;
        self.prompt_conflict()
    }

    // ts: Engine.promptRequestedAgenda
    pub(super) fn prompt_requested_agenda(&mut self, actor: &str, source: &CardInstance) -> EngineResult<()> {
        if self.continuity_kind(source)? == Some(ContinuityCardPolicy::Meddle) {
            let options: Vec<Value> = self.meddling_options(actor)?.into_iter()
                .map(|(id, label)| json!({"id": id, "label": label}))
                .collect();
            if options.is_empty() {
                return Err(EngineError::Rejected("No legal meddling conflict targets.".to_owned()));
            }
            let name = self.def(source)?.name.clone();
            let mut resume = Map::new();
            resume.insert("flow".to_owned(), json!("continuity-card"));
            resume.insert("kind".to_owned(), json!("meddle-type"));
            resume.insert("sourceId".to_owned(), json!(source.id));
            resume.insert("generation".to_owned(), json!(source.entry_generation));
            resume.insert("turn".to_owned(), json!(self.state.turn));
            if let Some(play) = self.context.aftermath_play_context_id.as_ref() {
                resume.insert("aftermathPlayId".to_owned(), json!(play));
            }
            let choice = self.choice(
                json!({
                    "questionSourceId": source.id, "chooserSeat": actor, "kind": "list", "optional": false,
                    "visibility": "public", "prompt": format!("Choose an effect of {name}."),
                    "publicPrompt": format!("{} is resolving {name}.", self.name(actor)),
                    "options": options, "min": 1, "max": 1,
                }),
                super::helpers::literal(Value::Object(resume))?,
            )?;
            self.prompt(choice);
            return Ok(());
        }
        let options: Vec<Value> = active_factions(&self.state)
            .filter(|seat| seat.seat_id != actor)
            .map(|seat| json!({"id": seat.seat_id, "label": self.name(&seat.seat_id)}))
            .collect();
        let choice = self.choice(
            json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Choose the target of the Intrigue conflict.",
                "publicPrompt": format!("{} is choosing a conflict target.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            super::helpers::literal(json!({
                "flow": "requested-agenda-target", "sourceId": source.id, "generation": source.entry_generation,
            }))?,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishRequestedAgenda
    fn finish_requested_agenda(&mut self, actor: &str, pending: &PendingChoice, target: &str) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That agenda conflict target changed.".to_owned());
        let id = pending.resume.get("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        if let Some(named) = self.initiating_conflict(Some("requested-agenda")) {
            let source = self.state.instances.get(id);
            if source.is_none_or(|source| {
                pending.resume.get("generation").and_then(Value::as_f64) != Some(source.entry_generation as f64)
            }) || self.conflict(&named)?.initiator_seat != actor
                || !active_factions(&self.state).any(|seat| seat.seat_id == target && target != actor)
            {
                return Err(changed());
            }
            self.conflict_mut(&named)?.target_faction_seat = Some(target.to_owned());
            let message = format!("{} targets {}.", self.name(actor), self.name(target));
            self.log("public", &message, None)?;
            self.complete_named_target(&named)?;
            return self.prompt_conflict();
        }
        let source = self.state.instances.get(id).ok_or_else(changed)?;
        if pending.resume.get("generation").and_then(Value::as_f64) != Some(source.entry_generation as f64)
            || !self.table_agenda_legal(actor, source)?
            || !active_factions(&self.state).any(|seat| seat.seat_id == target && target != actor)
        {
            return Err(changed());
        }
        let (kind, behavior_id) = self.behavior(source)?
            .and_then(|b| b.agenda.as_ref().and_then(|a| a.declaration_conflict.as_ref())
                .map(|spec| (spec.r#type.clone(), spec.behavior_id.clone())))
            .ok_or_else(changed)?;
        let master = self.ongoing_kind(source)? == Some(OngoingCardPolicy::MasterAll);
        let cost = self.agenda_declaration_cost(source)?;
        let generated = self.conflict_source(source)?;
        if let Some(error) = self.pay_influence(actor, cost)? {
            return Err(EngineError::Rejected(error));
        }
        let cost = self.agenda_declaration_cost(self.instance(id)?)?;
        let partial: Map<String, Value> = super::helpers::literal(json!({
            "generatedSource": generated, "origin": "agenda", "initiatorSeat": actor, "type": kind,
            "alternateParticipationAbilities": if master { json!(["diplomacy", "intrigue", "psi", "military", "leadership"]) } else { json!([]) },
            "cardInstanceId": null, "behaviorId": behavior_id, "faceDown": false, "resolveFirst": false,
            "rewardMargin": 5, "multiSide": false, "war": false, "automaticOpposition": 0,
            "initiationInfluenceCost": JsNumber(cost),
        }))?;
        let conflict_id = self.add_conflict(&partial)?;
        self.conflict_mut(&conflict_id)?.target_faction_seat = Some(target.to_owned());
        self.state.cursor += 1;
        self.prompt_conflict()
    }

    // ts: Engine.resolveDeclare, declare-first-one
    pub(super) fn begin_first_one_declaration(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let illegal = || EngineError::Rejected("That First One declaration is not legal.".to_owned());
        let mut parts = option.split(':').skip(1);
        let id = parts.next().unwrap_or("");
        let generation = parts.next().unwrap_or("");
        let target = parts.next().unwrap_or("");
        let source = self.state.instances.get(id).ok_or_else(illegal)?;
        if generation.parse::<f64>().ok() != Some(source.entry_generation as f64)
            || !self.can_declare_against_first_ones(actor, source)?
            || (target != "shadow" && target != "vorlon")
        {
            return Err(illegal());
        }
        let generated = self.conflict_source(source)?;
        let partial: Map<String, Value> = super::helpers::literal(json!({
            "generatedSource": generated, "origin": "agenda", "initiatorSeat": actor, "type": "military",
            "cardInstanceId": null, "behaviorId": "conflict.against-the-first-ones", "elderTarget": target,
            "alternateParticipationAbilities": [], "locationsCapturedIds": [], "locationsNeutralizedIds": [],
            "revealedCardId": null, "faceDown": false, "resolveFirst": false, "rewardMargin": null,
            "multiSide": false, "war": false, "automaticOpposition": 0,
        }))?;
        self.add_conflict(&partial)?;
        self.state.cursor += 1;
        self.prompt_conflict()
    }
}
