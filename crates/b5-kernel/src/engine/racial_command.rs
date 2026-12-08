//! Racial Command's action: apply 5 influence and rotate a supporting character of your race to
//! support or oppose a conflict as if you controlled it (`racialCommandActive`,
//! `racialCommandOptions`, `beginRacialCommand`, the racial-command answer).

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{faction, literal},
    participation_grant::{GrantCount, ParticipationGrant},
};
use crate::model::{CardType, ConflictStateStatus, PhaseName, SupportOrOppose, ZoneName};
use serde_json::json;

fn rejected(message: &str) -> EngineError {
    EngineError::Rejected(message.to_owned())
}

impl Engine {
    // ts: Engine.racialCommandActive
    fn racial_command_active(&self) -> EngineResult<bool> {
        for play in &self.state.event_plays {
            if play.turn != Some(self.state.turn) || play.reversed {
                continue;
            }
            let Some(card) = play.source_instance_id.as_deref().and_then(|id| self.state.instances.get(id)) else {
                continue;
            };
            if self.behavior(card)?.is_some_and(|b| b.event.as_ref().is_some_and(|e| e.racial_command == Some(true))) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.racialCommandOptions
    pub(crate) fn racial_command_options(&self, actor: &str) -> EngineResult<Vec<(String, String)>> {
        let mut options = Vec::new();
        if self.state.phase != PhaseName::Action || self.state.substep == "mercenary" || !self.racial_command_active()? {
            return Ok(options);
        }
        let seat = faction(&self.state, actor)?;
        let race = seat.race.clone();
        for card in self.state.instances.values() {
            if card.zone != ZoneName::Support
                || self.def(card)?.primary_type != CardType::Character
                || !self.loyal_to(card, Some(&race))?
            {
                continue;
            }
            if self.payment_spendable(seat)? < 5.0 + self.host_rotate_influence_cost(card)? {
                continue;
            }
            for conflict in &self.state.conflicts {
                if conflict.status != ConflictStateStatus::Initiated {
                    continue;
                }
                for (role, name) in [(SupportOrOppose::Support, "support"), (SupportOrOppose::Oppose, "oppose")] {
                    if !self.directed_join_legal(actor, card, conflict, role, GrantCount::Director, false)? {
                        continue;
                    }
                    let card_name = self.def(card)?.name.clone();
                    options.push((
                        format!("command:{}:{}:{name}", card.id, conflict.id),
                        format!(
                            "Rotate {card_name} to {name} {} as if you controlled {card_name}",
                            self.conflict_title(conflict, actor)?
                        ),
                    ));
                }
            }
        }
        Ok(options)
    }

    // ts: Engine.beginRacialCommand
    pub(crate) fn begin_racial_command(&mut self, actor: &str) -> EngineResult<()> {
        let options = self.racial_command_options(actor)?;
        if options.is_empty() {
            return Err(rejected("No supporting character of your race can be commanded."));
        }
        let options: Vec<_> = options.into_iter().map(|(id, label)| json!({"id": id, "label": label})).collect();
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": "Apply 5 influence and choose a supporting character of your race.",
            "publicPrompt": format!("{} is using Racial Command.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), literal(json!({"flow": "racial-command"}))?)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishDirectedParticipation, the racial-command flow
    pub(crate) fn finish_racial_command(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let parts: Vec<&str> = option.split(':').collect();
        let [kind, character_id, conflict_id, role] = [0, 1, 2, 3].map(|i| parts.get(i).copied().unwrap_or_default());
        let owner = self.state.instances.get(character_id).map(|card| card.controller_seat.clone());
        let Some(owner) = owner.filter(|_| {
            kind == "command"
                && self.state.conflicts.iter().any(|conflict| conflict.id == conflict_id)
                && matches!(role, "support" | "oppose")
        }) else {
            return Err(rejected("That commanded participation is no longer legal."));
        };
        if !self.racial_command_options(actor)?.iter().any(|(id, _)| id == option) {
            return Err(rejected("That commanded participation is no longer legal."));
        }
        if let Some(error) = self.pay_influence(actor, 5.0)? {
            return Err(EngineError::Rejected(error));
        }
        let grant = ParticipationGrant::new(actor, &owner, GrantCount::Director, false);
        let participation = format!("{role}:{character_id}:{conflict_id}");
        self.with_participation_grant(Some(grant), |engine| engine.participate(actor, &participation))
    }
}
