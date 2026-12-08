//! What happens to a gained mark: Unsung Hero may send it to another character, and Shadowwatch
//! charges for a Shadow mark.

use super::{
    Engine,
    attack_choices::rejected,
    error::{EngineError, EngineResult},
    declare_choices::set_mark,
    helpers::{faction, literal, safe_integer},
};
use crate::model::{
    CardInstance, CardInstanceUnsungHostDiversions, CardType, ContinuityCardPolicy, MarkName, OperationKind,
};
use serde_json::json;

impl Engine {
    // ts: Engine.unsungRoute, with withForcedEffectApplication
    /// How many of the gained marks stay on the host.
    pub(super) fn unsung_route(
        &mut self,
        actor: &str,
        source_id: &str,
        host_id: &str,
        mark: MarkName,
        amount: i64,
    ) -> EngineResult<i64> {
        if amount <= 0 || self.def(self.instance(host_id)?)?.primary_type != CardType::Character {
            return Ok(amount);
        }
        let sources: Vec<String> = self
            .continuity_sources(ContinuityCardPolicy::Unsung, false)?
            .into_iter()
            .filter(|card| {
                card.attached_to.as_deref() == Some(host_id)
                    && !self.context.unsung_responses.contains(&entry_key(card))
            })
            .map(|card| card.id.clone())
            .collect();
        if sources.is_empty() {
            return Ok(amount);
        }
        let event = self.context.event_payment_source.take();
        let character = self.context.character_payment_context.take();
        let retained = self.unsung_route_native(actor, source_id, host_id, mark, amount, &sources);
        self.context.event_payment_source = event;
        self.context.character_payment_context = character;
        retained
    }

    // ts: Engine.unsungRouteNative
    fn unsung_route_native(
        &mut self,
        actor: &str,
        source_id: &str,
        host_id: &str,
        mark: MarkName,
        amount: i64,
        sources: &[String],
    ) -> EngineResult<i64> {
        let mark_text = literal::<String>(json!(mark))?;
        let mut retained = 0;
        for step in 0..amount {
            let mut redirected = false;
            for enhancer in sources {
                let payer = self.instance(enhancer)?.controller_seat.clone();
                if self.actor_spendable(&payer)? < 10.0 {
                    continue;
                }
                let mut targets = Vec::new();
                let mut options =
                    vec![json!({"id": "decline", "label": "Keep the mark on its original recipient"})];
                for card in self.state.instances.values() {
                    if self.in_play(card)
                        && self.def(card)?.primary_type == CardType::Character
                        && !self.effect_untargetable(card)?
                        && self.mark_gain_allowed(card, mark)?
                        && self.mark_compatible(faction(&self.state, &card.controller_seat)?, mark)?
                    {
                        let id = format!("{}@{}", card.id, card.entry_generation);
                        let name = &self.def(card)?.name;
                        options.push(json!({
                            "id": id,
                            "label": format!("Apply 10 influence: {name} gains the {mark_text} Mark instead"),
                        }));
                        targets.push((id, card.id.clone()));
                    }
                }
                let parts = vec![
                    json!(source_id),
                    json!(self.instance(source_id)?.entry_generation),
                    json!(host_id),
                    json!(self.instance(host_id)?.entry_generation),
                    json!(mark),
                    json!(step),
                    json!(self.state.operations.len()),
                    json!(self.state.turn),
                ];
                let answer = self
                    .continuity_rule_decision(&payer, enhancer, "unsung", parts, options, false)?
                    .filter(|answer| answer != "decline");
                let Some(answer) = answer else {
                    continue;
                };
                let Some((_, target)) = targets.into_iter().find(|(id, _)| *id == answer) else {
                    return rejected("That Unsung Hero recipient changed.");
                };
                if let Some(error) = self.pay_influence(&payer, 10.0)? {
                    return Err(EngineError::Rejected(error));
                }
                redirected = true;
                if target == host_id {
                    retained += 1;
                    break;
                }
                let key = entry_key(self.instance(enhancer)?);
                self.context.unsung_responses.push(key.clone());
                let op = literal(json!({"op": "addMark", "mark": mark, "amount": 1}))?;
                let applied = self.apply_ops(actor, source_id, &[op], &[target]);
                self.context.unsung_responses.retain(|held| *held != key);
                applied?;
                break;
            }
            if !redirected {
                retained += 1;
            }
        }
        Ok(retained)
    }

    // ts: Engine.unsungAttachedGain
    /// Route the marks an attachment brought its host. `before` holds, for each mark the host
    /// could gain, its total and its own marks before the attachment.
    pub(super) fn unsung_attached_gain(
        &mut self,
        source_id: &str,
        host_id: &str,
        before: &[(MarkName, f64, i64)],
        operation_start: usize,
    ) -> EngineResult<()> {
        for &(mark, total_before, own_before) in before {
            let host = self.instance(host_id)?;
            let gained = safe_integer(self.raw_mark_total(host, mark)? - total_before, "attached marks")?;
            if gained <= 0 {
                continue;
            }
            let bonus = (host.marks.get(mark).unwrap_or(0) - own_before).max(0);
            let base = (gained - bonus).max(0);
            let actor = self.instance(source_id)?.controller_seat.clone();
            let retained_base = self.unsung_route(&actor, source_id, host_id, mark, base)?;
            let retained_bonus = if retained_base > 0 {
                self.unsung_route(&actor, host_id, host_id, mark, bonus)?
            } else {
                0
            };
            let mut removed = bonus - retained_bonus;
            if removed != 0 {
                let host = self.instance_mut(host_id)?;
                let generation = host.entry_generation;
                let own = host.marks.get(mark).unwrap_or(0);
                set_mark(&mut host.marks, mark, own - removed);
                for receipt in self.state.operations.iter_mut().skip(operation_start).rev() {
                    if removed > 0
                        && receipt.kind == OperationKind::MarkGrant
                        && receipt.target_instance_id.as_deref() == Some(host_id)
                        && receipt.target_entry_generation == Some(generation)
                        && receipt.mark == Some(mark)
                        && receipt.source_instance_id.as_deref() == Some(source_id)
                    {
                        let taken = removed.min(receipt.amount);
                        receipt.amount -= taken;
                        removed -= taken;
                    }
                }
            }
            let diverted = base - retained_base;
            if diverted != 0 {
                let host_generation = self.instance(host_id)?.entry_generation;
                let source = self.instance_mut(source_id)?;
                let generation = source.entry_generation;
                let fresh: CardInstanceUnsungHostDiversions = literal(json!({
                    "generation": generation, "hostId": host_id, "hostGeneration": host_generation, "marks": {},
                }))?;
                let record = source.unsung_host_diversions.get_or_insert_with(|| fresh.into());
                let held = record.marks.get(mark).unwrap_or(0);
                set_mark(&mut record.marks, mark, held + diverted);
            }
            let controller = self.instance(host_id)?.controller_seat.clone();
            self.aid_mark_gained(&controller, mark, retained_base + retained_bonus)?;
        }
        Ok(())
    }

    // ts: Engine.shadowwatchGain
    pub(super) fn shadowwatch_gain(&mut self, host_id: &str, amount: i64) -> EngineResult<()> {
        let host = self.instance(host_id)?;
        if self.def(host)?.primary_type != CardType::Character {
            return Ok(());
        }
        let (seat, generation) = (host.controller_seat.clone(), host.entry_generation);
        let sources: Vec<String> = self
            .continuity_sources(ContinuityCardPolicy::Shadowwatch, false)?
            .into_iter()
            .map(|card| card.id.clone())
            .collect();
        for source in sources {
            for step in 0..amount {
                let mut options = Vec::new();
                if self.actor_spendable(&seat)? >= 3.0 {
                    options.push(json!({"id": "pay", "label": "Apply 3 influence to retain the Shadow Mark"}));
                }
                if !self.purge_mark_blocked(MarkName::Shadow)?
                    && self.simple_purgeable_total(self.instance(host_id)?, MarkName::Shadow)?
                        >= self.required_purge(&self.instance(host_id)?.controller_seat, 1.0)?
                {
                    options.push(json!({"id": "purge", "label": "Purge the gained Shadow Mark"}));
                }
                if options.is_empty() {
                    return rejected("Shadowwatch requires payment or purging the Shadow Mark.");
                }
                let parts = vec![json!(host_id), json!(generation), json!(step), json!(self.state.turn)];
                let answer = self.continuity_rule_decision(&seat, &source, "shadowwatch", parts, options, false)?;
                match answer.as_deref() {
                    Some("pay") => {
                        if let Some(error) = self.pay_influence(&seat, 3.0)? {
                            return Err(EngineError::Rejected(error));
                        }
                    }
                    Some("purge") => {
                        let op = literal(json!({"op": "purgeMark", "mark": "shadow", "amount": 1}))?;
                        self.apply_ops(&seat, &source, &[op], &[host_id.to_owned()])?;
                    }
                    _ => {}
                }
            }
        }
        Ok(())
    }

    // ts: the grantCombatRestriction op's recipients
    pub(super) fn combat_restriction_recipients(
        &self,
        actor: &str,
        kind: Option<&str>,
        targets: &[String],
    ) -> EngineResult<Vec<String>> {
        let mut recipients = Vec::new();
        match kind {
            Some("selected") => {
                recipients.extend(targets.iter().filter(|id| {
                    self.state.instances.get(*id).is_some_and(|card| self.in_play(card))
                }).cloned());
            }
            Some("controlled-destiny-characters") => {
                for card in super::helpers::controlled(&self.state.instances, actor) {
                    if self.in_play(card)
                        && self.def(card)?.primary_type == CardType::Character
                        && self.mark_total(card, MarkName::Destiny)? > 0.0
                    {
                        recipients.push(card.id.clone());
                    }
                }
            }
            Some("target-faction-diplomats") => {
                let named: Vec<&str> = targets.iter().map(String::as_str).collect();
                let seat = self.target_seat(&named, actor);
                let ambassador = faction(&self.state, &seat)?.ambassador_instance_id.as_deref();
                for card in super::helpers::controlled(&self.state.instances, &seat) {
                    if self.in_play(card)
                        && self.def(card)?.primary_type == CardType::Character
                        && (ambassador == Some(card.id.as_str())
                            || self.effective_bold_traits(card)?.iter().any(|name| {
                                // `/ambassador['’]?s assistant/i`
                                let name = name.to_lowercase().replace(['\'', '’'], "");
                                name.contains("ambassadors assistant")
                            }))
                    {
                        recipients.push(card.id.clone());
                    }
                }
            }
            _ => recipients.extend(
                targets.first().filter(|id| self.state.instances.contains_key(*id)).cloned(),
            ),
        }
        Ok(recipients)
    }
}

fn entry_key(card: &CardInstance) -> String {
    format!("{}:{}", card.id, card.entry_generation)
}
