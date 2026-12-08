//! Agenda-round bookkeeping the engine runs after each command: Forging thresholds and the
//! influence allowances of an agenda-victory home conquest.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{card_in_play, controlled, literal, safe_integer},
};
use crate::model::{
    AgendaBehaviorAgendaRoundPolicy, CardInstanceAgendaRoundData, CardInstanceAgendaRoundDataSeizingClaims,
    FactionStateScheduledInfluence, MatchState, MarkName, PhaseName, js,
};
use serde_json::json;

/// The races a Forging agenda can name, in the order it offers them.
const FORGING_RACES: [&str; 7] = [
    "Centauri",
    "Human",
    "Minbari",
    "Narn",
    "Non-Aligned",
    "Shadow",
    "Vorlon",
];

/// `source.agendaRoundData ??= { generation: source.entryGeneration }`
fn round_data(
    data: &mut Option<Box<CardInstanceAgendaRoundData>>,
    generation: i64,
) -> &mut CardInstanceAgendaRoundData {
    data.get_or_insert_with(|| {
        Box::new(CardInstanceAgendaRoundData {
            generation,
            species: None,
            races: None,
            threshold: None,
            seed_occurrences: None,
            seizing_claims: None,
        })
    })
}

impl Engine {
    pub(crate) fn record_seizing_neutralization(
        &mut self, victim: &str, generation: i64, attacker: &str, attacker_generation: i64, actor: &str,
    ) -> EngineResult<()> {
        let sources: Vec<_> = self.agenda_round_sources(AgendaBehaviorAgendaRoundPolicy::Seizing, Some(actor))?
            .into_iter().map(|agenda| agenda.id.clone()).collect();
        let claim = CardInstanceAgendaRoundDataSeizingClaims {
            victim: victim.to_owned(), generation, attacker: attacker.to_owned(),
            attacker_generation, turn: self.state.turn,
        };
        for id in sources {
            let agenda = self.instance_mut(&id)?;
            let data = round_data(&mut agenda.agenda_round_data, agenda.entry_generation);
            data.seizing_claims.get_or_insert_default().push(claim.clone());
        }
        Ok(())
    }

    pub(crate) fn settle_seizing_discard(&mut self, id: &str) -> EngineResult<()> {
        let generation = self.instance(id)?.entry_generation;
        let turn = self.state.turn;
        let agendas: Vec<_> = self.agenda_round_sources(AgendaBehaviorAgendaRoundPolicy::Seizing, None)?
            .into_iter().map(|agenda| (agenda.id.clone(), agenda.controller_seat.clone())).collect();
        for (agenda_id, actor) in agendas {
            let agenda = self.instance_mut(&agenda_id)?;
            let Some(data) = agenda.agenda_round_data.as_mut().filter(|data| data.generation == agenda.entry_generation)
            else { continue; };
            let Some(claims) = data.seizing_claims.as_mut() else { continue; };
            let mut matching = Vec::new();
            claims.retain(|claim| {
                if claim.turn == turn && claim.victim == id && claim.generation == generation {
                    matching.push(claim.clone());
                    false
                } else {
                    true
                }
            });
            for claim in matching {
                let start = self.state.operations.len();
                if self.state.instances.get(&claim.attacker).is_some_and(|attacker| {
                    attacker.entry_generation == claim.attacker_generation
                        && attacker.controller_seat == actor && self.in_play(attacker)
                }) {
                    let mark = literal(json!({"op":"addMark","mark":MarkName::Doom,"amount":1}))?;
                    self.apply_ops(&actor, &agenda_id, &[mark], &[claim.attacker])?;
                }
                let power = literal(json!({"op":"powerBonus","amount":1}))?;
                self.apply_ops(&actor, &agenda_id, &[power], &[])?;
                for operation in self.state.operations.iter_mut().skip(start) {
                    operation.source_instance_id.get_or_insert_with(|| agenda_id.clone());
                    operation.reversible = false;
                    operation.conflict_id = None;
                    operation.aftermath_play_id = None;
                }
            }
        }
        Ok(())
    }

    // ts: Engine.agendaRoundSeedsOccurrence
    /// Another seat's Seeds of Destruction gains once per action of the acting faction when its
    /// unrest or Doom rises.
    pub(crate) fn agenda_round_seeds_occurrence(&mut self, target: &str) -> EngineResult<()> {
        let immediate = self.state.immediate_declaration.as_ref();
        let acting = immediate
            .map(|declaration| declaration.actor.as_str())
            .or(self.state.action_opportunity_seat.as_deref());
        if !(self.state.phase == PhaseName::Action || immediate.is_some())
            || acting != Some(target)
        {
            return Ok(());
        }
        let key = format!(
            "{}:{target}:{}",
            self.state.turn,
            self.state.action_ordinal.get(target).copied().unwrap_or(0)
        );
        let sources: Vec<(String, String)> = self
            .agenda_round_sources(AgendaBehaviorAgendaRoundPolicy::Seeds, None)?
            .into_iter()
            .filter(|source| source.controller_seat != target)
            .map(|source| (source.id.clone(), source.controller_seat.clone()))
            .collect();
        for (id, controller) in sources {
            let card = self.instance_mut(&id)?;
            let generation = card.entry_generation;
            let data = round_data(&mut card.agenda_round_data, generation);
            let seen = data.seed_occurrences.get_or_insert_default();
            if seen.contains(&key) {
                continue;
            }
            seen.push(key.clone());
            // ts: Engine.agendaRoundSecondary
            let start = self.state.operations.len();
            self.gain_from_source(&id, &controller, 1.0)?;
            for operation in self.state.operations.iter_mut().skip(start) {
                operation.source_instance_id.get_or_insert_with(|| id.clone());
                operation.reversible = false;
                operation.conflict_id = None;
                operation.aftermath_play_id = None;
            }
        }
        Ok(())
    }

    /// `Math.floor(this.effectiveBabylonInfluence() / 5)`, the Forging threshold the station allows.
    fn forging_cap(&self) -> EngineResult<i64> {
        let influence = self.effective_babylon_influence()?;
        safe_integer(js::floor(influence.0 / 5.0), "agendaRoundData.threshold")
    }

    /// The instance a mutator looked up by ID; it was collected from the same state.
    pub(crate) fn instance_mut(&mut self, id: &str) -> EngineResult<&mut crate::model::CardInstance> {
        self.state
            .instances
            .get_mut(id)
            .ok_or_else(|| EngineError::Rejected(format!("Missing instance {id}.")))
    }

    // ts: Engine.agendaRoundObserve
    /// Raise every face-up Forging agenda's threshold to what Babylon 5's influence allows. A
    /// blanked or neutralized one only records the threshold; an active one names a race per step.
    pub(crate) fn agenda_round_observe(&mut self) -> EngineResult<()> {
        let mut sources = Vec::new();
        for card in self.state.instances.values() {
            if self.in_play(card)
                && !card.face_down
                && self.behavior(card)?.is_some_and(|behavior| {
                    behavior
                        .agenda
                        .as_ref()
                        .and_then(|agenda| agenda.agenda_round_policy)
                        == Some(AgendaBehaviorAgendaRoundPolicy::Forging)
                })
            {
                sources.push(card.id.clone());
            }
        }
        for id in sources {
            let source = self
                .state
                .instances
                .get(&id)
                .ok_or_else(|| EngineError::Rejected(format!("Missing instance {id}.")))?;
            let generation = source.entry_generation;
            if self.host_text_blanked(source)? || source.neutralized {
                let cap = self.forging_cap()?;
                let data = round_data(&mut self.instance_mut(&id)?.agenda_round_data, generation);
                data.threshold = Some(data.threshold.unwrap_or(0).max(cap));
            } else {
                self.agenda_round_forging_threshold(&id)?;
            }
        }
        Ok(())
    }

    // ts: Engine.agendaRoundForgingThreshold
    /// Step the threshold up to the cap. Each step with a race left to name asks the controller.
    pub(crate) fn agenda_round_forging_threshold(&mut self, id: &str) -> EngineResult<()> {
        let current = self.forging_cap()?;
        let source = self.instance_mut(id)?;
        let generation = source.entry_generation;
        let controller = source.controller_seat.clone();
        loop {
            let data = round_data(&mut self.instance_mut(id)?.agenda_round_data, generation);
            let races = data.races.get_or_insert_default();
            let next = data.threshold.unwrap_or(0) + 1;
            if next > current {
                return Ok(());
            }
            let options: Vec<_> = FORGING_RACES.iter().filter(|race| !races.iter().any(|named| named == *race))
                .map(|race| json!({"id": race, "label": race})).collect();
            let mut named = None;
            if !options.is_empty() {
                let parts = vec![json!(generation), json!(next)];
                named = self.continuity_rule_decision(&controller, id, "forging-race", parts, options, false)?;
                if !js::truthy_str(named.as_deref()) {
                    return Ok(());
                }
            }
            let data = round_data(&mut self.instance_mut(id)?.agenda_round_data, generation);
            data.races.get_or_insert_default().extend(named);
            data.threshold = Some(next);
        }
    }

    // ts: Engine.agendaVictoryHomeAllowances
    /// A conquered agenda-victory home grants its controller temporary influence each turn
    /// (printed Military above 10). The grant is suspended while the home is lost and resumes
    /// when it is held again.
    pub(crate) fn agenda_victory_home_allowances(&mut self) -> EngineResult<()> {
        let MatchState {
            factions,
            instances,
            next_serial,
            turn,
            ..
        } = &mut *self.state;
        let turn = *turn;
        for seat in factions.iter_mut() {
            for grant in seat.scheduled_influence.iter_mut().flatten() {
                let Some(reference) = grant.home_conquest.as_ref() else {
                    continue;
                };
                if grant.turn != turn {
                    continue;
                }
                let active = instances
                    .get(&reference.location_id)
                    .is_some_and(|location| {
                        card_in_play(location)
                            && reference.generation == location.entry_generation
                            && location.controller_seat == seat.seat_id
                            && location.agenda_victory_home.iter().flatten().any(|home| {
                                home.actor == seat.seat_id
                                    && home.generation == location.entry_generation
                            })
                    });
                let suspended = grant.suspended == Some(true);
                if !active && !suspended {
                    seat.temporary_influence =
                        (seat.temporary_influence - grant.remaining.unwrap_or(0)).max(0);
                    grant.suspended = Some(true);
                } else if active && suspended {
                    seat.temporary_influence += grant.remaining.unwrap_or(0);
                    grant.suspended = Some(false);
                }
            }
            let locations: Vec<&str> = controlled(instances, &seat.seat_id)
                .filter(|card| card_in_play(card))
                .map(|card| card.id.as_str())
                .collect();
            for id in locations {
                let Some(location) = instances.get(id) else {
                    continue;
                };
                let Some(home) = location.agenda_victory_home.iter().flatten().find(|home| {
                    home.actor == seat.seat_id && home.generation == location.entry_generation
                }) else {
                    continue;
                };
                let granted = seat.scheduled_influence.iter().flatten().any(|grant| {
                    grant.turn == turn
                        && grant.home_conquest.as_ref().is_some_and(|conquest| {
                            conquest.location_id == location.id
                                && conquest.generation == location.entry_generation
                        })
                });
                if granted {
                    continue;
                }
                let amount = safe_integer(
                    js::max(0.0, home.printed_military.0 - 10.0),
                    "scheduledInfluence.amount",
                )?;
                let serial = *next_serial;
                *next_serial += 1;
                let grant: FactionStateScheduledInfluence = literal(json!({
                    "id": format!("home-quota-{serial}"),
                    "turn": turn,
                    "amount": amount,
                    "remaining": amount,
                    "allowanceSpent": 0,
                    "activated": true,
                    "extensionChecked": true,
                    "countsForInitiative": false,
                    "homeConquest": { "locationId": location.id, "generation": location.entry_generation },
                }))?;
                seat.scheduled_influence
                    .get_or_insert_with(Vec::new)
                    .push(grant);
                seat.temporary_influence += amount;
            }
        }
        Ok(())
    }
}
