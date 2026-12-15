//! The Drakh Entire: its Inner Circle exchange paid in Chaos, its batch of Drakh/Pawn actions,
//! its contextual control quotes, and the Chaos movement after a Drakh action.
use super::{
    Engine,
    action_options::activated_of,
    activation_options::supported,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction},
    protection_previews::{integral, measured_control_delta},
    sponsor_costs::Price,
};
use crate::model::{CardInstance, CardType, PendingChoice, ZoneName};
use serde_json::{Map, Value, json};

/// One `drakhExchangePairs` entry: demote `down`, promote `up`, for `cost` Chaos.
pub(crate) struct DrakhPair {
    pub(crate) down: String,
    pub(crate) down_generation: i64,
    pub(crate) up: String,
    pub(crate) up_generation: i64,
    pub(crate) cost: i64,
}

/// The `contextualControlPreviews` filter of a Drakh quote.
#[derive(Default, Clone, Copy)]
pub(crate) struct DrakhQuote<'a> {
    pub(crate) chaos: bool,
    pub(crate) exchange: bool,
    pub(crate) target_id: Option<&'a str>,
    pub(crate) down_id: Option<&'a str>,
    pub(crate) up_id: Option<&'a str>,
}

/// A Drakh plan: a boost (`targetRef`), an exchange (`downRef`, `upRef`) or a Chaos move.
enum DrakhPlan {
    Boost(String),
    Exchange(String, String),
    Chaos(String),
}

struct DrakhPayment {
    sponsor: Option<String>,
    rotation: Option<String>,
    cost: f64,
}

fn rejected<T>(message: &str) -> EngineResult<T> {
    Err(EngineError::Rejected(message.to_owned()))
}

impl Engine {
    // ts: Engine.drakhSourceReady, its group kind
    pub(crate) fn drakh_group_ready(&self, actor: &str, source: &CardInstance) -> EngineResult<bool> {
        Ok(source.controller_seat == actor
            && self.in_play(source)
            && !source.face_down
            && !source.rotated
            && !source.neutralized
            && source.neutralized_at_turn != Some(self.state.turn)
            && self.behavior(source)?.is_some_and(|b| b.group.as_ref().is_some_and(|g| g.drakh_entire == Some(true)))
            && !self.host_text_blanked(source)?
            && self.can_rotate_card_for_cost(source)?
            && !self.action_banned(source, "activate:default")?
            && self.payment_spendable(faction(&self.state, actor)?)? >= self.host_rotate_influence_cost(source)?)
    }

    // ts: Engine.drakhExchangePairs
    pub(crate) fn drakh_exchange_pairs(&self, actor: &str) -> EngineResult<Vec<DrakhPair>> {
        let mut own = Vec::new();
        let mut chaos = 0;
        for card in controlled(&self.state.instances, actor) {
            if !self.in_play(card) {
                continue;
            }
            chaos += card.chaos;
            let definition = self.def(card)?;
            if definition.primary_type == CardType::Character
                && self.loyal_to(card, Some("Drakh"))?
                && !definition.undefined_influence_cost.unwrap_or(false)
                && let Some(cost) = definition.printed_cost
            {
                own.push((card, cost));
            }
        }
        let ambassador = faction(&self.state, actor)?.ambassador_instance_id.clone();
        let mut pairs = Vec::new();
        for (down, down_cost) in &own {
            if down.zone != ZoneName::InnerCircle || ambassador.as_deref() == Some(down.id.as_str()) {
                continue;
            }
            for (up, up_cost) in &own {
                if up.zone == ZoneName::Support
                    && !up.neutralized
                    && !up.rotated
                    && up.neutralized_at_turn != Some(self.state.turn)
                    && (!self.promotion_restriction(up)? || self.promotion_permission(up)?)
                {
                    let cost = (up_cost - down_cost).max(0);
                    if cost <= chaos {
                        pairs.push(DrakhPair {
                            down: down.id.clone(),
                            down_generation: down.entry_generation,
                            up: up.id.clone(),
                            up_generation: up.entry_generation,
                            cost,
                        });
                    }
                }
            }
        }
        Ok(pairs)
    }

    // ts: Engine.drakhBatchActions
    /// `quotes` off leaves out the contextual control quotes, for a legality check.
    pub(crate) fn drakh_batch_actions(&self, actor: &str, quotes: bool) -> EngineResult<Vec<Value>> {
        let mut options = Vec::new();
        for source in self.state.instances.values() {
            if self.drakh_group_ready(actor, source)? && !self.drakh_exchange_pairs(actor)?.is_empty() {
                let mut option = Map::new();
                option.insert("id".to_owned(), json!(format!("drakh-exchange:{}:{}", source.id, source.entry_generation)));
                if quotes
                    && let Some(quotes) = self.drakh_control_previews(
                        actor,
                        source,
                        DrakhQuote { exchange: true, ..DrakhQuote::default() },
                    )?
                {
                    option.insert("contextualControl".to_owned(), json!(quotes));
                }
                option.insert(
                    "label".to_owned(),
                    json!(format!("Rotate {}: exchange Drakh Inner Circle positions", self.def(source)?.name)),
                );
                options.push(Value::Object(option));
            }
            if let Some(option) = self.drakh_pawn_conflict_option(actor, source)? {
                options.push(option);
            }
            if self.pawn_rotation_legal(actor, source)? {
                self.push_pawn_options(actor, source, &mut options)?;
            }
        }
        options.extend(self.drakh_first_conflict_options(actor)?);
        Ok(options)
    }

    // ts: Engine.beginDrakhBatchAction, for an exchange
    pub(crate) fn begin_drakh_exchange(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        if !self.drakh_batch_actions(actor, false)?.iter().any(|entry| entry.get("id").and_then(Value::as_str) == Some(option)) {
            return rejected("That Drakh/Pawn action is no longer legal.");
        }
        let mut parts = option.split(':').skip(1);
        let (Some(id), Some(generation)) = (parts.next(), parts.next()) else {
            return rejected("That source entry changed.");
        };
        let source = self.state.instances.get(id)
            .filter(|card| generation.parse::<i64>().ok() == Some(card.entry_generation))
            .ok_or_else(|| EngineError::Rejected("That source entry changed.".to_owned()))?
            .clone();
        let mut candidates: Vec<(String, i64)> = Vec::new();
        for pair in self.drakh_exchange_pairs(actor)? {
            if !candidates.iter().any(|(id, _)| *id == pair.down) {
                candidates.push((pair.down, pair.down_generation));
            }
        }
        let mut options = Vec::new();
        let mut entries = Map::new();
        for (id, generation) in &candidates {
            let mut entry = Map::new();
            entry.insert("id".to_owned(), json!(id));
            let quote = DrakhQuote { exchange: true, down_id: Some(id), ..DrakhQuote::default() };
            if let Some(quotes) = self.drakh_control_previews(actor, &source, quote)? {
                entry.insert("contextualControl".to_owned(), json!(quotes));
            }
            entry.insert("label".to_owned(), json!(self.def(self.instance(id)?)?.name));
            options.push(Value::Object(entry));
            entries.insert(id.clone(), json!(generation));
        }
        let resume = Map::from_iter([
            ("flow".to_owned(), json!("drakh-exchange")),
            ("stage".to_owned(), json!("demote")),
            ("sourceId".to_owned(), json!(source.id)),
            ("generation".to_owned(), json!(source.entry_generation)),
            ("entries".to_owned(), Value::Object(entries)),
        ]);
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": "Choose the Drakh character to demote.",
            "publicPrompt": format!("{} is choosing an exchange.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishDrakhExchange
    pub(crate) fn finish_drakh_exchange(&mut self, actor: &str, id: &str, pending: &PendingChoice) -> EngineResult<()> {
        let data = &pending.resume;
        let source_id = data.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let Some(source) = self.state.instances.get(&source_id).cloned() else {
            return rejected("That exchange source changed.");
        };
        if data.get("generation").and_then(Value::as_i64) != Some(source.entry_generation)
            || !self.drakh_group_ready(actor, &source)?
        {
            return rejected("That exchange source changed.");
        }
        let stage = data.get("stage").and_then(Value::as_str).unwrap_or("");
        let pairs = self.drakh_exchange_pairs(actor)?;
        let entry = |key: &str| data.get("entries").and_then(|entries| entries.get(key)).and_then(Value::as_i64);
        if stage == "demote" {
            let choices: Vec<&DrakhPair> = pairs.iter()
                .filter(|pair| pair.down == id && Some(pair.down_generation) == entry(id))
                .collect();
            let Some(first) = choices.first() else {
                return rejected("That Drakh cannot be demoted.");
            };
            let down_generation = first.down_generation;
            let mut options = Vec::new();
            let mut entries = Map::new();
            for pair in &choices {
                let mut option = Map::new();
                option.insert("id".to_owned(), json!(pair.up));
                let quote = DrakhQuote { exchange: true, down_id: Some(id), up_id: Some(&pair.up), ..DrakhQuote::default() };
                if let Some(quotes) = self.drakh_control_previews(actor, &source, quote)? {
                    option.insert("contextualControl".to_owned(), json!(quotes));
                }
                option.insert("label".to_owned(), json!(format!("{}: {} Chaos", self.def(self.instance(&pair.up)?)?.name, pair.cost)));
                options.push(Value::Object(option));
                entries.insert(pair.up.clone(), json!(pair.up_generation));
            }
            let mut resume: Map<String, Value> = data.iter().map(|(key, value)| (key.clone(), value.clone())).collect();
            resume.insert("stage".to_owned(), json!("promote"));
            resume.insert("down".to_owned(), json!(id));
            resume.insert("downGeneration".to_owned(), json!(down_generation));
            resume.insert("entries".to_owned(), Value::Object(entries));
            let choice = self.choice(json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Choose the Drakh character to promote.",
                "publicPrompt": format!("{} is choosing the other Drakh.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }), resume)?;
            self.prompt(choice);
            return Ok(());
        }
        let up = if stage == "promote" {
            id.to_owned()
        } else {
            data.get("up").and_then(Value::as_str).unwrap_or("").to_owned()
        };
        let up_generation = if stage == "promote" { entry(id) } else { data.get("upGeneration").and_then(Value::as_i64) };
        let down = data.get("down").and_then(Value::as_str);
        let down_generation = data.get("downGeneration").and_then(Value::as_i64);
        let Some(pair) = pairs.iter().find(|pair| {
            Some(pair.down.as_str()) == down && Some(pair.down_generation) == down_generation
                && pair.up == up && Some(pair.up_generation) == up_generation
        }) else {
            return rejected("That exchange pair changed.");
        };
        // (id, generation, amount)
        let mut paid: Vec<(String, i64, i64)> = Vec::new();
        for payment in data.get("payments").and_then(Value::as_array).into_iter().flatten() {
            paid.push((
                payment.get("id").and_then(Value::as_str).unwrap_or("").to_owned(),
                payment.get("generation").and_then(Value::as_i64).unwrap_or(-1),
                payment.get("amount").and_then(Value::as_i64).unwrap_or(0),
            ));
        }
        let paid_from = |paid: &[(String, i64, i64)], id: &str| -> i64 {
            paid.iter().filter(|(payer, _, _)| payer == id).map(|(_, _, amount)| amount).sum()
        };
        let total = |paid: &[(String, i64, i64)]| -> i64 { paid.iter().map(|(_, _, amount)| amount).sum() };
        if stage == "pay" {
            let mut parts = id.split(':').skip(1);
            let (payer_id, amount, generation) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""), parts.next().unwrap_or(""));
            let n = amount.parse::<f64>().ok();
            let remaining = pair.cost - total(&paid);
            let payer = self.state.instances.get(payer_id);
            let valid = match (payer, n) {
                (Some(payer), Some(n)) => {
                    payer.controller_seat == actor
                        && self.in_play(payer)
                        && generation.parse::<f64>().ok() == Some(payer.entry_generation as f64)
                        && n.fract() == 0.0
                        && n > 0.0
                        && n <= remaining as f64
                        && (payer.chaos - paid_from(&paid, payer_id)) as f64 >= n
                }
                _ => false,
            };
            let Some(payer) = payer.filter(|_| valid) else {
                return rejected("That Chaos payment changed.");
            };
            paid.push((payer.id.clone(), payer.entry_generation, super::helpers::safe_integer(n.unwrap_or(0.0), "a Chaos payment")?));
        }
        for (payer_id, generation, _) in &paid {
            let valid = self.state.instances.get(payer_id).is_some_and(|payer| {
                payer.entry_generation == *generation
                    && payer.controller_seat == actor
                    && self.in_play(payer)
                    && payer.chaos >= paid_from(&paid, payer_id)
            });
            if !valid {
                return rejected("A selected Chaos source changed.");
            }
        }
        let remaining = pair.cost - total(&paid);
        if remaining < 0 {
            return rejected("The exchange price changed.");
        }
        let (down, up) = (pair.down.clone(), pair.up.clone());
        let (up_id, up_generation) = (pair.up.clone(), pair.up_generation);
        if remaining > 0 {
            let mut options = Vec::new();
            for card in controlled(&self.state.instances, actor) {
                if !self.in_play(card) {
                    continue;
                }
                let count = remaining.min(card.chaos - paid_from(&paid, &card.id));
                for i in 0..count.max(0) {
                    options.push((
                        format!("pay:{}:{}:{}", card.id, i + 1, card.entry_generation),
                        format!("Spend {} Chaos from {}", i + 1, self.def(card)?.name),
                    ));
                }
            }
            if options.is_empty() {
                return rejected("Not enough Chaos.");
            }
            let quote = DrakhQuote { exchange: true, down_id: Some(&down), up_id: Some(&up), ..DrakhQuote::default() };
            let quotes = self.drakh_control_previews(actor, &source, quote)?;
            let options: Vec<Value> = options.into_iter().map(|(id, label)| {
                let mut option = Map::new();
                option.insert("id".to_owned(), json!(id));
                option.insert("label".to_owned(), json!(label));
                if let Some(quotes) = &quotes {
                    let kept: Vec<&Value> = quotes.iter().filter(|quote| {
                        quote.get("paymentIds").and_then(Value::as_array)
                            .is_some_and(|ids| ids.iter().any(|entry| entry.as_str() == Some(id.as_str())))
                    }).collect();
                    option.insert("contextualControl".to_owned(), json!(kept));
                }
                Value::Object(option)
            }).collect();
            let mut resume: Map<String, Value> = data.iter().map(|(key, value)| (key.clone(), value.clone())).collect();
            resume.insert("stage".to_owned(), json!("pay"));
            resume.insert("up".to_owned(), json!(up_id));
            resume.insert("upGeneration".to_owned(), json!(up_generation));
            let payments: Vec<Value> = paid.iter()
                .map(|(id, generation, amount)| json!({"id": id, "generation": generation, "amount": amount}))
                .collect();
            resume.insert("payments".to_owned(), json!(payments));
            let choice = self.choice(json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": format!("Choose sources for {remaining} more Chaos Tokens."),
                "publicPrompt": format!("{} is paying Chaos.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }), resume)?;
            self.prompt(choice);
            return Ok(());
        }
        self.rotate_for_cost(&source.id, actor)?;
        self.begin_card_action(&source.id, "drakh-exchange")?;
        for (payer_id, _, amount) in &paid {
            if let Some(payer) = self.state.instances.get_mut(payer_id) {
                payer.chaos -= amount;
            }
        }
        self.move_zone(&down, ZoneName::Support)?;
        self.move_zone(&up, ZoneName::InnerCircle)?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.finishChaos
    /// `<from>:<to>` moves 1 token, `<from>:<to>:<n>` moves n, `decline` moves none (R1 p. 34).
    pub(crate) fn finish_chaos(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        if option == "decline" {
            return Ok(());
        }
        let mut parts = option.split(':');
        let (from, to) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
        let count = match parts.next() {
            Some(text) => text.parse::<i64>().ok().filter(|count| *count >= 1),
            None => Some(1),
        };
        let destination_ok = match self.state.instances.get(to) {
            Some(card) => {
                card.controller_seat == actor && self.in_play(card) && self.race(card)?.as_deref() == Some("Drakh")
            }
            None => false,
        };
        let legal = count.filter(|count| {
            from != to
                && destination_ok
                && self.state.instances.get(from).is_some_and(|card| card.controller_seat == actor && self.in_play(card) && card.chaos >= *count)
        });
        let Some(count) = legal else {
            return rejected("That Chaos movement is not legal.");
        };
        if let Some(card) = self.state.instances.get_mut(from) {
            card.chaos -= count;
        }
        if let Some(card) = self.state.instances.get_mut(to) {
            card.chaos += count;
        }
        Ok(())
    }

    // ts: Engine.contextualControlPreviews, with no mode
    pub(crate) fn contextual_control_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        target_id: Option<&str>,
    ) -> EngineResult<Option<Vec<Value>>> {
        let id = self.behavior(source)?.map(|behavior| behavior.id.clone());
        match id.as_deref() {
            Some("character.shal-mayan" | "event.hour-of-the-wolf") => {
                self.ready_action_control_previews(actor, source, target_id)
            }
            Some("group.drakh-entire") => {
                self.drakh_control_previews(actor, source, DrakhQuote { target_id, ..DrakhQuote::default() })
            }
            _ => self.event_control_previews(actor, source, target_id),
        }
    }

    // ts: Engine.contextualControlPreviews, for the Drakh Entire and a Chaos choice
    /// `None` is `undefined`: a rejected preparation drops every quote, as TypeScript's outer `catch`.
    pub(crate) fn drakh_control_previews(
        &self,
        actor: &str,
        source: &CardInstance,
        quote: DrakhQuote<'_>,
    ) -> EngineResult<Option<Vec<Value>>> {
        let drakh = quote.chaos
            || self.behavior(source)?.is_some_and(|behavior| behavior.id == "group.drakh-entire");
        if self.context.planning_actor.is_some() || !drakh || !self.public_development_quote_safe() {
            return Ok(None);
        }
        match self.measure_drakh_control(actor, source, quote) {
            Err(EngineError::Rejected(_)) => Ok(None),
            other => other.map(Some),
        }
    }

    fn measure_drakh_control(&self, actor: &str, source: &CardInstance, quote: DrakhQuote<'_>) -> EngineResult<Vec<Value>> {
        let hand = !quote.chaos && source.zone == ZoneName::Hand;
        let mut initial = self.planning_world(actor)?;
        initial.context.planning_actor = None;
        let base = initial.what_if_world(actor);
        let before = initial.measured_with_recruits(actor, false)?;
        let mut payments = Vec::new();
        if hand {
            let seat = faction(&self.state, actor)?;
            let definition = self.def(source)?;
            for sponsor in self.sponsorship_sponsors(seat, source)? {
                let price = self.sponsor_instance_cost(seat, source, None, Some(&sponsor.id), 0.0)?;
                if let Price::Cost(cost) = price
                    && self.sponsor_affordable(seat, source, sponsor, Some(price))?
                {
                    let free = crate::model::js::truthy_number(self.named_sponsor_discount(sponsor, &definition)?);
                    payments.push(DrakhPayment {
                        sponsor: Some(sponsor.id.clone()),
                        rotation: (!free).then(|| sponsor.id.clone()),
                        cost: self.sponsor_payable(seat, &definition, cost)?,
                    });
                }
            }
            if let Price::Cost(cost) = self.sponsor_instance_cost(seat, source, None, Some("faction"), 0.0)?
                && self.faction_may_sponsor(seat, source)?
                && self.sponsor_payable(seat, &definition, cost)? <= self.payment_spendable(seat)?
            {
                payments.push(DrakhPayment {
                    sponsor: Some("faction".to_owned()),
                    rotation: None,
                    cost: self.sponsor_payable(seat, &definition, cost)?,
                });
            }
        } else {
            payments.push(DrakhPayment { sponsor: None, rotation: None, cost: 0.0 });
        }
        payments.sort_by(|a, b| a.cost.total_cmp(&b.cost));
        let mut out = Vec::new();
        let mut visited = 0;
        for payment in payments.into_iter().take(3) {
            let mut prepared = base.what_if_world(actor);
            let spent = prepared.paid_influence(actor)?;
            let mut entry_followups: Vec<Value> = Vec::new();
            if hand {
                let sponsor = payment.sponsor.as_deref().unwrap_or("");
                prepared.planned(|prepared| prepared.finish_sponsor(actor, &source.id, sponsor, actor))?;
                let mut entered: Option<Engine> = None;
                prepared.replacement_followup_branches(actor, 1, &mut |settled, steps| {
                    entered = Some(settled.clone());
                    entry_followups.extend(steps.iter().cloned());
                    Ok(())
                })?;
                let Some(entered) = entered else { continue };
                prepared = entered;
            }
            if prepared.state.pending.is_some() {
                continue;
            }
            let mut plans = Vec::new();
            if quote.chaos {
                if let Some(pending) = self.state.pending.as_ref()
                    && pending.chooser_seat == actor
                    && pending.flow() == Some("chaos")
                {
                    for option in pending.options.iter()
                        .filter(|option| quote.target_id.is_none_or(|wanted| wanted == option.id))
                        .take(8)
                    {
                        plans.push(DrakhPlan::Chaos(option.id.clone()));
                    }
                }
            } else {
                let card = prepared.instance(&source.id)?.clone();
                let behavior = prepared.behavior(&card)?;
                let activation = behavior.as_deref().and_then(|b| activated_of(b)).cloned();
                if let Some(activation) = &activation
                    && !quote.exchange
                    && prepared.shared_activation_available(actor, &card, activation)?
                {
                    for target in controlled(&prepared.state.instances, actor) {
                        if quote.target_id.is_none_or(|wanted| wanted == target.id)
                            && prepared.activation_target_legal(actor, &card, supported(activation)?, Some(target), Some(&target.id))?
                        {
                            plans.push(DrakhPlan::Boost(target.id.clone()));
                        }
                    }
                }
                if prepared.drakh_group_ready(actor, &card)? && quote.target_id.is_none() {
                    for pair in prepared.drakh_exchange_pairs(actor)? {
                        if quote.down_id.is_none_or(|wanted| wanted == pair.down)
                            && quote.up_id.is_none_or(|wanted| wanted == pair.up)
                        {
                            plans.push(DrakhPlan::Exchange(pair.down, pair.up));
                        }
                    }
                }
            }
            for plan in plans {
                visited += 1;
                if visited > 12 {
                    break;
                }
                let mut q = prepared.what_if_world(actor);
                let chaos = |world: &Engine| -> i64 {
                    controlled(&world.state.instances, actor).filter(|c| world.in_play(c)).map(|c| c.chaos).sum()
                };
                let chaos_before = chaos(&q);
                let mut rotations: Vec<String> = payment.rotation.iter().cloned().collect();
                let mut payment_ids: Vec<String> = Vec::new();
                let started = match &plan {
                    DrakhPlan::Chaos(option) => q.planned(|q| q.finish_chaos(actor, option)),
                    DrakhPlan::Boost(target) => {
                        rotations.push(source.id.clone());
                        let card = q.instance(&source.id)?.clone();
                        let behavior = q.behavior(&card)?;
                        match behavior.as_deref().and_then(|b| activated_of(b)).cloned() {
                            Some(activation) => q.planned(|q| q.finish_activate(actor, &source.id, Some(target), &activation, None)),
                            None => rejected("The Drakh boost changed."),
                        }
                    }
                    DrakhPlan::Exchange(down, up) => {
                        rotations.push(source.id.clone());
                        q.planned(|q| q.walk_drakh_exchange(actor, &source.id, down, up, &mut payment_ids))
                    }
                };
                let source_ref = match &plan {
                    DrakhPlan::Chaos(option) => option.split(':').next().unwrap_or("").to_owned(),
                    DrakhPlan::Boost(_) | DrakhPlan::Exchange(..) => source.id.clone(),
                };
                let target = match &plan {
                    DrakhPlan::Boost(target) | DrakhPlan::Chaos(target) => target.clone(),
                    DrakhPlan::Exchange(_, up) => up.clone(),
                };
                let walked = started.and_then(|()| {
                    q.replacement_followup_branches(actor, 3, &mut |settled, followups| {
                        let after = settled.measured_with_recruits(actor, false)?;
                        let seat = faction(&settled.state, actor)?;
                        let mut entry = Map::new();
                        match &plan {
                            DrakhPlan::Boost(target) => {
                                entry.insert("kind".to_owned(), json!("drakh-boost"));
                                entry.insert("targetRef".to_owned(), json!(target));
                            }
                            DrakhPlan::Exchange(down, up) => {
                                entry.insert("kind".to_owned(), json!("drakh-exchange"));
                                entry.insert("downRef".to_owned(), json!(down));
                                entry.insert("upRef".to_owned(), json!(up));
                            }
                            DrakhPlan::Chaos(option) => {
                                entry.insert("kind".to_owned(), json!("chaos"));
                                entry.insert("targetRef".to_owned(), json!(option));
                            }
                        }
                        entry.insert("sourceRef".to_owned(), json!(source_ref));
                        if let Some(sponsor) = &payment.sponsor {
                            entry.insert("sponsorRef".to_owned(), json!(sponsor));
                        }
                        entry.insert("paymentIds".to_owned(), json!(payment_ids));
                        entry.insert("influenceCost".to_owned(), json!((seat.applied_influence - seat.temporary_influence - spent).max(0)));
                        entry.insert("chaosCost".to_owned(), json!((chaos_before - chaos(settled)).max(0)));
                        entry.insert("rotationRefs".to_owned(), json!(rotations));
                        entry.insert("recurring".to_owned(), json!(hand));
                        let mut steps = entry_followups.clone();
                        steps.extend(followups.iter().cloned());
                        for (key, value) in control_quote_tail(&before, &after, &target, &steps) {
                            entry.insert(key, value);
                        }
                        out.push(integral(Value::Object(entry)));
                        Ok(())
                    })
                });
                match walked {
                    Ok(()) | Err(EngineError::Rejected(_)) => {}
                    Err(other) => return Err(other),
                }
            }
        }
        Ok(out)
    }

    /// The exchange plan of a quote: begin it, pick both Drakh, then pay from the first sources.
    fn walk_drakh_exchange(&mut self, actor: &str, source: &str, down: &str, up: &str, payment_ids: &mut Vec<String>) -> EngineResult<()> {
        let generation = self.instance(source)?.entry_generation;
        self.begin_drakh_exchange(actor, &format!("drakh-exchange:{source}:{generation}"))?;
        for pick in [down, up] {
            let Some(pending) = self.state.pending.as_ref() else {
                return rejected("The exchange choice ended.");
            };
            let decision = pending.decision_id.clone();
            self.submit_one(actor, &decision, pick)?;
        }
        for _ in 0..32 {
            let Some(pending) = self.state.pending.as_ref() else { break };
            if pending.flow() != Some("drakh-exchange") {
                break;
            }
            let Some(option) = pending.options.iter().find(|option| option.id.starts_with("pay:")) else { break };
            let (decision, option) = (pending.decision_id.clone(), option.id.clone());
            payment_ids.push(option.clone());
            self.submit_one(actor, &decision, &option)?;
        }
        Ok(())
    }

    /// `submitChoice(actor, {decisionId, optionIds: [option]})`, its result unread.
    fn submit_one(&mut self, actor: &str, decision: &str, option: &str) -> EngineResult<()> {
        let mut args = crate::model::JsRecord::new();
        args.insert("decisionId".to_owned(), Value::from(decision))?;
        args.insert("optionIds".to_owned(), Value::from(vec![option]))?;
        self.submit_choice(actor, &args).map(|_| ())
    }
}

/// The measured end of a control quote: `losses`, `outcome`, `conflicts`, `recruits`, `threats`.
fn control_quote_tail(before: &Value, after: &Value, target: &str, followups: &[Value]) -> Vec<(String, Value)> {
    let list = |value: &Value, key: &str| value.get(key).and_then(Value::as_array).cloned().unwrap_or_default();
    let next = list(after, "features");
    let power: Vec<Value> = list(before, "features").iter().map(|row| {
        let now = next.iter().find(|entry| entry.get("seatId") == row.get("seatId"));
        json!({"seatId": row.get("seatId"), "before": row.get("power"), "after": now.and_then(|n| n.get("power")),
            "blockedBefore": row.get("blocked"), "blockedAfter": now.and_then(|n| n.get("blocked"))})
    }).collect();
    let mut outcome = Map::new();
    outcome.insert("power".to_owned(), json!(power));
    if !followups.is_empty() {
        outcome.insert("followups".to_owned(), json!(followups));
    }
    let mut out = vec![("outcome".to_owned(), Value::Object(outcome))];
    out.extend(measured_control_delta(before, after, target));
    let next_recruits = list(after, "recruits");
    let recruits: Vec<Value> = list(before, "recruits").iter().map(|row| {
        let mut quote = Map::new();
        quote.insert("cardRef".to_owned(), row.get("cardRef").cloned().unwrap_or(Value::Null));
        if let Some(cost) = row.get("cost") {
            quote.insert("beforeCost".to_owned(), cost.clone());
        }
        if let Some(cost) = next_recruits.iter().find(|n| n.get("cardRef") == row.get("cardRef")).and_then(|n| n.get("cost")) {
            quote.insert("afterCost".to_owned(), cost.clone());
        }
        Value::Object(quote)
    }).collect();
    out.push(("recruits".to_owned(), json!(recruits)));
    out
}
