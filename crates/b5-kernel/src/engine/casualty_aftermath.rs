//! Casualty aftermaths (gameplay spine, milestone 30): the settlement prompts of
//! `finishAftermathPlay`, their answers, the settlement op and the casualty legality helpers.
//! Casualty treatment events (milestone 32): their selection, its answer and the treatment op.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal, safe_integer},
};
use crate::model::{
    AbilityName, CardInstance, CardType, CasualtyAftermathKind, CasualtyTreatmentKind, EffectOp,
    IdGeneration, MarkName, PendingChoice, ZoneName,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::HashSet;

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

/// `Number.MAX_SAFE_INTEGER`
const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

fn truthy(flag: Option<bool>) -> bool {
    flag.unwrap_or(false)
}

/// The `settlementChoice` a casualty settlement collects across its prompts.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub(crate) struct CasualtyChoice {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payer: Option<IdGeneration>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub entries: Option<Vec<IdGeneration>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chosen: Option<String>,
}

/// One chosen conversion of Doom marks.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct DoomMarks {
    id: String,
    generation: i64,
    count: i64,
}

impl CasualtyChoice {
    /// The parsed `chosen` string, `[]` when there is none.
    pub(crate) fn marks(&self) -> EngineResult<Vec<DoomMarks>> {
        serde_json::from_str(self.chosen.as_deref().unwrap_or("[]"))
            .map_err(|error| EngineError::Unrepresentable(format!("chosen Doom marks: {error}")))
    }
}

/// `/\bSoul Hunter\b/i`
fn names_soul_hunter(text: &str) -> bool {
    let word = |c: Option<char>| c.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
    let lower = text.to_ascii_lowercase();
    lower.match_indices("soul hunter").any(|(at, found)| {
        let before = lower.get(..at).and_then(|head| head.chars().next_back());
        let after = lower
            .get(at + found.len()..)
            .and_then(|tail| tail.chars().next());
        !word(before) && !word(after)
    })
}

impl Engine {
    // ts: Engine.casualtySoulHunters
    pub(crate) fn casualty_soul_hunters(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut hunters = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if self.def(card)?.primary_type == CardType::Character
                && (self.behavior(card)?.is_some_and(|b| {
                    b.character
                        .as_ref()
                        .is_some_and(|c| truthy(c.soul_hunter))
                }) || self
                    .effective_bold_traits(card)?
                    .iter()
                    .any(|t| names_soul_hunter(t)))
                && self.search_cost_character_ready(actor, card)?
                && self.can_rotate_card_for_cost(card)?
            {
                hunters.push(card);
            }
        }
        Ok(hunters)
    }

    // ts: Engine.martyrVictims
    pub(crate) fn martyr_victims(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut victims = Vec::new();
        for card in self.intervention_discard_characters(actor)? {
            if card.zone == ZoneName::InnerCircle && !self.reader().card_irrevocable(card)? {
                victims.push(card);
            }
        }
        Ok(victims)
    }

    // ts: Engine.casualtyDoomHolders
    pub(crate) fn casualty_doom_holders(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut holders = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card) {
                continue;
            }
            let granting = card.attached_to.as_deref().is_some_and(|id| !id.is_empty())
                && self.behavior(card)?.is_some_and(|b| {
                    b.aftermath
                        .as_ref()
                        .is_some_and(|a| truthy(a.host_grants_printed_marks))
                        || b.enhancement.as_ref().is_some_and(|e| {
                            truthy(e.host_grants_printed_marks) || e.host_marks.is_some()
                        })
                });
            if !granting && self.mark_total(card, MarkName::Doom)? > 0.0 {
                holders.push(card);
            }
        }
        Ok(holders)
    }

    // ts: Engine.prepareCasualtyAftermath
    /// `false` when a prompt was opened.
    pub(crate) fn prepare_casualty_aftermath(
        &mut self,
        actor: &str,
        source_id: &str,
        conflict_id: &str,
        targets: &[String],
        kind: CasualtyAftermathKind,
        choice: &mut CasualtyChoice,
    ) -> EngineResult<bool> {
        let context = (source_id, conflict_id, targets);
        if kind == CasualtyAftermathKind::Harvest {
            let payers = self.casualty_soul_hunters(actor)?;
            let Some(payer) = choice.payer.as_ref() else {
                if payers.is_empty() {
                    return rejected("A ready Soul Hunter is required.");
                }
                let entries = entries_of(&payers);
                let options = self.named_options(&payers)?;
                self.prompt_casualty(actor, context, "payer", choice, (options, entries), (1, 1))?;
                return Ok(false);
            };
            if !payers
                .iter()
                .any(|c| c.id == payer.id && c.entry_generation == payer.generation)
            {
                return rejected("That Soul Hunter changed.");
            }
        }
        if kind == CasualtyAftermathKind::Martyr {
            let victims = self.martyr_victims(actor)?;
            let Some(chosen) = choice.entries.clone() else {
                let entries = entries_of(&victims);
                let options = self.named_options(&victims)?;
                let max = options.len();
                self.prompt_casualty(actor, context, "victims", choice, (options, entries), (0, max))?;
                return Ok(false);
            };
            if chosen.iter().any(|e| {
                !victims
                    .iter()
                    .any(|c| c.id == e.id && c.entry_generation == e.generation)
            }) {
                return rejected("That sacrifice changed.");
            }
            let mut holders = self.casualty_doom_holders(actor)?;
            holders.retain(|c| !chosen.iter().any(|e| e.id == c.id));
            let blocked = self.purge_mark_blocked(MarkName::Doom)?;
            if choice.chosen.is_none() {
                let mut tokens = Vec::new();
                for card in &holders {
                    let total = if blocked {
                        0
                    } else {
                        // `Array.from({length})` truncates a fractional length.
                        safe_integer(
                            self.mark_total(card, MarkName::Doom)?.trunc(),
                            "casualty Doom tokens",
                        )?
                    };
                    let name = &self.def(card)?.name;
                    for i in 1..=total {
                        tokens.push(json!({
                            "id": format!("{}#{i}", card.id),
                            "label": format!("{name}: Doom {i}"),
                        }));
                    }
                }
                if !tokens.is_empty() && !chosen.is_empty() {
                    let entries = entries_of(&holders);
                    let max = chosen.len().min(tokens.len());
                    self.prompt_casualty(actor, context, "marks", choice, (tokens, entries), (0, max))?;
                    return Ok(false);
                }
                choice.chosen = Some("[]".to_owned());
            }
            let marks = choice.marks()?;
            let total: i64 = marks.iter().map(|e| e.count).sum();
            let ids: HashSet<&str> = marks.iter().map(|e| e.id.as_str()).collect();
            let mut changed = usize::try_from(total).is_ok_and(|total| total > chosen.len())
                || ids.len() != marks.len();
            for e in &marks {
                let mut held = false;
                for card in &holders {
                    if card.id == e.id
                        && card.entry_generation == e.generation
                        && self.mark_total(card, MarkName::Doom)? >= e.count as f64
                    {
                        held = true;
                    }
                }
                changed |= e.count < 1 || blocked || !held;
            }
            if changed {
                return rejected("Those Doom marks changed.");
            }
        }
        Ok(true)
    }

    fn named_options(&self, cards: &[&CardInstance]) -> EngineResult<Vec<Value>> {
        cards
            .iter()
            .map(|card| Ok(json!({ "id": card.id, "label": self.def(card)?.name })))
            .collect()
    }

    /// The `prompt` closure of `prepareCasualtyAftermath`.
    fn prompt_casualty(
        &mut self,
        actor: &str,
        (source_id, conflict_id, targets): (&str, &str, &[String]),
        stage: &str,
        choice: &CasualtyChoice,
        (options, entries): (Vec<Value>, Map<String, Value>),
        (min, max): (usize, usize),
    ) -> EngineResult<()> {
        let text = match stage {
            "payer" => "Choose a Soul Hunter to rotate.",
            "victims" => "Choose any number of non-Ambassador Inner Circle characters to discard.",
            _ => "Choose up to one Doom mark per sacrifice to convert into Destiny on its holder.",
        };
        let partial = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": min == 0,
            "visibility": "public",
            "prompt": text,
            "publicPrompt": format!("{} is settling an aftermath.", self.name(actor)),
            "options": options,
            "min": min,
            "max": max,
        });
        let mut generations = Map::new();
        for id in targets {
            if let Some(card) = self.state.instances.get(id) {
                generations.insert(id.clone(), json!(card.entry_generation));
            }
        }
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("casualty-aftermath"));
        resume.insert("stage".to_owned(), json!(stage));
        resume.insert("sourceId".to_owned(), json!(source_id));
        resume.insert(
            "generation".to_owned(),
            json!(self.instance(source_id)?.entry_generation),
        );
        resume.insert("conflictId".to_owned(), json!(conflict_id));
        resume.insert("targets".to_owned(), json!(targets));
        resume.insert("choice".to_owned(), json!(choice));
        resume.insert("targetGenerations".to_owned(), Value::Object(generations));
        resume.insert("entries".to_owned(), Value::Object(entries));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishCasualtyAftermathChoice
    pub(crate) fn finish_casualty_aftermath_choice(
        &mut self,
        actor: &str,
        ids: &[String],
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        const CHANGED: &str = "That aftermath source or recipient changed.";
        let data = &pending.resume;
        let word = |key: &str| data.get(key).and_then(Value::as_str).unwrap_or_default();
        let (source_id, conflict_id, stage) = (
            word("sourceId").to_owned(),
            word("conflictId").to_owned(),
            word("stage").to_owned(),
        );
        let targets: Vec<String> = literal(data.get("targets").cloned().unwrap_or_default())?;
        let mut choice: CasualtyChoice =
            literal(data.get("choice").cloned().unwrap_or_default())?;
        let entry = |id: &str| -> EngineResult<IdGeneration> {
            let generation = data
                .get("entries")
                .and_then(|map| map.get(id))
                .and_then(Value::as_i64);
            match generation {
                Some(generation) => Ok(IdGeneration {
                    id: id.to_owned(),
                    generation,
                }),
                None => Err(EngineError::Unsupported(
                    "finishCasualtyAftermathChoice: an unlisted option",
                )),
            }
        };
        let current = self.state.instances.get(&source_id).is_some_and(|source| {
            source.zone == ZoneName::Hand
                && self.zone_seat(source) == actor
                && data.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
        }) && self.state.conflicts.iter().any(|c| c.id == conflict_id)
            && self.aftermath_legal(actor, &source_id, &conflict_id)?
            && targets.iter().all(|id| {
                self.state.instances.get(id).map(|c| c.entry_generation)
                    == data
                        .get("targetGenerations")
                        .and_then(|map| map.get(id))
                        .and_then(Value::as_i64)
            });
        if !current {
            return rejected(CHANGED);
        }
        match stage.as_str() {
            "payer" => {
                let id = ids.first().ok_or(EngineError::Unsupported(
                    "finishCasualtyAftermathChoice: no payer",
                ))?;
                choice.payer = Some(entry(id)?);
            }
            "victims" => {
                choice.entries = Some(
                    ids.iter()
                        .map(|id| entry(id))
                        .collect::<EngineResult<_>>()?,
                );
            }
            _ => {
                let mut counts: Vec<(&str, i64)> = Vec::new();
                for token in ids {
                    let id = token.rsplit_once('#').map_or(token.as_str(), |(id, _)| id);
                    match counts.iter_mut().find(|(held, _)| *held == id) {
                        Some((_, count)) => *count += 1,
                        None => counts.push((id, 1)),
                    }
                }
                let marks = counts
                    .into_iter()
                    .map(|(id, count)| {
                        Ok(DoomMarks {
                            id: id.to_owned(),
                            generation: entry(id)?.generation,
                            count,
                        })
                    })
                    .collect::<EngineResult<Vec<_>>>()?;
                choice.chosen = Some(serde_json::to_string(&marks).map_err(|error| {
                    EngineError::Unrepresentable(format!("chosen Doom marks: {error}"))
                })?);
            }
        }
        self.finish_aftermath_play(actor, &source_id, &conflict_id, &targets, choice)
    }

    // ts: Engine.applyCasualtyAftermath
    pub(crate) fn apply_casualty_aftermath(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let kind: CasualtyAftermathKind = literal(op.get("kind").cloned().unwrap_or_default())?;
        let conflict_id = op.get("conflictId").and_then(Value::as_str);
        let Some(conflict) = self
            .state
            .conflicts
            .iter()
            .find(|c| Some(c.id.as_str()) == conflict_id)
        else {
            return rejected("The conflict is missing.");
        };
        let neutralized = conflict.casualty_neutralizations.clone().unwrap_or_default();
        match kind {
            CasualtyAftermathKind::Martyr => {
                let victims: Vec<IdGeneration> = literal(
                    op.get("victims").cloned().unwrap_or_else(|| json!([])),
                )?;
                self.with_discard_batch(|engine| {
                    for victim in &victims {
                        engine.discard_casualty(actor, &victim.id)?;
                    }
                    Ok(())
                })?;
                let marks: Vec<DoomMarks> =
                    literal(op.get("marks").cloned().unwrap_or_else(|| json!([])))?;
                for e in marks {
                    let ops: [EffectOp; 2] = [
                        literal(json!({
                            "op": "purgeMark", "mark": "doom", "amount": e.count,
                            "exactQuantity": true,
                        }))?,
                        literal(json!({ "op": "addMark", "mark": "destiny", "amount": e.count }))?,
                    ];
                    self.apply_ops(actor, source_id, &ops, &[e.id])?;
                }
            }
            CasualtyAftermathKind::Harvest => {
                let payer = op
                    .get("payerId")
                    .and_then(Value::as_str)
                    .ok_or(EngineError::Unsupported("casualtyAftermath: no payer"))?;
                self.rotate_for_cost(payer, actor)?;
                let Some(ambassador) = self
                    .ambassador_card(faction(&self.state, actor)?)
                    .map(|card| card.id.clone())
                else {
                    return rejected("No ambassador remains.");
                };
                for e in neutralized {
                    let Some(card) = self.state.instances.get(&e.id) else {
                        continue;
                    };
                    if e.zone != ZoneName::Support
                        || !self.in_play(card)
                        || card.entry_generation != e.generation
                    {
                        continue;
                    }
                    let amount = self.mark_total(card, MarkName::Destiny)?;
                    if amount == 0.0 {
                        continue;
                    }
                    let amount = safe_integer(amount, "casualtyAftermath Destiny")?;
                    let purge: EffectOp = literal(json!({
                        "op": "purgeMark", "mark": "destiny", "amount": amount,
                        "exactQuantity": true,
                    }))?;
                    self.apply_ops(actor, source_id, &[purge], std::slice::from_ref(&e.id))?;
                    let add: EffectOp = literal(
                        json!({ "op": "addMark", "mark": "destiny", "amount": amount }),
                    )?;
                    self.apply_ops(actor, source_id, &[add], std::slice::from_ref(&ambassador))?;
                }
            }
            CasualtyAftermathKind::Emotions => {
                let target = targets
                    .first()
                    .filter(|id| self.state.instances.contains_key(*id))
                    .ok_or(EngineError::Unsupported("casualtyAftermath: no recipient"))?
                    .clone();
                let sum: i64 = neutralized
                    .iter()
                    .map(|e| match e.ability {
                        Some(AbilityName::Diplomacy) => e.printed.diplomacy.unwrap_or(0),
                        Some(AbilityName::Intrigue) => e.printed.intrigue.unwrap_or(0),
                        Some(AbilityName::Psi) => e.printed.psi.unwrap_or(0),
                        Some(AbilityName::Leadership) => e.printed.leadership.unwrap_or(0),
                        Some(AbilityName::Military) => e.printed.military.unwrap_or(0),
                        None => 0,
                    })
                    .sum();
                let card = self.instance(&target)?;
                let definition = self.def(card)?;
                let psi = self
                    .reader()
                    .current_ability(card, &definition, AbilityName::Psi)?;
                let damage: EffectOp = literal(json!({
                    "op": "dealDamage", "attack": false,
                    "amount": safe_integer((sum as f64 - psi).max(0.0), "casualtyAftermath damage")?,
                }))?;
                self.apply_ops(actor, source_id, &[damage], std::slice::from_ref(&target))?;
                self.check_neutralization(&target)?;
            }
            CasualtyAftermathKind::Renowned => {
                let ops: [EffectOp; 2] = [
                    literal(json!({
                        "op": "continuousAbility", "ability": "diplomacy", "amount": 1,
                        "until": "whileSourceInPlay",
                    }))?,
                    literal(json!({
                        "op": "continuousAbility", "ability": "leadership", "amount": 2,
                        "until": "whileSourceInPlay",
                    }))?,
                ];
                self.apply_ops(actor, source_id, &ops, targets)?;
            }
            CasualtyAftermathKind::Hatred => {
                let borrowed: Vec<&str> = targets.iter().map(String::as_str).collect();
                let seat = self.target_seat(&borrowed, actor);
                let faction = faction(&self.state, &seat)?;
                let ambassador = self.ambassador_card(faction).map(|card| card.id.clone());
                let race = match ambassador.as_deref() {
                    Some(id) => self.race(self.instance(id)?)?,
                    None => Some(faction.race.clone()),
                };
                let characters: Vec<String> = self
                    .intervention_discard_characters(&seat)?
                    .iter()
                    .map(|card| card.id.clone())
                    .collect();
                self.with_discard_batch(|engine| {
                    for id in &characters {
                        let card = engine.instance(id)?;
                        let loyal = match ambassador.as_deref() {
                            Some(ambassador) => {
                                engine.share_loyalty(card, engine.instance(ambassador)?)?
                            }
                            None => engine.loyal_to(card, race.as_deref())?,
                        };
                        if !loyal
                            && card.definition_id != "owner:69"
                            && !engine.reader().card_irrevocable(card)?
                        {
                            engine.discard_casualty(actor, id)?;
                        }
                    }
                    Ok(())
                })?;
            }
        }
        Ok(())
    }

    // ts: Engine.discardCasualty
    fn discard_casualty(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        let target = self.instance(id)?;
        let before = json!({
            "zone": target.zone,
            "controller": target.controller_seat,
            "generation": target.entry_generation,
            "faceDown": target.face_down,
        });
        self.remove_instance(id, ZoneName::Discard)?;
        let generation = self.instance(id)?.entry_generation;
        self.record_benefit(json!({
            "kind": "casualtyDiscard",
            "seatId": actor,
            "amount": 1,
            "targetInstanceId": id,
            "targetEntryGeneration": generation,
            "casualtyDiscard": before,
        }))
    }

    // ts: Engine.casualtyPayers
    /// The cards that could pay for the treatment.
    pub(crate) fn casualty_payers(
        &self,
        actor: &str,
        kind: CasualtyTreatmentKind,
    ) -> EngineResult<Vec<&CardInstance>> {
        let seat = faction(&self.state, actor)?;
        let mut payers = Vec::new();
        if kind == CasualtyTreatmentKind::Subversion {
            for card in self.hand(actor)? {
                let definition = self.def(card)?;
                if definition.primary_type == CardType::Character
                    && serde_json::to_value(definition.identity_class)
                        .is_ok_and(|class| class != "multiple")
                    && self.loyal_to(card, Some(&seat.race))?
                {
                    payers.push(card);
                }
            }
            return Ok(payers);
        }
        for card in self.intervention_discard_characters(actor)? {
            if card.zone == ZoneName::Support
                && (kind != CasualtyTreatmentKind::Expendable
                    || self.loyal_to(card, Some(&seat.race))?)
            {
                payers.push(card);
            }
        }
        Ok(payers)
    }

    // ts: Engine.casualtyTargetLegal
    pub(crate) fn casualty_target_legal(
        &self,
        actor: &str,
        kind: CasualtyTreatmentKind,
        target: &CardInstance,
    ) -> EngineResult<bool> {
        let definition = self.def(target)?;
        if !self.in_play(target) || definition.primary_type != CardType::Character {
            return Ok(false);
        }
        let ambassador = self
            .state
            .factions
            .iter()
            .any(|f| f.ambassador_instance_id.as_deref() == Some(target.id.as_str()));
        Ok(match kind {
            CasualtyTreatmentKind::Suicide => {
                let Some(cost) = definition.printed_cost else {
                    return Ok(false);
                };
                target.zone == ZoneName::Support
                    && !truthy(definition.undefined_influence_cost)
                    && !self.reader().card_irrevocable(target)?
                    && !ambassador
                    && self.casualty_payers(actor, kind)?.len() as f64 >= (cost as f64 / 2.0).ceil()
            }
            CasualtyTreatmentKind::Expendable => {
                target.zone == ZoneName::InnerCircle
                    && target.neutralized
                    && self.mark_total(target, MarkName::Conspiracy)? > 0.0
            }
            CasualtyTreatmentKind::NotForYou => {
                target.zone == ZoneName::InnerCircle
                    && !ambassador
                    && self.mark_total(target, MarkName::Shadow)? > 0.0
            }
            // The TypeScript falls through to the "not-for-you" test, which it fails.
            CasualtyTreatmentKind::Subversion => false,
        })
    }

    // ts: Engine.prepareCasualty
    /// `true` when the selection prompt was opened.
    pub(crate) fn prepare_casualty(
        &mut self,
        actor: &str,
        source_id: &str,
        target_id: Option<&str>,
    ) -> EngineResult<bool> {
        let source = self.instance(source_id)?;
        let Some(kind) = self
            .behavior(source)?
            .as_deref()
            .and_then(|b| b.event.as_ref())
            .and_then(|e| e.casualty_treatment)
        else {
            return Ok(false);
        };
        if self.payment_spendable(faction(&self.state, actor)?)?
            < self.event_influence_cost(actor, source, target_id)?
        {
            return rejected("The event influence cost is unaffordable.");
        }
        let target = target_id
            .filter(|id| !id.is_empty())
            .and_then(|id| self.state.instances.get(id));
        if kind != CasualtyTreatmentKind::Subversion {
            let legal = match target {
                Some(target) => self.casualty_target_legal(actor, kind, target)?,
                None => false,
            };
            if !legal {
                return rejected("Choose a legal casualty treatment recipient.");
            }
        }
        if kind == CasualtyTreatmentKind::NotForYou {
            return Ok(false);
        }
        let candidates = self.casualty_payers(actor, kind)?;
        let count = match target {
            Some(target) if kind == CasualtyTreatmentKind::Suicide => {
                let cost = self
                    .def(target)?
                    .printed_cost
                    .ok_or(EngineError::Invariant("a treated card without a cost"))?;
                usize::try_from(cost)
                    .map_err(|_| EngineError::Unsupported("prepareCasualty: a negative cost"))?
                    .div_ceil(2)
            }
            _ => 1,
        };
        let target_generation = target.map(|card| card.entry_generation);
        if let Some(selection) = source.casualty_selection.as_deref() {
            let ids: HashSet<&str> = selection.entries.iter().map(|e| e.id.as_str()).collect();
            if selection.source_generation != source.entry_generation
                || selection.target_id.as_deref() != target_id
                || selection.target_generation != target_generation
                || (!truthy(selection.declined) && selection.entries.len() != count)
                || ids.len() != selection.entries.len()
                || selection.entries.iter().any(|e| {
                    !candidates.iter().any(|c| {
                        c.id == e.id
                            && c.entry_generation == e.generation
                            && e.key.as_ref().is_none_or(|key| &c.secret_key == key)
                    })
                })
            {
                return rejected("That casualty selection changed.");
            }
            return Ok(false);
        }
        let expendable = kind == CasualtyTreatmentKind::Expendable;
        if !expendable && candidates.len() < count {
            return rejected("Not enough eligible discard recipients.");
        }
        let generation = source.entry_generation;
        if count == 0 {
            let mut selection = json!({
                "sourceGeneration": generation, "targetId": target_id, "entries": [],
            });
            if let (Some(map), Some(target_generation)) =
                (selection.as_object_mut(), target_generation)
            {
                map.insert("targetGeneration".to_owned(), json!(target_generation));
            }
            let selection = literal(selection)?;
            self.instance_mut(source_id)?.casualty_selection = Some(Box::new(selection));
            return Ok(false);
        }
        let subversion = kind == CasualtyTreatmentKind::Subversion;
        let mut options = Vec::new();
        if expendable {
            options.push(json!({ "id": "decline", "label": "Do not heal the target" }));
        }
        options.extend(self.named_options(&candidates)?);
        let entries: Vec<Value> = candidates
            .iter()
            .map(|c| {
                let mut entry = Map::new();
                entry.insert("id".to_owned(), json!(c.id));
                entry.insert("generation".to_owned(), json!(c.entry_generation));
                if subversion {
                    entry.insert("key".to_owned(), json!(c.secret_key));
                }
                Value::Object(entry)
            })
            .collect();
        let text = if expendable {
            "Choose a supporting character to neutralize and discard, or decline the treatment."
                .to_owned()
        } else {
            let plural = if count == 1 { "" } else { "s" };
            format!("Choose {count} character{plural} to discard.")
        };
        let partial = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": if subversion { "chooser" } else { "public" },
            "prompt": text,
            "publicPrompt": format!("{} is choosing a casualty treatment payment.", self.name(actor)),
            "options": options,
            "min": count,
            "max": count,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("casualty-selection"));
        resume.insert("sourceId".to_owned(), json!(source_id));
        resume.insert("generation".to_owned(), json!(generation));
        resume.insert("targetId".to_owned(), json!(target_id));
        if let Some(target_generation) = target_generation {
            resume.insert("targetGeneration".to_owned(), json!(target_generation));
        }
        resume.insert("kind".to_owned(), json!(kind));
        resume.insert("count".to_owned(), json!(count));
        resume.insert("entries".to_owned(), Value::Array(entries));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.finishCasualtySelection
    pub(crate) fn finish_casualty_selection(
        &mut self,
        actor: &str,
        ids: &[String],
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        const CHANGED: &str = "That casualty payment changed.";
        let data = &pending.resume;
        let source_id = data
            .get("sourceId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        let entries: Vec<Value> = literal(data.get("entries").cloned().unwrap_or_default())?;
        let expendable = data.get("kind").and_then(Value::as_str) == Some("expendable");
        let declined = expendable && matches!(ids, [only] if only == "decline");
        let Some(source) = self.state.instances.get(&source_id).filter(|source| {
            source.zone == ZoneName::Hand
                && self.zone_seat(source) == actor
                && data.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
        }) else {
            return rejected(CHANGED);
        };
        let listed = |id: &String| entries.iter().find(|e| e["id"] == id.as_str());
        let distinct: HashSet<&String> = ids.iter().collect();
        if !declined
            && (data.get("count").and_then(Value::as_u64) != Some(ids.len() as u64)
                || distinct.len() != ids.len()
                || ids.iter().any(|id| listed(id).is_none()))
        {
            return rejected(CHANGED);
        }
        let chosen: Vec<&Value> = if declined {
            Vec::new()
        } else {
            ids.iter().filter_map(listed).collect()
        };
        let target_id = data.get("targetId").and_then(Value::as_str).map(str::to_owned);
        let mut selection = json!({
            "sourceGeneration": source.entry_generation,
            "targetId": target_id,
            "entries": chosen,
            "declined": declined,
        });
        if let (Some(map), Some(generation)) =
            (selection.as_object_mut(), data.get("targetGeneration"))
        {
            map.insert("targetGeneration".to_owned(), generation.clone());
        }
        let selection = literal(selection)?;
        self.instance_mut(&source_id)?.casualty_selection = Some(Box::new(selection));
        self.finish_play(actor, &source_id, target_id.as_deref())
    }

    // ts: Engine.applyFleetRecovery
    pub(crate) fn apply_fleet_recovery(&mut self, actor: &str, source_id: &str, targets: &[String]) -> EngineResult<()> {
        let target_id = targets.first().cloned().unwrap_or_default();
        let face_down = self.instance(&target_id)?.face_down;
        self.set_direct_neutralization(actor, source_id, &target_id, false)?;
        if face_down {
            let target = self.instance(&target_id)?;
            let (seat, generation) = (target.controller_seat.clone(), target.entry_generation);
            self.record_benefit(json!({"kind": "medicalFaceUp", "seatId": seat, "amount": 1,
                "targetInstanceId": target_id, "targetEntryGeneration": generation}))?;
        }
        let heal = [
            literal(json!({"op": "removeDamage", "kind": "normal", "amount": crate::model::js::MAX_SAFE_INTEGER}))?,
            literal(json!({"op": "removeDamage", "kind": "severe", "amount": crate::model::js::MAX_SAFE_INTEGER}))?,
        ];
        self.apply_ops(actor, source_id, &heal, std::slice::from_ref(&target_id))?;
        let target = self.instance(&target_id)?;
        let military = self.reader().current_ability(target, &*self.def(target)?, AbilityName::Military)?;
        let damage = safe_integer((military - 1.0).max(0.0), "fleet recovery damage")?;
        let turn = self.state.turn;
        let target = self.instance_mut(&target_id)?;
        target.normal_damage = damage;
        if damage != 0 {
            target.last_damage_turn = Some(turn);
            target.last_normal_damage_turn = Some(turn);
        }
        let (seat, generation) = (target.controller_seat.clone(), target.entry_generation);
        self.record_benefit(json!({"kind": "damage", "seatId": seat, "amount": damage,
            "targetInstanceId": target_id, "targetEntryGeneration": generation}))?;
        self.check_neutralization(&target_id)
    }

    // ts: Engine.setDirectNeutralization
    pub(crate) fn set_direct_neutralization(
        &mut self,
        actor: &str,
        source_id: &str,
        target_id: &str,
        neutralized: bool,
    ) -> EngineResult<()> {
        let target = self.instance(target_id)?;
        if !self.effect_source_applies(self.instance(source_id)?, target, Some(actor), &[])? {
            return Ok(());
        }
        let before = target.neutralized;
        if before == neutralized {
            return Ok(());
        }
        if neutralized {
            let op: EffectOp = literal(json!({ "op": "neutralizeTarget" }))?;
            self.apply_ops(actor, source_id, &[op], &[target_id.to_owned()])?;
        } else {
            let target = self.instance_mut(target_id)?;
            target.neutralized = false;
            target.face_down = false;
            if target.medical_treatment.is_some() {
                self.check_neutralization(target_id)?;
            }
        }
        let target = self.instance(target_id)?;
        let mut record = json!({
            "kind": "neutralizationState",
            "seatId": target.controller_seat,
            "amount": 1,
            "targetInstanceId": target_id,
            "targetEntryGeneration": target.entry_generation,
            "neutralizationBefore": before,
            "neutralizationAfter": target.neutralized,
        });
        if let (Some(map), Some(sequence)) =
            (record.as_object_mut(), target.neutralized_at_sequence)
        {
            map.insert("neutralizationSequence".to_owned(), json!(sequence));
        }
        self.record_benefit(record)
    }

    /// The treatment's moves and records run under its effect scope, which passes over a
    /// recipient its source does not reach; that skipping is not translated.
    fn treatment_reaches(&self, actor: &str, source_id: &str, id: &str) -> EngineResult<()> {
        if self.effect_source_applies(
            self.instance(source_id)?,
            self.instance(id)?,
            Some(actor),
            &[],
        )? {
            Ok(())
        } else {
            Err(EngineError::Unsupported("casualtyTreatment: a protected card"))
        }
    }

    // ts: Engine.applyCasualtyTreatment
    pub(crate) fn apply_casualty_treatment(
        &mut self,
        actor: &str,
        source_id: &str,
        op: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let kind: CasualtyTreatmentKind = literal(op.get("kind").cloned().unwrap_or_default())?;
        let selection = self.instance(source_id)?.casualty_selection.clone();
        let selected = || {
            selection
                .as_deref()
                .ok_or(EngineError::Unsupported("casualtyTreatment: no selection"))
        };
        let first = || {
            selected()?
                .entries
                .first()
                .map(|e| e.id.clone())
                .ok_or(EngineError::Unsupported("casualtyTreatment: no payment"))
        };
        let target = targets.first().cloned().unwrap_or_default();
        match kind {
            CasualtyTreatmentKind::Subversion => {
                let copy = first()?;
                self.treatment_reaches(actor, source_id, &copy)?;
                let identity = self.def(self.instance(&copy)?)?.identity_key.clone();
                self.move_zone(&copy, ZoneName::Discard)?;
                let record = json!({
                    "kind": "handDiscard",
                    "seatId": actor,
                    "amount": 1,
                    "targetInstanceId": copy,
                    "targetEntryGeneration": self.instance(&copy)?.entry_generation,
                });
                self.record_benefit(record)?;
                let mut matching = Vec::new();
                for card in self.state.instances.values() {
                    if self.in_play(card)
                        && self.def(card)?.primary_type == CardType::Character
                        && self.def(card)?.identity_key == identity
                        && !self.event_host_protected(
                            actor,
                            Some(&card.id),
                            Some("character"),
                            None,
                        )?
                        && !(card.zone == ZoneName::Support
                            && self.reader().card_irrevocable(card)?)
                        && !self
                            .state
                            .factions
                            .iter()
                            .any(|f| f.ambassador_instance_id.as_deref() == Some(card.id.as_str()))
                    {
                        matching.push((card.id.clone(), card.zone));
                    }
                }
                for (id, _) in &matching {
                    self.treatment_reaches(actor, source_id, id)?;
                }
                self.with_discard_batch(|engine| {
                    for (id, zone) in &matching {
                        if *zone == ZoneName::Support {
                            engine.discard_casualty(actor, id)?;
                        }
                    }
                    Ok(())
                })?;
                for (id, _) in &matching {
                    if self.instance(id)?.zone == ZoneName::InnerCircle {
                        self.demote_reversibly(actor, source_id, id)?;
                    }
                }
            }
            CasualtyTreatmentKind::Suicide => {
                let entries = &selected()?.entries;
                for entry in entries {
                    self.treatment_reaches(actor, source_id, &entry.id)?;
                }
                self.with_discard_batch(|engine| {
                    for entry in entries {
                        engine.discard_casualty(actor, &entry.id)?;
                    }
                    Ok(())
                })?;
                if self.in_play(self.instance(&target)?) {
                    self.treatment_reaches(actor, source_id, &target)?;
                    self.discard_casualty(actor, &target)?;
                }
            }
            CasualtyTreatmentKind::Expendable => {
                if !truthy(selected()?.declined) {
                    let payer = first()?;
                    self.treatment_reaches(actor, source_id, &payer)?;
                    self.treatment_reaches(actor, source_id, &target)?;
                    self.set_direct_neutralization(actor, source_id, &payer, true)?;
                    self.discard_casualty(actor, &payer)?;
                    let removals: [EffectOp; 2] = [
                        literal(json!({
                            "op": "removeDamage", "kind": "normal", "amount": MAX_SAFE_INTEGER,
                        }))?,
                        literal(json!({
                            "op": "removeDamage", "kind": "severe", "amount": MAX_SAFE_INTEGER,
                        }))?,
                    ];
                    self.apply_ops(actor, source_id, &removals, std::slice::from_ref(&target))?;
                    self.set_direct_neutralization(actor, source_id, &target, false)?;
                    let card = self.instance(&target)?;
                    if card.rotated {
                        let mut record = json!({
                            "kind": "casualtyReady",
                            "seatId": card.controller_seat,
                            "amount": 1,
                            "targetInstanceId": target,
                            "targetEntryGeneration": card.entry_generation,
                            "effectTurn": self.state.turn,
                        });
                        if let (Some(map), Some(sequence)) =
                            (record.as_object_mut(), card.rotation_sequence)
                        {
                            map.insert("effectSequence".to_owned(), json!(sequence));
                        }
                        self.instance_mut(&target)?.rotated = false;
                        self.record_benefit(record)?;
                    }
                    self.check_neutralization(&target)?;
                }
            }
            CasualtyTreatmentKind::NotForYou => {
                self.treatment_reaches(actor, source_id, &target)?;
                let marks = self.mark_total(self.instance(&target)?, MarkName::Shadow)?;
                self.set_direct_neutralization(actor, source_id, &target, true)?;
                let damage: EffectOp = literal(json!({
                    "op": "dealSevereDamage",
                    "amount": safe_integer(marks, "casualtyTreatment severe damage")?,
                }))?;
                self.apply_ops(actor, source_id, &[damage], std::slice::from_ref(&target))?;
                let serial = self.state.next_serial;
                self.state.next_serial += 1;
                let id = format!("neutralization-blank-{serial}");
                let card = self.instance(&target)?;
                let (seat, generation) = (card.controller_seat.clone(), card.entry_generation);
                let mut blank = json!({ "id": id, "generation": generation });
                if let (Some(map), Some(sequence)) =
                    (blank.as_object_mut(), card.neutralized_at_sequence)
                {
                    map.insert("sequence".to_owned(), json!(sequence));
                }
                let blank = literal(blank)?;
                self.instance_mut(&target)?
                    .neutralization_blanking
                    .get_or_insert_default()
                    .push(blank);
                self.record_benefit(json!({
                    "kind": "neutralizationBlanking",
                    "seatId": seat,
                    "amount": 1,
                    "targetInstanceId": target,
                    "targetEntryGeneration": generation,
                    "ruleEffectId": id,
                }))?;
            }
        }
        self.instance_mut(source_id)?.casualty_selection = None;
        Ok(())
    }

    // ts: Engine.applyApplicableOps, demoteReversibly
    pub(super) fn demote_reversibly(&mut self, actor: &str, source_id: &str, id: &str) -> EngineResult<()> {
        let before = self.instance(id)?.zone;
        let demote: EffectOp = literal(json!({ "op": "demoteTargetToSupport" }))?;
        self.apply_ops(actor, source_id, &[demote], &[id.to_owned()])?;
        let card = self.instance(id)?;
        let record = json!({
            "kind": "rowTransition",
            "seatId": card.controller_seat,
            "amount": 1,
            "targetInstanceId": id,
            "targetEntryGeneration": card.entry_generation,
            "rowReceipt": {
                "before": before,
                "after": card.zone,
                "revision": card.row_revision.unwrap_or(0),
                "controller": card.controller_seat,
            },
        });
        self.record_benefit(record)
    }
}

fn entries_of(cards: &[&CardInstance]) -> Map<String, Value> {
    cards
        .iter()
        .map(|card| (card.id.clone(), json!(card.entry_generation)))
        .collect()
}
