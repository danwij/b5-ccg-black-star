//! The casualty probes (gameplay spine, milestone 30). The board setup mirrors
//! `casualtyAftermathProbe` in `tools/kernel-parity/shadow-probes.ts`.

use super::{
    Engine,
    casualty_aftermath::CasualtyChoice,
    error::{EngineError, EngineResult},
    helpers::literal,
};
use crate::model::{
    CardInstance, CardType, CasualtyTreatmentKind, ConflictStateStatus, ZoneName,
};
use serde_json::{Value, json};

/// What the `casualtyAftermath` probe lends and picks.
pub(crate) struct CasualtySetup<'a> {
    pub definition: &'a str,
    pub lent: Option<&'a str>,
    pub lent_card: Option<&'a str>,
    pub target: Option<&'a str>,
    pub pick: usize,
}

impl Engine {
    /// `casualtySoulHunters`, `martyrVictims`, `casualtyDoomHolders` and the payer counts.
    pub(crate) fn probe_casualty_board(&self, actor: &str) -> EngineResult<Value> {
        let payers = [
            CasualtyTreatmentKind::Subversion,
            CasualtyTreatmentKind::Suicide,
            CasualtyTreatmentKind::Expendable,
        ]
        .into_iter()
        .map(|kind| self.casualty_payers(actor, kind))
        .collect::<EngineResult<Vec<_>>>()?;
        let ids = |cards: Vec<&CardInstance>| -> Vec<String> {
            cards.into_iter().map(|card| card.id.clone()).collect()
        };
        Ok(json!({
            "hunters": ids(self.casualty_soul_hunters(actor)?),
            "victims": ids(self.martyr_victims(actor)?),
            "holders": ids(self.casualty_doom_holders(actor)?),
            "payers": payers,
        }))
    }

    /// An aftermath played on a prepared board, with its prompts answered at the picked options.
    pub(crate) fn probe_casualty_aftermath(
        &mut self,
        actor: &str,
        card_id: &str,
        conflict_id: &str,
        setup: &CasualtySetup<'_>,
    ) -> EngineResult<()> {
        self.instance_mut(card_id)?.definition_id = setup.definition.to_owned();
        if let (Some(lent), Some(id)) = (setup.lent, setup.lent_card) {
            self.instance_mut(id)?.definition_id = lent.to_owned();
        }
        self.state.pending = None;
        self.probe_ready_board();
        let mut characters = Vec::new();
        for card in self.state.instances.values() {
            if matches!(card.zone, ZoneName::Support | ZoneName::InnerCircle)
                && self.def(card)?.primary_type == CardType::Character
            {
                characters.push((
                    card.id.clone(),
                    card.controller_seat == actor,
                    card.zone,
                    card.entry_generation,
                ));
            }
        }
        for (id, own, _, _) in &characters {
            if *own {
                let marks = &mut self.instance_mut(id)?.marks;
                marks.doom = Some(1);
                marks.destiny = Some(1);
            }
        }
        let neutralized: Vec<Value> = characters
            .iter()
            .filter(|(_, _, zone, _)| *zone == ZoneName::Support)
            .take(4)
            .map(|(id, _, _, generation)| {
                json!({
                    "id": id,
                    "generation": generation,
                    "zone": "support",
                    "printed": {
                        "diplomacy": 3, "intrigue": 2, "military": 0, "psi": 1, "leadership": 1,
                    },
                    "ability": "diplomacy",
                })
            })
            .collect();
        let turn = self.state.turn;
        let attack = literal(json!({
            "id": "probe-attack", "turn": turn, "sequence": 0, "attackerId": "probe-attacker",
            "attackerGeneration": 0, "targetId": "probe-fleet", "targetGeneration": 0,
            "targetSeat": actor, "targetAmbassador": false, "damage": 6, "completed": true,
            "conflictId": conflict_id, "attackerSeat": actor, "targetType": "fleet",
            "neutralized": true, "targetMilitary": 6,
        }))?;
        self.state.attack_history.get_or_insert_default().push(attack);
        let commitment = setup
            .lent_card
            .map(|id| {
                literal(json!({
                    "instanceId": id, "seatId": actor, "sideSeat": actor, "role": "support",
                    "sourceAbility": "diplomacy", "asAbility": "diplomacy",
                }))
            })
            .transpose()?;
        let neutralized = literal(Value::Array(neutralized))?;
        let conflict = self.conflict_mut(conflict_id)?;
        conflict.status = ConflictStateStatus::Resolved;
        conflict.won = Some(true);
        conflict.r#type = "military".to_owned();
        conflict.initiator_seat = actor.to_owned();
        conflict.support = conflict.opposition + 6;
        conflict.casualty_neutralizations = Some(neutralized);
        conflict.commitments.extend(commitment);
        self.state.resolving_conflict_id = Some(conflict_id.to_owned());
        self.state.aftermath_marks = Vec::new();
        self.state
            .factions
            .iter_mut()
            .find(|seat| seat.seat_id == actor)
            .ok_or(EngineError::Invariant("the probe seat"))?
            .unrest = 5;
        let targets: Vec<String> = setup.target.into_iter().map(str::to_owned).collect();
        self.finish_aftermath_play(
            actor,
            card_id,
            conflict_id,
            &targets,
            CasualtyChoice::default(),
        )?;
        for _ in 0..3 {
            let Some(pending) = self
                .state
                .pending
                .clone()
                .filter(|pending| pending.flow() == Some("casualty-aftermath"))
            else {
                break;
            };
            let count = pending.options.len();
            let min = usize::try_from(pending.min)
                .map_err(|_| EngineError::Invariant("a prompt minimum"))?;
            let max = usize::try_from(pending.max)
                .map_err(|_| EngineError::Invariant("a prompt maximum"))?;
            let wanted = min + setup.pick % (max.saturating_sub(min) + 1);
            let chosen: Vec<String> = (0..wanted.min(count))
                .filter_map(|i| (setup.pick + i).checked_rem(count))
                .filter_map(|index| pending.options.get(index))
                .map(|option| option.id.clone())
                .collect();
            self.state.pending = None;
            let chooser = pending.chooser_seat.clone();
            self.resolve_option_native(&chooser, &pending, &chosen)?;
        }
        Ok(())
    }
}
