//! Ranked conflict resolutions (`beginRankedResolution`): Campaign, Forced Down, Feeder,
//! Bombings and Wheel rank the factions by their side totals.
use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{active_factions, faction, literal},
};
use crate::model::{
    CardInstance, CardType, ConflictBehaviorRankedResolution as Ranked, ConflictStateStatus,
    EffectOp, PendingChoice, ZoneName,
};
use serde_json::{Map, Value, json};

fn kind_name(kind: Ranked) -> &'static str {
    match kind {
        Ranked::Campaign => "campaign",
        Ranked::ForcedDown => "forced-down",
        Ranked::Feeder => "feeder",
        Ranked::Bombings => "bombings",
        Ranked::Wheel => "wheel",
    }
}

fn op(value: Value) -> EngineResult<EffectOp> {
    literal(value)
}

impl Engine {
    // ts: Engine.addCampaignAllowance
    pub(super) fn add_campaign_allowance(&mut self, id: &str, actor: &str, amount: i64) -> EngineResult<()> {
        let grant_id = format!("campaign-{}", self.state.next_serial);
        self.state.next_serial += 1;
        let grant = literal(json!({
            "id": grant_id, "turn": self.state.turn + 1, "amount": amount,
            "purpose": "character-sponsor", "countsForInitiative": false,
        }))?;
        let index = self.seat_index(actor)?;
        self.state.factions.get_mut(index)
            .ok_or(EngineError::Invariant("Campaign winner is missing"))?
            .scheduled_influence.get_or_insert_default().push(grant);
        self.with_conflict_benefit(id, |engine| engine.record_benefit(json!({
            "kind": "scheduledInfluence", "seatId": actor, "amount": amount, "ruleEffectId": grant_id,
        })))
    }

    // ts: Engine.beginRankedResolution
    /// True when a ranked result prompt is open.
    pub(super) fn begin_ranked_resolution(&mut self, id: &str) -> EngineResult<bool> {
        let conflict = self.conflict(id)?;
        let kind = get_behavior(Some(&conflict.behavior_id))?
            .and_then(|behavior| behavior.conflict.as_ref().and_then(|rule| rule.ranked_resolution));
        let Some(kind) = kind else { return Ok(false) };
        if conflict.ranked_resolution_done == Some(true)
            || conflict.status == ConflictStateStatus::Canceled
            || conflict.declaration_blanked_at_reveal == Some(true)
        {
            return Ok(false);
        }
        self.conflict_mut(id)?.ranked_resolution_done = Some(true);
        let conflict = self.conflict(id)?;
        let active: Vec<String> = active_factions(&self.state).map(|seat| seat.seat_id.clone()).collect();
        let seats: Vec<String> = self.turn_order().into_iter().filter(|seat| active.contains(seat)).collect();
        let value = |seat: &str| conflict.sides.get(seat).copied().unwrap_or_default();
        let high = seats.iter().map(|seat| value(seat)).max().unwrap_or_default().max(0);
        let low = seats.iter().map(|seat| value(seat)).min();
        let leaders: Vec<String> = seats.iter().filter(|seat| value(seat) == high).cloned().collect();
        let losers: Vec<String> = seats.iter().filter(|seat| Some(value(seat)) == low).cloned().collect();
        let values: Vec<(String, i64)> = seats.iter().map(|seat| (seat.clone(), value(seat))).collect();
        let initiator = conflict.initiator_seat.clone();
        let Some(source) = conflict.card_instance_id.clone()
            .filter(|source| self.state.instances.contains_key(source))
        else {
            return Ok(false);
        };
        let leader = (leaders.len() == 1).then(|| leaders.first().cloned()).flatten();
        self.with_conflict_benefit(id, |engine| {
            if kind == Ranked::Campaign && let Some(winner) = leader.as_deref() {
                let second = values.iter().filter(|(seat, _)| seat != winner)
                    .map(|(_, amount)| *amount).max().unwrap_or_default().max(0);
                if high - second > 0 {
                    engine.add_campaign_allowance(id, winner, high - second)?;
                }
            }
            if kind == Ranked::ForcedDown && let Some(winner) = leader.as_deref() {
                engine.apply_ops(winner, &source, &[op(json!({"op":"gainInfluence","amount":1}))?], &[])?;
            }
            if kind == Ranked::Bombings {
                let mut sorted: Vec<i64> = values.iter().map(|(_, amount)| *amount).collect();
                sorted.sort_unstable();
                if let Some(cutoff) = sorted.get(1.min(sorted.len().saturating_sub(1))).copied() {
                    engine.with_discard_batch(|engine| {
                        for (seat, amount) in &values {
                            if *amount > cutoff {
                                continue;
                            }
                            let ambassador = engine.ambassador_card(faction(&engine.state, seat)?)
                                .map(|card| card.id.clone());
                            if let Some(ambassador) = ambassador && high > *amount {
                                let damage = op(json!({"op":"dealDamage","amount":high - amount,"attack":false}))?;
                                engine.apply_ops(&initiator, &source, &[damage], &[ambassador])?;
                            }
                        }
                        Ok(())
                    })?;
                }
            }
            Ok(())
        })?;
        match (kind, leader) {
            (Ranked::ForcedDown, Some(winner)) => self.prompt_ranked_resolution(id, kind, &winner, losers),
            (Ranked::Feeder, _) => self.prompt_ranked_resolution(id, kind, "", losers),
            (Ranked::Wheel, Some(winner)) => {
                let queue = vec![winner.clone()];
                self.prompt_ranked_resolution(id, kind, &winner, queue)
            }
            _ => Ok(false),
        }
    }

    // ts: Engine.rankedResolutionTargets
    fn ranked_resolution_targets(&self, kind: Ranked, seat: &str) -> EngineResult<Vec<&CardInstance>> {
        let ambassador = match kind {
            Ranked::Feeder => faction(&self.state, seat)?.ambassador_instance_id.clone(),
            Ranked::Campaign | Ranked::ForcedDown | Ranked::Bombings | Ranked::Wheel => None,
        };
        let mut cards = Vec::new();
        for card in self.state.instances.values() {
            if !self.in_play(card) {
                continue;
            }
            let primary = self.def(card)?.primary_type;
            let legal = if kind == Ranked::Wheel {
                primary == CardType::Location
            } else {
                card.controller_seat == seat && primary == CardType::Character
                    && (card.zone == ZoneName::Support
                        || kind == Ranked::Feeder && card.zone == ZoneName::InnerCircle
                            && ambassador.as_deref() != Some(card.id.as_str()))
            };
            if legal {
                cards.push(card);
            }
        }
        Ok(cards)
    }

    // ts: Engine.promptRankedResolution
    fn prompt_ranked_resolution(
        &mut self, id: &str, kind: Ranked, actor: &str, mut queue: Vec<String>,
    ) -> EngineResult<bool> {
        while !queue.is_empty() {
            let seat = queue.remove(0);
            let cards = self.ranked_resolution_targets(kind, &seat)?;
            if cards.is_empty() {
                continue;
            }
            let chooser = if kind == Ranked::Feeder { seat.as_str() } else { actor };
            let mut options = Vec::new();
            if kind == Ranked::Wheel {
                options.push(json!({"id":"decline","label":"Decline"}));
            }
            let mut entries = Map::new();
            for card in &cards {
                let prefix = match kind {
                    Ranked::Feeder if card.zone == ZoneName::Support => "Return to hand: ",
                    Ranked::Feeder => "Demote: ",
                    Ranked::Campaign | Ranked::ForcedDown | Ranked::Bombings | Ranked::Wheel => "Neutralize: ",
                };
                options.push(json!({"id": card.id, "label": format!("{prefix}{}", self.def(card)?.name)}));
                entries.insert(card.id.clone(), json!({"generation": card.entry_generation, "zone": card.zone}));
            }
            let prompt = match kind {
                Ranked::Wheel => "Choose a location to neutralize, or decline.".to_owned(),
                Ranked::Feeder => "Return a supporting character to its owner's hand, or demote a non-ambassador Inner Circle character.".to_owned(),
                Ranked::Campaign | Ranked::ForcedDown | Ranked::Bombings => format!("Choose one supporting character controlled by {} to neutralize.", self.name(&seat)),
            };
            let choice = json!({
                "chooserSeat": chooser, "kind": "list", "optional": kind == Ranked::Wheel,
                "visibility": "public", "prompt": prompt,
                "publicPrompt": format!("{} is choosing a conflict result.", self.name(chooser)),
                "options": options, "min": 1, "max": 1,
            });
            let resume = literal(json!({
                "flow": "ranked-conflict", "kind": kind_name(kind), "actor": chooser, "winner": actor,
                "targetSeat": seat, "queue": queue, "conflictId": id, "entries": entries,
            }))?;
            let choice = self.choice(choice, resume)?;
            self.prompt(choice);
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.finishRankedResolution
    pub(super) fn finish_ranked_resolution(
        &mut self, actor: &str, pending: &PendingChoice, option: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let text = |key: &str| resume.get(key).and_then(Value::as_str).unwrap_or("").to_owned();
        let changed = || EngineError::Rejected("That ranked conflict result changed.".to_owned());
        let kind: Ranked = serde_json::from_value(resume.get("kind").cloned().unwrap_or(Value::Null))
            .map_err(|_| changed())?;
        let id = text("conflictId");
        let conflict = self.state.conflicts.iter().find(|conflict| conflict.id == id).ok_or_else(changed)?;
        if conflict.status != ConflictStateStatus::Resolved || actor != text("actor") {
            return Err(changed());
        }
        let source = conflict.card_instance_id.clone();
        if option != "decline" {
            let current = || EngineError::Rejected("Choose a current conflict-result entry.".to_owned());
            let entry = resume.get("entries").and_then(|entries| entries.get(option)).ok_or_else(current)?;
            let target = self.state.instances.get(option).ok_or_else(current)?;
            if entry.get("generation").and_then(Value::as_i64) != Some(target.entry_generation)
                || entry.get("zone") != Some(&json!(target.zone))
                || !self.ranked_resolution_targets(kind, &text("targetSeat"))?.iter().any(|card| card.id == option)
            {
                return Err(current());
            }
            let returns = kind == Ranked::Feeder && target.zone == ZoneName::Support;
            let source = source.filter(|source| self.state.instances.contains_key(source))
                .ok_or_else(|| EngineError::Rejected("That conflict source is unavailable.".to_owned()))?;
            let target = option.to_owned();
            self.with_conflict_benefit(&id, |engine| {
                if returns {
                    return engine.return_ranked_character(actor, &target, "");
                }
                let name = if kind == Ranked::Feeder { "demoteReversibly" } else { "neutralizeReversibly" };
                engine.apply_ops(actor, &source, &[op(json!({"op": name}))?], &[target])
            })?;
        } else if kind != Ranked::Wheel {
            return Err(EngineError::Rejected("This result is mandatory.".to_owned()));
        }
        let queue: Vec<String> = resume.get("queue").and_then(Value::as_array).into_iter().flatten()
            .filter_map(Value::as_str).map(str::to_owned).collect();
        if !self.prompt_ranked_resolution(&id, kind, &text("winner"), queue)? {
            self.continue_resolved_conflict(&id)?;
        }
        Ok(())
    }
}
