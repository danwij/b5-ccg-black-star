//! The Secret Masters' generated Pawn conflict and the actions a Pawn takes.
use super::{
    Engine, content::get_behavior, error::{EngineError, EngineResult}, helpers::faction, sponsor_sources::RotationPurpose,
};
use crate::model::{ABILITIES, AbilityName, CardInstance, CardType, ConflictState, JsNumber, PawnAction, PendingChoice, TurnRuleKind};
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
            || !self.behavior(source)?.is_some_and(|b| {
                b.agenda.as_ref().is_some_and(|agenda| agenda.secret_masters == Some(true))
            })
            || self.host_text_blanked(source)?
            || !self.can_rotate_card_for_cost(source)?
            || self.action_banned(source, "activate:default")?
            || self.payment_spendable(faction(&self.state, actor)?)? < self.host_rotate_influence_cost(source)?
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

    pub(crate) fn pawn_live(&self, actor: &str, target: &CardInstance) -> bool {
        self.in_play(target) && self.state.pawn_permissions.iter().flatten().any(|grant| {
            grant.actor == actor && !grant.canceled.unwrap_or(false)
                && grant.target_id == target.id && grant.generation == target.entry_generation
        })
    }

    // ts: Engine.pawnRotationLegal
    pub(super) fn pawn_rotation_legal(&self, actor: &str, target: &CardInstance) -> EngineResult<bool> {
        Ok(self.pawn_live(actor, target)
            && !target.rotated
            && !target.neutralized
            && target.neutralized_at_turn != Some(self.state.turn)
            && self.can_rotate_card(target, actor, RotationPurpose::Cost)?
            && !self.action_banned(target, "rotate")?
            && self.payment_spendable(faction(&self.state, actor)?)? >= self.host_rotate_influence_cost(target)?)
    }

    // ts: Engine.drakhBatchActions, the actions of one Pawn
    pub(super) fn push_pawn_options(
        &self, actor: &str, source: &CardInstance, options: &mut Vec<Value>,
    ) -> EngineResult<()> {
        let name = &self.def(source)?.name;
        let prefix = format!("pawn-action:{}:{}", source.id, source.entry_generation);
        options.push(json!({"id": format!("{prefix}:rotate"), "label": format!("Rotate Pawn {name} for no effect")}));
        for conflict in &self.state.conflicts {
            for target in self.attack_targets(source, conflict, actor)? {
                options.push(json!({
                    "id": format!("{prefix}:attack:{}:{}", target.id, conflict.id),
                    "label": format!("Pawn {name} attacks {}", self.def(target)?.name),
                }));
            }
        }
        for (kind, special) in [("outside", None), ("special", Some(false)), ("granted", Some(true))] {
            let cost = match special {
                Some(granted) => self.special_attack_spec(source, granted)?
                    .and_then(|spec| spec.cost).map_or(0.0, |cost| cost.0),
                None => 0.0,
            };
            if self.payment_spendable(faction(&self.state, actor)?)? < cost + self.host_rotate_influence_cost(source)? {
                continue;
            }
            for target in self.outside_targets_of(source, actor, special)? {
                options.push(json!({
                    "id": format!("{prefix}:attack:{}:{kind}", target.id),
                    "label": format!("Pawn {name} attacks {} ({kind})", self.def(target)?.name),
                }));
            }
        }
        Ok(())
    }

    // ts: Engine.beginDrakhBatchAction, for a Pawn
    pub(super) fn begin_pawn_action(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        if !self.drakh_batch_actions(actor, false)?.iter()
            .any(|entry| entry.get("id").and_then(Value::as_str) == Some(option))
        {
            return Err(EngineError::Rejected("That Drakh/Pawn action is no longer legal.".to_owned()));
        }
        let mut parts = option.split(':').skip(1);
        let source = self.instance(parts.next().unwrap_or_default())?;
        let (id, generation, controller) =
            (source.id.clone(), source.entry_generation, source.controller_seat.clone());
        if parts.nth(1) == Some("rotate") {
            let cost = self.host_rotate_influence_cost(source)?;
            if cost > 0.0 && let Some(error) = self.pay_influence(actor, cost)? {
                return Err(EngineError::Rejected(error));
            }
            self.mark_rotated_for_cost(&id)?;
            self.begin_card_action(&id, "pawn-rotate")?;
            self.note_chance(actor, true)?;
            return self.after_action(actor, true);
        }
        let (target, conflict) = (parts.next().unwrap_or_default(), parts.next().unwrap_or_default());
        // A Pawn grants an action, not ownership. Native attacks retain the card's faction.
        self.state.pawn_action = Some(PawnAction {
            actor: actor.to_owned(), target_id: id.clone(), generation: JsNumber(generation as f64), controller,
        });
        self.attack_with(actor, &format!("attack:{id}:{target}:{conflict}"), super::attack_choices::AttackChoice::default())
    }

    /// `state.pawnAction` lets the actor attack with this card.
    pub(super) fn pawn_attack_authority(&self, actor: &str, card: &CardInstance) -> bool {
        self.state.pawn_action.as_ref().is_some_and(|pawn| {
            pawn.actor == actor && pawn.target_id == card.id && pawn.generation.0 == card.entry_generation as f64
                && pawn.controller == card.controller_seat
        }) && self.pawn_live(actor, card)
    }

    pub(crate) fn pawn_conflict_targets(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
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

    pub(super) fn drakh_pawn_conflict_option(&self, actor: &str, source: &CardInstance) -> EngineResult<Option<Value>> {
        if !self.secret_masters_ready(actor, source)? {
            return Ok(None);
        }
        let targets = self.pawn_conflict_targets(actor)?;
        if targets.is_empty() {
            return Ok(None);
        }
        let refs: Vec<_> = targets.into_iter().filter(|target| !self.pawn_live(actor, target))
            .map(|target| &target.id).collect();
        Ok(Some(json!({
            "id": format!("drakh-pawn-conflict:{}:{}", source.id, source.entry_generation),
            "targetRefs": refs,
            "label": format!("Rotate {}: initiate a Pawn conflict", self.def(source)?.name),
        })))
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
