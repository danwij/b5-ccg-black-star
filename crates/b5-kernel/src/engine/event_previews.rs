//! The previews of an event's play that read what its effect would change. Code is added here per
//! preview, in its own file, apart from `action_previews.rs`.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::faction,
    sponsor_costs::Price,
};
use crate::model::{
    AgendaBehaviorAgendaRoundPolicy, CardInstance, ConflictState, ConflictStateStatus, JsNumber,
    ParticipationPolicies, ParticipationPolicyKind, SupportOrOppose, ZoneName,
};
use serde_json::{Value, json};

impl Engine {
    // ts: Engine.bestPublicParticipation
    fn best_public_participation(
        &self,
        card: &CardInstance,
        conflict: &ConflictState,
        role: SupportOrOppose,
    ) -> EngineResult<f64> {
        if !self.calculate_participation(card, conflict, role, &card.controller_seat)? {
            return Ok(0.0);
        }
        self.eligible_public_participation_strength(card, conflict, role)
    }

    // ts: Engine.highestParticipationPreviews
    /// For Level the Playing Field: what each own target could gain in each initiated conflict if
    /// it used its highest ability there. `None` when the event is another or a hidden card is in
    /// play; otherwise one quote per gain.
    pub(crate) fn highest_participation_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        selected_target: Option<&str>,
    ) -> EngineResult<Option<Vec<Value>>> {
        if self.behavior(source)?.is_none_or(|b| b.id != "event.level-the-playing-field")
            || source.zone != ZoneName::Hand
            || source.controller_seat != actor
            || !self.public_development_quote_safe()
        {
            return Ok(None);
        }
        let Some(event) = self.behavior(source)?.and_then(|b| b.event.clone()) else {
            return Ok(None);
        };
        let mut targets = Vec::new();
        for target in self.ordinary_event_targets(actor, source, &event)? {
            if target.controller_seat == actor
                && !target.rotated
                && !target.neutralized
                && selected_target.is_none_or(|id| id == target.id)
            {
                targets.push(target);
            }
        }
        if targets.is_empty() {
            return Ok(Some(Vec::new()));
        }
        // Participation queries are read-only; only this copy's policy list changes.
        let mut preview = self.clone();
        let mut quotes = Vec::new();
        let conflicts: Vec<&ConflictState> = self
            .state
            .conflicts
            .iter()
            .filter(|c| !c.face_down && !c.multi_side && c.status == ConflictStateStatus::Initiated)
            .collect();
        for target in targets {
            for conflict in &conflicts {
                let read = |engine: &Engine| -> EngineResult<(f64, f64)> {
                    let card = engine.instance(&target.id)?;
                    Ok((
                        engine.best_public_participation(card, conflict, SupportOrOppose::Support)?,
                        engine.best_public_participation(card, conflict, SupportOrOppose::Oppose)?,
                    ))
                };
                let before = read(&preview)?;
                preview
                    .state
                    .participation_policies
                    .get_or_insert_default()
                    .push(ParticipationPolicies {
                        id: "policy-preview".to_owned(),
                        kind: ParticipationPolicyKind::Highest,
                        one_conflict: None,
                        card_action_id: None,
                        actor_seat: actor.to_owned(),
                        turn: preview.state.turn,
                        source_id: source.id.clone(),
                        target_id: Some(target.id.clone()),
                        generation: Some(target.entry_generation),
                        conflict_id: Some(conflict.id.clone()),
                        settled: None,
                        allowed_initiated_conflict_ids: None,
                    });
                let after = read(&preview);
                if let Some(policies) = preview.state.participation_policies.as_mut() {
                    policies.pop();
                }
                let after = after?;
                for (role, before, after) in [("support", before.0, after.0), ("oppose", before.1, after.1)] {
                    if after > before {
                        quotes.push(json!({
                            "sourceRef": source.id,
                            "rotatesSource": false,
                            "consumesSource": true,
                            "influenceCost": JsNumber(self.event_influence_cost(actor, source, Some(&target.id))?),
                            "targets": [{
                                "targetRef": target.id,
                                "ability": conflict.r#type,
                                "amount": JsNumber(after - before),
                                "conflicts": [{
                                    "conflictId": conflict.id,
                                    "role": role,
                                    "committed": false,
                                    "currentAbility": JsNumber(before),
                                    "sourceContribution": JsNumber(0.0),
                                }],
                            }],
                        }));
                    }
                }
            }
        }
        Ok(Some(quotes))
    }
}

impl Engine {
    // ts: Engine.supportAssetPreviews, for a group whose sustained boost targets half Psi
    /// What using the group would add, with every way to sponsor it. `None` when the card is
    /// another, or a hidden card is in play. An enhancement that snapshots an initiative ability
    /// is not translated.
    pub(crate) fn support_asset_previews(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<Option<Vec<Value>>> {
        let Some(behavior) = self.behavior(source)? else {
            return Ok(None);
        };
        let half = behavior
            .group
            .as_ref()
            .and_then(|group| group.activated.as_ref())
            .is_some_and(|activated| {
                activated.sustained_boost.as_ref().is_some_and(|boost| boost.target_half_psi.is_some())
            });
        let snapshot = behavior
            .enhancement
            .as_ref()
            .is_some_and(|enhancement| enhancement.initiative_ability_snapshot.is_some());
        if (!half && !snapshot) || !self.public_development_quote_safe() {
            return Ok(None);
        }
        if !half {
            return Err(EngineError::Unsupported("supportAssetPreviews: an initiative snapshot"));
        }
        let Some(activated) = behavior.group.as_ref().and_then(|group| group.activated.as_ref()) else {
            return Ok(None);
        };
        let seat = faction(&self.state, actor)?;
        let definition = self.def(source)?;
        let mobilization = !self
            .agenda_round_sources(AgendaBehaviorAgendaRoundPolicy::Mobilization, Some(actor))?
            .is_empty();
        let rotation_fee = |sponsor: &CardInstance| -> EngineResult<f64> {
            if self.named_sponsor_discount(sponsor, &definition)? != 0.0 || mobilization {
                Ok(0.0)
            } else {
                self.host_rotate_influence_cost(sponsor)
            }
        };
        // The group as it would stand in play, readied and face up.
        let mut probe = self.clone();
        {
            let virtual_card = probe.instance_mut(&source.id)?;
            virtual_card.zone = ZoneName::Support;
            virtual_card.face_down = false;
            virtual_card.rotated = false;
        }
        let virtual_card = probe.instance(&source.id)?;
        if !probe.shared_activation_available(actor, virtual_card, activated)? {
            return Ok(Some(Vec::new()));
        }
        let Some(development) = probe.ability_development_preview(actor, virtual_card, None)? else {
            return Ok(Some(Vec::new()));
        };
        // (price, sponsorRef, rotationRef)
        let mut prices: Vec<(f64, String, Option<String>)> = Vec::new();
        for sponsor in self.sponsorship_sponsors(seat, source)? {
            if !self.enhancement_sponsor_legal(source, sponsor)? {
                continue;
            }
            if let Price::Cost(price) =
                self.sponsor_instance_cost(seat, source, None, Some(&sponsor.id), 0.0)?
                && self.sponsor_affordable(seat, source, sponsor, Some(Price::Cost(price)))?
            {
                let named = self.named_sponsor_discount(sponsor, &definition)? != 0.0;
                prices.push((
                    self.sponsor_payable(seat, &definition, price)? + rotation_fee(sponsor)?,
                    sponsor.id.clone(),
                    (!named).then(|| sponsor.id.clone()),
                ));
            }
        }
        if let Price::Cost(price) = self.sponsor_instance_cost(seat, source, None, Some("faction"), 0.0)?
            && self.faction_may_sponsor(seat, source)?
            && self.sponsor_payable(seat, &definition, price)? <= self.payment_spendable(seat)?
        {
            prices.push((self.sponsor_payable(seat, &definition, price)?, "faction".to_owned(), None));
        }
        let mut result = Vec::new();
        for target in development.get("targets").and_then(Value::as_array).into_iter().flatten() {
            for (price, sponsor_ref, rotation_ref) in &prices {
                let target_ref = target.get("targetRef").and_then(Value::as_str);
                let conflicts: Vec<Value> = target
                    .get("conflicts")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter(|c| {
                        c.get("committed").and_then(Value::as_bool) == Some(true)
                            || rotation_ref.as_deref() != target_ref
                    })
                    .cloned()
                    .collect();
                let mut narrowed = target.as_object().cloned().unwrap_or_default();
                narrowed.insert("conflicts".to_owned(), Value::Array(conflicts));
                let mut shown = development.as_object().cloned().unwrap_or_default();
                shown.insert("targets".to_owned(), json!([Value::Object(narrowed)]));
                let mut entry = serde_json::Map::new();
                entry.insert("targetRef".to_owned(), target.get("targetRef").cloned().unwrap_or(Value::Null));
                entry.insert("influenceCost".to_owned(), json!(JsNumber(*price)));
                entry.insert("sponsorRef".to_owned(), json!(sponsor_ref));
                entry.insert("recurring".to_owned(), json!(true));
                entry.insert("development".to_owned(), Value::Object(shown));
                if let Some(rotation) = rotation_ref {
                    entry.insert("rotationRef".to_owned(), json!(rotation));
                }
                let entry = Value::Object(entry);
                result.push(entry);
            }
        }
        Ok(Some(result))
    }
}
