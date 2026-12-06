//! The public previews the Action Round attaches to sponsorship and event options (gameplay spine,
//! milestone 1). Every preview returns early (`undefined`) unless the offered card is one of a few
//! named mechanisms. Each guard tests only those necessary conditions: it answers "no preview"
//! when they fail, and `Unsupported` otherwise, since the preview itself builds a public what-if
//! state that is not translated.

use super::{
    Engine,
    action_options::activated_of,
    helpers::faction,
    error::{EngineError, EngineResult},
};
use crate::model::{
    JsNumber, MarkName, ShadowOrVorlon,
    CardInstance, ContinuityCardPolicy, EffectOp, EventBehavior, EventBehaviorSelection,
    EventBehaviorTarget, VariableInfluenceSpec, ZoneName,
};
use serde_json::{Value, json};

fn unsupported<T>(path: &'static str) -> EngineResult<T> {
    Err(EngineError::Unsupported(path))
}

impl Engine {
    // ts: Engine.publicDevelopmentQuoteSafe
    pub(crate) fn public_development_quote_safe(&self) -> bool {
        !self
            .state
            .instances
            .values()
            .any(|card| card.face_down && self.in_play(card))
    }

    /// The previews of a sponsored card: each is absent unless the card is its mechanism.
    pub(crate) fn sponsor_previews_guard(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<()> {
        if self.context.offers_only {
            return Ok(());
        }
        let Some(behavior) = self.behavior(source)? else {
            return Ok(());
        };
        // The ready-action control preview does not ask whether the board is public.
        self.contextual_control_previews_guard(source)?;
        if !self.public_development_quote_safe() {
            return Ok(());
        }
        let id = behavior.id.as_str();
        let enhancement = behavior.enhancement.as_ref();
        let group = behavior.group.as_ref();
        let hand = source.zone == ZoneName::Hand;
        // economyProtectionPreviews
        if matches!(
            id,
            "group.half-damage-chars-in-int-conflict" | "location.quadrant-14"
        ) {
            return unsupported("economyProtectionPreviews");
        }
        // assetOpportunityPreviews: a military agenda previews only from the hand.
        if (matches!(id, "agenda.war-footing" | "agenda.total-war") && hand)
            || id == "group.saboteurs"
        {
            return unsupported("assetOpportunityPreviews");
        }
        // fixedSupportPreviews
        if id == "group.influential-lords" {
            return unsupported("fixedSupportPreviews");
        }
        // eyeDevelopmentPreviews
        if id == "enhancement.the-eye" {
            return unsupported("eyeDevelopmentPreviews");
        }
        // supportAssetPreviews
        let half_psi = group
            .and_then(|group| group.activated.as_ref())
            .and_then(|activated| activated.sustained_boost.as_ref())
            .is_some_and(|boost| boost.target_half_psi.is_some());
        if half_psi || enhancement.is_some_and(|e| e.initiative_ability_snapshot.is_some()) {
            return unsupported("supportAssetPreviews");
        }
        // weaponSuppressionPreviews: only an ability that blanks participant weapons.
        if activated_of(&behavior)
            .is_some_and(|activated| activated.blank_participant_weapons.is_some())
        {
            return unsupported("weaponSuppressionPreviews");
        }
        // personalProtectionPreviews
        if enhancement.is_some_and(|e| e.personal_protection.is_some()) {
            return unsupported("personalProtectionPreviews");
        }
        self.board_development_preview_guard(actor, source)?;
        // attachedMarkPreviews
        if matches!(id, "enhancement.badge-gloves" | "aftermath.be-seeing-you") {
            return unsupported("attachedMarkPreviews");
        }
        Ok(())
    }

    // ts: Engine.contextualControlPreviews, without its filter
    fn contextual_control_previews_guard(&self, source: &CardInstance) -> EngineResult<()> {
        let id = self.behavior(source)?.map(|behavior| behavior.id.clone());
        let id = id.as_deref().unwrap_or("");
        if matches!(id, "character.shal-mayan" | "event.hour-of-the-wolf") {
            return unsupported("readyActionControlPreviews");
        }
        if matches!(id, "event.pain" | "group.drakh-entire" | "event.gestalt")
            && self.public_development_quote_safe()
        {
            return unsupported("contextualControlPreviews");
        }
        Ok(())
    }

    // ts: Engine.boardDevelopmentPreview
    fn board_development_preview_guard(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<()> {
        let Some(behavior) = self.behavior(source)? else {
            return Ok(());
        };
        let permanent = behavior.id == "group.warrior-caste"
            || behavior
                .group
                .as_ref()
                .is_some_and(|group| group.psi_per_mark_aura.is_some());
        let trade = behavior.id == "event.silver-tongue"
            && behavior
                .event
                .as_ref()
                .is_some_and(|event| event.ability_trade.is_some());
        if (permanent || trade)
            && source.zone == ZoneName::Hand
            && source.controller_seat == actor
            && self.public_development_quote_safe()
        {
            return unsupported("boardDevelopmentPreview");
        }
        Ok(())
    }

    // ts: Engine.markDevelopmentPreviews
    // ts: Engine.markDevelopmentPreviewsUncached
    /// `None` is TypeScript's `undefined`: the event is not a mark development.
    pub(crate) fn mark_development_previews(
        &self,
        actor: &str,
        card: &CardInstance,
    ) -> EngineResult<Option<Vec<Value>>> {
        let Some(behavior) = self.behavior(card)? else {
            return Ok(None);
        };
        let Some(event) = behavior.event.as_ref() else {
            return Ok(None);
        };
        if let Some(offer) = event.ambassador_mark_offer {
            let mark = match offer {
                ShadowOrVorlon::Shadow => MarkName::Shadow,
                ShadowOrVorlon::Vorlon => MarkName::Vorlon,
            };
            let seat = faction(&self.state, actor)?;
            let Some(target) = self.ambassador_card(seat) else {
                return Ok(Some(Vec::new()));
            };
            if !self.search_cost_character_ready(actor, target)? {
                return Ok(Some(Vec::new()));
            }
            let amount = if self.mark_compatible(seat, mark)? && self.mark_gain_allowed(target, mark)? {
                self.mark_gain_amount(target, mark, 1.0)?
            } else {
                0.0
            };
            return Ok(Some(vec![json!({
                "targetRef": target.id,
                "rotationRef": target.id,
                "mark": mark,
                "amount": JsNumber(amount),
                "influenceCost": JsNumber(self.host_rotate_influence_cost(target)?),
            })]));
        }
        if event.target != EventBehaviorTarget::ControlledCharacter
            || event.ops.len() != 2
            || !event
                .ops
                .iter()
                .any(|op| matches!(op.op(), "gainShadowInfluence" | "gainVorlonInfluence"))
        {
            return Ok(None);
        }
        let Some(EffectOp::Object43(grant)) = event.ops.iter().find(|op| op.op() == "addMark") else {
            return Ok(None);
        };
        let seat = faction(&self.state, actor)?;
        let mut quotes = Vec::new();
        for target in self.ordinary_event_targets(actor, card, event)? {
            let amount = if self.mark_compatible(seat, grant.mark)?
                && self.mark_gain_allowed(target, grant.mark)?
            {
                self.mark_gain_amount(target, grant.mark, grant.amount.0)?
            } else {
                0.0
            };
            quotes.push(json!({
                "targetRef": target.id,
                "mark": grant.mark,
                "amount": JsNumber(amount),
                "influenceCost": JsNumber(self.event_influence_cost(actor, card, Some(&target.id))?),
            }));
        }
        Ok(Some(quotes))
    }

    /// The previews of an offered event: each is absent unless the event is its mechanism.
    pub(crate) fn event_previews_guard(
        &self,
        actor: &str,
        source: &CardInstance,
        event: &EventBehavior,
    ) -> EngineResult<()> {
        if self.context.offers_only {
            return Ok(());
        }
        let Some(behavior) = self.behavior(source)? else {
            return Ok(());
        };
        let id = behavior.id.as_str();
        let safe = self.public_development_quote_safe();
        let hand = source.zone == ZoneName::Hand && self.zone_seat(source) == actor;
        // coordinatedFirePreviews
        if event.selection == Some(EventBehaviorSelection::CoordinatedFire) && safe {
            return unsupported("coordinatedFirePreviews");
        }
        // ambassadorOfferPreviews
        if event.ambassador_mark_offer.is_some()
            && matches!(id, "event.what-do-you-want" | "event.who-are-you")
            && safe
        {
            return unsupported("ambassadorOfferPreviews");
        }
        self.contextual_control_previews_guard(source)?;
        // nextConflictPreview
        if id == "event.concentrated-effort" && safe {
            return unsupported("nextConflictPreview");
        }
        self.board_development_preview_guard(actor, source)?;
        // Emergency Repairs has its own read-only quote.
        if id != "event.emergency-repairs" && source.controller_seat == actor
            && source.zone == ZoneName::Hand
            && event.variable_influence.as_ref().is_some_and(|spec| {
                matches!(
                    spec,
                    VariableInfluenceSpec::Repair(_) | VariableInfluenceSpec::HealNormal(_)
                )
            })
            && event.ops.is_empty()
        {
            return unsupported("eventRecoveryChoices");
        }
        // discardRetrievalPreviews and eventRetrievalPreviews
        let retrieves = |ops: &[EffectOp]| {
            ops.len() == 1 && ops.iter().all(|op| op.op() == "retrieveDiscardToHand")
        };
        if hand
            && matches!(
                event.target,
                EventBehaviorTarget::DiscardCharacter | EventBehaviorTarget::DiscardEvent
            )
            && retrieves(&event.ops)
        {
            return unsupported("retrievalPreviews");
        }
        // shadowStrikePreviews
        if id == "event.shadow-strike" && hand && safe {
            return unsupported("shadowStrikePreviews");
        }
        // participationTacticPreviews
        if matches!(id, "event.ability-as-int-on-dip" | "event.obey") && hand && safe {
            return unsupported("participationTacticPreviews");
        }
        // eventDevelopmentPreviews: only Level the Playing Field is left (highestParticipationPreviews).
        if id == "event.level-the-playing-field" {
            return unsupported("eventDevelopmentPreviews: highestParticipationPreviews");
        }
        Ok(())
    }

    // ts: Engine.eventDevelopmentPreviews, for lasting ability boosts of a hand event
    /// `None` when the event is not one; otherwise one quote per own target (`selected` narrows it).
    pub(crate) fn event_development_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        selected: Option<&str>,
    ) -> EngineResult<Option<Vec<Value>>> {
        let Some(behavior) = self.behavior(source)? else {
            return Ok(None);
        };
        if behavior.id == "event.level-the-playing-field" {
            return unsupported("eventDevelopmentPreviews: highestParticipationPreviews");
        }
        let Some(event) = behavior.event.as_ref() else {
            return Ok(None);
        };
        if source.controller_seat != actor
            || source.zone != ZoneName::Hand
            || !matches!(
                event.target,
                EventBehaviorTarget::Character | EventBehaviorTarget::ControlledCharacter
            )
            || event.ops.is_empty()
        {
            return Ok(None);
        }
        let written = serde_json::to_value(event)
            .map_err(|error| EngineError::Unrepresentable(format!("event behavior: {error}")))?;
        let keys_within = |value: &Value, allowed: &[&str]| {
            value.as_object().is_some_and(|fields| fields.keys().all(|key| allowed.contains(&key.as_str())))
        };
        if !keys_within(&written, &["target", "influenceCost", "ops"]) {
            return Ok(None);
        }
        let mut boosts = Vec::new();
        for op in written.get("ops").and_then(Value::as_array).into_iter().flatten() {
            let plain = op.get("op").and_then(Value::as_str) == Some("continuousAbility")
                && op.get("until").and_then(Value::as_str) == Some("endOfTurn")
                && op.get("amount").and_then(Value::as_f64).is_some_and(|amount| amount > 0.0)
                && keys_within(op, &["op", "ability", "amount", "until", "perMark", "perMarkAmount"]);
            if !plain {
                return Ok(None);
            }
            boosts.push(op);
        }
        let mut quotes = Vec::new();
        for target in self.ordinary_event_targets(actor, source, event)? {
            if target.controller_seat != actor
                || target.neutralized
                || selected.is_some_and(|id| id != target.id)
            {
                continue;
            }
            let mut targets = Vec::new();
            for op in &boosts {
                let ability = serde_json::from_value(op.get("ability").cloned().unwrap_or(Value::Null))
                    .map_err(|error| EngineError::Unrepresentable(format!("an ability name: {error}")))?;
                let mut amount = op.get("amount").and_then(Value::as_f64).unwrap_or(0.0);
                if let Some(mark) = op.get("perMark") {
                    let mark: MarkName = serde_json::from_value(mark.clone())
                        .map_err(|error| EngineError::Unrepresentable(format!("a mark name: {error}")))?;
                    amount += self.mark_total(target, mark)?
                        * op.get("perMarkAmount").and_then(Value::as_f64).unwrap_or(0.0);
                }
                targets.push(self.development_target_with(source, target, ability, amount, false)?);
            }
            quotes.push(json!({
                "sourceRef": source.id,
                "rotatesSource": false,
                "consumesSource": true,
                "influenceCost": JsNumber(self.event_influence_cost(actor, source, Some(&target.id))?),
                "targets": targets,
            }));
        }
        Ok(Some(quotes))
    }

    // ts: Engine.eventOpportunityPreview
    /// Only whether a preview applies.
    pub(crate) fn event_opportunity_preview_guard(
        &self,
        source: &CardInstance,
    ) -> EngineResult<()> {
        if self.context.offers_only {
            return Ok(());
        }
        let id = self.behavior(source)?.map(|behavior| behavior.id.clone());
        if matches!(
            id.as_deref(),
            Some("event.conscription" | "event.block-progress" | "event.news-of-galactic-import")
        ) && self.public_development_quote_safe()
        {
            return unsupported("eventOpportunityPreview");
        }
        Ok(())
    }

    /// The card's continuity policy is one of `kinds` while the card is in play and face up.
    pub(crate) fn any_continuity_source(
        &self,
        kinds: &[ContinuityCardPolicy],
    ) -> EngineResult<bool> {
        for kind in kinds {
            if !self.continuity_sources(*kind, true)?.is_empty() {
                return Ok(true);
            }
        }
        Ok(false)
    }
}
