//! Casualty aftermaths (gameplay spine, milestone 30): the settlement prompts of
//! `finishAftermathPlay`, their answers, the settlement op and the casualty legality helpers.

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
    /// How many cards could pay for the treatment.
    pub(crate) fn casualty_payers(
        &self,
        actor: &str,
        kind: CasualtyTreatmentKind,
    ) -> EngineResult<usize> {
        let seat = faction(&self.state, actor)?;
        let mut count = 0;
        if kind == CasualtyTreatmentKind::Subversion {
            for card in self.hand(actor)? {
                let definition = self.def(card)?;
                if definition.primary_type == CardType::Character
                    && serde_json::to_value(definition.identity_class)
                        .is_ok_and(|class| class != "multiple")
                    && self.loyal_to(card, Some(&seat.race))?
                {
                    count += 1;
                }
            }
            return Ok(count);
        }
        for card in self.intervention_discard_characters(actor)? {
            if card.zone == ZoneName::Support
                && (kind != CasualtyTreatmentKind::Expendable
                    || self.loyal_to(card, Some(&seat.race))?)
            {
                count += 1;
            }
        }
        Ok(count)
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
                    && self.casualty_payers(actor, kind)? as f64 >= (cost as f64 / 2.0).ceil()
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
}

fn entries_of(cards: &[&CardInstance]) -> Map<String, Value> {
    cards
        .iter()
        .map(|card| (card.id.clone(), json!(card.entry_generation)))
        .collect()
}
