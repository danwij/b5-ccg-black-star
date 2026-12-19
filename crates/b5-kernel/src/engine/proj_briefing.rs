//! Seat projection: a conflict's public briefing.
use super::{Engine, error::{EngineError, EngineResult}};
use crate::model::{CardInstance, ConflictState, ConflictStateStatus, ZoneName};
use serde::Serialize;
use serde_json::{Map, Value, json};

/// A participant's public identity: the card's id and name, or its secret key when hidden.
struct ParticipantIdentity {
    view_ref: String,
    name: Option<String>,
}

fn to_json<T: Serialize>(value: &T, what: &str) -> EngineResult<Value> {
    serde_json::to_value(value)
        .map_err(|error| EngineError::Unrepresentable(format!("{what}: {error}")))
}

impl Engine {
    // ts: Engine.publicConflictBriefing
    pub(crate) fn public_conflict_briefing(&self, conflict: &ConflictState, you: Option<&str>, reveal_all: bool) -> EngineResult<Value> {
        let numbers = !self.conflict_estimate_blocked(conflict);
        let mut participants = Vec::new();
        let commitment_entries = conflict
            .commitments
            .iter()
            .map(|entry| (entry, "commitment"))
            .chain(conflict.supplied_strength.iter().flatten().map(|entry| (entry, "supplied")));
        for (entry, kind) in commitment_entries {
            let card = self.state.instances.get(&entry.instance_id);
            let Some(identity) = self.participant_identity(card, you, reveal_all)? else {
                continue;
            };
            let mut row = Map::new();
            row.insert("viewRef".to_owned(), json!(identity.view_ref));
            if let Some(name) = identity.name {
                row.insert("name".to_owned(), json!(name));
            }
            if let Some(card) = card {
                row.insert("providerSeat".to_owned(), json!(card.controller_seat));
            }
            row.insert("role".to_owned(), to_json(&entry.role, "a commitment role")?);
            row.insert("sideSeat".to_owned(), json!(entry.side_seat));
            row.insert("kind".to_owned(), json!(kind));
            if numbers {
                row.insert("amount".to_owned(), json!(self.contribution(entry, conflict)?));
            }
            participants.push(Value::Object(row));
        }
        for (effect, amount) in self.active_strength_adjustments(conflict)? {
            let identity = self.participant_identity(
                self.state.instances.get(&effect.source_instance_id),
                you,
                reveal_all,
            )?;
            let mut row = Map::new();
            row.insert(
                "viewRef".to_owned(),
                json!(identity.as_ref().map_or_else(|| effect.source_instance_id.clone(), |id| id.view_ref.clone())),
            );
            if let Some(name) = identity.and_then(|id| id.name).filter(|name| !name.is_empty()) {
                row.insert("name".to_owned(), json!(name));
            }
            row.insert("role".to_owned(), to_json(&effect.role, "a strength adjustment role")?);
            row.insert("sideSeat".to_owned(), json!(effect.side_seat));
            row.insert("kind".to_owned(), json!("applied"));
            if numbers {
                row.insert("amount".to_owned(), json!(amount));
            }
            participants.push(Value::Object(row));
        }
        let viewer = if reveal_all { Some(conflict.initiator_seat.as_str()) } else { you };
        let target_label = self
            .public_conflict_target_label_for_viewer(conflict, viewer)?
            .filter(|label| !label.is_empty());
        let mut briefing = Map::new();
        if let Some(label) = target_label {
            briefing.insert("targetLabel".to_owned(), json!(label));
        }
        // Attacks are declared in the open: who attacked whom in this conflict, in order, and the damage dealt.
        // A card that has since left play and come back is another entry, so its old attacks are left out.
        let mut attacks = Vec::new();
        for attack in self.state.attack_history.iter().flatten() {
            if attack.conflict_id.as_deref() != Some(conflict.id.as_str()) {
                continue;
            }
            let attacker = self.state.instances.get(&attack.attacker_id).filter(|card| card.entry_generation == attack.attacker_generation);
            let target = self.state.instances.get(&attack.target_id).filter(|card| card.entry_generation == attack.target_generation);
            let (Some(attacker), Some(target)) = (
                self.participant_identity(attacker, you, reveal_all)?,
                self.participant_identity(target, you, reveal_all)?,
            ) else {
                continue;
            };
            attacks.push(json!({ "attackerRef": attacker.view_ref, "targetRef": target.view_ref, "damage": attack.damage }));
        }
        if !attacks.is_empty() {
            briefing.insert("attacks".to_owned(), Value::Array(attacks));
        }
        if conflict.status != ConflictStateStatus::Initiated {
            briefing.insert("participants".to_owned(), Value::Array(participants));
            return Ok(Value::Object(briefing));
        }
        if !numbers {
            briefing.insert("standing".to_owned(), json!({ "concealed": true }));
            briefing.insert("participants".to_owned(), Value::Array(participants));
            return Ok(Value::Object(briefing));
        }
        if conflict.multi_side {
            let totals = self.live_multi_side_totals(conflict)?;
            let contested = self.multi_side_contested(conflict, &totals)?;
            let sides: Map<String, Value> = totals.into_iter().map(|(seat, amount)| (seat, json!(amount))).collect();
            briefing.insert("standing".to_owned(), json!({ "concealed": false, "sides": sides, "contested": contested }));
            briefing.insert("participants".to_owned(), Value::Array(participants));
            return Ok(Value::Object(briefing));
        }
        let (support, opposition) = self.conflict_strength(conflict)?;
        let influence = self
            .influence_strength(conflict)?
            .into_iter()
            .map(|(pool, role, amount)| Ok(json!({"pool": pool, "role": to_json(&role, "an influence role")?, "amount": amount})))
            .collect::<EngineResult<Vec<_>>>()?;
        if !influence.is_empty() {
            briefing.insert("influence".to_owned(), Value::Array(influence));
        }
        let required_margin = self.public_required_margin(conflict)?;
        let contested = self.conflict_is_contested(conflict, self.conflict_opposing_participants(conflict)?)?;
        briefing.insert(
            "standing".to_owned(),
            json!({
                "concealed": false,
                "contested": contested,
                "support": support,
                "opposition": opposition,
                "requiredMargin": required_margin,
            }),
        );
        briefing.insert("participants".to_owned(), Value::Array(participants));
        Ok(Value::Object(briefing))
    }

    // ts: Engine.participantIdentity
    fn participant_identity(
        &self,
        card: Option<&CardInstance>,
        you: Option<&str>,
        reveal_all: bool,
    ) -> EngineResult<Option<ParticipantIdentity>> {
        let Some(card) = card else {
            return Ok(None);
        };
        let reveal = reveal_all
            || !card.face_down
            || you == Some(card.controller_seat.as_str())
            || card.neutralized
            || matches!(card.zone, ZoneName::Discard | ZoneName::Removed);
        Ok(Some(if reveal {
            ParticipantIdentity {
                view_ref: card.id.clone(),
                name: Some(self.def(card)?.name.clone()),
            }
        } else {
            ParticipantIdentity {
                view_ref: self.hidden_ref(card)?,
                name: None,
            }
        }))
    }
}
