//! The seat projection: what one seat (or a spectator) may see of the match, as JSON in the
//! shape of TypeScript's `SeatObservation`. Computer seats read only this.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::controlled,
    payments::available_ordinary,
    stat_reads::led_fleet_ids,
};
use crate::model::{AbilityName, CardDefinition, CardInstance, ConflictState, PendingChoice, ZoneName};
use serde::Serialize;
use serde_json::{Map, Value, json};

/// A JavaScript number as JSON: integral values as integers, as `JSON.stringify` writes them.
pub fn num(value: f64) -> Value {
    match crate::model::JsNumber(value).to_safe_integer() {
        Some(integer) => json!(integer),
        None => serde_json::Number::from_f64(value).map_or(Value::Null, Value::Number),
    }
}

fn to_json<T: Serialize>(value: &T) -> EngineResult<Value> {
    serde_json::to_value(value).map_err(|_| EngineError::Unrepresentable("projection value".into()))
}

fn text(value: Option<&Value>) -> Option<&str> {
    value.and_then(Value::as_str)
}

/// JavaScript `String(value)` for a loose resume field.
fn js_string(value: Option<&Value>) -> String {
    match value {
        None => "undefined".to_owned(),
        Some(Value::String(text)) => text.clone(),
        Some(Value::Null) => "null".to_owned(),
        Some(other) => other.to_string(),
    }
}

/// Copy `key` from `source` when TypeScript would write it (present and not `undefined`).
fn copy(target: &mut Map<String, Value>, key: &str, source: &Value) {
    if let Some(value) = source.get(key) {
        target.insert(key.to_owned(), value.clone());
    }
}

fn zone_of(card: &CardInstance) -> String {
    serde_json::to_value(card.zone)
        .ok()
        .and_then(|zone| zone.as_str().map(str::to_owned))
        .unwrap_or_default()
}

/// ts: Engine.projectionAccess
/// The optional arguments of TypeScript's `projectView`.
#[derive(Clone, Copy)]
pub(super) struct ViewParts {
    pub replay: bool,
    pub deck_knowledge: bool,
    pub decisions: bool,
    /// The event log; the planner never reads it from its views, and it grows all game.
    pub log: bool,
}

struct Access<'e> {
    engine: &'e Engine,
    you: Option<&'e str>,
    replay: bool,
    inspection_refs: Option<Vec<String>>,
}

impl Access<'_> {
    fn inspected(&self, card: &CardInstance) -> bool {
        self.inspection_refs.as_ref().is_some_and(|refs| refs.contains(&card.id))
    }

    fn shown(&self, card: &CardInstance) -> bool {
        card.revealed_hand_key.as_deref() == Some(card.secret_key.as_str())
            || card.public_declaration_key.as_deref() == Some(card.secret_key.as_str())
    }

    fn controlled_by_you(&self, card: &CardInstance) -> bool {
        self.you == Some(card.controller_seat.as_str())
    }

    fn visible(&self, card: &CardInstance) -> bool {
        if self.replay {
            return true;
        }
        let state = &self.engine.state;
        let zone = zone_of(card);
        if zone == "outside"
            && card.response_recalled.as_ref().is_some_and(|recalled| recalled.generation == card.entry_generation)
        {
            return true;
        }
        match zone.as_str() {
            "deck" => return self.inspected(card),
            "submitted" => {
                return state.discard_event_play.as_ref().is_some_and(|play| {
                    play.event_id == card.id && play.committed == Some(true)
                });
            }
            "hand" => {
                return self.you == Some(self.engine.zone_seat(card)) || self.shown(card) || self.inspected(card);
            }
            _ => {}
        }
        if card.face_down && card.attached_to.as_deref().is_some_and(|id| !id.is_empty()) {
            return self.controlled_by_you(card) || self.inspected(card);
        }
        if card.face_down && zone != "discard" {
            let conflict = state
                .conflicts
                .iter()
                .find(|conflict| conflict.card_instance_id.as_deref() == Some(card.id.as_str()));
            if let Some(conflict) = conflict.filter(|conflict| conflict.face_down) {
                return self.you == Some(conflict.initiator_seat.as_str());
            }
        }
        matches!(zone.as_str(), "innerCircle" | "support" | "discard" | "removed" | "agenda")
    }

    fn table_visible(&self, card: &CardInstance) -> bool {
        self.visible(card)
            && (self.replay
                || zone_of(card) != "hand"
                || self.inspected(card)
                || (self.shown(card) && self.you != Some(self.engine.zone_seat(card))))
    }

    fn reveal(&self, card: &CardInstance) -> bool {
        self.replay
            || self.shown(card)
            || self.inspected(card)
            || !card.face_down
            || self.controlled_by_you(card)
            || card.neutralized
    }

    /// Whether the face of a visible card is known (the protection and attachment readouts).
    fn face_known(&self, card: &CardInstance) -> bool {
        !card.face_down || self.controlled_by_you(card) || self.inspected(card)
    }
}

impl Engine {
    fn projection_access<'e>(&'e self, recipient: &'e str, replay: bool) -> Access<'e> {
        let you = (recipient != "spectator").then_some(recipient);
        let inspection = self
            .state
            .pending
            .as_ref()
            .filter(|pending| {
                text(pending.resume.get("flow")) == Some("hand-inspection") && you == Some(pending.chooser_seat.as_str())
            })
            .map(|pending| &pending.resume);
        let inspection_refs = inspection.map(|resume| {
            let page = resume.get("page").and_then(Value::as_f64).unwrap_or(0.0);
            let start = crate::model::JsNumber((page * 3.0).max(0.0))
                .to_safe_integer()
                .and_then(|start| usize::try_from(start).ok())
                .unwrap_or(0);
            let zone = text(resume.get("zone")).unwrap_or("hand");
            resume
                .get("cards")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .skip(start)
                .take(3)
                .filter_map(|entry| {
                    let id = text(entry.get("id"))?;
                    let card = self.state.instances.get(id)?;
                    (text(entry.get("key")) == Some(card.secret_key.as_str())
                        && entry.get("generation").and_then(Value::as_i64) == Some(card.entry_generation)
                        && zone_of(card) == zone)
                        .then(|| card.id.clone())
                })
                .collect()
        });
        Access { engine: self, you, replay, inspection_refs }
    }

    // ts: Engine.projectedHand
    fn projected_hand(&self, you: Option<&str>) -> EngineResult<Vec<&CardInstance>> {
        let Some(you) = you else { return Ok(Vec::new()) };
        let mut cards = self.hand(you)?;
        let event = self.state.discard_event_play.as_ref().map(|play| play.event_id.as_str());
        cards.extend(self.state.instances.values().filter(|card| {
            self.zone_seat(card) == you && zone_of(card) == "submitted" && event != Some(card.id.as_str())
        }));
        Ok(cards)
    }

    /// The cards whose identity `recipient` knows, in a match without a pending choice.
    pub(super) fn visible_cards(&self, recipient: &str) -> EngineResult<std::collections::HashSet<&str>> {
        if !self.state.factions.iter().any(|seat| seat.seat_id == recipient) {
            return Err(EngineError::Rejected("Unknown reconstruction recipient.".to_owned()));
        }
        let access = self.projection_access(recipient, false);
        let table = self.state.instances.values().filter(|card| access.table_visible(card) && access.reveal(card));
        Ok(table.chain(self.projected_hand(access.you)?)
            .filter(|card| !card.definition_id.is_empty())
            .map(|card| card.id.as_str())
            .collect())
    }

    // ts: Engine.projectReconstructionVisibility
    pub(crate) fn project_reconstruction_visibility(&self, recipient: &str) -> EngineResult<Value> {
        if self.state.pending.is_some() {
            return Err(EngineError::Rejected(
                "Reconstruction visibility requires a quiet state.".to_owned(),
            ));
        }
        if !self.state.factions.iter().any(|seat| seat.seat_id == recipient) {
            return Err(EngineError::Rejected("Unknown reconstruction recipient.".to_owned()));
        }

        let access = self.projection_access(recipient, false);
        let card_ref = |card: &CardInstance, known: bool| -> EngineResult<Value> {
            Ok(if known {
                json!({"viewRef": card.id, "definitionId": card.definition_id, "hidden": false})
            } else {
                json!({"viewRef": self.hidden_ref(card)?, "hidden": true})
            })
        };
        let cards: Vec<_> = self
            .state
            .instances
            .values()
            .filter(|card| access.table_visible(card))
            .map(|card| card_ref(card, access.reveal(card)))
            .collect::<EngineResult<_>>()?;
        let hand: Vec<_> = self
            .projected_hand(access.you)?
            .into_iter()
            .map(|card| card_ref(card, true))
            .collect::<EngineResult<_>>()?;
        let mut hand_counts = Map::new();
        let mut deck_counts = Map::new();
        for seat in &self.state.factions {
            hand_counts.insert(seat.seat_id.clone(), json!(self.hand(&seat.seat_id)?.len()));
            deck_counts.insert(seat.seat_id.clone(), json!(self.deck(&seat.seat_id).len()));
        }
        Ok(json!({
            "recipient": recipient,
            "manifest": to_json(&self.state.manifest)?,
            "version": self.state.version,
            "pending": null,
            "cards": cards,
            "hand": hand,
            "opponentHandCounts": hand_counts,
            "deckCounts": deck_counts,
        }))
    }

    // ts: Engine.projectEvents
    pub fn project_events(&self, recipient: Option<&str>) -> EngineResult<Value> {
        let you = recipient.filter(|id| self.state.factions.iter().any(|seat| seat.seat_id == *id));
        let mut events = Vec::new();
        for event in &self.state.events {
            let event = to_json(event)?;
            let chooser = event.pointer("/data/visibility").and_then(Value::as_str) == Some("chooser");
            if !chooser || (you.is_some() && text(event.get("seatId")) == you) {
                events.push(event);
            }
        }
        Ok(Value::Array(events))
    }

    /// ts: projectView's `protectionView`.
    fn protection_view(&self, access: &Access<'_>, card: &CardInstance) -> EngineResult<Option<Value>> {
        let Some(protected) = &card.protected_character else { return Ok(None) };
        let target = self.state.instances.get(&protected.id);
        let Some(target) = target.filter(|target| self.in_play(target) && target.entry_generation == protected.generation) else {
            return Ok(Some(json!({"targetPresent": false, "targetLabel": "Character no longer in play"})));
        };
        Ok(Some(if access.visible(target) {
            json!({"targetPresent": true, "targetRef": target.id, "targetLabel": self.def(target)?.name})
        } else {
            json!({"targetPresent": true, "targetRef": self.hidden_ref(target)?, "targetLabel": "Face-down character"})
        }))
    }

    /// ts: projectView's `toPublic`.
    fn public_card(&self, access: &Access<'_>, card: &CardInstance, reveal: bool) -> EngineResult<Value> {
        super::repeat_probe::probed!("public_card", self.probe_point(), (&card.id, super::repeat_probe::address(card), super::repeat_probe::address(access), reveal), super::repeat_probe::out_debug, {
        let rules = self.state.manifest.ruleset_id.as_str();
        let face = reveal || !card.face_down;
        let mut out = Map::new();
        out.insert("viewRef".into(), json!(if reveal { card.id.clone() } else { self.hidden_ref(card)? }));
        let definition = self.def(card)?;
        if reveal {
            out.insert("definitionId".into(), json!(card.definition_id));
            out.insert("name".into(), json!(definition.name));
            out.insert("primaryType".into(), to_json(&definition.primary_type)?);
            // ts: Engine.race returns `string | null`.
            out.insert("race".into(), json!(self.race(card)?));
            let loyalties: Vec<String> = self.reader().effective_loyalties(card, &definition)?.into_iter().flatten().collect();
            out.insert("racialLoyalties".into(), json!(loyalties));
        }
        out.insert("ownerSeat".into(), json!(card.owner_seat));
        out.insert("controllerSeat".into(), json!(card.controller_seat));
        if card.uncontrolled_global == Some(true) {
            out.insert("uncontrolledGlobal".into(), json!(true));
        }
        out.insert("zone".into(), json!(zone_of(card)));
        out.insert("rotated".into(), json!(card.rotated));
        out.insert("neutralized".into(), json!(card.neutralized));
        out.insert("normalDamage".into(), json!(if face { card.normal_damage } else { 0 }));
        out.insert("severeDamage".into(), json!(if face { card.severe_damage } else { 0 }));
        if face {
            if let Some(race) = card.chosen_effect_race.as_deref().filter(|race| !race.is_empty()) {
                out.insert("chosenEffectRace".into(), json!(race));
            }
            if let Some(label) = card.chosen_attack_target_label.as_deref().filter(|label| !label.is_empty()) {
                out.insert("chosenAttackTargetLabel".into(), json!(label));
            }
        }
        if reveal && let Some(protection) = self.protection_view(access, card)? {
            out.insert("protection".into(), protection);
        }
        if reveal && (card.effect_counters.is_some() || card.response_recalled.is_some()) {
            let mut counters = match &card.effect_counters {
                Some(counters) => to_json(counters)?.as_object().cloned().unwrap_or_default(),
                None => Map::new(),
            };
            if let Some(recalled) = &card.response_recalled {
                counters.insert("recallTokens".into(), json!(recalled.tokens));
            }
            out.insert("effectCounters".into(), Value::Object(counters));
        }
        if face {
            if let Some(tokens) = card.construction_tokens {
                out.insert("constructionTokens".into(), json!(tokens));
            }
            if card.chaos > 0 {
                out.insert("chaos".into(), json!(card.chaos));
            }
            let traits = self.effective_bold_traits(card)?;
            out.insert("effectiveTraits".into(), json!(traits));
            let acquired: Vec<Value> = match &card.acquired_traits {
                Some(grants) => to_json(grants)?
                    .as_array()
                    .cloned()
                    .unwrap_or_default()
                    .into_iter()
                    .filter(|grant| {
                        grant.get("generation").and_then(Value::as_i64) == Some(card.entry_generation)
                            && text(grant.get("trait")).is_some_and(|name| traits.iter().any(|t| t == name))
                    })
                    .filter_map(|grant| grant.get("trait").cloned())
                    .collect(),
                None => Vec::new(),
            };
            if !acquired.is_empty() {
                out.insert("acquiredTraits".into(), json!(acquired));
            }
        }
        out.insert("marks".into(), if face { self.visible_applied_marks(card)? } else { json!({}) });
        out.insert("hidden".into(), json!(!reveal));
        if reveal && let Some(seat) = &card.enhanced_faction_seat {
            out.insert("enhancedFactionSeat".into(), json!(seat));
        }
        if let Some(host) = card.attached_to.as_ref().and_then(|id| self.state.instances.get(id))
            && access.visible(host)
        {
            let known = access.replay || access.face_known(host);
            out.insert("attachedTo".into(), json!(if known { host.id.clone() } else { self.hidden_ref(host)? }));
        }
        let led = led_fleet_ids(&self.state, card);
        if let Some(first) = led.first() {
            out.insert("leaderOf".into(), json!(first));
            out.insert("leadingFleetIds".into(), json!(led));
        }
        if reveal {
            out.insert("abilities".into(), self.project_abilities(card, &definition)?);
            if let Some(readout) = self.damage_readout(card, &definition)? {
                out.insert("damageReadout".into(), readout);
            }
            if self.host_text_blanked(card)? {
                out.insert("textBlanked".into(), json!(true));
            }
            let known = |source: &CardInstance| access.visible(source) && access.face_known(source);
            if let Some(readout) = self.damage_protection_readout(card, &known)? {
                out.insert("damageProtection".into(), readout);
            }
            out.insert("printedCost".into(), json!(definition.printed_cost));
            if let Some(text) = definition.effective_text_by_ruleset.get(rules) {
                out.insert("text".into(), json!(text));
            }
            out.insert("errata".into(), json!(card.definition_id.starts_with("published.")));
        }
        Ok(Value::Object(out))
        })
    }

    /// ts: projectView's question-source card (the chooser's `sourceCard`).
    fn question_source_card(&self, access: &Access<'_>, pending: &PendingChoice) -> EngineResult<Option<Value>> {
        let resume = &pending.resume;
        let source_id = match &pending.question_source_id {
            Some(id) => Some(id.clone()),
            None => self.card_question_source_id(&resume.iter().map(|(key, value)| (key.clone(), value.clone())).collect()),
        };
        let source = source_id.as_deref().and_then(|id| self.state.instances.get(id));
        if let Some(source) = source.filter(|source| access.visible(source) && access.face_known(source)) {
            return self.public_card(access, source, true).map(Some);
        }
        let Some(identity) = resume.get("questionSourceIdentity").filter(|identity| identity.is_object()) else {
            return Ok(None);
        };
        let known = source_id.is_some()
            && text(identity.get("id")) == source_id.as_deref()
            && (identity.get("public") == Some(&json!(true))
                || access.you.is_some_and(|you| {
                    identity.get("knownTo").and_then(Value::as_array).is_some_and(|seats| seats.iter().any(|seat| seat == you))
                }));
        let definition = if known { text(identity.get("definitionId")).and_then(|id| self.content.definition(id)) } else { None };
        let Some(definition) = definition else { return Ok(None) };
        let d = to_json(definition)?;
        let rules = self.state.manifest.ruleset_id.as_str();
        let mut card = Map::new();
        card.insert("viewRef".into(), identity.get("id").cloned().unwrap_or(Value::Null));
        copy(&mut card, "id", &d);
        if let Some(id) = card.remove("id") {
            card.insert("definitionId".into(), id);
        }
        copy(&mut card, "name", &d);
        for (to, from) in [("ownerSeat", "ownerSeat"), ("controllerSeat", "controllerSeat"), ("zone", "zone")] {
            if let Some(value) = identity.get(from) {
                card.insert(to.into(), value.clone());
            }
        }
        copy(&mut card, "primaryType", &d);
        if let Some(race) = d.get("printedRace") {
            card.insert("race".into(), race.clone());
        }
        card.insert("rotated".into(), json!(false));
        card.insert("neutralized".into(), json!(false));
        card.insert("normalDamage".into(), json!(0));
        card.insert("severeDamage".into(), json!(0));
        card.insert("marks".into(), d.get("printedMarks").cloned().unwrap_or_else(|| json!({})));
        card.insert("hidden".into(), json!(false));
        card.insert("abilities".into(), d.get("printedAbilities").cloned().unwrap_or_else(|| json!({})));
        copy(&mut card, "printedCost", &d);
        if let Some(text) = d.get("effectiveTextByRuleset").and_then(|texts| texts.get(rules)).or_else(|| d.get("printedText")) {
            card.insert("text".into(), text.clone());
        }
        Ok(Some(Value::Object(card)))
    }

    // ts: Engine.borderRaidTargets
    /// The chooser's Border Raid effects for each authorized faction target.
    fn border_raid_targets(&self, pending: &PendingChoice) -> EngineResult<Option<Value>> {
        if js_string(pending.resume.get("flow")) != "faction-conflict-target" {
            return Ok(None);
        }
        let partial = pending.resume.get("partial");
        let field = |key: &str| partial.and_then(|partial| partial.get(key));
        if super::zones::js_truthy(field("declarationBlankedAtReveal"))
            || super::content::get_behavior(field("behaviorId").and_then(Value::as_str))?
                .and_then(|behavior| behavior.conflict.as_ref().and_then(|rule| rule.racial_fleet_skirmish))
                != Some(true)
        {
            return Ok(None);
        }
        let mut targets = Map::new();
        for option in &pending.options {
            let Some(seat) = super::helpers::active_factions(&self.state)
                .find(|seat| option.id == format!("faction-target:{}", seat.seat_id))
            else {
                continue;
            };
            let target = self.border_raid_target(&pending.chooser_seat, &seat.seat_id)?;
            targets.insert(option.id.clone(), json!({
                "targetSeat": target.target_seat,
                "defendingSeats": target.defending_seats,
                "lossSeats": target.loss_seats,
            }));
        }
        Ok(Some(Value::Object(targets)))
    }

    /// ts: projectView's `decision`.
    fn project_decision(
        &self,
        access: &Access<'_>,
        pending: &PendingChoice,
        public_prompt: &str,
        conflict_id: Option<String>,
    ) -> EngineResult<Value> {
        let you = access.you;
        let chooser = you == Some(pending.chooser_seat.as_str());
        let resume = &pending.resume;
        let flow = js_string(resume.get("flow"));
        let mut d = Map::new();
        d.insert("decisionId".into(), json!(pending.decision_id));
        d.insert("kind".into(), json!(pending.kind));
        d.insert("optional".into(), json!(pending.optional));
        d.insert("prompt".into(), json!(if chooser { pending.prompt.as_str() } else { public_prompt }));
        if let Some(refs) = &access.inspection_refs {
            d.insert("inspectionCardRefs".into(), json!(refs));
        }
        if chooser {
            let mut choices = Vec::new();
            for (option_id, card_id) in self.inspection_choice_cards(pending)? {
                let card = self.state.instances.get(&card_id).ok_or(EngineError::Unrepresentable("inspected card".into()))?;
                choices.push(json!({"optionId": option_id, "card": self.public_card(access, card, true)?}));
            }
            if !choices.is_empty() {
                d.insert("inspectionChoices".into(), Value::Array(choices));
            }
            if let Some(card) = self.question_source_card(access, pending)? {
                d.insert("sourceCardName".into(), card.get("name").cloned().unwrap_or(Value::Null));
                d.insert("sourceCardRef".into(), card.get("viewRef").cloned().unwrap_or(Value::Null));
                d.insert("sourceCard".into(), card);
            }
        }
        d.insert("min".into(), json!(pending.min));
        d.insert("max".into(), json!(pending.max));
        let mut options = Vec::new();
        if chooser {
            let actor = pending.chooser_seat.as_str();
            let chaos_source = (flow == "chaos")
                .then(|| pending.options.first().and_then(|option| option.id.split(':').next()))
                .flatten()
                .and_then(|id| self.state.instances.get(id));
            let chaos = match chaos_source {
                Some(source) => self.drakh_control_previews(
                    actor,
                    source,
                    super::drakh_exchange::DrakhQuote { chaos: true, ..Default::default() },
                )?,
                None => None,
            };
            let extra = self.extra_conflict_choice_previews(actor, pending)?;
            let priority = self.deck_priority_choices(actor, pending)?;
            for option in &pending.options {
                let mut value = to_json(option)?;
                let Some(fields) = value.as_object_mut() else { continue };
                if let Some(preview) = priority.as_ref().and_then(|map| map.get(&option.id)) {
                    fields.insert("deckPriority".into(), preview.clone());
                }
                if let Some(preview) = extra.as_ref().and_then(|map| map.get(&option.id)) {
                    fields.insert("actionOpportunity".into(), preview.clone());
                }
                if let Some(quotes) = &chaos {
                    let kept: Vec<&Value> = quotes.iter()
                        .filter(|quote| quote.get("targetRef").and_then(Value::as_str) == Some(option.id.as_str()))
                        .collect();
                    fields.insert("contextualControl".into(), json!(kept));
                }
                match self.gestalt_allocation_preview(pending, &option.id)? {
                    Some(preview) => {
                        fields.insert("damageAllocation".into(), preview);
                    }
                    None => {
                        fields.shift_remove("damageAllocation");
                    }
                }
                if flow == "conscript-entry" {
                    match self.conscript_placement_preview(actor, pending, &option.id)? {
                        Some(preview) => {
                            fields.insert("eventOpportunity".into(), preview);
                        }
                        None => {
                            fields.shift_remove("eventOpportunity");
                        }
                    }
                }
                options.push(value);
            }
        }
        d.insert("options".into(), Value::Array(options));
        if !chooser {
            if let Some(id) = conflict_id {
                d.insert("conflictId".into(), json!(id));
            }
            d.insert("chooserSeat".into(), json!(pending.chooser_seat));
            return Ok(Value::Object(d));
        }
        let instance_id = text(resume.get("instanceId"));
        let source_of = |key: &str| text(resume.get(key)).and_then(|id| self.state.instances.get(id));
        if matches!(flow.as_str(), "activate-own-tension-race" | "activate-ability-payment")
            && let Some(source) = source_of("instanceId")
        {
            let selected: Vec<String> = resume.get("selected").and_then(Value::as_array).into_iter().flatten()
                .filter_map(|entry| text(entry.get("id")).map(str::to_owned)).collect();
            if let Some(payment) = self.ability_payment_preview(pending.chooser_seat.as_str(), source, &selected)? {
                d.insert("abilityPayment".into(), payment);
            }
        }
        let event_target = flow == "target" && text(resume.get("mode")) == Some("event");
        let source_ref = if (event_target
            || matches!(
                flow.as_str(),
                "activate-choice" | "activate-target" | "aftermath-target" | "participation-ability" | "event-target-conflict"
                    | "sponsor-enhancement-host" | "attach-enhancement" | "sponsor-pick" | "personal-protection"
            ))
            && instance_id.is_some()
        {
            instance_id.map(str::to_owned)
        } else if flow == "requested-agenda-target" {
            Some(js_string(resume.get("sourceId")))
        } else if matches!(
            flow.as_str(),
            "faction-conflict-target" | "character-conflict-target" | "location-conflict-target" | "any-in-play-conflict-target"
        ) {
            text(resume.get("partial").and_then(|partial| partial.get("cardInstanceId"))).map(str::to_owned)
        } else {
            None
        };
        if let Some(source_ref) = source_ref {
            d.insert("sourceRef".into(), json!(source_ref));
        }
        if chooser && flow == "faction-conflict-target" && let Some(targets) = self.border_raid_targets(pending)? {
            d.insert("borderRaidTargets".into(), targets);
        }
        if flow == "character-conflict-target" {
            let source = text(resume.get("partial").and_then(|partial| partial.get("cardInstanceId")))
                .and_then(|id| self.state.instances.get(id));
            if let Some(preview) = self.hate_crime_previews(pending.chooser_seat.as_str(), source, None)? {
                d.insert("hateCrime".into(), preview);
            }
        }
        if matches!(flow.as_str(), "entry-mark-purge" | "zathras-replacement-return" | "zathras-entry-transfer")
            && let Some(preview) = self.replacement_followup_preview(pending.chooser_seat.as_str())?
        {
            d.insert("replacementFollowup".into(), to_json(&preview)?);
        }
        if chooser && matches!(flow.as_str(), "replacement-transfer" | "replacement-aftermaths") {
            let opts = resume.get("opts");
            let flag = |key: &str| opts.and_then(|opts| opts.get(key)).and_then(Value::as_bool) == Some(true);
            match (source_of("targetId"), source_of("replacementId")) {
                (Some(target), Some(incoming)) => {
                    let preview = self.complex_replacement_preview(
                        pending.chooser_seat.as_str(), target, incoming, flag("free"), flag("transferMarks"),
                    )?;
                    d.insert("replacement".into(), to_json(&preview)?);
                }
                _ => return Err(EngineError::Invariant("complexReplacementPreview: a missing card")),
            }
        }
        if flow == "declare-psi-inspection"
            && let Some(source) = source_of("sourceId")
            && self.behavior(source)?.is_some_and(|behavior| {
                behavior.group.as_ref().is_some_and(|group| group.additional_psi_inspection.is_some())
            })
        {
            d.insert(
                "inspectionConflict".into(),
                json!({"sourceRef": source.id, "influenceCost": num(self.host_rotate_influence_cost(source)?)}),
            );
        }
        if flow == "monitored-deal-start" {
            d.insert("monitoredOpening".into(), json!(true));
        }
        if let Some(preview) = self.aftermath_setup_previews(pending.chooser_seat.as_str())? {
            d.insert("aftermathSetup".into(), preview);
        }
        if flow == "aftermath-resolution" {
            let conflict = self.state.conflicts.iter().find(|c| Some(c.id.as_str()) == text(resume.get("conflictId")));
            let (Some(source), Some(conflict)) = (source_of("sourceId"), conflict) else {
                return Err(EngineError::Invariant("resolutionAftermathPreview: a missing card or conflict"));
            };
            if let Some(preview) = self.resolution_aftermath_preview(pending.chooser_seat.as_str(), source, conflict)? {
                d.insert("aftermathResolution".into(), preview);
            }
        }
        if flow == "bottom-hand-card"
            && chooser
            && self.public_development_quote_safe()
            && let Some(source) = source_of("sourceId")
            && self.behavior(source)?.is_some_and(|behavior| behavior.id == "group.imperial-telepaths")
            && let Some(quote) = self.imperial_bottom_quote(&pending.chooser_seat, pending)?
        {
            d.insert("handFilteringBottom".into(), quote);
        }
        if flow == "inspection-bottom" {
            let deck_seat = js_string(resume.get("deckSeat"));
            let entries = resume.get("entries").and_then(Value::as_array).cloned().unwrap_or_default();
            let mut candidates = Vec::new();
            for option in &pending.options {
                let Some(card) = self.state.instances.get(&option.id) else { continue };
                let entry = entries.iter().find(|entry| text(entry.get("id")) == Some(option.id.as_str()));
                if entry.is_some_and(|entry| {
                    zone_of(card) == "deck"
                        && self.zone_seat(card) == deck_seat
                        && text(entry.get("key")) == Some(card.secret_key.as_str())
                        && entry.get("generation").and_then(Value::as_i64) == Some(card.entry_generation)
                }) {
                    candidates.push(json!({"optionId": option.id, "definitionId": card.definition_id}));
                }
            }
            d.insert("inspectedBottom".into(), json!({"deckSeat": deck_seat, "candidates": candidates}));
        }
        if flow == "free-draw-count" {
            let number = |key: &str| resume.get(key).cloned().unwrap_or(Value::Null);
            d.insert("freeDrawCount".into(), json!({"minimum": number("minimum"), "maximum": number("maximum")}));
        }
        if flow == "personal-protection"
            && let Some(source) = source_of("instanceId")
            && let Some(quotes) = self.personal_protection_previews(
                pending.chooser_seat.as_str(), source, text(resume.get("hostId")), true,
            )?
        {
            d.insert("protectionChoices".into(), json!(quotes));
        }
        if matches!(flow.as_str(), "character-search-offer" | "character-search-select" | "corps-father-deck") {
            let corps_agenda = flow == "corps-father-deck" && text(resume.get("stage")) == Some("agenda");
            let mut candidates = Vec::new();
            if flow != "character-search-offer" {
                for option in &pending.options {
                    let Some(card) = self.state.instances.get(&option.id) else { continue };
                    if zone_of(card) == "deck" && Some(self.zone_seat(card)) == you {
                        let mut candidate = Map::new();
                        candidate.insert("optionId".into(), json!(option.id));
                        candidate.insert("definitionId".into(), json!(card.definition_id));
                        if !corps_agenda
                            && let Some(viewer) = you
                            && let Some(preview) = self.search_sponsorship_preview(viewer, card)?
                        {
                            candidate.insert("sponsorship".into(), preview);
                        }
                        candidates.push(Value::Object(candidate));
                    }
                }
            }
            d.insert(
                "cardSearch".into(),
                json!({
                    "stage": if flow == "character-search-offer" { "offer" } else { "select" },
                    "destination": if corps_agenda { "play" } else { "hand" },
                    "candidates": candidates,
                }),
            );
        }
        if let Some(id) = conflict_id {
            d.insert("conflictId".into(), json!(id));
        }
        d.insert("chooserSeat".into(), json!(pending.chooser_seat));
        Ok(Value::Object(d))
    }

    fn project_faction(&self, seat: &crate::model::FactionState, state: &Value) -> EngineResult<Value> {
        let s = to_json(seat)?;
        let available = available_ordinary(seat);
        let development = (seat.influence_rating as f64 - seat.applied_influence as f64 - available).max(0.0);
        let (power, breakdown) = self.power_breakdown(seat)?;
        let mut f = Map::new();
        for key in ["seatId", "displayName", "race", "factionId", "influenceRating", "appliedInfluence", "temporaryInfluence"] {
            copy(&mut f, key, &s);
        }
        if development != 0.0 {
            f.insert("developmentInfluence".into(), num(development));
        }
        if seat.banked_sponsorship_discount.is_some_and(|discount| discount != 0) {
            copy(&mut f, "bankedSponsorshipDiscount", &s);
        }
        let scheduled: Vec<Value> = s
            .get("scheduledInfluence")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|grant| {
                let mut g = Map::new();
                copy(&mut g, "turn", grant);
                copy(&mut g, "amount", grant);
                if grant.get("purpose").and_then(Value::as_str).is_some_and(|purpose| !purpose.is_empty()) {
                    copy(&mut g, "purpose", grant);
                    let remaining = grant.get("remaining").filter(|value| !value.is_null()).or_else(|| grant.get("amount"));
                    g.insert("remaining".into(), remaining.cloned().unwrap_or(Value::Null));
                }
                if grant.get("markAtActivation").is_some_and(|mark| mark.as_str().is_some_and(|m| !m.is_empty())) {
                    copy(&mut g, "markAtActivation", grant);
                }
                if grant.get("ratingAtEndTurn").is_some() {
                    copy(&mut g, "ratingAtEndTurn", grant);
                    if grant.get("ratingFromSeat").and_then(Value::as_str).is_some_and(|seat| !seat.is_empty()) {
                        copy(&mut g, "ratingFromSeat", grant);
                        copy(&mut g, "ratingDivisor", grant);
                    }
                }
                Value::Object(g)
            })
            .collect();
        f.insert("scheduledInfluence".into(), Value::Array(scheduled));
        let payments: Vec<Value> = state
            .get("readyPayments")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter(|payment| text(payment.get("seatId")) == Some(seat.seat_id.as_str()))
            .map(|payment| {
                let mut p = Map::new();
                for key in ["turn", "timing", "amount", "perFreeTrade", "perMark"] {
                    copy(&mut p, key, payment);
                }
                Value::Object(p)
            })
            .collect();
        if !payments.is_empty() {
            f.insert("readyPayments".into(), Value::Array(payments));
        }
        f.insert("availableInfluence".into(), num(available));
        f.insert("power".into(), num(power));
        f.insert("powerBreakdown".into(), Value::Array(breakdown));
        copy(&mut f, "unrest", &s);
        let crusade = self.state.crusade_order.get(&seat.seat_id).map_or(0, Vec::len);
        f.insert("crusadePile".into(), json!(crusade));
        if let Some(ambassador) = s.get("ambassadorInstanceId") {
            f.insert("ambassadorViewRef".into(), ambassador.clone());
        }
        let inner = controlled(&self.state.instances, &seat.seat_id).filter(|card| zone_of(card) == "innerCircle").count();
        f.insert("innerCircle".into(), json!(inner));
        copy(&mut f, "eliminated", &s);
        copy(&mut f, "forfeitCause", &s);
        copy(&mut f, "designations", &s);
        Ok(Value::Object(f))
    }

    fn project_conflict(&self, access: &Access<'_>, conflict: &ConflictState) -> EngineResult<Value> {
        let you = access.you;
        let c = to_json(conflict)?;
        let hidden = conflict.face_down && you != Some(conflict.initiator_seat.as_str());
        let mut out = self.drakh_conflict_presentation(conflict, you)?;
        if !hidden {
            copy(&mut out, "pairTargets", &c);
        }
        copy(&mut out, "id", &c);
        copy(&mut out, "initiatorSeat", &c);
        out.insert("type".into(), if hidden { json!("hidden") } else { c.get("type").cloned().unwrap_or(Value::Null) });
        copy(&mut out, "faceDown", &c);
        if !hidden {
            out.insert("name".into(), json!(self.conflict_public_name(conflict)?));
        }
        if let Some(card) = self.generated_conflict_card(conflict, you, access.replay)? {
            out.insert("tokenCard".into(), card);
        }
        if !hidden {
            copy(&mut out, "elderTarget", &c);
            // Declared publicly when the conflict is revealed (R1, Reveal and Initiate Conflicts).
            for key in ["targetFactionSeat", "targetCardId", "targetLocationId"] {
                copy(&mut out, key, &c);
            }
        }
        copy(&mut out, "status", &c);
        copy(&mut out, "resolveFirst", &c);
        out.insert("support".into(), if conflict.face_down { json!(0) } else { c.get("support").cloned().unwrap_or(Value::Null) });
        if !conflict.face_down
            && let Some(reward) = c.get("deckInspectionReward").filter(|reward| reward.is_object())
        {
            out.insert("deckInspectionReward".into(), json!({"deckSeat": reward.get("deckSeat"), "amount": reward.get("amount")}));
        }
        if let Some(strength) = self.public_conflict_strength(conflict)? {
            out.insert("currentStrength".into(), strength);
        }
        out.insert("briefing".into(), self.public_conflict_briefing(conflict, you, access.replay)?);
        let card = conflict.card_instance_id.as_ref().and_then(|id| self.state.instances.get(id));
        if let Some(card) = card {
            let conflict_type = to_json(&self.def(card)?.primary_type)?;
            if conflict_type == json!("conflict") && (access.replay || access.visible(card)) {
                let reveal = access.replay
                    || !card.face_down
                    || access.controlled_by_you(card)
                    || you == Some(conflict.initiator_seat.as_str());
                out.insert("cardViewRef".into(), json!(if reveal { card.id.clone() } else { self.hidden_ref(card)? }));
            }
        }
        let actor = you.unwrap_or(conflict.initiator_seat.as_str());
        if let Some(first) = self
            .hate_crime_previews(actor, card, Some(conflict))?
            .and_then(|previews| previews.as_array().and_then(|list| list.first().cloned()))
        {
            out.insert("hateCrime".into(), first);
        }
        let mut applied = Vec::new();
        if !conflict.face_down {
            for (effect, amount) in self.active_strength_adjustments(conflict)? {
                let e = to_json(effect)?;
                applied.push(json!({
                    "role": e.get("role"),
                    "amount": num(amount),
                    "sideSeat": e.get("sideSeat").cloned().unwrap_or(Value::Null),
                    "sourceViewRef": e.get("sourceInstanceId"),
                }));
            }
        }
        out.insert("appliedStrength".into(), Value::Array(applied));
        out.insert("opposition".into(), if conflict.face_down { json!(0) } else { c.get("opposition").cloned().unwrap_or(Value::Null) });
        out.insert("sides".into(), if conflict.face_down { json!({}) } else { c.get("sides").cloned().unwrap_or_else(|| json!({})) });
        copy(&mut out, "won", &c);
        copy(&mut out, "rewardThresholdMet", &c);
        copy(&mut out, "contested", &c);
        Ok(Value::Object(out))
    }

    // ts: Engine.project
    /// The seat observation of `recipient` (a seat ID or "spectator"), with deck knowledge.
    pub fn project(&self, recipient: &str) -> EngineResult<Value> {
        self.project_with(recipient, &self.projected_state()?)
    }

    /// The parts of the state `project_view` reads as JSON; it reads the rest from the typed state.
    fn projected_state(&self) -> EngineResult<Value> {
        // Every key `project_view` and `project_faction` read from their `state`.
        static READ: std::sync::LazyLock<std::collections::HashSet<String>> = std::sync::LazyLock::new(|| {
            [
                "manifest", "version", "turn", "phase", "substep", "initiative", "activeSeat", "status", "winners",
                "submittedDeckLists", "discardOrder", "discardUnknown", "readyPayments", "councilVoteEffect", "voteRound",
                "deferredPoliticalRules", "councilVoteControls", "pairConflictRules", "civilWarRaces", "shadowInfluence",
                "vorlonInfluence", "shadowWar", "isa",
            ]
            .map(str::to_owned)
            .into()
        });
        self.state
            .serialize(super::public_reconstruction::Fields::Only(&READ))
            .map_err(|error| EngineError::InvalidContent(error.to_string()))
    }

    /// `project` with the state already serialized, so several views share one copy.
    pub fn project_with(&self, recipient: &str, state: &Value) -> EngineResult<Value> {
        let _reads = self.share_reads();
        let mut view = self.project_view(recipient, state, ViewParts { replay: false, deck_knowledge: true, decisions: true, log: true })?;
        let monitored = self.monitored_deal_projection((recipient != "spectator").then_some(recipient))?;
        let any = ["contexts", "drafts", "contracts"]
            .iter()
            .any(|key| monitored.get(*key).and_then(Value::as_array).is_some_and(|list| !list.is_empty()));
        if any && let Some(fields) = view.as_object_mut() {
            fields.insert("monitoredDeals".into(), monitored);
        }
        if let Some(round) = self.conflict_round_view((recipient != "spectator").then_some(recipient))?
            && let Some(fields) = view.as_object_mut()
        {
            fields.insert("conflictRound".into(), round);
        }
        self.conceal_hidden_refs(view, (recipient != "spectator").then_some(recipient))
    }

    /// `projectView` without deck knowledge, decisions, legal actions or the event log: the planner attaches its own.
    pub fn project_planning(&self, recipient: &str) -> EngineResult<Value> {
        super::repeat_probe::probed!("project_planning", self.probe_point(), (recipient), super::repeat_probe::out_debug, {
        self.project_view(recipient, &self.projected_state()?, ViewParts { replay: false, deck_knowledge: false, decisions: false, log: false })
        })
    }

    /// The diplomatic rules that hold this turn.
    fn project_pair_rules(&self, rules_in_state: Option<&Value>) -> Value {
        let mut rules = Vec::new();
        for rule in rules_in_state.and_then(Value::as_array).into_iter().flatten() {
            let cease = text(rule.get("kind")) == Some("cease-fire");
            let live = if cease {
                rule.get("untilTurn").and_then(Value::as_f64).is_some_and(|until| (self.state.turn as f64) <= until)
            } else {
                rule.get("warIds").and_then(Value::as_array).is_some_and(|ids| {
                    ids.iter().any(|id| self.state.relations.iter().any(|war| Some(war.id.as_str()) == id.as_str()))
                })
            };
            if !live {
                continue;
            }
            let start = rule.get("startTurn").and_then(Value::as_f64).unwrap_or(f64::NAN) + if cease { 1.0 } else { 0.0 };
            let mut entry = Map::new();
            copy(&mut entry, "id", rule);
            copy(&mut entry, "kind", rule);
            copy(&mut entry, "warOnly", rule);
            copy(&mut entry, "pair", rule);
            entry.insert("startsOnTurn".into(), num(start));
            copy(&mut entry, "untilTurn", rule);
            copy(&mut entry, "warIds", rule);
            rules.push(Value::Object(entry));
        }
        Value::Array(rules)
    }

    fn project_relations(&self) -> EngineResult<Value> {
        let mut states = Vec::new();
        for relation in &self.state.relations {
            let r = to_json(relation)?;
            let negated = self.state.state_negations.iter().flatten().any(|negation| {
                to_json(negation).is_ok_and(|n| text(n.get("relationId")) == Some(relation.id.as_str()) && n.get("turn") == Some(&json!(self.state.turn)))
            });
            let free_trade = text(r.get("kind")) == Some("free-trade");
            let active = self.reader().diplomatic_state_active(relation) && !negated && (!free_trade || self.reader().active_free_trade(relation)?);
            states.push(json!({"id": r.get("id"), "kind": r.get("kind"), "parties": r.get("parties"), "active": active}));
        }
        Ok(Value::Array(states))
    }

    /// What the planner reads to value a forecast: the parts of `project_planning` that say what each
    /// seat has, for the cards in play only.
    pub fn project_holdings(&self, recipient: &str) -> EngineResult<Value> {
        self.read_cache.enter(|| {
            let access = self.projection_access(recipient, false);
            let mut factions = Vec::new();
            for seat in &self.state.factions {
                factions.push(json!({
                    "seatId": seat.seat_id, "influenceRating": seat.influence_rating,
                    "availableInfluence": num(available_ordinary(seat)),
                    "power": num(self.reader().power_of_with(seat, false, None)?),
                }));
            }
            let mut cards = Vec::new();
            for card in self.state.instances.values() {
                if !matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda) || !access.table_visible(card) {
                    continue;
                }
                let reveal = access.reveal(card);
                let face = reveal || !card.face_down;
                let mut out = json!({
                    "controllerSeat": card.controller_seat, "zone": card.zone, "neutralized": card.neutralized,
                    "normalDamage": if face { card.normal_damage } else { 0 },
                    "severeDamage": if face { card.severe_damage } else { 0 },
                });
                if reveal && let Some(out) = out.as_object_mut() {
                    let definition = self.def(card)?;
                    out.insert("primaryType".into(), to_json(&definition.primary_type)?);
                    out.insert("abilities".into(), self.project_abilities(card, &definition)?);
                }
                cards.push(out);
            }
            let rules = self.state.pair_conflict_rules.as_ref().map(to_json).transpose()?;
            Ok(json!({
                "factions": factions, "cards": cards,
                "diplomaticRules": self.project_pair_rules(rules.as_ref()), "states": self.project_relations()?,
            }))
        })
    }

    fn project_abilities(&self, card: &CardInstance, definition: &CardDefinition) -> EngineResult<Value> {
        let mut abilities = Map::new();
        for (name, ability) in [
            ("diplomacy", AbilityName::Diplomacy),
            ("intrigue", AbilityName::Intrigue),
            ("psi", AbilityName::Psi),
            ("military", AbilityName::Military),
            ("leadership", AbilityName::Leadership),
        ] {
            abilities.insert(name.into(), num(self.reader().current_ability(card, definition, ability)?));
        }
        Ok(Value::Object(abilities))
    }

    // ts: Engine.projectReplay
    /// The archived view: every card face up, without decisions or legal actions.
    pub fn project_replay(&self) -> EngineResult<Value> {
        let seat = self.state.factions.first().ok_or(EngineError::Invariant("projectReplay: no faction"))?;
        self.project_view(&seat.seat_id, &self.projected_state()?, ViewParts { replay: true, deck_knowledge: true, decisions: false, log: true })
    }

    // ts: Engine.projectView, inside withProjectionStatCache
    pub(super) fn project_view(&self, recipient: &str, state: &Value, parts: ViewParts) -> EngineResult<Value> {
        self.read_cache.enter(|| self.scoped_project_view(recipient, state, parts))
    }

    fn scoped_project_view(&self, recipient: &str, state: &Value, parts: ViewParts) -> EngineResult<Value> {
        super::repeat_probe::probed!("project_view", self.probe_point(), (recipient, state.to_string(), parts.replay, parts.deck_knowledge, parts.decisions), super::repeat_probe::out_debug, {
        let access = self.projection_access(recipient, parts.replay);
        let you = access.you;
        let pending = self.state.pending.as_ref();
        let chooser = pending.is_some_and(|pending| you == Some(pending.chooser_seat.as_str()));
        let public = pending.is_some_and(|pending| to_json(&pending.visibility).ok() == Some(json!("public")));
        let flow = pending.map(|pending| js_string(pending.resume.get("flow"))).unwrap_or_default();
        let vote_conflict = text(state.pointer("/councilVoteEffect/afterConflictId"));
        let affirmation = vote_conflict
            .filter(|_| public && matches!(flow.as_str(), "council-vote-order" | "vote" | "league-support-vote"))
            .and_then(|id| {
                self.state.conflicts.iter().find(|conflict| {
                    conflict.id == id
                        && conflict.behavior_id == "conflict.affirmation-of-peace"
                        && !conflict.face_down
                })
            });
        let public_prompt = match (affirmation, pending) {
            (Some(_), Some(pending)) => format!(
                "Affirmation of Peace · {} · {}",
                if text(state.pointer("/voteRound/kind")) == Some("isa") { "ISA vote" } else { "Babylon 5 vote" },
                pending.public_prompt
            ),
            (_, Some(pending)) => pending.public_prompt.clone(),
            _ => String::new(),
        };
        let decision = match pending {
            Some(pending) if parts.decisions && (chooser || public) => {
                let conflict_id = match affirmation {
                    Some(conflict) => Some(conflict.id.clone()),
                    None => self.pending_side_conflict_id(pending)?,
                };
                Some(self.project_decision(&access, pending, &public_prompt, conflict_id)?)
            }
            _ => None,
        };

        let mut view = Map::new();
        view.insert("recipient".into(), json!(recipient));
        copy(&mut view, "manifest", state);
        if let Some(history) = self.state.attack_history.as_ref().filter(|history| !history.is_empty()) {
            let active = self.state.attack_context.is_some()
                || self.state.coordinated_attack.as_ref().is_some_and(|attack| !attack.contexts.is_empty());
            // Who attacked whom is public; computer seats read it to remember being attacked.
            let list: Vec<Value> = history
                .iter()
                .map(|attack| json!({"id": attack.id, "turn": attack.turn, "attackerSeat": attack.attacker_seat, "targetSeat": attack.target_seat}))
                .collect();
            view.insert("attacks".into(), json!({ "count": history.len(), "active": active }));
            view.insert("attackHistory".into(), Value::Array(list));
        }
        if let Some(list) = you.and_then(|you| state.get("submittedDeckLists").and_then(|lists| lists.get(you))) {
            view.insert("ownDeckList".into(), list.clone());
        }
        if let Some(you) = you {
            let known = |card: &CardInstance| {
                access.visible(card)
                    && (access.shown(card)
                        || access.inspected(card)
                        || !card.face_down
                        || access.controlled_by_you(card)
                        || card.neutralized
                        || (self.zone_seat(card) == you && zone_of(card) == "hand"))
            };
            if parts.deck_knowledge {
                view.insert("deckKnowledge".into(), self.project_deck_knowledge(you, &known)?);
            }
        }
        for key in ["version", "turn", "phase", "substep", "initiative", "activeSeat"] {
            copy(&mut view, key, state);
        }
        let mut factions = Vec::new();
        for seat in &self.state.factions {
            factions.push(self.project_faction(seat, state)?);
        }
        view.insert("factions".into(), Value::Array(factions));
        if self.race_teams() {
            view.insert("raceTeams".into(), Value::Array(self.race_standings()?));
        }

        let order: Vec<String> = pending
            .and_then(|pending| pending.resume.get("cards"))
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|entry| text(entry.get("id")).map(str::to_owned))
            .collect();
        let index = |card: &CardInstance| order.iter().position(|id| *id == card.id).and_then(|at| i64::try_from(at).ok()).unwrap_or(-1);
        let mut table: Vec<&CardInstance> = self.state.instances.values().filter(|card| access.table_visible(card)).collect();
        table.sort_by(|a, b| {
            if access.inspected(a) || access.inspected(b) { index(a).cmp(&index(b)) } else { std::cmp::Ordering::Equal }
        });
        let mut cards = Vec::new();
        for card in table {
            cards.push(self.public_card(&access, card, access.reveal(card))?);
        }
        view.insert("cards".into(), Value::Array(cards));
        let mut hand = Vec::new();
        for card in self.projected_hand(you)? {
            hand.push(self.public_card(&access, card, true)?);
        }
        view.insert("hand".into(), Value::Array(hand));

        let mut hand_counts = Map::new();
        let mut deck_counts = Map::new();
        let mut piles = Map::new();
        let mut discard_counts = Map::new();
        for seat in &self.state.factions {
            let id = seat.seat_id.as_str();
            hand_counts.insert(id.into(), json!(self.hand(id)?.len()));
            deck_counts.insert(id.into(), json!(self.deck(id).len()));
            let strings = |key: &str| -> Vec<String> {
                state
                    .get(key)
                    .and_then(|record| record.get(id))
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(|value| value.as_str().map(str::to_owned))
                    .collect()
            };
            let pile = strings("discardOrder");
            let unknown = strings("discardUnknown");
            let actual: Vec<&CardInstance> = self
                .state
                .instances
                .values()
                .filter(|card| zone_of(card) == "discard" && card.owner_seat == id)
                .collect();
            let complete = actual.len() == pile.len() && actual.iter().all(|card| pile.contains(&card.id)) && unknown.is_empty();
            let distinct: std::collections::BTreeSet<&String> = pile.iter().chain(unknown.iter()).collect();
            let known_top = distinct.len() == pile.len() + unknown.len()
                && actual.len() == pile.len() + unknown.len()
                && actual.iter().all(|card| pile.contains(&card.id) || unknown.contains(&card.id));
            let mut entry = json!({"topToBottom": pile, "complete": complete});
            if !complete && let Some(fields) = entry.as_object_mut() {
                fields.insert("knownTopToBottom".into(), if known_top { json!(pile) } else { json!([]) });
            }
            piles.insert(id.into(), entry);
            discard_counts.insert(id.into(), json!(actual.len()));
        }
        view.insert("opponentHandCounts".into(), Value::Object(hand_counts));
        view.insert("deckCounts".into(), Value::Object(deck_counts));
        view.insert("discardPiles".into(), Value::Object(piles));
        view.insert("discardCounts".into(), Value::Object(discard_counts));

        let vote_id = state.pointer("/voteRound/id");
        let mut political = Vec::new();
        for rule in state.get("deferredPoliticalRules").and_then(Value::as_array).into_iter().flatten() {
            if rule.get("settled") != Some(&json!(true)) {
                political.push(json!({"id": rule.get("id"), "kind": rule.get("kind"), "actorSeat": rule.get("actor"), "turn": rule.get("turn")}));
            }
        }
        for rule in state.get("councilVoteControls").and_then(Value::as_array).into_iter().flatten() {
            let round = rule.get("roundId").filter(|round| round.as_str().is_some_and(|r| !r.is_empty()));
            if round.is_none() || round == vote_id {
                let mut entry = json!({"id": rule.get("id"), "kind": "council-vote", "actorSeat": rule.get("actor"), "targetSeat": rule.get("target")});
                if let (Some(round), Some(fields)) = (rule.get("roundId"), entry.as_object_mut()) {
                    fields.insert("voteId".into(), round.clone());
                }
                political.push(entry);
            }
        }
        view.insert("politicalEffects".into(), Value::Array(political));
        view.insert("diplomaticRules".into(), self.project_pair_rules(state.get("pairConflictRules")));
        let mut conflicts = Vec::new();
        for conflict in &self.state.conflicts {
            conflicts.push(self.project_conflict(&access, conflict)?);
        }
        view.insert("conflicts".into(), Value::Array(conflicts));
        copy(&mut view, "civilWarRaces", state);
        let tensions: Vec<Value> = self
            .state
            .tensions
            .iter()
            .map(|(key, value)| {
                let mut parts = key.split("->");
                json!({"from": parts.next(), "to": parts.next(), "value": value})
            })
            .collect();
        view.insert("tensions".into(), Value::Array(tensions));
        view.insert("states".into(), self.project_relations()?);
        let mut globals = Map::new();
        globals.insert("babylon5Influence".into(), num(self.effective_babylon_influence()?.0));
        copy(&mut globals, "shadowInfluence", state);
        copy(&mut globals, "vorlonInfluence", state);
        copy(&mut globals, "shadowWar", state);
        for (to, from) in [("isaExists", "exists"), ("isaFounder", "founderSeat"), ("isaMembers", "members")] {
            if let Some(value) = state.get("isa").and_then(|isa| isa.get(from)) {
                globals.insert(to.into(), value.clone());
            }
        }
        view.insert("globals".into(), Value::Object(globals));
        let pending_view = match pending {
            Some(_) if parts.replay && !parts.decisions => Value::Null,
            Some(pending) => json!({
                "decisionId": pending.decision_id,
                "chooserSeat": pending.chooser_seat,
                "youAreChooser": chooser,
                "publicPrompt": public_prompt,
                "decision": decision.clone().unwrap_or(Value::Null),
            }),
            None => Value::Null,
        };
        view.insert("pending".into(), pending_view);
        let mut legal = Vec::new();
        if chooser && let Some(options) = decision.as_ref().and_then(|d| d.get("options")).and_then(Value::as_array) {
            for option in options {
                legal.push(json!({"id": option.get("id"), "label": option.get("label"), "explanation": option.get("label")}));
            }
        }
        if parts.decisions && let Some(you) = you {
            legal.extend(self.anytime_actions(you)?);
            // Beside the answers, never among them: it is sent as the `undoDiscard` command.
            if self.undoable_discard(you)?.is_some() {
                legal.push(json!({"id": "undo-discard", "label": "Undo discard",
                    "explanation": "Return your last discard to your hand."}));
            }
            // Beside the answers, never among them: it is sent as the `takeBack` command.
            if self.can_take_back(you) {
                legal.push(json!({"id": "take-back", "label": "Take back this action",
                    "explanation": "Nothing has happened yet: return to choosing an action."}));
            }
        }
        view.insert("legalActions".into(), Value::Array(legal));
        if parts.log {
            view.insert("log".into(), self.project_events(you)?);
        }
        copy(&mut view, "winners", state);
        copy(&mut view, "status", state);
        Ok(Value::Object(view))
        })
    }
}
