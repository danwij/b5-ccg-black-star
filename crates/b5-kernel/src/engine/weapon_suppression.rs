//! Security Detail: the quotes of blanking the Weapons of a conflict's participants.
use super::{
    Engine,
    action_options::activated_of,
    activation_options::supported,
    attack_damage::Packet,
    error::{EngineError, EngineResult},
    helpers::{action_active, active_factions, controlled, faction},
    participation::ability_named,
    projection::num,
    sponsor_costs::Price,
};
use crate::model::{
    ABILITIES, CardInstance, CommitmentRole, ConflictState, ConflictStateStatus, EffectOp, ZoneName, js,
};
use serde_json::{Map, Value, json};

/// One way to pay for the ability: its price, and the sponsor that pays for a card in hand.
struct Payment {
    price: f64,
    sponsor: Option<String>,
    rotation: Option<String>,
}

/// One attack exchange across the actor's side before the Weapons are blanked.
struct Exchange {
    attacker: String,
    victim: String,
    amount: f64,
    threshold: f64,
}

impl Engine {
    // ts: Engine.weaponSuppressionPreviews
    /// `None` is TypeScript's `undefined`, including a refused what-if world (its `catch`).
    pub(crate) fn weapon_suppression_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        price: f64,
        selected: Option<&str>,
    ) -> EngineResult<Option<Vec<Value>>> {
        let Some(behavior) = self.behavior(source)? else {
            return Ok(None);
        };
        let Some(activated) = activated_of(&behavior) else {
            return Ok(None);
        };
        if activated.blank_participant_weapons != Some(true) || !self.public_development_quote_safe() {
            return Ok(None);
        }
        let ability = supported(activated)?;
        let mut candidates = Vec::new();
        for conflict in &self.state.conflicts {
            if conflict.face_down
                || conflict.status != ConflictStateStatus::Initiated
                || conflict.multi_side
                || selected.is_some_and(|id| id != conflict.id)
                || !self.activation_target_legal(actor, source, ability, None, Some(&conflict.id))?
            {
                continue;
            }
            let mut blankable = false;
            for id in self.participant_weapons(&conflict.id)? {
                let weapon = self.instance(&id)?;
                if !self.host_text_blanked(weapon)? && !self.reader().card_irrevocable(weapon)? {
                    blankable = true;
                    break;
                }
            }
            if blankable {
                candidates.push(conflict.id.clone());
            }
        }
        if candidates.is_empty() {
            return Ok(Some(Vec::new()));
        }
        match self.measure_weapon_suppression(actor, source, price, ability, &candidates) {
            Err(EngineError::Rejected(_)) => Ok(None),
            other => other.map(Some),
        }
    }

    fn measure_weapon_suppression(
        &self,
        actor: &str,
        source: &CardInstance,
        price: f64,
        ability: super::activation_options::Supported<'_>,
        candidates: &[String],
    ) -> EngineResult<Vec<Value>> {
        let base = self.planning_world(actor)?;
        let ability_cost = self.activation_cost(actor, source, ability)?;
        let mut payments = Vec::new();
        if source.zone == ZoneName::Hand {
            let seat = faction(&self.state, actor)?;
            let definition = self.def(source)?;
            for sponsor in self.sponsorship_sponsors(seat, source)? {
                let cost = self.sponsor_instance_cost(seat, source, None, Some(&sponsor.id), 0.0)?;
                if let Price::Cost(quoted) = cost
                    && self.sponsor_affordable(seat, source, sponsor, Some(cost))?
                {
                    let named = js::truthy_number(self.named_sponsor_discount(sponsor, &definition)?);
                    payments.push(Payment {
                        price: self.sponsor_payable(seat, &definition, quoted)?,
                        sponsor: Some(sponsor.id.clone()),
                        rotation: (!named).then(|| sponsor.id.clone()),
                    });
                }
            }
            if let Price::Cost(quoted) = self.sponsor_instance_cost(seat, source, None, Some("faction"), 0.0)?
                && self.faction_may_sponsor(seat, source)?
                && self.sponsor_payable(seat, &definition, quoted)? <= self.payment_spendable(seat)?
            {
                payments.push(Payment {
                    price: self.sponsor_payable(seat, &definition, quoted)?,
                    sponsor: Some("faction".to_owned()),
                    rotation: None,
                });
            }
        } else {
            payments.push(Payment { price, sponsor: None, rotation: None });
        }
        let mut out = Vec::new();
        for conflict_id in candidates {
            for payment in &payments {
                let mut q = base.what_if_world(actor);
                if source.zone == ZoneName::Hand {
                    let card = q.instance_mut(&source.id)?;
                    card.zone = ZoneName::Support;
                    card.face_down = false;
                    if let Some(rotation) = &payment.rotation {
                        q.instance_mut(rotation)?.rotated = true;
                        q.planned(|q| q.begin_card_action(rotation, "sponsor"))?;
                    }
                }
                if let Some(row) = weapon_quote(&mut q, actor, &source.id, conflict_id, ability_cost, payment)? {
                    out.push(row);
                }
            }
        }
        Ok(out)
    }
}

fn weapons_conflict<'a>(q: &'a Engine, id: &str) -> EngineResult<&'a ConflictState> {
    q.state.conflicts.iter().find(|conflict| conflict.id == id)
        .ok_or(EngineError::Invariant("weaponSuppressionPreviews: a conflict"))
}

/// The ability total of each active faction's in-play cards.
fn ability_totals(q: &Engine) -> EngineResult<Vec<(String, f64)>> {
    let mut totals = Vec::new();
    for seat in active_factions(&q.state) {
        totals.push((seat.seat_id.clone(), seat_ability_total(q, &seat.seat_id)?));
    }
    Ok(totals)
}

fn seat_ability_total(q: &Engine, seat: &str) -> EngineResult<f64> {
    let mut total = 0.0;
    for card in controlled(&q.state.instances, seat) {
        if !q.in_play(card) {
            continue;
        }
        let definition = q.def(card)?;
        for ability in ABILITIES {
            total += q.reader().current_ability(card, &definition, ability)?;
        }
    }
    Ok(total)
}

fn conflict_margin(q: &Engine, conflict_id: &str) -> EngineResult<Option<f64>> {
    let conflict = weapons_conflict(q, conflict_id)?;
    let Some(strength) = q.public_conflict_strength(conflict)? else {
        return Ok(None);
    };
    let field = |key: &str| strength.get(key).and_then(Value::as_f64).unwrap_or(0.0);
    Ok(Some(field("support") - field("opposition")))
}

/// `returned` in TypeScript: the damage `victim` would deal back to `attacker`.
fn returned_damage(q: &mut Engine, conflict_id: &str, attacker: &str, victim: &str) -> EngineResult<f64> {
    let conflict = weapons_conflict(q, conflict_id)?;
    let Some(entry) = conflict.commitments.iter().find(|entry| {
        entry.instance_id == victim
            && matches!(
                entry.role,
                CommitmentRole::Support | CommitmentRole::Oppose | CommitmentRole::Attack | CommitmentRole::Participant
            )
            && action_active(&q.state, entry.card_action_id.as_deref())
    }) else {
        return Ok(0.0);
    };
    let (source_ability, half) = (entry.source_ability, entry.half_contribution == Some(true));
    let kind = ability_named(&conflict.r#type)
        .ok_or(EngineError::Invariant("weaponSuppressionPreviews: a conflict ability"))?;
    let (a, t) = (q.instance(attacker)?, q.instance(victim)?);
    let base = q.outgoing_damage(t, source_ability)?;
    let amount = (if half { (base / 2.0).ceil() } else { base })
        + q.strife_attack_damage(t, Some(a))?
        + q.attack_outgoing_bonus(t)?
        + q.character_attack_modifier(t, Some(a), Some(kind.into()), false, true)?;
    let proposal = q.attack_damage_proposal(victim, attacker, amount, kind, false, false)?;
    let (a, t) = (q.instance(attacker)?, q.instance(victim)?);
    q.attack_packet_amount(Packet::of(&proposal), a, Some(t))
}

fn weapon_quote(
    q: &mut Engine,
    actor: &str,
    source_id: &str,
    conflict_id: &str,
    ability_cost: f64,
    payment: &Payment,
) -> EngineResult<Option<Value>> {
    let Some(before) = conflict_margin(q, conflict_id)? else {
        return Ok(None);
    };
    let strengths = ability_totals(q)?;
    let mut pairs = Vec::new();
    {
        let conflict = weapons_conflict(q, conflict_id)?;
        for attacker in q.state.instances.values() {
            if !q.in_play(attacker)
                || q.def(attacker)?.primary_type != crate::model::CardType::Character
                || attacker.rotated
                || attacker.neutralized
            {
                continue;
            }
            for target in q.attack_targets(attacker, conflict, &attacker.controller_seat)? {
                if (attacker.controller_seat == actor) != (target.controller_seat == actor) {
                    pairs.push((attacker.id.clone(), target.id.clone()));
                }
            }
        }
    }
    let mut previous = Vec::new();
    for (attacker, victim) in pairs {
        let amount = returned_damage(q, conflict_id, &attacker, &victim)?;
        let threshold = q.neutralization_threshold(q.instance(&attacker)?)?;
        previous.push(Exchange { attacker, victim, amount, threshold });
    }
    let op: EffectOp = serde_json::from_value(json!({ "op": "suppressTextUntilEot", "anyCard": true }))
        .map_err(|error| EngineError::Unrepresentable(format!("a suppression op: {error}")))?;
    for weapon in q.participant_weapons(conflict_id)? {
        q.planned(|q| q.apply_ops(actor, source_id, std::slice::from_ref(&op), &[weapon]))?;
    }
    q.planned(Engine::reconcile_provided_host_marks)?;
    let Some(after) = conflict_margin(q, conflict_id)? else {
        return Ok(None);
    };
    let (mut own_damage, mut enemy_damage, mut own_saved, mut enemy_saved) = (0.0_f64, 0.0_f64, 0.0_f64, 0.0_f64);
    for pair in &previous {
        let still = {
            let conflict = weapons_conflict(q, conflict_id)?;
            let attacker = q.instance(&pair.attacker)?;
            q.attack_targets(attacker, conflict, &attacker.controller_seat)?
                .iter()
                .any(|target| target.id == pair.victim)
        };
        if !still {
            continue;
        }
        let now = returned_damage(q, conflict_id, &pair.attacker, &pair.victim)?;
        let attacker = q.instance(&pair.attacker)?;
        let damage = attacker.normal_damage as f64;
        let saved = pair.amount - now;
        let avoided = if damage + pair.amount >= pair.threshold && damage + now < q.neutralization_threshold(attacker)? {
            1.0
        } else {
            0.0
        };
        if attacker.controller_seat == actor {
            own_damage = js::max(own_damage, saved);
            own_saved = js::max(own_saved, avoided);
        } else {
            enemy_damage = js::max(enemy_damage, saved);
            enemy_saved = js::max(enemy_saved, avoided);
        }
    }
    let loss = |q: &Engine, seat: &str| -> EngineResult<f64> {
        let old = strengths.iter().find(|(id, _)| id == seat).map_or(0.0, |(_, total)| *total);
        Ok(old - seat_ability_total(q, seat)?)
    };
    let mut enemy_loss = 0.0;
    let seats: Vec<String> = active_factions(&q.state).map(|seat| seat.seat_id.clone()).collect();
    for seat in seats.iter().filter(|seat| seat.as_str() != actor) {
        enemy_loss += loss(q, seat)?;
    }
    let mut row = Map::new();
    row.insert("conflictId".to_owned(), json!(conflict_id));
    row.insert("influenceCost".to_owned(), num(payment.price + ability_cost));
    if let Some(sponsor) = &payment.sponsor {
        row.insert("sponsorRef".to_owned(), json!(sponsor));
    }
    if let Some(rotation) = &payment.rotation {
        row.insert("rotationRef".to_owned(), json!(rotation));
    }
    row.insert("beforeMargin".to_owned(), num(before));
    row.insert("afterMargin".to_owned(), num(after));
    row.insert("ownDamageAvoided".to_owned(), num(own_damage));
    row.insert("enemyDamageAvoided".to_owned(), num(enemy_damage));
    row.insert("ownNeutralizationsAvoided".to_owned(), num(own_saved));
    row.insert("enemyNeutralizationsAvoided".to_owned(), num(enemy_saved));
    row.insert("ownLoss".to_owned(), num(loss(q, actor)?));
    row.insert("enemyLoss".to_owned(), num(enemy_loss));
    Ok(Some(Value::Object(row)))
}
