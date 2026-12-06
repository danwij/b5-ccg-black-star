//! Declarations that ask something first (gameplay spine, milestone 11): the two target factions
//! of a pair conflict and the motive search's mark payment.

use super::{
    Engine,
    blanking::unstuck_placeholder,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, literal, safe_integer},
    sponsor_costs::tension_key,
};
use crate::model::{
    ActorOrTarget, CardInstance, CardType, ConflictBehavior, ConflictBehaviorPairTarget,
    ContinuityCardPolicy, EffectOpObject49, EventBehavior, MarkName, PendingChoice, PublicCardMarks,
    Relations, ResponseCardPolicy, ZoneName,
};
use serde_json::{Map, Value, json};

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition {
        return Err(EngineError::Unsupported(path));
    }
    Ok(())
}

fn mark_text(mark: MarkName) -> &'static str {
    match mark {
        MarkName::Conspiracy => "conspiracy",
        MarkName::Destiny => "destiny",
        MarkName::Doom => "doom",
        MarkName::Strife => "strife",
        MarkName::Shadow => "shadow",
        MarkName::Vorlon => "vorlon",
    }
}

fn mark_value(marks: &PublicCardMarks, mark: MarkName) -> Option<i64> {
    match mark {
        MarkName::Conspiracy => marks.conspiracy,
        MarkName::Destiny => marks.destiny,
        MarkName::Doom => marks.doom,
        MarkName::Strife => marks.strife,
        MarkName::Shadow => marks.shadow,
        MarkName::Vorlon => marks.vorlon,
    }
}

pub(crate) fn set_mark(marks: &mut PublicCardMarks, mark: MarkName, value: i64) {
    let slot = match mark {
        MarkName::Conspiracy => &mut marks.conspiracy,
        MarkName::Destiny => &mut marks.destiny,
        MarkName::Doom => &mut marks.doom,
        MarkName::Strife => &mut marks.strife,
        MarkName::Shadow => &mut marks.shadow,
        MarkName::Vorlon => &mut marks.vorlon,
    };
    *slot = Some(value);
}

/// The ID of a payment option: `JSON.stringify([holder, generation, mark])`.
fn payment_key(payment: &MotivePayment) -> EngineResult<String> {
    serde_json::to_string(&json!([
        payment.holder,
        payment.generation,
        payment.mark
    ]))
    .map_err(|error| EngineError::Unrepresentable(format!("a motive payment key: {error}")))
}

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

/// One legal motive payment: a Techno-mage and a mark that can be purged from them.
pub(crate) struct MotivePayment {
    holder: String,
    generation: i64,
    mark: &'static str,
}

impl Engine {
    // ts: Engine.factionPairChoices
    pub(crate) fn faction_pair_choices(
        &self,
        actor: &str,
        spec: &ConflictBehavior,
    ) -> EngineResult<Vec<(String, String)>> {
        let Some(kind) = spec.pair_target else {
            return Ok(Vec::new());
        };
        let non_aggression = kind == ConflictBehaviorPairTarget::NonAggression;
        let seats: Vec<String> = active_factions(&self.state)
            .map(|seat| seat.seat_id.clone())
            .collect();
        let mut pairs = Vec::new();
        for (index, first) in seats.iter().enumerate() {
            for second in seats.iter().skip(index + 1) {
                let pair = [first.as_str(), second.as_str()];
                if self.corporate_protection(first, non_aggression)?
                    || self.corporate_protection(second, non_aggression)?
                    || !self.faction_pair_legal(actor, pair, kind, spec)?
                {
                    continue;
                }
                pairs.push((first.clone(), second.clone()));
            }
        }
        Ok(pairs)
    }

    /// The predicate of `factionPairChoices` after corporate protection.
    fn faction_pair_legal(
        &self,
        actor: &str,
        pair: [&str; 2],
        kind: ConflictBehaviorPairTarget,
        spec: &ConflictBehavior,
    ) -> EngineResult<bool> {
        if kind == ConflictBehaviorPairTarget::NonAggression {
            return self.non_aggression_pair_legal(actor, pair);
        }
        if kind != ConflictBehaviorPairTarget::Any {
            let mut at_war = false;
            for relation in &self.state.relations {
                if relation.kind == "war" && self.relation_matches_pair(relation, pair)? {
                    at_war = true;
                    break;
                }
            }
            if !at_war {
                return Ok(false);
            }
        }
        if kind == ConflictBehaviorPairTarget::EndWar && !self.war_end_target_allowed(actor, pair)?
        {
            return Ok(false);
        }
        if spec.conflict_type == "military" {
            for id in pair {
                if self.blocked_military(actor, Some(id))? {
                    return Ok(false);
                }
            }
        }
        for id in pair {
            if !self.isa_declaration_allowed(actor, &spec.conflict_type, "", Some(id), None)?
                || !self.targeted_mark_requirement_met(
                    actor,
                    spec.require_faction_marks.as_ref(),
                    id,
                    true,
                )?
            {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.nonAggressionPairLegal
    fn non_aggression_pair_legal(&self, actor: &str, pair: [&str; 2]) -> EngineResult<bool> {
        let left = faction(&self.state, pair[0])?;
        let right = faction(&self.state, pair[1])?;
        if left.race == right.race {
            return Ok(false);
        }
        let from = self.political_race(left);
        let to = self.political_race(right);
        let tension = |a: &str, b: &str| {
            self.state
                .tensions
                .get(&tension_key(a, b))
                .copied()
                .unwrap_or(2)
        };
        if tension(&from, &to) > 2
            || tension(&to, &from) > 2
            || self.non_aggression_between_races(&left.race, &right.race)
        {
            return Ok(false);
        }
        for id in pair {
            if !self.isa_declaration_allowed(actor, "diplomacy", "", Some(id), None)? {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.nonAggressionBetweenRaces
    pub(crate) fn non_aggression_between_races(&self, left: &str, right: &str) -> bool {
        if left == right {
            return false;
        }
        let tension = |a: &str, b: &str| {
            self.state
                .tensions
                .get(&tension_key(a, b))
                .copied()
                .unwrap_or(2)
        };
        if tension(left, right) >= 4 || tension(right, left) >= 4 {
            return false;
        }
        self.state.relations.iter().any(|relation| {
            relation.kind == "non-aggression"
                && relation.treaty.as_ref().is_some_and(|treaty| {
                    // ts: Engine.racePair
                    treaty.races.len() == 2
                        && treaty.races.iter().any(|race| race == left)
                        && treaty.races.iter().any(|race| race == right)
                })
                && self.reader().diplomatic_state_active(relation)
        })
    }

    // ts: Engine.relationMatchesPair
    pub(crate) fn relation_matches_pair(
        &self,
        relation: &Relations,
        pair: [&str; 2],
    ) -> EngineResult<bool> {
        let a = self.political_race(faction(&self.state, pair[0])?);
        let b = self.political_race(faction(&self.state, pair[1])?);
        for left in &relation.parties {
            if self.political_race(faction(&self.state, left)?) != a {
                continue;
            }
            for right in &relation.parties {
                if right != left && self.political_race(faction(&self.state, right)?) == b {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    // ts: Engine.warEndTargetAllowed
    /// In a civil war with three or more members, only the tensest pair may be reconciled.
    pub(super) fn war_end_target_allowed(&self, actor: &str, pair: [&str; 2]) -> EngineResult<bool> {
        let race = &faction(&self.state, pair[0])?.race;
        if *race != faction(&self.state, pair[1])?.race
            || !self.state.civil_war_races.contains(race)
        {
            return Ok(true);
        }
        let members: Vec<&str> = active_factions(&self.state)
            .filter(|seat| seat.race == *race)
            .map(|seat| seat.seat_id.as_str())
            .collect();
        if members.len() <= 2 {
            return Ok(true);
        }
        if members.contains(&actor) {
            let Some(other) = pair
                .into_iter()
                .find(|id| *id != actor)
                .filter(|_| pair.contains(&actor))
            else {
                return Ok(false);
            };
            let mut highest = f64::NEG_INFINITY;
            for id in members.iter().filter(|id| **id != actor) {
                highest = highest.max(self.tension_toward_seat(id, actor)?);
            }
            return Ok(self.tension_toward_seat(other, actor)? == highest);
        }
        let total = |a: &str, b: &str| -> EngineResult<f64> {
            Ok(self.tension_toward_seat(a, b)? + self.tension_toward_seat(b, a)?)
        };
        let mut highest = f64::NEG_INFINITY;
        for (index, a) in members.iter().enumerate() {
            for b in members.iter().skip(index + 1) {
                highest = highest.max(total(a, b)?);
            }
        }
        Ok(total(pair[0], pair[1])? == highest)
    }

    // ts: Engine.promptFactionPair
    pub(crate) fn prompt_faction_pair(
        &mut self,
        actor: &str,
        partial: Map<String, Value>,
        spec: &ConflictBehavior,
    ) -> EngineResult<()> {
        let pairs = self.faction_pair_choices(actor, spec)?;
        if pairs.is_empty() {
            return rejected("No legal faction pair.");
        }
        let mut options = Vec::new();
        let mut entries = Map::new();
        for (first, second) in pairs {
            let id = format!("pair:{first}|{second}");
            let label = format!("{} and {}", self.name(&first), self.name(&second));
            options.push(json!({ "id": id, "label": label }));
            entries.insert(id, json!([first, second]));
        }
        let source = partial
            .get("cardInstanceId")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty())
            .and_then(|id| self.state.instances.get(id))
            .map(|source| source.entry_generation);
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("faction-pair-conflict-target"));
        resume.insert("partial".to_owned(), Value::Object(partial));
        resume.insert("pairs".to_owned(), Value::Object(entries));
        if let Some(generation) = source {
            resume.insert("generation".to_owned(), json!(generation));
        }
        let choice = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose the two target factions.",
            "publicPrompt": format!("{} is choosing a faction pair.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let choice = self.choice(choice, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, the faction-pair-conflict-target flow
    pub(crate) fn finish_faction_pair_target(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        const CHANGED: &str = "That faction pair is no longer legal.";
        let Some(Value::Object(mut partial)) = pending.resume.get("partial").cloned() else {
            return Err(EngineError::Invariant("a pair choice without its conflict"));
        };
        let behavior = super::content::get_behavior(
            partial.get("behaviorId").and_then(Value::as_str),
        )?;
        let spec = behavior.as_ref().and_then(|b| b.conflict.as_ref());
        let generation = pending.resume.get("generation").and_then(Value::as_i64);
        let source_live = partial
            .get("cardInstanceId")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty())
            .and_then(|id| self.state.instances.get(id))
            .is_some_and(|source| {
                source.zone == ZoneName::Support
                    && source.controller_seat == actor
                    && generation == Some(source.entry_generation)
            });
        let pair: Option<(String, String)> = pending
            .resume
            .get("pairs")
            .and_then(|pairs| pairs.get(option))
            .cloned()
            .map(literal)
            .transpose()?;
        let (Some(spec), Some(pair)) = (spec.filter(|_| source_live), pair) else {
            return rejected(CHANGED);
        };
        if !self.faction_pair_choices(actor, spec)?.contains(&pair) {
            return rejected(CHANGED);
        }
        partial.insert("pairTargets".to_owned(), json!([pair.0, pair.1]));
        self.add_conflict(&partial)?;
        let message = format!(
            "{} targets {} and {}.",
            self.name(actor),
            self.name(&pair.0),
            self.name(&pair.1)
        );
        self.log("public", &message, None)?;
        self.state.cursor += 1;
        self.prompt_conflict()
    }

    // ts: Engine.purgeMarkBlocked
    pub(crate) fn purge_mark_blocked(&self, mark: MarkName) -> EngineResult<bool> {
        for card in self.state.instances.values() {
            if matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                && !self.host_text_blanked(card)?
                && self.behavior(card)?.is_some_and(|b| {
                    b.character.as_ref().is_some_and(|c| {
                        c.block_purge_marks_while_in_play
                            .iter()
                            .flatten()
                            .any(|blocked| *blocked == mark)
                    })
                })
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.unpurgeableAgendaMarks
    fn unpurgeable_agenda_marks(&self, card: &CardInstance, mark: MarkName) -> EngineResult<f64> {
        let Some(seat) = self
            .state
            .factions
            .iter()
            .find(|seat| seat.ambassador_instance_id.as_deref() == Some(card.id.as_str()))
        else {
            return Ok(0.0);
        };
        let mut total = 0.0;
        for source in controlled(&self.state.instances, &seat.seat_id) {
            if source.zone != ZoneName::Agenda || source.face_down || self.host_text_blanked(source)? {
                continue;
            }
            let behavior = self.behavior(source)?;
            if let Some(agenda) = behavior.as_ref().and_then(|behavior| behavior.agenda.as_ref())
                && agenda.unpurgeable_ambassador_marks == Some(true)
            {
                total += agenda
                    .ambassador_marks
                    .as_ref()
                    .and_then(|marks| marks.get(mark))
                    .unwrap_or_default() as f64;
            }
        }
        Ok(total)
    }

    // ts: Engine.purgeableMarkTotal
    /// Retain the shared private helper name used by declaration, recovery and host-action readers.
    pub(super) fn simple_purgeable_total(&self, card: &CardInstance, mark: MarkName) -> EngineResult<f64> {
        if unstuck_placeholder(Some(card)) {
            return Ok(0.0);
        }
        if mark == MarkName::Vorlon
            && self.in_play(card)
            && self.behavior(card)?.is_some_and(|behavior| {
                behavior.character.as_ref().is_some_and(|character| {
                    character
                        .leaders_world_character
                        .as_ref()
                        .and_then(super::sponsor_costs::js_name)
                        .as_deref()
                        == Some("kosh")
                })
            })
        {
            return Ok(0.0);
        }
        let total = self.mark_total(card, mark)?;
        let protected = self.unpurgeable_agenda_marks(card, mark)?;
        let protected_converted = if mark == MarkName::Doom {
            let converted = (total - self.raw_mark_total(card, mark)?).max(0.0);
            let unprotected_destiny =
                (self.raw_mark_total(card, MarkName::Destiny)?
                    - self.unpurgeable_agenda_marks(card, MarkName::Destiny)?)
                .max(0.0);
            (converted - unprotected_destiny).max(0.0)
        } else {
            0.0
        };
        Ok((total - protected - protected_converted).max(0.0))
    }

    // ts: Engine.eventMarkCostSources, with purgePaymentHolders and purgePaymentAvailable
    /// The cards the actor may purge an event's mark cost from.
    pub(crate) fn event_mark_cost_sources(
        &self,
        actor: &str,
        event: &EventBehavior,
    ) -> EngineResult<Vec<&CardInstance>> {
        let Some(mark) = event.purge_mark_cost else {
            return Ok(Vec::new());
        };
        if self.purge_mark_blocked(mark)? {
            return Ok(Vec::new());
        }
        self.fate_awaits_guard()?;
        let mut holders = Vec::new();
        let mut total = 0.0;
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card) {
                continue;
            }
            let kind = self.def(card)?.primary_type;
            if !matches!(
                kind,
                CardType::Character | CardType::Fleet | CardType::Location
            ) {
                continue;
            }
            let marks = self.simple_purgeable_total(card, mark)?;
            let wanted = match event.purge_source_type {
                Some(only) => kind == only,
                None => true,
            };
            if marks > 0.0 && wanted {
                total += marks;
                holders.push(card);
            }
        }
        if total < 1.0 {
            holders.clear();
        }
        Ok(holders)
    }

    // ts: Engine.motivePayments
    pub(crate) fn motive_payments(&self, actor: &str) -> EngineResult<Vec<MotivePayment>> {
        self.fate_awaits_guard()?;
        let mut payments = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card) {
                continue;
            }
            let definition = self.def(card)?;
            if definition.primary_type != CardType::Character
                || !self.has_character_trait(Some(card), &definition, "Techno-mage")?
            {
                continue;
            }
            for (mark, name) in [
                (MarkName::Destiny, "destiny"),
                (MarkName::Conspiracy, "conspiracy"),
                (MarkName::Strife, "strife"),
                (MarkName::Shadow, "shadow"),
                (MarkName::Vorlon, "vorlon"),
            ] {
                if !self.purge_mark_blocked(mark)?
                    && self.simple_purgeable_total(card, mark)? >= 1.0
                {
                    payments.push(MotivePayment {
                        holder: card.id.clone(),
                        generation: card.entry_generation,
                        mark: name,
                    });
                }
            }
        }
        Ok(payments)
    }

    /// `motivePayments` as the TypeScript objects, for the probe.
    pub(crate) fn probe_motive_payments(&self, actor: &str) -> EngineResult<Vec<Value>> {
        Ok(self
            .motive_payments(actor)?
            .into_iter()
            .map(|payment| {
                json!({
                    "id": json!([payment.holder, payment.generation, payment.mark]).to_string(),
                    "holder": payment.holder,
                    "generation": payment.generation,
                    "mark": payment.mark,
                })
            })
            .collect())
    }

    // ts: Engine.finishSearchOutcome, the motive-payment flow
    pub(crate) fn finish_motive_payment(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source_id = pending
            .resume
            .get("sourceId")
            .and_then(Value::as_str)
            .unwrap_or("");
        let mut payment = None;
        for entry in self.motive_payments(actor)? {
            if payment_key(&entry)? == option {
                payment = Some(entry);
                break;
            }
        }
        let source_live = self.state.instances.get(source_id).is_some_and(|source| {
            source.zone == ZoneName::Hand
                && self.zone_seat(source) == actor
                && pending.resume.get("generation").and_then(Value::as_i64)
                    == Some(source.entry_generation)
        });
        let turn = self.state.turn;
        let turn_matches = pending.resume.get("turn").and_then(Value::as_i64) == Some(turn);
        let (Some(payment), true) = (payment, source_live && turn_matches) else {
            return rejected("That initiation payment changed.");
        };
        let op = serde_json::from_value(json!({
            "op": "purgeMark",
            "mark": payment.mark,
            "amount": 1,
        }))
        .map_err(|error| EngineError::Unrepresentable(format!("a motive purge: {error}")))?;
        self.apply_ops(actor, source_id, &[op], &[payment.holder])?;
        let source = self
            .state
            .instances
            .get_mut(source_id)
            .ok_or(EngineError::Invariant("a motive source is missing"))?;
        source
            .effect_counters
            .get_or_insert_default()
            .insert("motive-paid".to_owned(), turn)?;
        self.resolve_declare(actor, &format!("declare:{source_id}"))
    }

    // ts: Engine.applyOps, the purgeMark op
    /// For a plainly marked character: no converted Doom, attached or contextual marks, and no
    /// Lorien or Legend reaction.
    pub(crate) fn purge_mark(
        &mut self,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let mark: MarkName = serde_json::from_value(
            op.get("mark")
                .cloned()
                .ok_or(EngineError::Unsupported("applyOps: a purge without a mark"))?,
        )
        .map_err(|error| EngineError::Unrepresentable(format!("a purged mark: {error}")))?;

        let amount = op
            .get("amount")
            .and_then(Value::as_i64)
            .ok_or(EngineError::Unsupported("applyOps: a purge without an amount"))?;
        let purge = op.get("op").and_then(Value::as_str) != Some("removeMark");
        if purge && self.purge_mark_blocked(mark)? {
            return rejected(&format!(
                "{} marks cannot be purged while Ulkesh Kosh is in play.",
                mark_text(mark)
            ));
        }
        let Some(host) = targets.first().and_then(|id| self.state.instances.get(id)) else {
            return Ok(());
        };
        // TypeScript removes Destiny first when Doom is converted from it; that is not translated.
        guard(
            mark == MarkName::Doom
                && self.reader().character_mark_count(host, mark)?
                    != self.reader().raw_character_mark_count(host, mark)?,
            "applyOps: purging converted Doom",
        )?;
        if purge {
            self.fate_awaits_guard()?;
        }
        let definition = self.def(host)?.into_owned();
        let observation_strife = purge
            && mark == MarkName::Strife
            && definition.primary_type == CardType::Fleet
            && self.behavior(self.instance(source_id)?)?.is_some_and(|behavior| behavior.id == "location.observation-post");
        guard(
            definition.primary_type != CardType::Character && !observation_strife,
            "applyOps: purging a card that is not a character",
        )?;
        if observation_strife {
            guard(amount < 0, "Observation Post: negative purge amount")?;
        }
        // Refuses every card whose marks are not its own and printed ones.
        if purge {
            self.simple_purgeable_total(host, mark)?;
        }
        let symbolic = self.behavior(host)?.is_some_and(|b| {
            b.symbolic_marks == Some(true)
                || b.group
                    .as_ref()
                    .is_some_and(|g| g.entry_character_marks.is_some())
        });
        let before = mark_value(&host.marks, mark).unwrap_or(0);
        let removed = before.min(amount);
        let already = host
            .purged_printed_marks
            .as_ref()
            .and_then(|marks| mark_value(marks, mark))
            .unwrap_or(0);
        let printed = if symbolic {
            0
        } else {
            (mark_value(&definition.printed_marks, mark).unwrap_or(0) - already).max(0)
        };
        let removed_printed = printed.min((amount - removed).max(0));
        let remaining = amount - removed - removed_printed;
        // The reference counts a holder's own temporary grants in its attached-mark pool.
        let shai_temporary_strife = remaining == 1
            && amount == 1
            && mark == MarkName::Strife
            && source_id == host.id
            && op.get("exactQuantity").and_then(Value::as_bool) == Some(true)
            && self.behavior(host)?.is_some_and(|b| b.id == "character.shai-alyt-neroon")
            && self.reader().attached_cards(&host.id).is_empty()
            && host.contextual_mark_grants.iter().flatten().next().is_none()
            && host.temporary_mark_grants.iter().flatten().any(|grant| {
                grant.mark == mark && grant.turn >= self.state.turn && grant.amount > 0
            });
        let mut removed_attached = 0;
        let mut contextual_plan: Vec<(String, i64)> = Vec::new();
        if remaining > 0 && !shai_temporary_strife {
            let available =
                (self.attached_mark_total(host, mark)? - self.unpurgeable_agenda_marks(host, mark)?).max(0.0);
            removed_attached = safe_integer(available.min(remaining as f64), "an attached mark purge")?;
            let mut left = remaining - removed_attached;
            for grant in host.contextual_mark_grants.iter().flatten() {
                if left == 0 {
                    break;
                }
                if grant.mark != mark || !self.reader().contextual_mark_active(host, grant)? {
                    continue;
                }
                let taken = left.min((grant.amount - grant.purged).max(0));
                if taken > 0 {
                    left -= taken;
                    contextual_plan.push((grant.id.clone(), taken));
                }
            }
        }
        let purged = removed + removed_printed;
        let seat_id = host.controller_seat.clone();
        let host_id = host.id.clone();
        let generation = host.entry_generation;
        if purge && (purged > 0 || removed_attached > 0 || !contextual_plan.is_empty()) {
            guard(
                matches!(mark, MarkName::Shadow | MarkName::Vorlon)
                    && self
                        .response_sources(ResponseCardPolicy::Lorien)?
                        .iter()
                        .any(|card| card.controller_seat == seat_id),
                "applyOps: a Lorien response to a purge",
            )?;
            guard(
                self.continuity_kind(host)? == Some(ContinuityCardPolicy::Legend)
                    && !self.host_text_blanked(host)?,
                "applyOps: a Legend regaining purged marks",
            )?;
        }
        let host = self
            .state
            .instances
            .get_mut(&host_id)
            .ok_or(EngineError::Invariant("a purged card is missing"))?;
        set_mark(&mut host.marks, mark, before - removed);
        if removed_printed > 0 {
            let marks = host.purged_printed_marks.get_or_insert_with(|| {
                Box::new(PublicCardMarks {
                    conspiracy: None,
                    destiny: None,
                    doom: None,
                    strife: None,
                    shadow: None,
                    vorlon: None,
                })
            });
            set_mark(marks, mark, already + removed_printed);
        }
        for (grant_id, taken) in &contextual_plan {
            if let Some(grant) = host
                .contextual_mark_grants
                .iter_mut()
                .flatten()
                .find(|grant| &grant.id == grant_id)
            {
                grant.purged += taken;
            }
        }
        if removed_attached > 0 {
            let marks = host.purged_attached_marks.get_or_insert_with(|| Box::new(PublicCardMarks {
                conspiracy: None,
                destiny: None,
                doom: None,
                strife: None,
                shadow: None,
                vorlon: None,
            }));
            let before = mark_value(marks, mark).unwrap_or(0);
            set_mark(marks, mark, before + removed_attached);
        }
        for (grant_id, taken) in &contextual_plan {
            self.record_benefit(json!({
                "kind": "contextualMarkPurge",
                "seatId": seat_id,
                "amount": taken,
                "mark": mark,
                "targetInstanceId": host_id,
                "targetEntryGeneration": generation,
                "combatRestrictionId": grant_id,
            }))?;
        }
        if removed_attached > 0 {
            self.record_benefit(json!({
                "kind": "attachedMarkPurge",
                "seatId": seat_id,
                "amount": removed_attached,
                "mark": mark,
                "targetInstanceId": host_id,
                "targetEntryGeneration": generation,
            }))?;
        }
        if shai_temporary_strife {
            self.instance_mut(&host_id)?.purged_attached_marks = Some(Box::new(PublicCardMarks {
                conspiracy: None,
                destiny: None,
                doom: None,
                strife: Some(1),
                shadow: None,
                vorlon: None,
            }));
            self.record_benefit(json!({
                "kind": "attachedMarkPurge",
                "seatId": seat_id,
                "amount": 1,
                "mark": mark,
                "targetInstanceId": host_id,
                "targetEntryGeneration": generation,
            }))?;
        }
        self.record_benefit(json!({
            "kind": "markGrant",
            "targetEntryGeneration": generation,
            "seatId": seat_id,
            "amount": -purged,
            "mark": mark,
            "targetInstanceId": host_id,
            "sourceInstanceId": source_id,
            "removedPrinted": removed_printed,
        }))
    }

    // ts: Engine.applyApplicableOps, purgeFactionMark without a choice of holders.
    pub(super) fn purge_faction_mark(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &EffectOpObject49,
        targets: &[String],
    ) -> EngineResult<()> {
        let mut remaining = safe_integer(op.amount.0.max(0.0), "purgeFactionMark")?;
        if remaining == 0 {
            return Ok(());
        }
        self.fate_awaits_guard()?;
        guard(op.mark == MarkName::Doom, "applyOps: purgeFactionMark with Doom")?;
        let seat = if op.who == Some(ActorOrTarget::Target) {
            let targets: Vec<_> = targets.iter().map(String::as_str).collect();
            self.target_seat(&targets, actor)
        } else {
            actor.to_owned()
        };

        let ids: Vec<_> = self.state.instances.keys().cloned().collect();
        for id in ids {
            if remaining == 0 {
                break;
            }
            let card = self.instance(&id)?;
            if card.controller_seat != seat || !self.in_play(card) {
                continue;
            }
            let definition = self.def(card)?;
            if !matches!(definition.primary_type, CardType::Character | CardType::Fleet | CardType::Location) {
                continue;
            }
            let have = self.simple_purgeable_total(card, op.mark)?;
            if have <= 0.0 {
                continue;
            }
            if self.purge_mark_blocked(op.mark)? {
                return rejected(&format!(
                    "{} marks cannot be purged while Ulkesh Kosh is in play.",
                    mark_text(op.mark)
                ));
            }

            let own = mark_value(&card.marks, op.mark).unwrap_or(0);
            let purged = card.purged_printed_marks.as_ref()
                .and_then(|marks| mark_value(marks, op.mark))
                .unwrap_or(0);
            let printed = (mark_value(&definition.printed_marks, op.mark).unwrap_or(0) - purged).max(0);
            guard(
                definition.primary_type != CardType::Character
                    || have != (own + printed) as f64
                    || have != self.mark_total(card, op.mark)?,
                "applyOps: purgeFactionMark with a complex holder",
            )?;

            let take = remaining.min(safe_integer(have, "purgeFactionMark holder")?);
            let purge = literal(json!({
                "op": "purgeMark",
                "mark": op.mark,
                "amount": take,
                "exactQuantity": true,
            }))?;
            self.apply_ops(actor, source_id, &[purge], std::slice::from_ref(&id))?;
            remaining -= take;
        }
        if remaining > 0 && op.up_to != Some(true) {
            return rejected(&format!("Not enough {} marks to purge.", mark_text(op.mark)));
        }
        Ok(())
    }

    /// `requiredPurgeAmount` doubles for each Fate Awaits.
    pub(super) fn fate_awaits_guard(&self) -> EngineResult<()> {
        for card in self.state.instances.values() {
            if self.in_play(card)
                && !card.face_down
                && self.behavior(card)?.is_some_and(|b| {
                    b.enhancement
                        .as_ref()
                        .is_some_and(|e| e.fate_awaits == Some(true))
                })
            {
                return Err(EngineError::Unsupported("requiredPurgeAmount: Fate Awaits"));
            }
        }
        Ok(())
    }

    // ts: Engine.resolveDeclareWithBudgetQuote, the motive payment prompt
    pub(crate) fn prompt_motive_payment(
        &mut self,
        actor: &str,
        source_id: &str,
    ) -> EngineResult<()> {
        let source = self
            .state
            .instances
            .get(source_id)
            .ok_or(EngineError::Invariant("a motive source is missing"))?;
        if !self.conversion_declaration_allowed(actor, source)? {
            return rejected("A removable non-Doom Techno-mage mark is required.");
        }
        let generation = source.entry_generation;
        let mut options = Vec::new();
        let mut entries = Vec::new();
        for payment in self.motive_payments(actor)? {
            let id = payment_key(&payment)?;
            let holder = self
                .state
                .instances
                .get(&payment.holder)
                .ok_or(EngineError::Invariant("a motive holder is missing"))?;
            let label = format!("{}: {}", self.def(holder)?.name, payment.mark);
            options.push(json!({ "id": id, "label": label }));
            entries.push(json!({
                "id": id,
                "holder": payment.holder,
                "generation": payment.generation,
                "mark": payment.mark,
            }));
        }
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("motive-payment"));
        resume.insert("sourceId".to_owned(), json!(source_id));
        resume.insert("generation".to_owned(), json!(generation));
        resume.insert("turn".to_owned(), json!(self.state.turn));
        resume.insert("entries".to_owned(), Value::Array(entries));
        let choice = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": "Purge a non-Doom mark from a Techno-mage.",
            "publicPrompt": format!("{} is paying an initiation cost.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let choice = self.choice(choice, resume)?;
        self.prompt(choice);
        Ok(())
    }
}
