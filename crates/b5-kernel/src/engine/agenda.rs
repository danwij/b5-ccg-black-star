//! Agenda reads: a seat's active agenda and the agenda-round policy sources.

use super::content::BehaviorCow;
use super::{
    Engine,
    error::EngineResult,
    helpers::{active_factions, controlled, faction},
};
use crate::model::{
    AgendaBehavior, AgendaBehaviorAgendaRoundPolicy, AgendaBehaviorFactionService,
    CardInstance, CardType, FactionState, JsNumber, ZoneName, js,
};
use serde::Serialize;
use std::borrow::Cow;

/// The races whose loyal characters a Chosen agenda round keeps out of control.
const CHOSEN_RACES: [&str; 4] = ["Centauri", "Human", "Minbari", "Narn"];

/// One Omen-style direct rating source: its card, the seat it rates and the raw rating.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct OmenDirectValue<'a> {
    #[serde(serialize_with = "card_id")]
    pub source: &'a CardInstance,
    #[serde(serialize_with = "seat_id")]
    pub seat: &'a FactionState,
    pub raw: JsNumber,
}

fn card_id<S: serde::Serializer>(card: &&CardInstance, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.serialize_str(&card.id)
}

fn seat_id<S: serde::Serializer>(seat: &&FactionState, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.serialize_str(&seat.seat_id)
}

/// `behavior?.agenda`, borrowing from a shared behavior and moving out of a computed one.
fn agenda_of(behavior: BehaviorCow) -> Option<Cow<'static, AgendaBehavior>> {
    match behavior {
        Cow::Borrowed(behavior) => behavior.agenda.as_deref().map(Cow::Borrowed),
        Cow::Owned(behavior) => behavior.agenda.map(|agenda| Cow::Owned(*agenda)),
    }
}

impl Engine {
    // ts: Engine.activeAgenda
    /// The agenda behavior of the seat's first agenda card, while it is face up, unneutralized and
    /// its text is not blanked.
    pub(crate) fn active_agenda(
        &self,
        seat: &FactionState,
    ) -> EngineResult<Option<Cow<'static, AgendaBehavior>>> {
        let Some(card) = controlled(&self.state.instances, &seat.seat_id)
            .find(|card| card.zone == ZoneName::Agenda)
        else {
            return Ok(None);
        };
        if card.face_down || card.neutralized || self.host_text_blanked(card)? {
            return Ok(None);
        }
        Ok(self.behavior(card)?.and_then(agenda_of))
    }

    // ts: Engine.agendaRoundSources
    /// Face-up, unneutralized agendas with this agenda-round policy, optionally of one controller,
    /// in instance order.
    pub(crate) fn agenda_round_sources(
        &self,
        kind: AgendaBehaviorAgendaRoundPolicy,
        actor: Option<&str>,
    ) -> EngineResult<Vec<&CardInstance>> {
        let mut sources = Vec::new();
        for card in self.state.instances.values() {
            if card.zone != ZoneName::Agenda
                || card.face_down
                || card.neutralized
                || actor.is_some_and(|actor| card.controller_seat != actor)
                || self.host_text_blanked(card)?
            {
                continue;
            }
            let policy = self.behavior(card)?.and_then(|behavior| {
                behavior
                    .agenda
                    .as_ref()
                    .and_then(|agenda| agenda.agenda_round_policy)
            });
            if policy == Some(kind) {
                sources.push(card);
            }
        }
        Ok(sources)
    }

    // ts: Engine.agendaRoundControlAllowed
    /// Under the actor's own Chosen agenda round, a card loyal to one of the four major races
    /// cannot be taken into control.
    pub(crate) fn agenda_round_control_allowed(
        &self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<bool> {
        if self
            .agenda_round_sources(AgendaBehaviorAgendaRoundPolicy::Chosen, Some(actor))?
            .is_empty()
        {
            return Ok(true);
        }
        for race in CHOSEN_RACES {
            if self.loyal_to(card, Some(race))? {
                return Ok(false);
            }
        }
        Ok(true)
    }

    // ts: Engine.omenDirectValues
    /// Face-up agendas in play that rate their controller directly: per own-race location they
    /// control, and (Eye) per active rival with unrest 4 or more. Optionally one controller's only.
    pub(crate) fn omen_direct_values(
        &self,
        controller: Option<&str>,
    ) -> EngineResult<Vec<OmenDirectValue<'_>>> {
        let mut values = Vec::new();
        for source in self.state.instances.values() {
            if controller.is_some_and(|controller| source.controller_seat != controller)
                || !self.in_play(source)
                || source.face_down
            {
                continue;
            }
            let Some(spec) = self.behavior(source)?.and_then(agenda_of) else {
                continue;
            };
            let per_location = spec.direct_rating_per_own_race_location;
            let eye = spec.faction_service == Some(AgendaBehaviorFactionService::Eye);
            if (!per_location.is_some_and(|amount| js::truthy_number(amount.0)) && !eye)
                || self.host_text_blanked(source)?
            {
                continue;
            }
            let seat = faction(&self.state, &source.controller_seat)?;
            let per_location = per_location.map_or(0.0, |amount| amount.0);
            let locations = if per_location == 0.0 {
                0.0
            } else {
                let mut count = 0_u32;
                for card in controlled(&self.state.instances, &seat.seat_id) {
                    if self.in_play(card)
                        && self.def(card)?.primary_type == CardType::Location
                        && self.loyal_to(card, Some(&seat.race))?
                    {
                        count += 1;
                    }
                }
                per_location * f64::from(count)
            };
            let rivals = if eye {
                active_factions(&self.state)
                    .filter(|rival| rival.seat_id != seat.seat_id && rival.unrest >= 4)
                    .count()
            } else {
                0
            };
            // A rival count is far below 2^53, so it converts to f64 exactly.
            values.push(OmenDirectValue {
                source,
                seat,
                raw: JsNumber(locations + rivals as f64),
            });
        }
        Ok(values)
    }
}
