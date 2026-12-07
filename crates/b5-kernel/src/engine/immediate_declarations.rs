//! The conflict declarations an immediate (first-action) declaration may make, read on copies.

use super::{
    Engine,
    error::{EngineError, EngineResult},
};
use crate::model::{ImmediateDeclaration, PhaseName};
use std::collections::BTreeSet;

impl Engine {
    // ts: Engine.immediateDeclarationOptions, with no reserve and no rotating card
    /// The `declare:` and other option ids a native declaration would offer, each checked by
    /// running `resolveDeclare` on its own copy. A rejected check drops the option; an
    /// untranslated path fails the read.
    pub(crate) fn immediate_declaration_options(
        &self,
        actor: &str,
        card_only: bool,
        candidates: Option<&BTreeSet<String>>,
    ) -> EngineResult<Vec<String>> {
        Ok(self.immediate_declaration_entries(actor, card_only, candidates)?.into_iter().map(|(id, _)| id).collect())
    }

    /// `immediate_declaration_options` with each option's label.
    pub(crate) fn immediate_declaration_entries(
        &self,
        actor: &str,
        card_only: bool,
        candidates: Option<&BTreeSet<String>>,
    ) -> EngineResult<Vec<(String, String)>> {
        let frame = self.state.immediate_declaration.as_ref();
        let ordinal = frame.map_or_else(|| self.action_chance_ordinal(actor), |frame| frame.ordinal);
        let mut preview = Engine::new(self.state.clone(), self.content.clone());
        preview.state.immediate_declaration = None;
        preview.context.agenda_round_immediate_quote = true;
        if self.state.phase == PhaseName::Action {
            let turn = self.state.turn;
            if let Some(uses) = preview.state.deck_declaration_uses.as_mut() {
                uses.retain(|entry| entry.failed == Some(true) || entry.actor != actor || entry.turn != turn);
            }
        }
        preview.state.phase = PhaseName::Conflict;
        let cursor = preview.turn_order().iter().position(|seat| seat == actor)
            .map_or(Ok(-1), i64::try_from)
            .map_err(|_| EngineError::Invariant("immediateDeclarationOptions: a cursor"))?;
        preview.state.cursor = cursor;
        preview.faction_mut(actor)?.conflict_declared = false;
        preview.prompt_conflict()?;
        let mut options: Vec<(String, String)> = preview.state.pending.iter()
            .flat_map(|pending| pending.options.iter().map(|option| (option.id.clone(), option.label.clone())))
            .filter(|(id, _)| id != "decline" && !id.starts_with("declare-inspection:")
                && !id.starts_with("declare-printed:") && !id.starts_with("declare-deck:"))
            .collect();
        if ordinal == 0 {
            for card in preview.agenda_round_conflict_cards(actor)? {
                let id = format!("declare:{}", card.id);
                let first_action = preview.behavior(card)?
                    .is_some_and(|behavior| behavior.conflict.as_ref().is_some_and(|c| c.first_action_only == Some(true)));
                if first_action && preview.identity_allows(&*preview.def(card)?, None)?
                    && !options.iter().any(|(option, _)| *option == id)
                {
                    options.push((id, format!("Declare {}", preview.def(card)?.name)));
                }
            }
        }
        let required = frame.and_then(|frame| frame.required_card_id.as_deref()).map(|id| format!("declare:{id}"));
        let mut legal = Vec::new();
        for (option, label) in options {
            if required.as_ref().is_some_and(|required| *required != option)
                || card_only && !option.starts_with("declare:")
                || candidates.is_some_and(|ids| !ids.contains(&option))
            {
                continue;
            }
            let mut check = Engine::new(self.state.clone(), self.content.clone());
            let ordinal = frame.map_or_else(|| check.action_chance_ordinal(actor), |frame| frame.ordinal);
            check.state.immediate_declaration = Some(ImmediateDeclaration {
                required_card_id: None,
                actor: actor.to_owned(),
                event_id: frame.map_or_else(|| "preview".to_owned(), |frame| frame.event_id.clone()),
                generation: frame.map_or(0, |frame| frame.generation),
                before_ids: check.state.conflicts.iter().map(|conflict| conflict.id.clone()).collect(),
                cursor: check.state.cursor,
                ordinal,
                choosing: false,
                normal_slot: None,
                additional_action: None,
                card_only: None,
            });
            check.faction_mut(actor)?.conflict_declared = false;
            match check.resolve_declare(actor, &option) {
                Ok(()) => legal.push((option, label)),
                Err(EngineError::Rejected(_)) => {}
                Err(other) => return Err(other),
            }
        }
        Ok(legal)
    }
}

impl Engine {
    // ts: Engine.drakhBatchActions, its two first-action conflicts
    pub(super) fn drakh_first_conflict_options(&self, actor: &str) -> EngineResult<Vec<serde_json::Value>> {
        use crate::model::{ConflictStateOrigin, ConflictStateStatus, ContinuityCardPolicy};
        let mut options = Vec::new();
        if self.action_chance_ordinal(actor) != 0 {
            return Ok(options);
        }
        // ts: Engine.defuseTargets
        let defusable = self.state.conflicts.iter().any(|c| {
            c.status == ConflictStateStatus::Initiated && c.r#type == "military" && !c.multi_side && c.initiator_seat != actor
        });
        if defusable {
            for card in self.hand(actor)? {
                if self.continuity_kind(card)? != Some(ContinuityCardPolicy::Defuse)
                    || !self.identity_allows(&*self.def(card)?, None)?
                {
                    continue;
                }
                let id = format!("declare:{}", card.id);
                if self.immediate_declaration_options(actor, true, Some(&BTreeSet::from([id.clone()])))?.contains(&id) {
                    options.push(serde_json::json!({
                        "id": format!("drakh-first-conflict:{}:{}", card.id, card.entry_generation),
                        "label": "Initiate Defuse the Situation as an additional first-action conflict",
                    }));
                }
            }
        }
        let turn = self.state.turn;
        if self.state.conflicts.iter().any(|c| {
            c.initiator_seat == actor && c.origin == ConflictStateOrigin::Card
                && c.additional_declaration != Some(true) && c.declared_turn == Some(turn)
        }) {
            return Ok(options);
        }
        let mut candidates = Vec::new();
        for card in self.hand(actor)? {
            if self.behaves(card, |b| b.conflict.as_ref().is_some_and(|c| c.target_conflict_income.is_some()))?
                && self.identity_allows(&*self.def(card)?, None)?
            {
                candidates.push(card);
            }
        }
        // ts: Engine.takingCreditTargets
        let mut credit = false;
        for conflict in &self.state.conflicts {
            if conflict.status != ConflictStateStatus::Initiated {
                continue;
            }
            credit |= match conflict.card_instance_id.as_deref().filter(|id| !id.is_empty()) {
                Some(id) => self.def(self.instance(id)?)?.name != "The Great Machine",
                None => true,
            };
        }
        if candidates.is_empty() || !credit {
            return Ok(options);
        }
        let ids: BTreeSet<String> = candidates.iter().map(|card| format!("declare:{}", card.id)).collect();
        let legal = self.immediate_declaration_options(actor, true, Some(&ids))?;
        for card in candidates {
            if legal.contains(&format!("declare:{}", card.id)) {
                options.push(serde_json::json!({
                    "id": format!("drakh-first-conflict:{}:{}", card.id, card.entry_generation),
                    "label": format!("Initiate {} as your first action", self.def(card)?.name),
                }));
            }
        }
        Ok(options)
    }

    // ts: Engine.beginDrakhBatchAction, for a first-action conflict
    pub(super) fn begin_drakh_first_conflict(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        use crate::model::ContinuityCardPolicy;
        if !self.drakh_first_conflict_options(actor)?.iter()
            .any(|entry| entry.get("id").and_then(serde_json::Value::as_str) == Some(option))
        {
            return Err(EngineError::Rejected("That Drakh/Pawn action is no longer legal.".to_owned()));
        }
        let mut parts = option.split(':').skip(1);
        let (Some(id), Some(generation)) = (parts.next(), parts.next()) else {
            return Err(EngineError::Rejected("That source entry changed.".to_owned()));
        };
        let source = self.state.instances.get(id)
            .filter(|card| generation.parse::<i64>().ok() == Some(card.entry_generation))
            .ok_or_else(|| EngineError::Rejected("That source entry changed.".to_owned()))?;
        let defuse = self.continuity_kind(source)? == Some(ContinuityCardPolicy::Defuse);
        self.state.immediate_declaration = Some(ImmediateDeclaration {
            required_card_id: None,
            actor: actor.to_owned(),
            event_id: source.id.clone(),
            generation: source.entry_generation,
            before_ids: self.state.conflicts.iter().map(|conflict| conflict.id.clone()).collect(),
            cursor: self.state.cursor,
            ordinal: 0,
            choosing: false,
            normal_slot: Some(!defuse),
            additional_action: Some(defuse),
            card_only: None,
        });
        self.faction_mut(actor)?.conflict_declared = false;
        let declare = format!("declare:{id}");
        self.resolve_declare(actor, &declare)
    }
}
