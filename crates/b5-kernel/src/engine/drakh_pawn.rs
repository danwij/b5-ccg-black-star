//! The Secret Masters' generated Pawn conflict, before Pawn rewards or actions.
use super::{Engine, content::get_behavior, error::{EngineError, EngineResult}, helpers::faction};
use crate::model::{ABILITIES, AbilityName, CardInstance, CardType, ConflictState, PendingChoice, TurnRuleKind};
use serde_json::{Map, Value, json};

const PAWN_CONFLICT: &str = "conflict.secret-masters-pawn";

impl Engine {
    fn secret_masters_ready(&self, actor: &str, source: &CardInstance) -> EngineResult<bool> {
        if source.controller_seat != actor
            || !self.in_play(source)
            || source.face_down
            || source.rotated
            || source.neutralized
            || source.neutralized_at_turn == Some(self.state.turn)
            || self.host_text_blanked(source)?
            || !self.can_rotate_card_for_cost(source)?
            || self.action_banned(source, "activate:default")?
            || self.payment_spendable(faction(&self.state, actor)?)? < self.host_rotate_influence_cost(source)?
            || !self.behavior(source)?.is_some_and(|b| {
                b.agenda.as_ref().is_some_and(|agenda| agenda.secret_masters == Some(true))
            })
            || !self.active_turn_rules(TurnRuleKind::NoConflicts).is_empty()
        {
            return Ok(false);
        }
        let turn = self.state.turn;
        for attached in self.state.instances.values() {
            if attached.attached_to.as_deref() == Some(source.id.as_str())
                && self.in_play(attached)
                && !self.host_text_blanked(attached)?
                && self.behavior(attached)?.is_some_and(|b| {
                    b.aftermath.as_ref().is_some_and(|aftermath| aftermath.led_astray == Some(true))
                })
                && attached.effect_counters.as_ref()
                    .and_then(|counters| counters.get("ledAstrayStart")).is_some_and(|start| turn >= *start)
                && attached.discard_at_end_of_turn_number.flatten().is_some_and(|end| turn <= end)
            {
                return Ok(false);
            }
        }
        Ok(true)
    }

    fn pawn_live(&self, actor: &str, target: &CardInstance) -> bool {
        self.in_play(target) && self.state.pawn_permissions.iter().flatten().any(|grant| {
            grant.actor == actor && !grant.canceled.unwrap_or(false)
                && grant.target_id == target.id && grant.generation == target.entry_generation
        })
    }

    fn pawn_conflict_targets(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let behavior = get_behavior(Some(PAWN_CONFLICT))?;
        let spec = behavior.as_ref().and_then(|b| b.conflict.as_ref())
            .ok_or(EngineError::Invariant("The Secret Masters conflict behavior"))?;
        let mut targets = Vec::new();
        for card in self.state.instances.values() {
            if self.in_play(card) && self.def(card)?.primary_type == CardType::Character
                && card.controller_seat != actor
                && faction(&self.state, &card.controller_seat)?.ambassador_instance_id.as_deref()
                    != Some(card.id.as_str())
                && self.reviewed_conflict_target_legal(actor, spec, &card.id)?
            {
                targets.push(card);
            }
        }
        Ok(targets)
    }

    pub(super) fn drakh_pawn_conflict_options(&self, actor: &str) -> EngineResult<Vec<Value>> {
        let mut options = Vec::new();
        for source in self.state.instances.values() {
            if !self.secret_masters_ready(actor, source)? {
                continue;
            }
            let targets = self.pawn_conflict_targets(actor)?;
            if !targets.is_empty() {
                let refs: Vec<_> = targets.into_iter().filter(|target| !self.pawn_live(actor, target))
                    .map(|target| &target.id).collect();
                options.push(json!({
                    "id": format!("drakh-pawn-conflict:{}:{}", source.id, source.entry_generation),
                    "targetRefs": refs,
                    "label": format!("Rotate {}: initiate a Pawn conflict", self.def(source)?.name),
                }));
            }
        }
        Ok(options)
    }

    pub(super) fn begin_drakh_pawn_conflict(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let source = self.state.instances.values().find(|source| {
            option == format!("drakh-pawn-conflict:{}:{}", source.id, source.entry_generation)
        });
        let Some(source) = source else {
            return Err(EngineError::Rejected("That Drakh/Pawn action is no longer legal.".into()));
        };
        if !self.secret_masters_ready(actor, source)? {
            return Err(EngineError::Rejected("That Drakh/Pawn action is no longer legal.".into()));
        }
        let targets = self.pawn_conflict_targets(actor)?;
        if targets.is_empty() {
            return Err(EngineError::Rejected("That Drakh/Pawn action is no longer legal.".into()));
        }
        let mut options = Vec::new();
        let mut entries = Map::new();
        for target in targets {
            entries.insert(target.id.clone(), json!(target.entry_generation));
            options.push(json!({
                "id": target.id, "label": self.def(target)?.name,
                "pawnTarget": { "alreadyPawn": self.pawn_live(actor, target) },
            }));
        }
        let resume = Map::from_iter([
            ("flow".to_owned(), json!("drakh-pawn-target")),
            ("sourceId".to_owned(), json!(source.id)),
            ("generation".to_owned(), json!(source.entry_generation)),
            ("entries".to_owned(), Value::Object(entries)),
        ]);
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "target", "optional": false, "visibility": "public",
            "prompt": "Choose another faction's non-ambassador character.",
            "publicPrompt": format!("{} is choosing a Pawn conflict target.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn finish_drakh_pawn_target(&mut self, actor: &str, id: &str, pending: &PendingChoice) -> EngineResult<()> {
        const CHANGED: &str = "That Pawn conflict entry changed.";
        let source_id = pending.resume.get("sourceId").and_then(Value::as_str)
            .ok_or_else(|| EngineError::Rejected(CHANGED.into()))?;
        let Some(source) = self.state.instances.get(source_id) else {
            return Err(EngineError::Rejected(CHANGED.into()));
        };
        if pending.resume.get("generation").and_then(Value::as_i64) != Some(source.entry_generation)
            || !self.secret_masters_ready(actor, source)?
        {
            return Err(EngineError::Rejected(CHANGED.into()));
        }
        let generation = pending.resume.get("entries").and_then(|entries| entries.get(id))
            .and_then(Value::as_i64);
        if !self.pawn_conflict_targets(actor)?.iter().any(|target| {
            target.id == id && generation == Some(target.entry_generation)
        }) {
            return Err(EngineError::Rejected(CHANGED.into()));
        }
        self.pay_standstill_initiate_cost(actor)?;
        self.rotate_for_cost(source_id, actor)?;
        self.begin_card_action(source_id, "pawn-conflict")?;
        let target = self.instance(id)?;
        let generation = target.entry_generation;
        let opposition = self.pawn_printed_opposition_abilities(target)?;
        let provenance = self.conflict_source(self.instance(source_id)?)?;
        let partial = json!({
            "generatedSource": provenance, "origin": "agenda", "initiatorSeat": actor,
            "type": "untyped", "behaviorId": PAWN_CONFLICT, "cardInstanceId": null,
            "faceDown": false, "status": "initiated", "resolveFirst": false, "rewardMargin": null,
            "multiSide": false, "war": false, "automaticOpposition": 0,
            "alternateParticipationAbilities": ["intrigue", "psi"],
            "alternateOppositionAbilities": opposition,
        });
        let partial = partial.as_object().ok_or(EngineError::Invariant("Pawn conflict partial"))?;
        let conflict_id = self.add_conflict(partial)?;
        let conflict = self.conflict_mut(&conflict_id)?;
        conflict.pawn_source_id = Some(source_id.to_owned());
        conflict.target_card_id = Some(id.to_owned());
        conflict.target_card_generation = Some(generation);
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    pub(super) fn live_pawn_conflict(&self, conflict: &ConflictState) -> EngineResult<bool> {
        Ok(!conflict.declaration_blanked_at_reveal.unwrap_or(false)
            && get_behavior(Some(&conflict.behavior_id))?.is_some_and(|b| {
                b.conflict.as_ref().is_some_and(|c| c.pawn_conflict == Some(true))
            }))
    }

    pub(super) fn pawn_printed_opposition_abilities(&self, target: &CardInstance) -> EngineResult<Vec<AbilityName>> {
        let definition = self.def(target)?;
        Ok(ABILITIES.into_iter().filter(|ability| {
            definition.printed_abilities.get(*ability).unwrap_or(0)
                + target.printed_delta.get(*ability).unwrap_or(0) > 0
        }).collect())
    }
}
