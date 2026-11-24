//! Agenda reads: a seat's active agenda and the agenda-round policy sources.

use super::{Engine, error::EngineResult, helpers::controlled};
use crate::model::{
    AgendaBehavior, AgendaBehaviorAgendaRoundPolicy, CardInstance, FactionState, ZoneName,
};
use std::borrow::Cow;

/// The races whose loyal characters a Chosen agenda round keeps out of control.
const CHOSEN_RACES: [&str; 4] = ["Centauri", "Human", "Minbari", "Narn"];

impl Engine {
    // ts: Engine.activeAgenda
    /// The agenda behavior of the seat's first agenda card, while it is face up, unneutralized and
    /// its text is not blanked.
    pub(crate) fn active_agenda(
        &self,
        seat: &FactionState,
    ) -> EngineResult<Option<Cow<'static, AgendaBehavior>>> {
        let Some(card) =
            controlled(&self.state, &seat.seat_id).find(|card| card.zone == ZoneName::Agenda)
        else {
            return Ok(None);
        };
        if card.face_down || card.neutralized || self.host_text_blanked(card)? {
            return Ok(None);
        }
        Ok(self.behavior(card)?.and_then(|behavior| match behavior {
            Cow::Borrowed(behavior) => behavior.agenda.as_ref().map(Cow::Borrowed),
            Cow::Owned(behavior) => behavior.agenda.map(Cow::Owned),
        }))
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
}
