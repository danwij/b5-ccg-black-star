//! The probes of the smaller Action Round answers (gameplay spine, milestone 26): each prepares
//! a readied board that offers the answer, resolves it and answers its prompts. The harness
//! prepares the TypeScript state the same way.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::faction,
};
use crate::model::ZoneName;
use serde_json::{Value, json};

/// What one probe call prepares and answers.
#[derive(Debug, Clone)]
pub(crate) struct ActionAnswerProbe {
    pub(crate) actor: String,
    pub(crate) kind: String,
    pub(crate) subject: String,
    pub(crate) other: Option<String>,
    pub(crate) definition: Option<String>,
    pub(crate) other_definition: Option<String>,
    pub(crate) pick: usize,
}

impl Engine {
    pub(crate) fn probe_action_answer(
        &mut self,
        probe: &ActionAnswerProbe,
    ) -> EngineResult<Vec<String>> {
        self.state.pending = None;
        self.probe_ready_board();
        if let Some(definition) = &probe.definition {
            self.instance_mut(&probe.subject)?.definition_id = definition.clone();
        }
        if let (Some(other), Some(definition)) = (&probe.other, &probe.other_definition) {
            self.instance_mut(other)?.definition_id = definition.clone();
        }
        let option = self.probe_action_option(probe)?;
        self.resolve_action_native(&probe.actor, &option)?;
        let mut answered = Vec::new();
        for _ in 0..3 {
            let Some(pending) = self.state.pending.as_ref() else {
                break;
            };
            let Some(flow) = pending
                .flow()
                .filter(|flow| matches!(*flow, "sponsor-pick" | "attach-contingency"))
            else {
                break;
            };
            let flow = flow.to_owned();
            let listed = pending.options.len();
            if listed == 0 {
                break;
            }
            let chosen = pending
                .options
                .get(probe.pick % listed)
                .ok_or(EngineError::Invariant("a probed answer: an option"))?;
            let chooser = pending.chooser_seat.clone();
            let mut args = crate::model::JsRecord::new();
            args.insert(
                "decisionId".to_owned(),
                Value::from(pending.decision_id.as_str()),
            )?;
            args.insert("optionIds".to_owned(), json!([chosen.id]))?;
            if let Some(error) = self.submit_choice(&chooser, &args)? {
                answered.push(error.message);
                break;
            }
            answered.push(flow);
        }
        if let Some(flow) = self.state.pending.as_ref().and_then(|p| p.flow()) {
            answered.push(format!("open:{flow}"));
        }
        Ok(answered)
    }

    /// The board each kind of answer needs, and the option it chooses.
    fn probe_action_option(&mut self, probe: &ActionAnswerProbe) -> EngineResult<String> {
        let subject = probe.subject.clone();
        let other = || {
            probe
                .other
                .clone()
                .ok_or(EngineError::Invariant("a probed answer: the other card"))
        };
        Ok(match probe.kind.as_str() {
            "assist" => {
                let mode = ["abilities", "discount", "neither"]
                    .get(probe.pick)
                    .copied()
                    .unwrap_or("abilities");
                match &probe.other {
                    Some(target) => {
                        let generation = self.instance_mut(target)?.entry_generation;
                        format!("assist:{subject}:{mode}:{target}:{generation}")
                    }
                    None => format!("assist:{subject}:{mode}"),
                }
            }
            "heal" => {
                let card = self.instance_mut(&subject)?;
                match probe.pick {
                    0 => card.normal_damage = 2,
                    1 => {
                        card.neutralized = true;
                        card.severe_damage = 1;
                    }
                    _ => {
                        card.neutralized = true;
                        card.severe_damage = 0;
                    }
                }
                format!("heal:{subject}")
            }
            "promote" => format!("promote:{subject}"),
            "place" => format!("place:{subject}"),
            "replace-free" => {
                let name = self.def(self.instance(&subject)?)?.name.clone();
                let target = other()?;
                let card = self.instance_mut(&target)?;
                card.free_replace_with_name = Some(name);
                card.marks.destiny = Some(2);
                format!("replace-free:{target}:{subject}")
            }
            "replace" => {
                let target = other()?;
                let card = self.instance_mut(&target)?;
                card.marks.destiny = Some(2);
                card.normal_damage = 1;
                format!("replace:{target}:{subject}")
            }
            "replace-homeworld" => {
                let owner = self.instance(&subject)?.owner_seat.clone();
                let race = faction(&self.state, &owner)?.race.clone();
                self.instance_mut(&subject)?.zone = ZoneName::Hand;
                let target = other()?;
                let card = self.instance_mut(&target)?;
                card.zone = ZoneName::Support;
                card.controller_seat = owner;
                card.racial_homeworld_race = Some(race);
                format!("replace-homeworld:{target}:{subject}")
            }
            "action-duty" => {
                let actor = probe.actor.clone();
                let card = self.instance_mut(&subject)?;
                card.zone = ZoneName::Support;
                card.enhanced_faction_seat = Some(actor);
                card.face_down = false;
                format!("action-duty:{subject}:{}", card.entry_generation)
            }
            "reveal-agenda" => {
                let card = self.instance_mut(&subject)?;
                card.zone = ZoneName::Agenda;
                card.face_down = true;
                format!("reveal-agenda:{subject}")
            }
            "reveal-action" => {
                let host = other()?;
                let host_generation = self.instance(&host)?.entry_generation;
                let actor = probe.actor.clone();
                let card = self.instance_mut(&subject)?;
                card.zone = ZoneName::Support;
                card.controller_seat = actor;
                card.face_down = true;
                card.attached_to = Some(host);
                card.contingency_host_generation = None;
                format!(
                    "reveal-action:{subject}:{}:{host_generation}",
                    card.entry_generation
                )
            }
            _ => return Err(EngineError::Invariant("a probed answer: its kind")),
        })
    }
}
