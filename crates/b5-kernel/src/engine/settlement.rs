//! An aftermath settlement (`prepareSettlement`, `finishSettlementChoice`): the payer rotation,
//! the selected pair and the chosen member that an aftermath's `settlement` asks for.

use super::{
    Engine,
    casualty_aftermath::CasualtyChoice,
    error::{EngineError, EngineResult},
    helpers::literal,
};
use crate::model::{AbilityName, CardInstance, EffectOp, IdGeneration, MarkName, PendingChoice, ZoneName};
use crate::model::js::JsNumber;
use serde_json::{Map, Value, json};
use std::collections::HashSet;

/// `ABILITIES` of stats.ts.
const ABILITIES: [AbilityName; 5] = [
    AbilityName::Diplomacy,
    AbilityName::Intrigue,
    AbilityName::Psi,
    AbilityName::Military,
    AbilityName::Leadership,
];

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

/// What `prepareSettlement` returns: the ops it adds, the targets they apply to and the payer.
pub(crate) struct Settlement {
    pub ops: Vec<Value>,
    pub targets: Vec<String>,
    pub payer: Option<String>,
}

impl Engine {
    /// The `prompt` closure of `prepareSettlement`.
    #[expect(clippy::too_many_arguments, reason = "mirrors the TypeScript closure and its captures")]
    fn prompt_settlement(
        &mut self,
        (actor, source_id, conflict_id, targets): (&str, &str, &str, &[String]),
        kind: &str,
        stage: &str,
        cards: &[(String, i64)],
        (min, max): (usize, usize),
        chooser: &str,
        selection: &CasualtyChoice,
    ) -> EngineResult<()> {
        let text = match stage {
            "payer" => "Choose a card to rotate as payment.",
            "entries" => "Choose aftermath targets.",
            _ if kind == "rivalry" => "Choose which character to demote.",
            _ => "Choose which character suffers the reduction.",
        };
        let mut options = Vec::new();
        for (id, _) in cards {
            options.push(json!({"id": id, "label": self.def(self.instance(id)?)?.name}));
        }
        let partial = json!({
            "chooserSeat": chooser,
            "kind": "list",
            "optional": min == 0,
            "visibility": "public",
            "prompt": text,
            "publicPrompt": format!("{} is choosing an aftermath settlement.", self.name(chooser)),
            "options": options,
            "min": min,
            "max": max,
        });
        let mut generations = Map::new();
        for (id, generation) in cards {
            generations.insert(id.clone(), json!(generation));
        }
        for id in targets {
            if let Some(card) = self.state.instances.get(id) {
                generations.insert(id.clone(), json!(card.entry_generation));
            }
        }
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("aftermath-settlement"));
        resume.insert("actor".to_owned(), json!(actor));
        resume.insert("sourceId".to_owned(), json!(source_id));
        resume.insert("generation".to_owned(), json!(self.instance(source_id)?.entry_generation));
        resume.insert("conflictId".to_owned(), json!(conflict_id));
        resume.insert("targets".to_owned(), json!(targets));
        resume.insert("stage".to_owned(), json!(stage));
        resume.insert("selection".to_owned(), json!(selection));
        resume.insert("generations".to_owned(), Value::Object(generations));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.prepareSettlement
    /// `None` when a prompt is open.
    pub(crate) fn prepare_settlement(
        &mut self,
        actor: &str,
        source_id: &str,
        conflict_id: &str,
        targets: &[String],
        kind: &str,
        selection: &mut CasualtyChoice,
    ) -> EngineResult<Option<Settlement>> {
        let context = (actor, source_id, conflict_id, targets);
        let conflict = self.conflict(conflict_id)?.clone();
        let entry = |card: &&CardInstance| (card.id.clone(), card.entry_generation);
        let payers: Vec<(String, i64)> = self.settlement_payers(actor, kind)?.iter().map(entry).collect();
        let entries: Vec<(String, i64)> =
            self.settlement_entries(actor, kind, &conflict, targets)?.iter().map(entry).collect();
        let mut payer = None;
        if matches!(kind, "front-page" | "techno-virus" | "incantation") {
            let Some(chosen) = &selection.payer else {
                self.prompt_settlement(context, kind, "payer", &payers, (1, 1), actor, selection)?;
                return Ok(None);
            };
            if !payers.iter().any(|(id, generation)| *id == chosen.id && *generation == chosen.generation) {
                return rejected("That rotation payment changed.");
            }
            payer = Some(chosen.id.clone());
        }
        if kind == "incantation" {
            return Ok(Some(Settlement { ops: Vec::new(), targets: targets.to_vec(), payer }));
        }
        if matches!(kind, "rivalry" | "damned" | "techno-virus") {
            let techno = kind == "techno-virus";
            if selection.entries.is_none() {
                if techno && entries.is_empty() {
                    selection.entries = Some(Vec::new());
                } else {
                    let (min, max) = if techno {
                        let mut seats = HashSet::new();
                        for (id, _) in &entries {
                            seats.insert(self.instance(id)?.controller_seat.clone());
                        }
                        (0, seats.len())
                    } else {
                        (2, 2)
                    };
                    self.prompt_settlement(context, kind, "entries", &entries, (min, max), actor, selection)?;
                    return Ok(None);
                }
            }
            let chosen: Vec<IdGeneration> = selection.entries.clone().unwrap_or_default();
            let selected: Vec<Option<&(String, i64)>> = chosen
                .iter()
                .map(|e| entries.iter().find(|(id, generation)| *id == e.id && *generation == e.generation))
                .collect();
            let distinct: HashSet<&str> = chosen.iter().map(|e| e.id.as_str()).collect();
            if selected.iter().any(Option::is_none)
                || distinct.len() != selected.len()
                || (!techno && selected.len() != 2)
            {
                return rejected("That selected pair changed.");
            }
            let cards: Vec<String> = selected.into_iter().flatten().map(|(id, _)| id.clone()).collect();
            if techno {
                let mut seats = HashSet::new();
                for id in &cards {
                    seats.insert(self.instance(id)?.controller_seat.clone());
                }
                if seats.len() != cards.len() {
                    return rejected("Choose at most one participant per faction.");
                }
                return Ok(Some(Settlement {
                    ops: vec![json!({"op": "neutralizeReversibly"})],
                    targets: cards,
                    payer,
                }));
            }
            if kind == "rivalry" {
                let mut participant = false;
                for id in &cards {
                    participant |= self.settlement_participant(self.instance(id)?, &conflict);
                }
                if !participant {
                    return rejected("One selected character must be a participant.");
                }
            }
            let recipients: Vec<(String, i64)> = cards
                .iter()
                .filter(|id| !self.is_ambassador(id))
                .map(|id| Ok((id.clone(), self.instance(id)?.entry_generation)))
                .collect::<EngineResult<_>>()?;
            let Some(wanted) = selection.chosen.clone() else {
                let chooser = if kind == "rivalry" {
                    let first = cards.first().ok_or(EngineError::Invariant("prepareSettlement: the pair"))?;
                    self.instance(first)?.controller_seat.clone()
                } else {
                    actor.to_owned()
                };
                self.prompt_settlement(context, kind, "recipient", &recipients, (1, 1), &chooser, selection)?;
                return Ok(None);
            };
            if !recipients.iter().any(|(id, _)| *id == wanted) {
                return rejected("Choose a legal member of that pair.");
            }
            if kind == "rivalry" {
                return Ok(Some(Settlement {
                    ops: vec![json!({"op": "demoteReversibly"})],
                    targets: vec![wanted],
                    payer: None,
                }));
            }
            let mut marks = 0.0;
            for id in &cards {
                marks += self.mark_total(self.instance(id)?, MarkName::Doom)?;
            }
            let ops = ABILITIES
                .iter()
                .map(|ability| {
                    json!({"op": "continuousAbility", "ability": ability, "amount": JsNumber(-marks),
                        "until": "permanent", "requiresExistingPsi": *ability == AbilityName::Psi})
                })
                .collect();
            return Ok(Some(Settlement { ops, targets: vec![wanted], payer: None }));
        }
        if kind == "front-page" {
            let rival = if conflict.multi_side {
                conflict
                    .sides
                    .iter()
                    .filter(|(seat, _)| *seat != &conflict.initiator_seat)
                    .map(|(_, amount)| *amount)
                    .fold(0, i64::max)
            } else {
                conflict.opposition
            };
            let margin = rival - conflict.support;
            return Ok(Some(Settlement {
                ops: vec![json!({"op": "adjustUnrest", "amount": if margin >= 10 { 2 } else { 1 },
                    "who": "target", "record": true})],
                targets: targets.to_vec(),
                payer,
            }));
        }
        // rumors: the target's single highest ability drops by one.
        let id = targets.first().ok_or(EngineError::Invariant("prepareSettlement: the target"))?;
        let target = self.instance(id)?;
        let definition = self.def(target)?;
        let mut values = Vec::new();
        for ability in ABILITIES {
            values.push((ability, self.reader().current_ability(target, &definition, ability)?));
        }
        let highest = values.iter().map(|(_, value)| *value).fold(f64::NEG_INFINITY, f64::max);
        let leaders: Vec<AbilityName> =
            values.iter().filter(|(_, value)| *value == highest).map(|(ability, _)| *ability).collect();
        let mut ops = Vec::new();
        if let [ability] = leaders.as_slice() {
            ops.push(json!({"op": "continuousAbility", "ability": ability, "amount": -1, "until": "permanent",
                "requiresExistingPsi": *ability == AbilityName::Psi}));
        }
        ops.push(json!({"op": "adjustUnrest", "amount": 1, "who": "target", "record": true}));
        ops.push(json!({"op": "purgeMark", "mark": "doom", "amount": 1}));
        Ok(Some(Settlement { ops, targets: targets.to_vec(), payer: None }))
    }

    // ts: Engine.finishSettlementChoice
    pub(crate) fn finish_settlement_choice(
        &mut self,
        pending: &PendingChoice,
        ids: &[String],
    ) -> EngineResult<()> {
        const CHANGED: &str = "That aftermath selection changed.";
        let data = &pending.resume;
        let word = |key: &str| data.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let (actor, source_id, conflict_id, stage) =
            (word("actor"), word("sourceId"), word("conflictId"), word("stage"));
        let targets: Vec<String> = literal(data.get("targets").cloned().unwrap_or_default())?;
        let generation = |id: &str| data.get("generations").and_then(|map| map.get(id)).and_then(Value::as_i64);
        let current = self.state.instances.get(&source_id).is_some_and(|source| {
            source.zone == ZoneName::Hand
                && self.zone_seat(source) == actor
                && data.get("generation").and_then(Value::as_i64) == Some(source.entry_generation)
        }) && self.state.conflicts.iter().any(|c| c.id == conflict_id)
            && targets.iter().all(|id| {
                id.starts_with("seat:")
                    || self.state.instances.get(id).map(|c| c.entry_generation) == generation(id)
            })
            && ids
                .iter()
                .all(|id| self.state.instances.get(id).map(|c| c.entry_generation) == generation(id));
        if !current {
            return rejected(CHANGED);
        }
        let mut choice: CasualtyChoice = literal(data.get("selection").cloned().unwrap_or_default())?;
        let entry = |id: &String| -> EngineResult<IdGeneration> {
            let generation = generation(id).ok_or(EngineError::Invariant("finishSettlementChoice: a generation"))?;
            Ok(IdGeneration { id: id.clone(), generation })
        };
        match stage.as_str() {
            "payer" => {
                let id = ids.first().ok_or(EngineError::Rejected(CHANGED.to_owned()))?;
                choice.payer = Some(entry(id)?);
            }
            "entries" => choice.entries = Some(ids.iter().map(entry).collect::<EngineResult<_>>()?),
            _ => choice.chosen = ids.first().cloned(),
        }
        self.finish_aftermath_play(&actor, &source_id, &conflict_id, &targets, choice)
    }

    /// The ops of a settlement as effect ops.
    pub(crate) fn settlement_ops(settlement: &Settlement) -> EngineResult<Vec<EffectOp>> {
        settlement.ops.iter().map(|op| literal(op.clone())).collect()
    }
}
