//! Aftermaths that grant Strife against a player or a character.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, literal},
};
use crate::model::{
    AftermathBehaviorAttackMark as AttackMark, CardType, ContextualMarkGrant, IdGeneration,
    CommitmentRole, ZoneName,
};
use serde_json::{Value, json};

/// A destination as `attackMarkChoices` offers it.
pub(super) struct AttackChoice {
    pub(super) id: String,
    pub(super) label: String,
    pub(super) entry: Option<IdGeneration>,
}

impl Engine {
    // ts: Engine.attackMarkChoices
    pub(super) fn attack_mark_choices(
        &self,
        actor: &str,
        conflict_id: &str,
        spec: AttackMark,
    ) -> EngineResult<Vec<AttackChoice>> {
        let conflict = self
            .state
            .conflicts
            .iter()
            .find(|conflict| conflict.id == conflict_id)
            .ok_or(EngineError::Invariant("attackMarkChoices: the conflict"))?;
        let mut seats: Vec<&str> = Vec::new();
        match spec {
            AttackMark::FleetAttackerPlayer => {
                for attack in conflict.attacks.iter().flatten() {
                    if attack.target_type == "fleet" && attack.target_seat == actor {
                        seats.push(&attack.attacker_seat);
                    }
                }
            }
            AttackMark::OpposingPlayer => {
                for entry in &conflict.commitments {
                    if entry.role == CommitmentRole::Oppose
                        && let Some(card) = self.state.instances.get(&entry.instance_id)
                        && self.def(card)?.primary_type == CardType::Character
                    {
                        seats.push(&entry.seat_id);
                    }
                }
            }
            AttackMark::NeutralizingAttacker => {
                let mut choices: Vec<AttackChoice> = Vec::new();
                for record in conflict.attack_neutralizations.iter().flatten() {
                    if record.seat_id != actor || record.attacker_seat == actor {
                        continue;
                    }
                    let Some(attacker) = self.state.instances.get(&record.attacker_id) else {
                        continue;
                    };
                    let id = format!("entry:{}:{}", record.attacker_id, record.attacker_generation);
                    if choices.iter().any(|choice| choice.id == id) {
                        continue;
                    }
                    choices.push(AttackChoice {
                        id,
                        label: self.def(attacker)?.name.clone(),
                        entry: Some(literal(json!({
                            "id": record.attacker_id, "generation": record.attacker_generation,
                        }))?),
                    });
                }
                return Ok(choices);
            }
        }
        let mut choices: Vec<AttackChoice> = Vec::new();
        for seat in seats {
            let id = format!("seat:{seat}");
            if !choices.iter().any(|choice| choice.id == id) {
                choices.push(AttackChoice { id, label: self.name(seat), entry: None });
            }
        }
        Ok(choices)
    }

    // ts: Engine.finishAftermathPlay, the attack-mark prompt
    pub(super) fn prompt_attack_mark(
        &mut self,
        actor: &str,
        card_id: &str,
        conflict_id: &str,
        host_id: &str,
        choices: &[AttackChoice],
    ) -> EngineResult<()> {
        let mut entries = serde_json::Map::new();
        let mut options = Vec::new();
        for choice in choices {
            options.push(json!({"id": choice.id, "label": choice.label}));
            if let Some(entry) = &choice.entry {
                entries.insert(choice.id.clone(), json!(entry.generation));
            }
        }
        let partial = json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": "Choose the player or character this aftermath grants Strife against.",
            "publicPrompt": format!("{} is choosing an attack-mark destination.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        });
        let resume = serde_json::Map::from_iter([
            ("flow".to_owned(), json!("aftermath-attack-mark")),
            ("instanceId".to_owned(), json!(card_id)),
            ("sourceGeneration".to_owned(), json!(self.instance(card_id)?.entry_generation)),
            ("targetId".to_owned(), json!(host_id)),
            ("hostGeneration".to_owned(), json!(self.instance(host_id)?.entry_generation)),
            ("conflictId".to_owned(), json!(conflict_id)),
            ("entries".to_owned(), Value::Object(entries)),
        ]);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.addCharacterContextualMark, for a Strife grant against an attack destination
    pub(super) fn add_attack_mark(&mut self, host_id: &str, mut grant: Value) -> EngineResult<bool> {
        let host = self.instance_mut(host_id)?;
        let generation = host.entry_generation;
        if let Some(fields) = grant.as_object_mut() {
            fields.insert("recipientGeneration".to_owned(), json!(generation));
            fields.insert("purged".to_owned(), json!(0));
        }
        let mut grant: ContextualMarkGrant = literal(grant)?;
        let grants = host.contextual_mark_grants.get_or_insert_default();
        if grants.iter().any(|existing| {
            existing.id == grant.id && existing.recipient_generation == generation
        }) {
            return Ok(false);
        }
        grant.gain_pending = Some(true);
        grants.push(grant);
        let index = grants.len().saturating_sub(1);
        self.observe_contextual_mark_gain(host_id, index)?;
        Ok(true)
    }

    // ts: Engine.applyOps, the contextualAttackMark op
    pub(super) fn apply_contextual_attack_mark(
        &mut self,
        source_id: &str,
        attacking: &Value,
        targets: &[String],
    ) -> EngineResult<()> {
        let host = targets.first().and_then(|id| self.state.instances.get(id));
        let host = match host {
            Some(host) if self.in_play(host) && self.def(host)?.primary_type == CardType::Character => host,
            _ => return Err(EngineError::Rejected("Choose an in-play character.".to_owned())),
        };
        let (host_id, host_seat, generation) =
            (host.id.clone(), host.controller_seat.clone(), host.entry_generation);
        let id = format!("attack-mark-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let label = match attacking.get("seatId").and_then(Value::as_str) {
            Some(seat) => self.name(seat),
            None => {
                let card = attacking
                    .pointer("/entry/id")
                    .and_then(Value::as_str)
                    .ok_or(EngineError::Invariant("contextualAttackMark: the entry"))?;
                self.def(self.instance(card)?)?.name.clone()
            }
        };
        let source = self.instance_mut(source_id)?;
        source.chosen_attack_target_label = Some(label);
        let reference = json!({"id": source_id, "generation": source.entry_generation});
        self.add_attack_mark(&host_id, json!({
            "id": id, "mark": "strife", "amount": 1, "source": reference, "attacking": attacking,
        }))?;
        self.record_benefit(json!({
            "kind": "contextualMarkGrant", "seatId": host_seat, "amount": 1, "mark": "strife",
            "targetInstanceId": host_id, "targetEntryGeneration": generation,
            "sourceInstanceId": source_id, "combatRestrictionId": id,
        }))
    }

    // ts: Engine.reconcileFleetAttackMarks
    pub(super) fn reconcile_fleet_attack_marks(&mut self) -> EngineResult<()> {
        for source_id in self.instance_ids() {
            let source = self.instance(&source_id)?;
            let fleet_attacker = self.behavior(source)?.is_some_and(|b| {
                b.aftermath.as_ref().is_some_and(|a| a.attack_mark == Some(AttackMark::FleetAttackerPlayer))
            });
            if !fleet_attacker || !self.in_play(source) {
                continue;
            }
            let Some(data) = source.aftermath_control.as_deref() else {
                continue;
            };
            let Some(seat) = data.designated_seat.clone().filter(|seat| !seat.is_empty()) else {
                continue;
            };
            let host = source.attached_to.as_deref().and_then(|id| self.state.instances.get(id));
            if !host.is_some_and(|host| host.entry_generation == data.host_generation && self.in_play(host)) {
                continue;
            }
            let (controller, generation) = (source.controller_seat.clone(), source.entry_generation);
            let mut fleets = Vec::new();
            for fleet in controlled(&self.state.instances, &controller) {
                if matches!(fleet.zone, ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda)
                    && self.def(fleet)?.primary_type == CardType::Fleet
                {
                    fleets.push((fleet.id.clone(), fleet.entry_generation));
                }
            }
            for (fleet, fleet_generation) in fleets {
                self.add_attack_mark(&fleet, json!({
                    "id": format!("fleet-attack:{source_id}:{generation}:{fleet}:{fleet_generation}"),
                    "mark": "strife", "amount": 1,
                    "source": {"id": source_id, "generation": generation},
                    "sharedController": true,
                    "attacking": {"kind": "seat", "seatId": seat, "fleetOnly": true},
                }))?;
            }
        }
        Ok(())
    }
}
