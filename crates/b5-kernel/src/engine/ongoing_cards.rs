//! The effects of the ongoing cards.

use serde_json::{Value, json};

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal},
    random::random_shuffle,
};
use crate::model::{
    AbilityName, CardInstance, CardType, ConflictStateStatus, EffectOp, EnhancementOrContingencyOrAftermath, MarkName,
    OngoingCardPolicy,
    PendingChoice, PhaseName, ZoneName, js::contains_word_ignore_ascii_case,
};

impl Engine {
    // ts: Engine.applyOngoingCard
    pub(super) fn apply_ongoing_card(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
    ) -> EngineResult<()> {
        let turn = self.state.turn;
        match op.get("kind").and_then(Value::as_str) {
            Some("ceo") => {
                let doomed_trace = self.doomed_search_source(source_id)?;
                let mut request = json!({"actor": actor, "sourceId": source_id, "filter": "ceo"});
                if let (Some(fields), Some(trace)) = (request.as_object_mut(), doomed_trace) {
                    fields.insert("doomedTrace".to_owned(), trace);
                }
                let request = literal(request)?;
                self.state.character_searches.get_or_insert_default().push(request);
                Ok(())
            }
            Some("regent") => {
                let amount = self
                    .state
                    .relations
                    .iter()
                    .filter(|relation| {
                        relation.kind == "free-trade" && self.reader().diplomatic_state_active(relation)
                    })
                    .count();
                let op: EffectOp = literal(json!({"op": "grantChaos", "amount": amount}))?;
                self.apply_ops(actor, source_id, &[op], &[source_id.to_owned()])
            }
            Some("gear") => {
                let counters = self.instance_mut(source_id)?.effect_counters.get_or_insert_default();
                let next = counters.get("mobilization").copied().unwrap_or(0) + 1;
                counters.insert("mobilization".to_owned(), next)?;
                Ok(())
            }
            Some("worth") => {
                let counters = self.instance_mut(source_id)?.effect_counters.get_or_insert_default();
                counters.insert("worthMaintained".to_owned(), turn)?;
                Ok(())
            }
            Some("master-all") => {
                let id = format!("master-victory-{}", self.state.next_serial);
                self.state.next_serial += 1;
                let victory = literal(json!({"id": id, "actor": actor, "turn": turn}))?;
                self.state.ongoing_major_victories.get_or_insert_default().push(victory);
                self.record_benefit(json!({
                    "kind": "majorVictory", "ruleEffectId": id, "seatId": actor,
                    "amount": 1, "effectTurn": turn,
                }))
            }
            Some("lochley") => self.prompt_lochley(actor, source_id),
            Some("jump-gate") => self.prompt_jump_repair(actor, source_id),
            Some("kosh") => self.prompt_kosh(actor, source_id),
            Some("portrait") => self.apply_portrait_of_the_past(actor),
            other => Err(EngineError::unsupported_named(
                "applyOps: another reward op: ongoingCard",
                other.unwrap_or("unnamed"),
            )),
        }
    }

    // ts: Engine.applyOngoingCard, the kosh kind
    fn prompt_kosh(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let max = self.payment_spendable(faction(&self.state, actor)?)?;
        let mut options = Vec::new();
        let mut amount = 0_u32;
        while f64::from(amount) <= max {
            let marks = (f64::from(amount) / 3.0).floor();
            options.push(json!({
                "id": amount.to_string(),
                "label": format!("Apply {amount} influence; gain {marks} temporary Vorlon Marks"),
            }));
            amount += 1;
        }
        self.ongoing_prompt(actor, source_id, "kosh", options, json!({}))
    }

    // ts: Engine.ongoingPrompt, a public single choice
    fn ongoing_prompt(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: &str,
        options: Vec<Value>,
        extra: Value,
    ) -> EngineResult<()> {
        self.ongoing_prompt_as(actor, source_id, kind, options, extra, "public")
    }

    fn ongoing_prompt_as(
        &mut self,
        actor: &str,
        source_id: &str,
        kind: &str,
        options: Vec<Value>,
        extra: Value,
        visibility: &str,
    ) -> EngineResult<()> {
        if options.is_empty() {
            return Err(EngineError::Rejected("There is no legal choice for that ability.".to_owned()));
        }
        let source = self.instance(source_id)?;
        let name = self.def(source)?.name.clone();
        let (Value::Object(mut resume), Value::Object(extra)) = (
            json!({
                "flow": "ongoing-choice", "kind": kind, "sourceId": source_id,
                "generation": source.entry_generation, "turn": self.state.turn,
            }),
            extra,
        ) else {
            return Err(EngineError::Invariant("an ongoing resume is not an object"));
        };
        if let Some(action) = &self.context.current_source_action_id {
            resume.insert("actionId".to_owned(), json!(action));
        }
        resume.extend(extra);
        let choice = self.choice(
            json!({
                "questionSourceId": source_id, "chooserSeat": actor, "kind": "list",
                "optional": false, "visibility": visibility,
                "prompt": format!("{name}: choose {kind}."),
                "publicPrompt": format!("{} is resolving {name}.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }),
            resume,
        )?;
        self.prompt(choice);
        Ok(())
    }

    // ts: the source check of Engine.finishOngoingChoice
    fn ongoing_choice_source(&self, pending: &PendingChoice) -> EngineResult<String> {
        let changed = || EngineError::Rejected("That ongoing-card source changed.".to_owned());
        let id = pending.resume.get("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let source = self.state.instances.get(id).ok_or_else(changed)?;
        if pending.resume.get("generation").and_then(Value::as_i64) != Some(source.entry_generation)
            || pending.resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
            || !self.in_play(source)
            || self.host_text_blanked(source)?
        {
            return Err(changed());
        }
        Ok(id.to_owned())
    }

    // ts: Engine.ongoingReady
    fn ongoing_ready(&self, actor: &str, card: &CardInstance, key: &str) -> EngineResult<bool> {
        Ok(self.character_action_authority(actor, card)?
            && self.in_play(card)
            && !self.character_action_rotated(card)?
            && (!card.neutralized && card.neutralized_at_turn != Some(self.state.turn)
                || self.leaders_world_theo_allowed(card)?)
            && !self.host_text_blanked(card)?
            && !self.action_banned(card, key)?
            && self.can_rotate_card_for_cost(card)?)
    }

    fn jump_repairers(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut result = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if card.zone == ZoneName::InnerCircle
                && self.def(card)?.primary_type == CardType::Character
                && self.ongoing_ready(actor, card, "jump-repair")?
            {
                result.push(card);
            }
        }
        Ok(result)
    }

    // ts: Engine.applyOngoingCard, the jump-gate kind
    fn prompt_jump_repair(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let mut options = Vec::new();
        let mut entries = serde_json::Map::new();
        for card in self.jump_repairers(actor)? {
            let label = format!("Rotate {} and apply 1 influence", self.def(card)?.name);
            options.push(json!({"id": card.id, "label": label}));
            entries.insert(card.id.clone(), json!(card.entry_generation));
        }
        self.ongoing_prompt(actor, source_id, "repair", options, json!({"entries": entries}))
    }

    // ts: Engine.ongoingActivationLegal, the jump-gate kind
    pub(super) fn jump_gate_activation_legal(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<bool> {
        let Some(host) = source.attached_to.as_ref().and_then(|id| self.state.instances.get(id))
        else {
            return Ok(false);
        };
        Ok(source.converted_card_type
            == Some(EnhancementOrContingencyOrAftermath::Aftermath)
            && self.in_play(host)
            && host.controller_seat == actor
            && self.payment_spendable(faction(&self.state, actor)?)? >= 1.0
            && !self.jump_repairers(actor)?.is_empty())
    }

    // ts: Engine.finishOngoingChoice, the repair kind
    pub(super) fn finish_jump_repair(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        selected: &str,
    ) -> EngineResult<()> {
        let source_id = self.ongoing_choice_source(pending)?;
        let moved = || EngineError::Rejected("That selected entry changed.".to_owned());
        let stale = || EngineError::Rejected("That repair payment changed.".to_owned());
        let payer = self.state.instances.get(selected).ok_or_else(moved)?;
        if pending.resume.get("entries").and_then(|entries| entries.get(selected))
            .and_then(Value::as_i64) != Some(payer.entry_generation)
        {
            return Err(moved());
        }
        if !self.jump_gate_activation_legal(actor, self.instance(&source_id)?)?
            || !self.ongoing_ready(actor, payer, "jump-repair")?
        {
            return Err(stale());
        }
        if let Some(error) = self.pay_influence(actor, 1.0)? {
            return Err(EngineError::Rejected(error));
        }
        self.begin_card_action(selected, "jump-repair")?;
        self.rotate_for_cost(selected, actor)?;
        let counters = self.instance_mut(&source_id)?.effect_counters.get_or_insert_default();
        let repairs = counters.get("repair").copied().unwrap_or(0) + 1;
        counters.insert("repair".to_owned(), repairs)?;
        let source = self.instance(&source_id)?;
        let host_id = source.attached_to.as_deref().ok_or_else(stale)?;
        let host = self.instance(host_id)?;
        let military = self.reader().base_ability(host, &*self.def(host)?, AbilityName::Military)?;
        if repairs as f64 > military {
            self.remove_instance(&source_id, ZoneName::Discard)?;
        }
        self.after_action(actor, true)
    }

    // ts: Engine.promptOngoingUpkeep, one source with mobilization tokens
    pub(super) fn prompt_gear_upkeep(
        &mut self,
        source_id: &str,
        cost: i64,
        winners: Value,
    ) -> EngineResult<()> {
        let actor = self.instance(source_id)?.controller_seat.clone();
        let mut options = vec![json!({"id": "remove", "label": "Remove one mobilization token"})];
        if self.payment_spendable(faction(&self.state, &actor)?)? >= cost as f64 {
            options.push(json!({"id": "pay", "label": format!("Apply {cost} influence")}));
        }
        self.ongoing_prompt(&actor, source_id, "gear-upkeep", options, json!({"winners": winners}))
    }

    // ts: Engine.finishOngoingChoice, the gear-upkeep kind
    pub(super) fn finish_gear_upkeep(
        &mut self,
        pending: &PendingChoice,
        selected: &str,
    ) -> EngineResult<()> {
        let source_id = self.ongoing_choice_source(pending)?;
        let source = self.instance(&source_id)?;
        let controller = source.controller_seat.clone();
        let tokens = source
            .effect_counters
            .as_ref()
            .and_then(|counters| counters.get("mobilization"))
            .copied()
            .unwrap_or(0);
        match selected {
            "pay" => {
                if let Some(error) = self.pay_influence(&controller, tokens as f64)? {
                    return Err(EngineError::Rejected(error));
                }
            }
            "remove" => {
                let counters = self.instance_mut(&source_id)?.effect_counters.get_or_insert_default();
                counters.insert("mobilization".to_owned(), (tokens - 1).max(0))?;
            }
            _ => return Err(EngineError::Rejected("Choose upkeep or remove one token.".to_owned())),
        }
        let turn = self.state.turn;
        let counters = self.instance_mut(&source_id)?.effect_counters.get_or_insert_default();
        counters.insert("gearPaid".to_owned(), turn)?;
        let winners = pending.resume.get("winners").cloned().unwrap_or_default();
        self.state.ongoing_victory_checkpoint = Some(literal(winners)?);
        self.check_victory()
    }

    // ts: Engine.ongoingActivationLegal, the kosh kind
    pub(super) fn kosh_activation_legal(&self, actor: &str) -> EngineResult<bool> {
        let seat = faction(&self.state, actor)?;
        let Some(ambassador) = self.ambassador_card(seat) else {
            return Ok(false);
        };
        Ok(self.mark_gain_allowed(ambassador, MarkName::Vorlon)?
            && self.mark_compatible(seat, MarkName::Vorlon)?)
    }

    // ts: Engine.finishOngoingChoice, the kosh kind
    pub(super) fn finish_kosh(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        selected: &str,
    ) -> EngineResult<()> {
        let id = self.ongoing_choice_source(pending)?;
        let unavailable =
            || EngineError::Rejected("Kosh’s Vorlon grant is unavailable.".to_owned());
        if !self.kosh_activation_legal(actor)?
            || selected.is_empty()
            || !selected.bytes().all(|byte| byte.is_ascii_digit())
        {
            return Err(unavailable());
        }
        let amount: f64 = selected.parse().map_err(|_| unavailable())?;
        if let Some(error) = self.pay_influence(actor, amount)? {
            return Err(EngineError::Rejected(error));
        }
        let ambassador = self
            .ambassador_card(faction(&self.state, actor)?)
            .ok_or_else(unavailable)?;
        let target = ambassador.id.clone();
        let before = self.mark_total(ambassador, MarkName::Vorlon)?;
        let gain = (amount / 3.0).floor();
        let op: EffectOp = literal(json!({"op": "addMark", "mark": "vorlon", "amount": gain}))?;
        self.apply_ops(actor, &id, &[op], std::slice::from_ref(&target))?;
        let after = self.mark_total(self.instance(&target)?, MarkName::Vorlon)?;
        let grant = literal(json!({
            "actor": actor, "amount": gain.max(after - before), "turn": self.state.turn,
        }))?;
        self.state.ongoing_kosh.get_or_insert_default().push(grant);
        self.after_action(actor, true)
    }

    // ts: Engine.applyOngoingCard, the portrait kind
    fn apply_portrait_of_the_past(&mut self, actor: &str) -> EngineResult<()> {
        let rejected = || {
            EngineError::Rejected("An empty Crusade pile and its enhancement are required.".to_owned())
        };
        let host = self
            .state
            .crusade_host_id
            .get(actor)
            .and_then(Option::as_deref)
            .and_then(|id| self.state.instances.get(id))
            .ok_or_else(rejected)?;
        let wanted = self
            .behavior(host)?
            .and_then(|behavior| behavior.crusade.as_ref().map(|c| c.pile_trait.clone()))
            .filter(|name| !name.is_empty())
            .ok_or_else(rejected)?;
        if self.state.crusade_order.get(actor).is_some_and(|pile| !pile.is_empty()) {
            return Err(rejected());
        }
        let mut selected = Vec::new();
        for id in self.checked_discard_pile(actor, &[])? {
            let traits = self.effective_bold_traits(self.instance(&id)?)?;
            if traits.iter().any(|name| contains_word_ignore_ascii_case(name, &wanted)) {
                selected.push(id);
            }
        }
        for id in &selected {
            self.move_zone(id, ZoneName::Crusade)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut(id)?;
            card.face_down = true;
            card.secret_key = format!("crusade-{serial}");
        }
        let order = random_shuffle(&mut self.state, selected, "portrait-of-the-past")?;
        self.state.crusade_order.insert(actor.to_owned(), order)?;
        Ok(())
    }

    fn is_hand_squadron(&self, card: &CardInstance) -> EngineResult<bool> {
        Ok(self
            .behavior(card)?
            .is_some_and(|b| b.enhancement.as_ref().and_then(|e| e.squadron) == Some(true)))
    }

    fn human_fleets(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut fleets = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if self.in_play(card)
                && self.def(card)?.primary_type == CardType::Fleet
                && self.loyal_to(card, Some("Human"))?
            {
                fleets.push(card);
            }
        }
        Ok(fleets)
    }

    /// The discarded Squadron Enhancements Lochley can pay to recover now.
    fn lochley_recoveries(&self, actor: &str, source: &CardInstance) -> EngineResult<Vec<String>> {
        let mut result = Vec::new();
        for id in self.checked_discard_pile(actor, &[])? {
            let card = self.instance(&id)?;
            if !self.is_hand_squadron(card)? {
                continue;
            }
            let Some(cost) = self.def(card)?.printed_cost else {
                continue;
            };
            if self.ongoing_ready(actor, source, "activate:lochley-recover")?
                && cost as f64 + self.host_rotate_influence_cost(source)?
                    <= self.payment_spendable(faction(&self.state, actor)?)?
            {
                result.push(id);
            }
        }
        Ok(result)
    }

    // ts: Engine.ongoingActivationLegal, the lochley kind
    pub(super) fn lochley_activation_legal(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<bool> {
        let mut squadron = false;
        for card in self.hand(actor)? {
            squadron |= self.is_hand_squadron(card)?;
        }
        Ok(squadron && !self.human_fleets(actor)?.is_empty()
            || !self.lochley_recoveries(actor, source)?.is_empty())
    }

    // ts: Engine.applyOngoingCard, the lochley kind
    fn prompt_lochley(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let mut options = Vec::new();
        let mut entries = serde_json::Map::new();
        for card in self.hand(actor)? {
            if self.is_hand_squadron(card)? {
                let label = format!("Discard {}: a Human fleet gets +1 Military", self.def(card)?.name);
                options.push(json!({"id": format!("discard|{}", card.id), "label": label}));
                entries.insert(card.id.clone(), json!(card.entry_generation));
            }
        }
        for id in self.lochley_recoveries(actor, self.instance(source_id)?)? {
            let card = self.instance(&id)?;
            let definition = self.def(card)?;
            let cost = definition.printed_cost.unwrap_or(0);
            let label = format!("Rotate and apply {cost}: recover {}", definition.name);
            options.push(json!({"id": format!("recover|{id}"), "label": label}));
            entries.insert(id.clone(), json!(card.entry_generation));
        }
        // Squadron choices name hidden hand cards, so only the chooser sees them.
        let extra = json!({"entries": entries});
        self.ongoing_prompt_as(actor, source_id, "squadron", options, extra, "chooser")
    }

    // ts: the chosen() helper of Engine.finishOngoingChoice
    fn ongoing_chosen(&self, pending: &PendingChoice, id: &str) -> EngineResult<&CardInstance> {
        let moved = || EngineError::Rejected("That selected entry changed.".to_owned());
        let card = self.state.instances.get(id).ok_or_else(moved)?;
        if pending.resume.get("entries").and_then(|entries| entries.get(id))
            .and_then(Value::as_i64) != Some(card.entry_generation)
        {
            return Err(moved());
        }
        Ok(card)
    }

    // ts: Engine.finishOngoingChoice, the squadron kind
    pub(super) fn finish_squadron(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        selected: &str,
    ) -> EngineResult<()> {
        let source_id = self.ongoing_choice_source(pending)?;
        let (mode, key) = selected.split_once('|').unwrap_or((selected, ""));
        let card = self.ongoing_chosen(pending, key)?;
        let source = self.instance(&source_id)?;
        if source.controller_seat != actor || !self.lochley_activation_legal(actor, source)? {
            return Err(EngineError::Rejected("That Lochley action changed.".to_owned()));
        }
        if mode == "recover" {
            // Recovery opens a discard-retrieve response window.
            return Err(EngineError::Unsupported("finishOngoingChoice: a Squadron recovery"));
        }
        if mode != "discard"
            || card.zone != ZoneName::Hand
            || self.zone_seat(card) != actor
            || !self.is_hand_squadron(card)?
        {
            return Err(EngineError::Rejected("Choose a valid Squadron action.".to_owned()));
        }
        let mut options = Vec::new();
        let mut entries = serde_json::Map::new();
        for fleet in self.human_fleets(actor)? {
            options.push(json!({"id": fleet.id, "label": self.def(fleet)?.name}));
            entries.insert(fleet.id.clone(), json!(fleet.entry_generation));
        }
        let mut extra = json!({
            "entries": entries, "squadronId": card.id, "squadronGeneration": card.entry_generation,
        });
        if let (Some(fields), Some(action)) = (extra.as_object_mut(), pending.resume.get("actionId")) {
            fields.insert("actionId".to_owned(), action.clone());
        }
        self.ongoing_prompt(actor, &source_id, "lochley-fleet", options, extra)
    }

    // ts: Engine.finishOngoingChoice, the lochley-fleet kind
    pub(super) fn finish_lochley_fleet(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        selected: &str,
    ) -> EngineResult<()> {
        let source_id = self.ongoing_choice_source(pending)?;
        let changed =
            || EngineError::Rejected("That Squadron or Human fleet changed.".to_owned());
        let target = self.ongoing_chosen(pending, selected)?;
        let card = pending
            .resume
            .get("squadronId")
            .and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id))
            .ok_or_else(changed)?;
        if !self.human_fleets(actor)?.iter().any(|fleet| fleet.id == target.id)
            || card.zone != ZoneName::Hand
            || self.zone_seat(card) != actor
            || pending.resume.get("squadronGeneration").and_then(Value::as_i64)
                != Some(card.entry_generation)
        {
            return Err(changed());
        }
        let squadron = card.id.clone();
        self.remove_instance(&squadron, ZoneName::Discard)?;
        let op: EffectOp = literal(json!({
            "op": "continuousAbility", "ability": "military", "amount": 1, "until": "endOfTurn",
        }))?;
        let action = pending.resume.get("actionId").and_then(Value::as_str).map(str::to_owned);
        let prior = std::mem::replace(&mut self.context.current_source_action_id, action);
        let applied = self.apply_ops(actor, &source_id, &[op], &[selected.to_owned()]);
        self.context.current_source_action_id = prior;
        applied?;
        self.after_action(actor, true)
    }

    // ts: Engine.reconcileOngoingCharacters
    pub(super) fn reconcile_ongoing_characters(&mut self) -> EngineResult<()> {
        let ids = |engine: &Self, kind| -> EngineResult<Vec<String>> {
            Ok(engine.ongoing_sources(kind)?.iter().map(|source| source.id.clone()).collect())
        };
        for id in ids(self, OngoingCardPolicy::Lochley)? {
            let seat = faction(&self.state, &self.instance(&id)?.controller_seat)?;
            let Some(ambassador) = self.ambassador_card(seat) else {
                continue;
            };
            let definition = self.def(ambassador)?;
            let mut commander = false;
            for name in ["Jeffrey Sinclair", "John Sheridan", "Susan Ivanova"] {
                let Some(original) = self.content.definitions().find(|candidate| {
                    candidate.primary_type == CardType::Character && candidate.name == name
                }) else {
                    continue;
                };
                commander |= definition.identity_key == original.identity_key
                    || self.other_character_version(&definition, original)?;
            }
            if commander {
                self.remove_instance(&id, ZoneName::Discard)?;
            }
        }
        for id in ids(self, OngoingCardPolicy::Ceo)? {
            let controller = &self.instance(&id)?.controller_seat;
            let mut own = Vec::new();
            for card in controlled(&self.state.instances, controller) {
                if self.in_play(card) {
                    own.push((card.zone, self.def(card)?.name.clone(), self.effective_bold_traits(card)?));
                }
            }
            if own.iter().any(|(_, name, traits)| {
                name.to_ascii_lowercase().contains("william morgan clark")
                    || traits.iter().any(|t| contains_word_ignore_ascii_case(t, "Psi Cop"))
            }) {
                self.remove_instance(&id, ZoneName::Discard)?;
                continue;
            }
            let source = self.instance(&id)?;
            if source.zone != ZoneName::Support
                || source.neutralized
                || self.promotion_restriction(source)? && !self.promotion_permission(source)?
            {
                continue;
            }
            let inner: Vec<String> = own
                .iter()
                .filter(|(zone, ..)| *zone == ZoneName::InnerCircle)
                .map(|(_, name, _)| name.to_ascii_lowercase())
                .collect();
            let families: [&dyn Fn(&str) -> bool; 5] = [
                &|name| name.contains("ivanova"),
                &|name| name == "doctor franklin" || name == "stephen franklin",
                &|name| name.contains("lise hampton"),
                &|name| name.contains("zack allan"),
                &|name| name.contains("marcus cole"),
            ];
            let present = families.iter().filter(|family| inner.iter().any(|name| family(name))).count();
            if present >= 3 {
                self.move_zone(&id, ZoneName::InnerCircle)?;
            }
        }
        Ok(())
    }

    // ts: Engine.doomedSearchSource
    pub(super) fn doomed_search_source(&self, source_id: &str) -> EngineResult<Option<Value>> {
        let Some(source) = self.state.instances.get(source_id) else {
            return Ok(None);
        };
        if self.state.phase != PhaseName::Action {
            return Ok(None);
        }
        let trace = json!({"sourceId": source.id, "sourceGeneration": source.entry_generation});
        let action = self.state.source_actions.iter().flatten().any(|action| {
            Some(&action.id) == self.context.current_source_action_id.as_ref()
                && action.source_id == source.id
                && action.generation == source.entry_generation
        });
        if action {
            return Ok(Some(trace));
        }
        // An event's own play paths (committed, bypassing negation, in its window) are not traced.
        if self.def(source)?.primary_type == CardType::Event {
            return Err(EngineError::Unsupported("doomedSearchSource: an event"));
        }
        Ok(None)
    }

    // ts: the reduceAllFromSelectedPsi op of Engine.applyApplicableOps
    pub(super) fn apply_reduce_all_from_selected_psi(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let card = |index: usize| targets.get(index).and_then(|id| self.state.instances.get(id));
        let (Some(target), Some(selected)) = (card(0), card(1)) else {
            return Err(EngineError::Rejected("Choose an effect source and target.".to_owned()));
        };
        let psi = self.reader().current_ability(selected, &*self.def(selected)?, AbilityName::Psi)?;
        let amount = -psi.max(0.0);
        let target = target.id.clone();
        for ability in ["diplomacy", "intrigue", "psi", "military", "leadership"] {
            let op: EffectOp = literal(json!({
                "op": "continuousAbility", "ability": ability, "amount": amount, "until": "endOfTurn",
            }))?;
            self.apply_ops(actor, source_id, &[op], std::slice::from_ref(&target))?;
        }
        Ok(())
    }

    // ts: the gestalt op of Engine.applyApplicableOps
    /// The damage pipeline still refuses to run while a grant exists.
    pub(super) fn apply_gestalt(
        &mut self,
        actor: &str,
        source_id: &str,
        targets: &[String],
    ) -> EngineResult<()> {
        let conflict = self
            .state
            .conflicts
            .iter()
            .find(|c| Some(&c.id) == targets.first() && c.status == ConflictStateStatus::Initiated)
            .map(|c| c.id.clone())
            .ok_or_else(|| EngineError::Rejected("Choose a live conflict.".to_owned()))?;
        let id = format!("gestalt-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let grant = literal(json!({
            "id": id, "actor": actor, "sourceId": source_id, "conflictId": conflict,
            "turn": self.state.turn,
        }))?;
        self.state.gestalts.get_or_insert_default().push(grant);
        self.record_benefit(json!({
            "kind": "gestalt", "ruleEffectId": id, "seatId": actor, "amount": 1,
        }))
    }
}
