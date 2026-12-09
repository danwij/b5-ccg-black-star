//! The `sponsor` answer (gameplay spine, milestone 21): `beginSponsor`, the destination and
//! sponsor prompts and their answers, and `finishSponsor` up to the response window.
//!
//! The price comes from `sponsor_costs.rs` and `sponsor_discounts.rs` and the payment from
//! `card_payment.rs`. Putting the card into play is `entry.rs`; the sponsorship action events are
//! `sponsor_events.rs`. Alternate pricing, shared fleets, free entries, the optional discounts'
//! own prompts and card-specific sponsorships are `Unsupported`.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal},
    sponsor_costs::{Price, js_name},
};
use super::sponsor_events::SponsorReceipt;
use super::sponsor_costs::babylon5_fleet;
use std::collections::BTreeSet;
use crate::model::{
    CardInstanceSponsorshipFactionDestination,
    AbilityName, AgendaBehaviorAgendaRoundPolicy, CardInstance, PendingChoice, CardInstanceSponsorActionMode, CardType,
    ContinuityCardPolicy,
    MarkName, NativeCharacterActionKind, PremonitionReplaysResumeStackType,
    SponsorOrPromote, TurnRuleKind, ZoneName, js,
};
use serde_json::{Map, Value, json};

fn unsupported<T>(path: &'static str) -> EngineResult<T> {
    Err(EngineError::Unsupported(path))
}

fn guard(condition: bool, path: &'static str) -> EngineResult<()> {
    if condition { unsupported(path) } else { Ok(()) }
}

fn rejected<T>(message: impl Into<String>) -> EngineResult<T> {
    Err(EngineError::Rejected(message.into()))
}

fn number(value: f64) -> Value {
    json!(crate::model::JsNumber(value))
}

/// A field of a choice's resume record read as a string.
fn text<'v>(resume: &'v Map<String, Value>, key: &str) -> EngineResult<&'v str> {
    resume
        .get(key)
        .and_then(Value::as_str)
        .ok_or(EngineError::Unsupported("sponsorship: a resume field"))
}

pub(super) fn cancel_alternate_option() -> Value {
    json!({"id":"cancel-alternate","label":"Cancel alternate pricing; keep this action"})
}

impl Engine {
    // ts: Engine.continuityPrompt for the two Observers entry decisions.
    fn prompt_observer_consent(
        &mut self, chooser: &str, source: &str, kind: &str, options: Vec<Value>,
        mut resume: Map<String, Value>,
    ) -> EngineResult<()> {
        let card = self.instance(source)?;
        let name = self.def(card)?.name.clone();
        resume.insert("flow".to_owned(), json!("continuity-card"));
        resume.insert("kind".to_owned(), json!(kind));
        resume.insert("sourceId".to_owned(), json!(source));
        resume.insert("generation".to_owned(), json!(card.entry_generation));
        resume.insert("turn".to_owned(), json!(self.state.turn));
        let choice = self.choice(json!({
            "questionSourceId":source,"chooserSeat":chooser,"kind":"list","optional":false,
            "visibility":"public","prompt":format!("Choose an effect of {name}."),
            "publicPrompt":format!("{} is resolving {name}.",self.name(chooser)),
            "options":options,"min":1,"max":1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    pub(super) fn answer_observer_consent(
        &mut self, actor: &str, kind: &str, option: &str, pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let source = resume.get("sourceId").and_then(Value::as_str)
            .ok_or(EngineError::Invariant("Observers choice source"))?;
        let stale = || EngineError::Rejected("That effect entry expired.".to_owned());
        let sponsor_args = resume.get("sponsorArgs").cloned().ok_or_else(stale)?;
        let (sponsor, instance, destination, host):
            (String, String, Option<String>, Option<String>) = literal(sponsor_args.clone())?;
        let card = self.instance(source)?;
        if instance != source || card.zone != ZoneName::Hand || self.zone_seat(card) != sponsor
            || self.continuity_kind(card)? != Some(ContinuityCardPolicy::Observers)
            || resume.get("generation").and_then(Value::as_i64) != Some(card.entry_generation)
            || resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
        {
            return Err(stale());
        }
        let generation = card.entry_generation;
        if kind == "observer-target" {
            if sponsor != actor || actor == option || faction(&self.state, option)?.eliminated {
                return rejected("Choose another player.");
            }
            self.instance_mut(source)?.continuity_observer_target =
                Some(Box::new(crate::model::CardInstanceContinuityObserverTarget {
                    seat: option.to_owned(), generation, agreed: false,
                }));
            let mut next = Map::new();
            next.insert("eventActor".to_owned(), json!(actor));
            next.insert("sponsorArgs".to_owned(), sponsor_args);
            return self.prompt_observer_consent(option, source, "observer-agree", vec![
                json!({"id":"yes","label":"Allow the Observers"}),
                json!({"id":"no","label":"Decline the Observers"}),
            ], next);
        }
        let target = self.instance_mut(source)?.continuity_observer_target.as_mut()
            .filter(|target| target.seat == actor && target.generation == generation)
            .ok_or_else(|| EngineError::Rejected("That observer invitation changed.".to_owned()))?;
        match option {
            "no" => {
                self.instance_mut(source)?.continuity_observer_target = None;
                self.prompt_action(false)
            }
            "yes" => {
                target.agreed = true;
                self.begin_sponsor_hosted(&sponsor, source, destination.as_deref(), host.as_deref())
            }
            _ => rejected("That observer invitation changed."),
        }
    }

    // ts: Engine.beginSponsor and Engine.beginSponsorWithBudgetQuote
    pub(crate) fn begin_sponsor(
        &mut self,
        actor: &str,
        instance_id: &str,
        destination: Option<&str>,
    ) -> EngineResult<()> {
        self.begin_sponsor_hosted(actor, instance_id, destination, None)
    }

    // ts: Engine.beginSponsorWithBudgetQuote, with its `enhancementHostId`
    pub(crate) fn begin_sponsor_hosted(
        &mut self,
        actor: &str,
        instance_id: &str,
        destination: Option<&str>,
        enhancement_host: Option<&str>,
    ) -> EngineResult<()> {
        self.with_reaction_budget(actor, Some(instance_id), |engine| {
            engine.begin_sponsor_with_budget_quote(actor, instance_id, destination, enhancement_host)
        })
    }

    // ts: Engine.beginSponsorWithBudgetQuote
    fn begin_sponsor_with_budget_quote(
        &mut self,
        actor: &str,
        instance_id: &str,
        destination: Option<&str>,
        enhancement_host: Option<&str>,
    ) -> EngineResult<()> {
        if let Some(card) = self.state.instances.get(instance_id)
            && self.continuity_kind(card)? == Some(ContinuityCardPolicy::Observers)
            && self.zone_seat(card) == actor && card.zone == ZoneName::Hand
            && !card.continuity_observer_target.as_ref().is_some_and(|target| {
                target.agreed && target.generation == card.entry_generation
            })
        {
            let options: Vec<_> = super::helpers::active_factions(&self.state)
                .filter(|seat| seat.seat_id != actor)
                .map(|seat| json!({"id":seat.seat_id,"label":self.name(&seat.seat_id)}))
                .collect();
            if options.is_empty() {
                return rejected("Observers require another willing player.");
            }
            let mut resume = Map::new();
            resume.insert("sponsorArgs".to_owned(), json!([actor, instance_id, destination, enhancement_host]));
            return self.prompt_observer_consent(actor, instance_id, "observer-target", options, resume);
        }
        let resumed = json!([instance_id, destination, enhancement_host]).to_string();
        if self.prepare_dark_legacy(actor, instance_id, "sponsor", &resumed)? {
            return Ok(());
        }
        self.state.acolyte_uses = None;
        self.must_control_hand(actor, instance_id)?;
        if self.copy_entry_drone_prompt(actor, instance_id)? {
            return Ok(());
        }
        let card = self.must_control_hand(actor, instance_id)?;
        let seat = faction(&self.state, actor)?;
        if !self.can_sponsor(seat, card, false, false)? {
            return rejected("That sponsorship is not legal.");
        }
        let behavior = self.behavior(card)?;
        let character = behavior.as_ref().and_then(|b| b.character.as_ref());
        let enhancement = behavior.as_ref().and_then(|b| b.enhancement.as_ref());
        let policy = character.and_then(|c| js_name(&c.character_policy));
        if policy.as_deref() == Some("sprach") {
            return self.finish_sponsor(actor, instance_id, "faction", actor);
        }
        // A card with a chosen faction destination is not asked again.
        if card.sponsorship_faction_destination.is_none() {
            let shared: Vec<(String, i64, String)> = self
                .legal_isa_enhancement_hosts(card)?
                .into_iter()
                .map(|host| Ok((host.id.clone(), host.entry_generation, self.def(host)?.name.clone())))
                .collect::<EngineResult<_>>()?;
            let ancient = self.ancient_sponsorship_available(seat, card)?
                && enhancement.is_none_or(|e| e.attach_to.is_none());
            if !shared.is_empty() || ancient {
                let mut options: Vec<Value> = self
                    .legal_faction_enhancement_targets(card, false)?
                    .iter()
                    .map(|id| json!({"id": format!("faction:{id}"), "label": self.name(id)}))
                    .collect();
                options.extend(shared.iter().map(|(id, _, name)| {
                    json!({"id": format!("relay:{id}"), "label": format!("{name}: all current ISA members")})
                }));
                let hosts: Vec<Value> = shared
                    .iter()
                    .map(|(id, generation, _)| json!({"id": id, "generation": generation}))
                    .collect();
                let mut resume = Map::new();
                resume.insert("flow".to_owned(), json!("faction-enhancement-destination"));
                resume.insert("sourceId".to_owned(), json!(card.id));
                resume.insert("sourceGeneration".to_owned(), json!(card.entry_generation));
                resume.insert("hosts".to_owned(), json!(hosts));
                let choice = self.choice(json!({
                    "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                    "prompt": "Choose the faction enhancement's destination before sponsorship payment.",
                    "publicPrompt": format!("{} is choosing a faction enhancement destination.", self.name(actor)),
                    "options": options, "min": 1, "max": 1,
                }), resume)?;
                self.prompt(choice);
                return Ok(());
            }
        }
        let destination_mark = character.and_then(|c| c.sponsor_into_faction_with_marks.clone());
        let talia = policy.as_deref() == Some("talia");
        if self.sponsorship_host_choice(actor, instance_id, enhancement_host)? {
            return Ok(());
        }
        let seat = faction(&self.state, actor)?;
        let card = self.must_control_hand(actor, instance_id)?;
        guard(talia && card.definition_id != "owner:1448", "beginSponsor: Talia")?;
        let burn = card.sponsor_action_mode == Some(CardInstanceSponsorActionMode::LeadersBurn);
        if destination.is_none() && (burn || destination_mark.is_some() || talia) {
            let printed_race = self.def(card)?.printed_race.clone();
            let mut destinations = Vec::new();
            for entry in self.state.factions.iter().filter(|entry| !entry.eliminated) {
                let allowed = if burn {
                    printed_race.as_deref() == Some(entry.race.as_str())
                } else if let Some(need) = &destination_mark {
                    self.faction_mark_total(entry, need.mark)? > 0.0
                } else {
                    self.talia_destination(actor, &entry.seat_id)?
                };
                if allowed {
                    destinations.push(entry.seat_id.clone());
                }
            }
            return match destinations.as_slice() {
                [] => rejected("No legal destination faction is available."),
                [only] => self.begin_sponsor(actor, instance_id, Some(only)),
                _ => self.prompt_sponsor_destination(actor, instance_id, &destinations),
            };
        }
        let host = card.sponsorship_host_id.as_deref();
        let mut sponsors = Vec::new();
        for sponsor in self.sponsorship_sponsors(seat, card)? {
            if !self.enhancement_sponsor_legal(card, sponsor)? {
                continue;
            }
            let cost = self.sponsor_instance_cost(seat, card, host, Some(&sponsor.id), 0.0)?;
            if self.sponsor_affordable(seat, card, sponsor, Some(cost))? {
                sponsors.push((sponsor, cost));
            }
        }
        let faction_cost = self.sponsor_instance_cost(seat, card, host, Some("faction"), 0.0)?;
        let mut faction_price = None;
        if self.faction_may_sponsor(seat, card)?
            && let Price::Cost(cost) = faction_cost
        {
            let definition = self.def(card)?;
            if self.payment_spendable(seat)? >= self.sponsor_payable(seat, &definition, cost)? {
                faction_price = Some(cost);
            }
        }
        let instance = card.id.clone();
        let target = destination.unwrap_or(actor).to_owned();
        if let Some(price) = faction_price {
            let definition = self.def(card)?;
            let mut preferred = false;
            for (sponsor, cost) in &sponsors {
                preferred |= js::truthy_number(self.named_sponsor_discount(sponsor, &definition)?)
                    || cost.cost().is_some_and(|cost| cost < price);
            }
            if !preferred {
                return self.finish_sponsor(actor, &instance, "faction", &target);
            }
        }
        if sponsors.is_empty() {
            return rejected("No ready Inner Circle character can sponsor.");
        }
        if let ([(only, _)], None) = (sponsors.as_slice(), faction_price) {
            let only = only.id.clone();
            return self.finish_sponsor(actor, &instance, &only, &target);
        }
        let definition = self.def(card)?;
        let mut options = Vec::new();
        let mut costs = Map::new();
        let mut generations = Map::new();
        if let Some(price) = faction_price {
            options.push(json!({
                "id": "faction",
                "influenceCost": number(price),
                "label": format!(
                    "Faction: {} influence; no character rotates",
                    js::number_to_string(price)
                ),
            }));
        }
        for (sponsor, cost) in &sponsors {
            let Some(cost) = cost.cost() else {
                return unsupported("beginSponsor: an illegal affordable price");
            };
            let free = js::truthy_number(self.named_sponsor_discount(sponsor, &definition)?);
            options.push(json!({
                "id": sponsor.id,
                "influenceCost": number(cost),
                "label": format!(
                    "{}: {} influence{}",
                    self.def(sponsor)?.name,
                    js::number_to_string(cost),
                    if free { "; does not rotate" } else { "" }
                ),
            }));
            costs.insert(sponsor.id.clone(), number(cost));
            generations.insert(sponsor.id.clone(), json!(sponsor.entry_generation));
        }
        if let Some(price) = faction_price {
            costs.insert("faction".to_owned(), number(price));
        }
        if card.alternate_price.is_some() {
            options.insert(0, cancel_alternate_option());
        }
        if let Some(quotes) = self.fixed_support_previews(actor, card, None, None)? {
            for option in &mut options {
                let Some(fields) = option.as_object_mut() else { continue; };
                let id = fields.get("id").and_then(Value::as_str);
                let matches: Vec<_> = quotes.iter().filter(|quote|
                    quote.get("sponsorRef").and_then(Value::as_str) == id
                ).collect();
                fields.insert("fixedSupport".to_owned(), json!(matches));
            }
        }
        if let Some(quotes) = self.imperial_sponsor_forecasts(actor, card)? {
            for option in &mut options {
                let Some(fields) = option.as_object_mut() else { continue; };
                let id = fields.get("id").and_then(Value::as_str);
                let matches: Vec<_> = quotes.iter().filter(|quote|
                    quote.get("sponsorRef").and_then(Value::as_str) == id
                ).collect();
                fields.insert("handFiltering".to_owned(), json!(matches));
            }
        }
        if let Some(quotes) = self.contextual_control_previews(actor, card, None)? {
            for option in &mut options {
                let Some(fields) = option.as_object_mut() else { continue; };
                let id = fields.get("id").and_then(Value::as_str);
                let matches: Vec<_> = quotes.iter().filter(|quote|
                    quote.get("sponsorRef").and_then(Value::as_str) == id
                ).collect();
                fields.insert("contextualControl".to_owned(), json!(matches));
            }
        }
        if let Some(quotes) = self.economy_protection_previews(actor, card, None)? {
            for option in &mut options {
                let Some(fields) = option.as_object_mut() else { continue; };
                let id = fields.get("id").and_then(Value::as_str);
                let matches: Vec<_> = quotes.iter().filter(|quote|
                    quote.get("sponsorRef").and_then(Value::as_str) == id
                ).collect();
                fields.insert("economyProtection".to_owned(), json!(matches));
            }
        }
        if let Some(quotes) = self.support_asset_previews(actor, card, card.sponsorship_host_id.as_deref(), false)? {
            for option in &mut options {
                let Some(fields) = option.as_object_mut() else { continue; };
                let id = fields.get("id").and_then(Value::as_str);
                let matches: Vec<_> = quotes.iter().filter(|quote|
                    quote.get("sponsorRef").and_then(Value::as_str) == id
                ).collect();
                fields.insert("supportAssets".to_owned(), json!(matches));
            }
        }
        if let Some(quotes) = self.weapon_suppression_previews(actor, card, 0.0, None)? {
            for option in &mut options {
                let Some(fields) = option.as_object_mut() else { continue; };
                let id = fields.get("id").and_then(Value::as_str);
                let matches: Vec<_> = quotes.iter().filter(|quote|
                    quote.get("sponsorRef").and_then(Value::as_str) == id
                ).collect();
                fields.insert("weaponSuppression".to_owned(), json!(matches));
            }
        }
        if self.behavior(card)?.is_some_and(|b| b.enhancement.as_ref().is_some_and(|e| e.personal_protection == Some(true))) {
            let quotes = self.personal_protection_previews(actor, card, None, false)?.unwrap_or_default();
            for option in &mut options {
                let Some(fields) = option.as_object_mut() else { continue; };
                let id = fields.get("id").and_then(Value::as_str);
                let matches: Vec<_> = quotes.iter().filter(|quote|
                    Some(quote.get("rotationRef").and_then(Value::as_str).unwrap_or("faction")) == id
                ).collect();
                fields.insert("protectionChoices".to_owned(), json!(matches));
            }
        }
        if !self.context.offers_only
            && let Some(assets) = self.asset_opportunity_previews(actor, card, None)?
        {
            for option in &mut options {
                let Some(fields) = option.as_object_mut() else { continue; };
                let id = fields.get("id").and_then(Value::as_str);
                let matches: Vec<_> = assets.iter().filter(|quote| quote.get("sponsorRef").and_then(Value::as_str) == id).collect();
                fields.insert("assetOpportunity".to_owned(), json!(matches));
            }
        }
        if !self.context.offers_only
            && let Some(eye) = self.eye_development_previews(actor, card, card.sponsorship_host_id.as_deref(), false)?
        {
            for option in &mut options {
                let Some(fields) = option.as_object_mut() else { continue; };
                let id = fields.get("id").and_then(Value::as_str);
                let matches: Vec<_> = eye.iter().filter(|quote| quote.get("sponsorRef").and_then(Value::as_str) == id).collect();
                fields.insert("eyeDevelopment".to_owned(), json!(matches));
            }
        }
        let partial = json!({
            "chooserSeat": actor,
            "kind": "sponsor-pick",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose a sponsor. Readiness can matter, so this stays a choice.",
            "publicPrompt": format!("{} is choosing a sponsor.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("sponsor-pick"));
        resume.insert("instanceId".to_owned(), json!(instance));
        resume.insert("sourceGeneration".to_owned(), json!(card.entry_generation));
        resume.insert("sponsorCosts".to_owned(), Value::Object(costs));
        resume.insert("sponsorGenerations".to_owned(), Value::Object(generations));
        resume.insert("destinationSeat".to_owned(), json!(target));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    fn talia_destination(&self, actor: &str, target: &str) -> EngineResult<bool> {
        let own = faction(&self.state, actor)?;
        let destination = faction(&self.state, target)?;
        Ok(!destination.eliminated && (actor == target || (destination.race == "Human"
            && self.faction_mark_total(own, MarkName::Conspiracy)?
                > self.faction_mark_total(destination, MarkName::Conspiracy)?)))
    }

    fn prompt_sponsor_destination(
        &mut self,
        actor: &str,
        instance_id: &str,
        destinations: &[String],
    ) -> EngineResult<()> {
        let options: Vec<Value> = destinations
            .iter()
            .map(|seat| json!({ "id": seat, "label": self.name(seat) }))
            .collect();
        let partial = json!({
            "chooserSeat": actor,
            "kind": "sponsor-destination",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose which faction receives this card.",
            "publicPrompt": format!("{} is choosing a destination faction.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("sponsor-destination"));
        resume.insert("instanceId".to_owned(), json!(instance_id));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, the `sponsor-pick`, `sponsor-destination` and
    // `enhance-faction` flows
    pub(crate) fn finish_sponsor_choice(
        &mut self,
        actor: &str,
        resume: &Map<String, Value>,
        option: &str,
    ) -> EngineResult<()> {
        let flow = resume.get("flow").and_then(Value::as_str);
        if flow == Some("sponsor-location-discount") {
            return self.finish_sponsor_location_discount(actor, resume, option);
        }
        if flow == Some("sponsor-investment") {
            return self.finish_sponsor_investment(actor, resume, option);
        }
        if flow == Some("shadow-upgrade-purge") {
            return self.finish_shadow_upgrade(actor, resume, option);
        }
        if flow == Some("name-vorlon-order") {
            return self.finish_vorlon_order(actor, resume, option);
        }
        let instance_id = text(resume, "instanceId")?.to_owned();
        if option == "cancel-alternate" {
            if let Some(card) = self.state.instances.get_mut(&instance_id) {
                card.alternate_price = None;
            }
            let order = self.turn_order();
            let at = order.iter().position(|seat| seat == actor);
            self.state.cursor =
                at.and_then(|at| i64::try_from(at).ok())
                    .ok_or(EngineError::Invariant("cancel-alternate: the actor's turn"))?;
            return self.prompt_action(false);
        }
        if flow == Some("sponsor-destination") {
            return self.begin_sponsor(actor, &instance_id, Some(option));
        }
        let source = self.state.instances.get(&instance_id);
        let generation = resume.get("sourceGeneration").and_then(Value::as_i64);
        if flow == Some("enhance-faction") {
            let legal = match source {
                Some(source)
                    if source.controller_seat == actor
                        && source.zone == ZoneName::Support
                        && generation.is_none_or(|at| source.entry_generation == at) =>
                {
                    self.legal_faction_enhancement_targets(source, false)?
                        .iter()
                        .any(|seat| seat == option)
                }
                _ => false,
            };
            if !legal {
                return rejected("That faction enhancement target is not legal.");
            }
            self.instance_mut(&instance_id)?.enhanced_faction_seat = Some(option.to_owned());
            if super::zones::js_truthy(resume.get("restorePending")) {
                self.state.pending = literal(resume.get("previous").cloned().unwrap_or(Value::Null))?;
                return Ok(());
            }
            if self.prompt_propaganda_race(&instance_id)? {
                return Ok(());
            }
            return self.open_character_sponsored_responses();
        }
        let generations = resume.get("sponsorGenerations").and_then(Value::as_object);
        let changed_source = generation
            .is_some_and(|at| source.is_none_or(|source| source.entry_generation != at));
        let changed_sponsor = generations
            .and_then(|map| map.get(option))
            .and_then(Value::as_i64)
            .is_some_and(|at| {
                self.state
                    .instances
                    .get(option)
                    .is_none_or(|sponsor| sponsor.entry_generation != at)
            });
        if changed_source || changed_sponsor {
            return rejected("The sponsorship choice changed.");
        }
        match resume.get("mode").and_then(Value::as_str) {
            Some("promote") => return self.finish_promote(actor, &instance_id, option),
            Some("drakh") => {
                if resume.get("sourceKey").and_then(Value::as_str)
                    != self.state.instances.get(&instance_id).map(|entering| entering.secret_key.as_str())
                {
                    return rejected("That Drakh hand entry changed.");
                }
                return self.sponsor_drakh(actor, &instance_id, Some(option));
            }
            _ => {}
        }
        let destination = resume
            .get("destinationSeat")
            .and_then(Value::as_str)
            .filter(|seat| !seat.is_empty())
            .unwrap_or(actor)
            .to_owned();
        self.finish_sponsor(actor, &instance_id, option, &destination)
    }

    /// The probes `beginSponsor` and `finishSponsor`: the call on a state with no prompt, as
    /// the board stands or readied with influence added.
    pub(crate) fn probe_sponsor(
        &mut self,
        actor: &str,
        instance_id: &str,
        sponsor_id: Option<&str>,
        readied: bool,
    ) -> EngineResult<()> {
        self.state.pending = None;
        if readied {
            self.probe_ready_board();
        }
        match sponsor_id {
            Some(sponsor) => self.finish_sponsor(actor, instance_id, sponsor, actor),
            None => self.begin_sponsor(actor, instance_id, None),
        }
    }

    /// The probe `sponsorAnswer`: `beginSponsor` on the readied board, then answers to the
    /// sponsorship and First One prompts it opens, at option `pick`, at most `steps` times.
    /// A `definition` replaces the card's, and a mark it needs in the destination faction is
    /// first given to every ambassador.
    pub(crate) fn probe_sponsor_answer(
        &mut self,
        actor: &str,
        instance_id: &str,
        definition: Option<&str>,
        pick: usize,
        steps: usize,
    ) -> EngineResult<Vec<String>> {
        self.state.pending = None;
        self.probe_ready_board();
        if let Some(definition) = definition {
            self.instance_mut(instance_id)?.definition_id = definition.to_owned();
            let card = self
                .state
                .instances
                .get(instance_id)
                .ok_or(EngineError::Invariant("a probed sponsorship: the card"))?;
            let need = self.behavior(card)?.and_then(|b| {
                b.character
                    .as_ref()
                    .and_then(|c| c.sponsor_into_faction_with_marks.as_ref())
                    .map(|need| need.mark)
            });
            if let Some(mark) = need {
                let ambassadors: Vec<String> = self
                    .state
                    .factions
                    .iter()
                    .filter_map(|seat| self.ambassador_card(seat))
                    .map(|card| card.id.clone())
                    .collect();
                for id in ambassadors {
                    let marks = &mut self.instance_mut(&id)?.marks;
                    match mark {
                        MarkName::Conspiracy => marks.conspiracy = Some(1),
                        MarkName::Destiny => marks.destiny = Some(1),
                        MarkName::Doom => marks.doom = Some(1),
                        MarkName::Strife => marks.strife = Some(1),
                        MarkName::Shadow => marks.shadow = Some(1),
                        MarkName::Vorlon => marks.vorlon = Some(1),
                    }
                }
            }
        }
        self.begin_sponsor(actor, instance_id, None)?;
        let mut answered = Vec::new();
        for _ in 0..steps {
            let Some(pending) = self.state.pending.as_ref() else {
                break;
            };
            let Some(flow) = pending.flow().filter(|flow| {
                matches!(
                    *flow,
                    "sponsor-pick"
                        | "sponsor-destination"
                        | "enhance-faction"
                        | "name-vorlon-order"
                        | "sponsor-investment"
                        | "sponsor-location-discount"
                        | "elder-location-rotate"
                        | "sponsor-enhancement-host"
                        | "attach-enhancement"
                        | "acolyte-use"
                        | "acolyte-discard"
                )
            }) else {
                break;
            };
            let flow = flow.to_owned();
            let listed = pending.options.len();
            if listed == 0 {
                break;
            }
            let option = pending
                .options
                .get(pick % listed)
                .ok_or(EngineError::Invariant("a probed sponsorship: an option"))?;
            let chooser = pending.chooser_seat.clone();
            let mut args = crate::model::JsRecord::new();
            args.insert(
                "decisionId".to_owned(),
                Value::from(pending.decision_id.as_str()),
            )?;
            args.insert("optionIds".to_owned(), json!([option.id]))?;
            if let Some(error) = self.submit_choice(&chooser, &args)? {
                answered.push(error.message);
                break;
            }
            answered.push(flow);
        }
        if let Some(flow) = self.state.pending.as_ref().and_then(|p| p.flow()) {
            answered.push(format!("open:{flow}"));
        }
        Ok(answered)
    }

    // ts: Engine.finishSponsor
    /// A character sponsor performs the action, so it runs under that performer.
    pub(super) fn finish_sponsor(
        &mut self,
        actor: &str,
        instance_id: &str,
        sponsor_id: &str,
        destination: &str,
    ) -> EngineResult<()> {
        self.finish_sponsor_phased(actor, instance_id, sponsor_id, destination, true)
    }

    /// `finishSponsor` with its `acolytePhase`: `ask` offers the Acolyte discount.
    pub(crate) fn finish_sponsor_phased(
        &mut self,
        actor: &str,
        instance_id: &str,
        sponsor_id: &str,
        destination: &str,
        ask: bool,
    ) -> EngineResult<()> {
        // The planner records the sponsor the routine actually used, automatic routes included.
        if !self.context.sandbox.as_ref().is_some_and(|sandbox| sandbox.viewer == actor) {
            return self.finish_sponsor_unobserved(actor, instance_id, sponsor_id, destination, ask);
        }
        let in_hand = |engine: &Engine| {
            engine.state.instances.get(instance_id).is_some_and(|c| c.zone == ZoneName::Hand)
        };
        let applied = |engine: &Engine| {
            faction(&engine.state, actor).map(|seat| seat.applied_influence)
        };
        let (held, before) = (in_hand(self), applied(self)?);
        self.finish_sponsor_unobserved(actor, instance_id, sponsor_id, destination, ask)?;
        if held && !in_hand(self) {
            let paid = applied(self)? - before;
            if let Some(sandbox) = self.context.sandbox.as_mut() {
                sandbox.sponsorships.push(super::planner::Sponsorship {
                    card_ref: instance_id.to_owned(),
                    sponsor_ref: sponsor_id.to_owned(),
                    influence_cost: paid.max(0) as f64,
                });
            }
        }
        Ok(())
    }

    fn finish_sponsor_unobserved(
        &mut self,
        actor: &str,
        instance_id: &str,
        sponsor_id: &str,
        destination: &str,
        ask: bool,
    ) -> EngineResult<()> {
        let performer = self
            .state
            .instances
            .get(sponsor_id)
            .map(|sponsor| super::NativeOffer {
                actor: actor.to_owned(),
                id: sponsor.id.clone(),
                generation: sponsor.entry_generation,
                kind: NativeCharacterActionKind::Sponsor,
                conflict_id: None,
                payment_key: None,
            });
        let run = |engine: &mut Self| engine.with_reaction_budget(actor, Some(instance_id), |engine| {
            engine.finish_sponsor_quoted(actor, instance_id, sponsor_id, destination, ask, None)
        });
        match performer {
            Some(performer) => self.with_native_character_actor(performer, None, run),
            None => run(self),
        }
    }

    // ts: Engine.characterActionCost, for a sponsorship
    pub(crate) fn sponsor_action_cost(
        &self,
        actor: &str,
        card: &CardInstance,
        sponsor_id: Option<&str>,
    ) -> EngineResult<Price> {
        let seat = faction(&self.state, actor)?;
        if card.sponsor_action_mode == Some(CardInstanceSponsorActionMode::Seductive) {
            let price = self.loyalty_substituted_cost(seat, self.def(card)?.as_ref(), false)?;
            return Ok(Price::Cost(price + self.agenda_round_fee(actor)?));
        }
        let base = self.sponsor_instance_cost(
            seat,
            card,
            card.sponsorship_host_id.as_deref(),
            sponsor_id,
            0.0,
        )?;
        let Price::Cost(base) = base else {
            return Ok(Price::Illegal);
        };
        if card.alternate_price.is_some()
            || card.sponsor_action_mode == Some(CardInstanceSponsorActionMode::LeadersBurn)
        {
            return Ok(Price::Cost(base));
        }
        let behavior = self.behavior(card)?;
        let shadow_tech = behavior
            .as_ref()
            .and_then(|b| b.enhancement.as_ref())
            .and_then(|e| js_name(&e.fleet_policy))
            .as_deref()
            == Some("shadow-tech");
        if shadow_tech || js_name(&self.response_kind(Some(card))?).as_deref() == Some("recalled")
        {
            return Ok(Price::Cost(base));
        }
        // `oqmSaving`
        let oqm = card
            .oqm_payment
            .as_ref()
            .filter(|payment| {
                payment.generation == card.entry_generation && payment.turn == self.state.turn
            })
            .map_or(0.0, |payment| payment.saving as f64);
        let acolytes = self.state.acolyte_uses.as_ref().map_or(0, Vec::len) as f64;
        let granted = self.event_action_discount(seat, card, SponsorOrPromote::Sponsor)?;
        Ok(Price::Cost(js::max(
            self.agenda_round_fee(actor)?,
            base - granted - acolytes * 2.0 - oqm
                - self.selected_sponsor_location(card, sponsor_id)?
                    .map_or(Ok(0.0), |location| self.location_sponsor_saving(location))?,
        )))
    }

    // ts: Engine.offerAcolyte, its `eligible`
    pub(crate) fn acolyte_eligible(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(card)?;
        let Some(race) = definition
            .printed_race
            .as_deref()
            .filter(|race| !race.is_empty() && definition.primary_type == CardType::Character)
        else {
            return Ok(false);
        };
        for source in controlled(&self.state.instances, actor) {
            if self.host_text_blanked(source)? {
                continue;
            }
            if self.behavior(source)?.is_some_and(|b| {
                b.character
                    .as_ref()
                    .and_then(|c| c.optional_sponsor_discount.as_ref())
                    .is_some_and(|discount| {
                        discount.race == race
                            && discount.actions.contains(&SponsorOrPromote::Sponsor)
                    })
            }) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// The optional discounts that would ask before the payment.
    fn sponsor_discount_offers(
        &mut self, actor: &str, instance_id: &str, sponsor_id: &str, destination: &str, ask: bool,
    ) -> EngineResult<bool> {
        let card = self.instance(instance_id)?;
        // ts: Engine.offerGoodPressSaving
        let selected = card.good_press_selection.as_ref().is_some_and(|selection| {
            selection.turn == self.state.turn && selection.generation == card.entry_generation
        });
        let mut available = false;
        for rule in self.active_turn_rules(TurnRuleKind::GoodPress) {
            if rule.actor_seat.as_deref() == Some(actor)
                && self.loyal_to(card, rule.race.as_deref())?
                && rule.discount_used != Some(true)
            {
                available = true;
                break;
            }
        }
        if available && !selected {
            let mut resume = Map::new();
            resume.insert("flow".to_owned(), json!("good-press-saving"));
            resume.insert("sourceId".to_owned(), json!(card.id));
            resume.insert("generation".to_owned(), json!(card.entry_generation));
            resume.insert("turn".to_owned(), json!(self.state.turn));
            resume.insert("sponsorId".to_owned(), json!(sponsor_id));
            resume.insert("destinationSeat".to_owned(), json!(destination));
            resume.insert("acolytePhase".to_owned(), json!(if ask { "ask" } else { "apply" }));
            let choice = self.choice(json!({
                "questionSourceId": card.id, "chooserSeat": actor, "kind": "list", "optional": false,
                "visibility": "public", "prompt": "Use your Good Press discount on this card?",
                "publicPrompt": format!("{} is choosing whether to use Good Press.", self.name(actor)),
                "options": [{"id": "use", "label": "Use the discount"}, {"id": "keep", "label": "Keep the discount for another card"}],
                "min": 1, "max": 1,
            }), resume)?;
            self.prompt(choice);
            return Ok(true);
        }
        if let Some(host) = card.sponsorship_host_id.as_deref().filter(|id| !id.is_empty()) {
            let legal = match self.state.instances.get(host) {
                Some(host) => {
                    card.sponsorship_host_generation == Some(host.entry_generation)
                        && self.enhancement_attachment_legal(card, host)?
                }
                None => false,
            };
            if !legal {
                return rejected("The chosen enhancement host changed.");
            }
        }
        let Some(sponsor) = self.state.instances.get(sponsor_id)
            .filter(|_| card.sponsorship_location_use.is_none()) else { return Ok(false); };
        let sources = self.sponsor_discount_locations(actor, card, sponsor)?;
        if sources.is_empty() {
            return Ok(false);
        }
        guard(sources.iter().any(|source| source.definition_id != "owner:1559"), "offerLocationSponsorDiscount")?;
        let seat = faction(&self.state, actor)?;
        let definition = self.def(card)?;
        let Price::Cost(cost) = self.sponsor_instance_cost(
            seat, card, card.sponsorship_host_id.as_deref(), Some(sponsor_id), 0.0,
        )? else { return Ok(false); };
        let spendable = self.payment_spendable(seat)?;
        let can_decline = spendable >= self.sponsor_payable(seat, &definition, cost)?;
        let mut options = Vec::new();
        if can_decline {
            options.push(json!({"id":"decline","label":format!("Pay {cost}; do not rotate a location")}));
        }
        let mut generations = Map::new();
        for source in sources {
            let saving = self.location_sponsor_saving(source)?;
            if spendable >= self.sponsor_payable(seat, &definition, (cost - saving).max(0.0))?
                + self.host_rotate_influence_cost(source)?
            {
                options.push(json!({"id":source.id,"label":format!("Rotate {}: reduce by {saving}", self.def(source)?.name)}));
                generations.insert(source.id.clone(), json!(source.entry_generation));
            }
        }
        if generations.is_empty() {
            return if can_decline { Ok(false) } else { rejected("That sponsorship is unaffordable.") };
        }
        let partial = json!({
            "chooserSeat":actor,"kind":"list","optional":false,"visibility":"public",
            "prompt":"Optionally rotate a location with the sponsoring character to reduce this cost.",
            "publicPrompt":format!("{} is choosing a sponsorship discount.",self.name(actor)),
            "options":options,"min":1,"max":1,
        });
        let resume = Map::from_iter([
            ("flow".to_owned(),json!("sponsor-location-discount")),
            ("instanceId".to_owned(),json!(instance_id)),
            ("generation".to_owned(),json!(card.entry_generation)),
            ("sponsorId".to_owned(),json!(sponsor_id)),
            ("sponsorGeneration".to_owned(),json!(sponsor.entry_generation)),
            ("destination".to_owned(),json!(destination)),
            ("generations".to_owned(),Value::Object(generations)),
        ]);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(true)
    }

    pub(super) fn selected_sponsor_location(
        &self, card: &CardInstance, sponsor_id: Option<&str>,
    ) -> EngineResult<Option<&CardInstance>> {
        let Some(use_record) = card.sponsorship_location_use.as_ref()
            .filter(|record| !record.id.is_empty()) else { return Ok(None); };
        let source = self.state.instances.get(&use_record.id);
        let sponsor = self.state.instances.get(&use_record.sponsor_id);
        if let (Some(source), Some(sponsor)) = (source, sponsor)
            && source.definition_id == "owner:1559"
            && use_record.generation.0 == source.entry_generation as f64
            && use_record.sponsor_generation.0 == sponsor.entry_generation as f64
            && sponsor_id == Some(sponsor.id.as_str())
            && self.sponsor_discount_locations(&card.owner_seat, card, sponsor)?
                .iter().any(|location| location.id == source.id)
        {
            return Ok(Some(source));
        }
        rejected("That joint sponsorship rotation changed.")
    }

    fn finish_sponsor_location_discount(
        &mut self, actor: &str, resume: &Map<String, Value>, option: &str,
    ) -> EngineResult<()> {
        let id = text(resume, "instanceId")?;
        let sponsor_id = text(resume, "sponsorId")?;
        let destination = text(resume, "destination")?;
        let card = self.must_control_hand(actor, id)?;
        let sponsor = self.instance(sponsor_id)?;
        if Some(card.entry_generation) != resume.get("generation").and_then(Value::as_i64)
            || Some(sponsor.entry_generation) != resume.get("sponsorGeneration").and_then(Value::as_i64)
        {
            return rejected("That sponsorship entry changed.");
        }
        let location = if option == "decline" { None } else {
            let selected = self.sponsor_discount_locations(actor, card, sponsor)?.into_iter().find(|source| {
                source.id == option && source.definition_id == "owner:1559"
                    && resume.get("generations").and_then(|entries| entries.get(option)).and_then(Value::as_i64)
                        == Some(source.entry_generation)
            });
            let Some(selected) = selected else { return rejected("That location changed."); };
            Some(selected)
        };
        let used = crate::model::CardInstanceSponsorshipLocationUse {
            id: location.map_or_else(String::new, |source| source.id.clone()),
            generation: crate::model::JsNumber(location.map_or(0.0, |source| source.entry_generation as f64)),
            sponsor_id: sponsor.id.clone(),
            sponsor_generation: crate::model::JsNumber(sponsor.entry_generation as f64),
        };
        self.instance_mut(id)?.sponsorship_location_use = Some(Box::new(used));
        self.finish_sponsor(actor, id, sponsor_id, destination)
    }

    // ts: Engine.prepareOqmPayment
    /// Ask each Oqmrritkz source how much damage it takes to cut the sponsorship by half that.
    fn prepare_oqm_payment(&mut self, actor: &str, instance_id: &str, sponsor_id: &str) -> EngineResult<()> {
        let card = self.instance(instance_id)?;
        if card.oqm_payment.as_ref().is_some_and(|payment| {
            payment.generation == card.entry_generation && payment.turn == self.state.turn
        }) || card.alternate_price.is_some()
            || card.sponsor_action_mode == Some(CardInstanceSponsorActionMode::Seductive)
        {
            return Ok(());
        }
        let sources: Vec<String> = self.oqm_sources(actor)?.into_iter().map(|source| source.id.clone()).collect();
        if sources.is_empty() {
            return Ok(());
        }
        let (mut saving, mut damage) = (0.0, 0.0);
        let mut used: Option<String> = None;
        for source_id in sources {
            let source = self.instance(&source_id)?;
            let maximum = self.reader().current_ability(source, &*self.def(source)?, AbilityName::Military)?;
            let source_name = self.def(source)?.name.clone();
            let card = self.instance(instance_id)?;
            let Price::Cost(quoted) = self.sponsor_action_cost(actor, card, Some(sponsor_id))? else {
                return rejected("That sponsorship has no legal cost.");
            };
            let definition = self.def(card)?;
            let mut options = Vec::new();
            let mut n = 0.0;
            while n <= maximum {
                let seat = faction(&self.state, actor)?;
                let reduction = js::floor(n / 2.0);
                if self.payment_spendable(seat)?
                    >= self.sponsor_payable(seat, &definition, js::max(0.0, quoted - saving - reduction))?
                {
                    options.push(json!({
                        "id": js::number_to_string(n),
                        "label": format!("Apply {} damage to {source_name}; reduce sponsorship by {}",
                            js::number_to_string(n), js::number_to_string(reduction)),
                    }));
                }
                n += 1.0;
            }
            if options.is_empty() {
                return rejected("No affordable Oqmrritkz damage payment.");
            }
            let parts = vec![
                json!(card.id), json!(card.entry_generation), json!(sponsor_id),
                json!(crate::model::JsNumber(quoted)), json!(self.state.turn),
            ];
            let Some(answer) = self.continuity_rule_decision(actor, &source_id, "oqm", parts, options, false)? else {
                return Ok(());
            };
            let n: f64 = answer.parse().map_err(|_| EngineError::Invariant("an Oqmrritkz damage answer"))?;
            saving += js::floor(n / 2.0);
            damage += n;
            let amount = super::helpers::safe_integer(n, "Oqmrritkz damage")?;
            self.instance_mut(&source_id)?.normal_damage += amount;
            self.check_neutralization(&source_id)?;
            used = Some(source_id);
        }
        if let Some(used) = used {
            let source_generation = self.instance(&used)?.entry_generation;
            let turn = self.state.turn;
            let card = self.instance_mut(instance_id)?;
            card.oqm_payment = Some(Box::new(crate::model::CardInstanceOqmPayment {
                generation: card.entry_generation,
                source_id: used,
                source_generation,
                saving: super::helpers::safe_integer(saving, "an Oqmrritkz saving")?,
                damage: super::helpers::safe_integer(damage, "Oqmrritkz damage")?,
                turn,
            }));
        }
        Ok(())
    }

    pub(super) fn sponsor_recovered_agenda(&mut self, actor: &str, id: &str) -> EngineResult<()> {
        let mut entry = self.clone();
        entry.move_zone(id, ZoneName::Hand)?;
        entry.finish_sponsor_quoted(actor, id, "faction", actor, false, Some(ZoneName::Agenda))?;
        *self = entry;
        Ok(())
    }

    pub(crate) fn sponsor_business_character(&mut self, actor: &str, id: &str, zone: ZoneName) -> EngineResult<()> {
        self.finish_sponsor_quoted(actor, id, "faction", actor, false, Some(zone))
    }

    // ts: Engine.finishSponsorWithBudgetQuote
    fn finish_sponsor_quoted(
        &mut self,
        actor: &str,
        instance_id: &str,
        sponsor_id: &str,
        destination: &str,
        ask: bool,
        free_destination: Option<ZoneName>,
    ) -> EngineResult<()> {
        let free_agenda_entry = free_destination.is_some();
        let seat = faction(&self.state, actor)?;
        let card = self.must_control_hand(actor, instance_id)?;
        if self.state.cult_sponsorship.is_some()
            && self.cult_host(Some(&card.id))?.map(|host| host.id.as_str()) != Some(sponsor_id)
        {
            return rejected("That Cult of Personality sponsorship changed.");
        }
        let behavior = self.behavior(card)?;
        let character = behavior.as_ref().and_then(|b| b.character.as_ref());
        let enhancement = behavior.as_ref().and_then(|b| b.enhancement.as_ref());
        let policy = character.and_then(|c| js_name(&c.character_policy));
        let sprach = policy.as_deref() == Some("sprach");
        if sprach && (sponsor_id != "faction" || !self.faction_may_sponsor(seat, card)?) {
            return rejected("All Inner Circle characters must rotate to sponsor Kevin Sprach.");
        }
        let talia = policy.as_deref() == Some("talia");
        guard(talia && card.definition_id != "owner:1448", "finishSponsor: Talia")?;
        // TypeScript keeps the grant object, which enterPlay advances with the card.
        let shared_fleet = card.valarius_faction.as_deref().cloned();
        if let Some(shared) = shared_fleet.as_ref().filter(|shared| shared.generation == card.entry_generation)
            && (!self.valarius_candidate(actor, card)?
                || !self.valarius_sources(actor)?.iter().any(|source| {
                    source.id == shared.source_id && source.entry_generation == shared.source_generation
                }))
        {
            return rejected("The Valarius permission changed before sponsorship.");
        }
        let something_in_air = enhancement.is_some_and(|e| e.something_in_air == Some(true));
        let mode = card.sponsor_action_mode;
        guard(free_agenda_entry && (mode.is_some() || card.sponsorship_host_id.is_some()
            || card.sponsorship_faction_destination.is_some()),
            "finishSponsor: a prepared entry on a recovered agenda")?;
        let burn = mode == Some(CardInstanceSponsorActionMode::LeadersBurn);
        if burn
            && (!self.leaders_world_burn_location(actor, card)?
                || self.def(card)?.printed_race.as_deref() != Some(faction(&self.state, destination)?.race.as_str()))
        {
            return rejected("That racial location needs a current Let the Galaxy Burn permission and a faction of its printed race.");
        }
        let seductive = mode == Some(CardInstanceSponsorActionMode::Seductive);
        let affirm = mode == Some(CardInstanceSponsorActionMode::AffirmAlliance);
        // ts: freeEntry: an announced free character entry, or the event's free entry.
        let free_entry = free_agenda_entry
            || self
                .state
                .free_character_entries
                .as_ref()
                .and_then(|entries| entries.last())
                .is_some_and(|entry| entry.card_id == card.id);
        let definition = self.def(card)?.into_owned();
        if let Some(need) = character.and_then(|c| c.sponsor_into_faction_with_marks.as_ref()) {
            let entry = faction(&self.state, destination)?;
            if self.faction_mark_total(entry, need.mark)? <= 0.0 {
                let mark = js_name(&need.mark)
                    .ok_or(EngineError::Unsupported("finishSponsor: a mark name"))?;
                return rejected(format!("That faction needs {mark} marks."));
            }
        }
        if talia && !self.talia_destination(actor, destination)? {
            return rejected("That Talia destination changed.");
        }
        let sponsor = self.state.instances.get(sponsor_id);
        let faction_sponsor = free_entry
            || sponsor_id == "faction"
                && (affirm || seductive || self.faction_may_sponsor(seat, card)?);
        let legal = if seductive {
            self.can_sponsor(seat, card, false, true)?
                && self.seductive_character_legal(seat, card)?
        } else {
            self.can_sponsor(seat, card, false, free_entry)?
                && (faction_sponsor
                    || match sponsor {
                        Some(sponsor) => {
                            self.sponsorship_sponsors(seat, card)?
                                .iter()
                                .any(|entry| entry.id == sponsor.id)
                                && self.enhancement_sponsor_legal(card, sponsor)?
                                && sponsor.controller_seat == actor
                        }
                        None => false,
                    })
        };
        if !legal {
            return rejected("That sponsorship is not legal.");
        }
        if something_in_air && card.designated_player.as_ref()
            .is_none_or(|partner| partner.generation != card.entry_generation)
        {
            let options: Vec<_> = super::helpers::active_factions(&self.state)
                .filter(|faction| faction.seat_id != actor)
                .map(|faction| json!({"id":faction.seat_id, "label":faction.display_name}))
                .collect();
            if options.is_empty() {
                return rejected("Designate another player.");
            }
            let mut resume = Map::from_iter([
                ("flow".to_owned(), json!("air-partner")),
                ("sourceId".to_owned(), json!(instance_id)),
                ("generation".to_owned(), json!(card.entry_generation)),
                ("sponsorId".to_owned(), json!(sponsor_id)),
                ("destinationSeat".to_owned(), json!(destination)),
                ("turn".to_owned(), json!(self.state.turn)),
            ]);
            if let Some(sponsor) = sponsor {
                resume.insert("sponsorGeneration".to_owned(), json!(sponsor.entry_generation));
            }
            let choice = self.choice(json!({
                "chooserSeat":actor, "kind":"target", "optional":false, "visibility":"public",
                "prompt":"Designate another player for Something in the Air.",
                "publicPrompt":format!("{} is designating another player.", self.name(actor)),
                "options":options, "min":1, "max":1,
            }), resume)?;
            self.prompt(choice);
            return Ok(());
        }
        if definition.subtypes.iter().any(|trait_| trait_ == "Drakh") {
            return rejected("Drakh cards cannot enter by ordinary sponsorship.");
        }
        let faction_destination = card.sponsorship_faction_destination.clone();
        match faction_destination.as_ref() {
            Some(CardInstanceSponsorshipFactionDestination::IsaRelay(relay))
                if !self.legal_isa_enhancement_hosts(card)?.iter().any(|host| {
                    host.id == relay.host_id && host.entry_generation == relay.generation
                }) =>
            {
                return rejected("That shared enhancement destination is no longer legal.");
            }
            Some(CardInstanceSponsorshipFactionDestination::Faction(target))
                if !self
                    .legal_faction_enhancement_targets(card, false)?
                    .contains(&target.seat_id) =>
            {
                return rejected("That faction enhancement target changed.");
            }
            _ => {}
        }
        let host_id = card
            .sponsorship_host_id
            .clone()
            .filter(|host| !host.is_empty());
        if !free_entry && !burn {
            if self.sponsor_discount_offers(actor, instance_id, sponsor_id, destination, ask)? {
                return Ok(());
            }
            if ask && self.offer_acolyte_sponsorship(actor, instance_id, sponsor_id, destination, SponsorOrPromote::Sponsor)? {
                return Ok(());
            }
        }
        if !free_entry && !burn {
            self.must_control_hand(actor, instance_id)?;
            let cost_source = if faction_sponsor { "faction" } else { sponsor_id };
            if self.offer_vorlon_dream_payment(actor, instance_id, cost_source, destination, SponsorOrPromote::Sponsor)? {
                return Ok(());
            }
            self.prepare_oqm_payment(actor, instance_id, if faction_sponsor { "faction" } else { sponsor_id })?;
        }
        let seat = faction(&self.state, actor)?;
        let card = self.must_control_hand(actor, instance_id)?;
        let cost = if free_entry {
            self.agenda_round_fee(actor)? + self.unrest_play_surcharge(actor)?
                + self.shadow_card_surcharge(seat, &definition)? + self.sponsor_text_application(&definition)?
        } else {
            let cost_source = if faction_sponsor { "faction" } else { sponsor_id };
            let Price::Cost(cost) = self.sponsor_action_cost(actor, card, Some(cost_source))? else {
                return rejected("That card's cost is undefined or the race restriction fails.");
            };
            cost
        };
        let payable = if free_entry || seductive {
            cost
        } else {
            self.sponsor_payable(seat, &definition, cost)?
        };
        let variable = enhancement.is_some_and(|e| e.variable_sponsor_application == Some(true));
        guard(variable && card.definition_id != "owner:1603", "finishSponsor: a variable investment")?;
        if variable && card.quoted_investment.is_none() {
            let maximum = (self.payment_spendable(seat)? - payable).floor();
            if maximum < 0.0 {
                return rejected("Sponsorship is unaffordable.");
            }
            return self.prompt_sponsor_investment(actor, instance_id, sponsor_id, destination, maximum);
        }
        let investment = if variable { card.quoted_investment.map_or(0.0, |amount| amount.0) } else { 0.0 };
        if enhancement.and_then(|e| js_name(&e.fleet_policy)).as_deref() == Some("shadow-tech") {
            let holders = self.mark_cost_sources(actor, MarkName::Shadow)?;
            let Some(saved) = card.upgrade_mark_payment.as_deref() else {
                return self.prompt_shadow_upgrade(actor, instance_id, sponsor_id, destination, &holders);
            };
            if !holders.contains(&saved.id) || self.instance(&saved.id)?.entry_generation != saved.generation {
                return rejected("That Shadow Mark payment changed.");
            }
        }
        self.pay_sponsor_action_event(actor, instance_id)?;
        let seat = faction(&self.state, actor)?;
        let card = self.must_control_hand(actor, instance_id)?;
        let mut sprach_sponsors = Vec::new();
        let mut rotation_cost = 0.0;
        if sprach
            && self.agenda_round_sources(AgendaBehaviorAgendaRoundPolicy::Mobilization, Some(actor))?.is_empty()
        {
            for sponsor in self.sprach_sponsors(actor)? {
                rotation_cost += self.host_rotate_influence_cost(sponsor)?;
                sprach_sponsors.push(sponsor.id.clone());
            }
        }
        let location_id = self.selected_sponsor_location(card, Some(sponsor_id))?.map(|source| source.id.clone());
        // The copies TypeScript quotes are not the state's seats, so each is just its spendable.
        let mut quoted = seat.clone();
        quoted.reaction_budget_quote = None;
        let ordinary = self.payment_spendable(&quoted)?;
        quoted.reaction_budget_quote = Some(crate::model::FactionStateReactionBudgetQuote {
            card_id: card.id.clone(),
            amount: crate::model::JsNumber(self.reaction_card_budget(actor, Some(card))?),
            active: true,
        });
        if rotation_cost > ordinary || rotation_cost + payable + investment > self.payment_spendable(&quoted)? {
            return rejected("The required rotations are unaffordable.");
        }
        let seat = faction(&self.state, actor)?;
        let applied_before = seat.applied_influence;
        let temporary_before = seat.temporary_influence;
        if let Some(error) = self.reaction_card_payment(actor, instance_id, payable + investment)? {
            return rejected(error);
        }
        let seat = faction(&self.state, actor)?;
        let ordinary_applied = seat.applied_influence - applied_before;
        let temporary_applied = temporary_before - seat.temporary_influence;
        if let Some(payment) = self.instance(instance_id)?.upgrade_mark_payment.clone() {
            let holders = self.mark_cost_sources(actor, MarkName::Shadow)?;
            self.pay_purge_cost(actor, instance_id, MarkName::Shadow, &holders, Some(&payment.id))?;
            self.instance_mut(instance_id)?.upgrade_mark_payment = None;
        }
        if !free_entry {
            // ts: each of the actor's Good Press rules for this race is spent when this card used it.
            let card = self.instance(instance_id)?;
            let selected = card.good_press_selection.as_ref().is_some_and(|selection| selection.r#use);
            let mut spent = Vec::new();
            for (index, rule) in self.state.turn_rules.iter().flatten().enumerate() {
                if self.active_turn_rules(TurnRuleKind::GoodPress).iter().any(|active| std::ptr::eq(*active, rule))
                    && rule.actor_seat.as_deref() == Some(actor)
                    && self.loyal_to(card, rule.race.as_deref())?
                    && selected
                {
                    spent.push(index);
                }
            }
            for (index, rule) in self.state.turn_rules.iter_mut().flatten().enumerate() {
                if spent.contains(&index) {
                    rule.discount_used = Some(true);
                }
            }
            self.consume_vorlon_dream_payment(actor, instance_id, SponsorOrPromote::Sponsor)?;
        }
        let uses = if free_entry || burn { Vec::new() } else { self.state.acolyte_uses.clone().unwrap_or_default() };
        let (acolyte_rotations, discards) = self.apply_acolyte_uses(actor, &uses)?;
        if let Some(id) = location_id {
            self.rotate_for_cost(&id, actor)?;
        }
        self.consume_sponsorship_allowances(actor, instance_id, sponsor_id, cost, &definition)?;
        for sponsor in sprach_sponsors {
            self.rotate_for_sponsorship(&sponsor)?;
            self.begin_card_action(&sponsor, "sponsor")?;
        }
        let mut rotations = Vec::new();
        if affirm {
            rotations.push(self.rotate_ambassador_for_action(actor, SponsorOrPromote::Sponsor)?);
        }
        rotations.extend(acolyte_rotations);
        let mobilization = !self
            .agenda_round_sources(AgendaBehaviorAgendaRoundPolicy::Mobilization, Some(actor))?
            .is_empty();
        if !mobilization && !affirm && !seductive && !faction_sponsor {
            let sponsor = self
                .state
                .instances
                .get(sponsor_id)
                .ok_or(EngineError::Invariant("finishSponsor: the sponsor"))?;
            if !js::truthy_number(self.named_sponsor_discount(sponsor, &definition)?) {
                // ts: Cult of Personality rotates itself instead of its host.
                let payer = match self.state.cult_sponsorship.as_ref() {
                    Some(cult) => cult.source_id.clone(),
                    None => sponsor_id.to_owned(),
                };
                if self.action_banned(self.instance(&payer)?, "sponsor")? {
                    return rejected("That canceled sponsorship cannot repeat.");
                }
                self.rotate_for_sponsorship(&payer)?;
                self.begin_card_action(&payer, "sponsor")?;
            }
        }
        self.state.cult_sponsorship = None;
        self.copy_entry_drone_validate(actor, instance_id)?;
        self.copy_entry_shadow_pay(actor, instance_id)?;
        let transfers = if definition.primary_type == CardType::Agenda {
            self.remove_prior_agendas_for_replacement(actor, instance_id)?
        } else {
            Vec::new()
        };
        let zone = free_destination.unwrap_or(if definition.primary_type == CardType::Agenda {
            ZoneName::Agenda
        } else {
            ZoneName::Support
        });
        let sponsor_instance = self
            .state
            .instances
            .get(sponsor_id)
            .map(|sponsor| sponsor.id.clone());
        self.context.preserve_sponsor_discounts = seductive
            || self.instance(instance_id)?.alternate_price.is_some();
        let entered = self.enter_play_sponsored(
            instance_id,
            zone,
            destination,
            actor,
            sponsor_instance.as_deref(),
        );
        self.context.preserve_sponsor_discounts = false;
        entered?;
        if let Some(shared) = shared_fleet.as_ref() {
            let card = self.instance_mut(instance_id)?;
            card.valarius_faction = Some(Box::new(crate::model::CardInstanceValariusFaction {
                generation: card.entry_generation,
                ..shared.clone()
            }));
            card.converted_card_type = Some(crate::model::EnhancementOrContingencyOrAftermath::Enhancement);
            card.converted_subtypes = Some(vec!["Faction".to_owned()]);
            card.enhanced_faction_seat = Some(actor.to_owned());
            card.attached_to = None;
        }
        self.copy_entry_drone_commit(instance_id)?;
        if variable {
            let card = self.instance_mut(instance_id)?;
            #[expect(clippy::cast_possible_truncation, reason = "a whole influence amount")]
            let whole = investment as i64;
            card.sponsorship_investment = Some(whole);
            card.quoted_investment = None;
            self.log("public", &format!("{} has {investment} applied influence; removal costs {}.", definition.name, investment + 1.0), None)?;
        }
        self.instance_mut(instance_id)?.alternate_price = None;
        for attachment in &transfers {
            self.instance_mut(attachment)?.attached_to = Some(instance_id.to_owned());
        }
        self.foreign_character_sponsored(actor, instance_id)?;
        let card = self
            .state
            .instances
            .get(instance_id)
            .ok_or(EngineError::Invariant("finishSponsor: the card"))?;
        let record = literal(json!({
            "actor": actor,
            "targetId": card.id,
            "generation": card.entry_generation,
            "definitionId": card.definition_id,
            "sequence": self.state.sequence,
            "paid": ordinary_applied + temporary_applied,
        }))?;
        self.state
            .ongoing_sponsorships
            .get_or_insert_default()
            .push(record);
        self.ongoing_galen_sponsorship(instance_id, actor)?;
        guard(
            js::truthy_number(definition.marks_granted.shadow.map_or(0.0, |n| n as f64))
                || js::truthy_number(definition.marks_granted.vorlon.map_or(0.0, |n| n as f64)),
            "giveMarks",
        )?;
        let summary = if destination == actor {
            format!("{} sponsors {}.", self.name(actor), definition.name)
        } else {
            format!(
                "{} sponsors {} into {}'s control.",
                self.name(actor),
                definition.name,
                self.name(destination)
            )
        };
        self.log("public", &summary, None)?;
        let card = self.instance(instance_id)?;
        if mode.is_some() && !burn && card.sponsor_action_event_id.is_some() {
            let receipt = SponsorReceipt {
                character_generation: card.entry_generation,
                from_zone: "hand",
                to_zone: "support",
                ordinary_applied,
                temporary_applied,
                rotations,
                discards,
            };
            self.complete_sponsor_action_event(actor, instance_id, receipt)?;
        }
        if !free_entry {
            self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)?;
        }
        if self.state.pending.as_ref().and_then(|p| p.flow()) == Some("group-effect-race") {
            return Ok(());
        }
        if shared_fleet.is_some() {
            let card = self.instance(instance_id)?;
            let generation = card.entry_generation;
            if self.behavior(card)?.is_some_and(|b| b.enhancement.as_ref().is_some_and(|e| e.council_host_penalty.is_some()))
                && card.effect_counters.as_ref().and_then(|counters| counters.get("councilEntry").copied()) != Some(generation)
            {
                self.instance_mut(instance_id)?.effect_counters.get_or_insert_default()
                    .insert("councilEntry".to_owned(), generation)?;
                let op = literal(json!({"op": "councilVote", "spec": {
                    "pass": [{"kind": "babylon", "amount": 1}, {"kind": "activateHostPenalty"}], "fail": [],
                }}))?;
                self.apply_ops(actor, instance_id, &[op], &[format!("seat:{actor}")])?;
                if let Some(round) = self.state.vote_round.as_mut() {
                    round.sponsored = Some(crate::model::VoteRoundSponsored {
                        actor: actor.to_owned(), id: instance_id.to_owned(), generation,
                    });
                }
                return Ok(());
            }
        }
        self.after_sponsorship(actor, instance_id, destination, faction_destination, host_id, shared_fleet.is_some())
    }

    pub(super) fn finish_air_partner(
        &mut self, actor: &str, choice: &PendingChoice, selected: &str,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That sponsorship designation changed.".to_owned());
        let text = |key| choice.resume.get(key).and_then(Value::as_str).ok_or_else(changed);
        let id = text("sourceId")?;
        let sponsor = text("sponsorId")?;
        let destination = text("destinationSeat")?;
        let card = self.must_control_hand(actor, id)?;
        if Some(card.entry_generation) != choice.resume.get("generation").and_then(Value::as_i64)
            || choice.resume.get("turn").and_then(Value::as_i64) != Some(self.state.turn)
            || choice.resume.get("sponsorGeneration").and_then(Value::as_i64).is_some_and(|generation| {
                self.state.instances.get(sponsor).is_none_or(|card| card.entry_generation != generation)
            })
            || !super::helpers::active_factions(&self.state)
                .any(|seat| seat.seat_id == selected && selected != actor)
            || !self.behavior(card)?.is_some_and(|behavior| {
                behavior.enhancement.as_ref().is_some_and(|effect| effect.something_in_air == Some(true))
            })
        {
            return Err(changed());
        }
        let generation = card.entry_generation;
        self.instance_mut(id)?.designated_player = Some(Box::new(crate::model::GenerationSeatId {
            generation, seat_id: selected.to_owned(),
        }));
        self.finish_sponsor(actor, id, sponsor, destination)
    }

    /// What follows the entry: a vote round, a faction destination, an enhancement's own prompt
    /// or the response window.
    fn after_sponsorship(
        &mut self,
        actor: &str,
        instance_id: &str,
        destination: &str,
        faction_destination: Option<CardInstanceSponsorshipFactionDestination>,
        host_id: Option<String>,
        shared_fleet: bool,
    ) -> EngineResult<()> {
        let card = self
            .state
            .instances
            .get(instance_id)
            .ok_or(EngineError::Invariant("finishSponsor: the card"))?;
        if (self.continuity_kind(card)? == Some(ContinuityCardPolicy::Heavy)
                || js_name(&self.response_kind(Some(card))?).as_deref() == Some("hope"))
            && let Some(round) = self.state.vote_round.as_mut()
        {
            round.sponsored = Some(crate::model::VoteRoundSponsored {
                actor: actor.to_owned(), id: instance_id.to_owned(), generation: card.entry_generation,
            });
            return Ok(());
        }
        if shared_fleet {
            return self.open_character_sponsored_responses();
        }
        let behavior = self.behavior(card)?;
        let generation = card.entry_generation;
        self.instance_mut(instance_id)?.sponsorship_faction_destination = None;
        if let Some(destination) = faction_destination {
            match destination {
                CardInstanceSponsorshipFactionDestination::IsaRelay(relay) => {
                    let uncontrolled = self.instance(&relay.host_id)?.uncontrolled_global;
                    let card = self.instance_mut(instance_id)?;
                    card.attached_to = Some(relay.host_id.clone());
                    card.isa_enhancement_relay = Some(crate::model::IsaEnhancementRelay {
                        host_id: relay.host_id,
                        host_generation: relay.generation,
                    }.into());
                    card.uncontrolled_global = uncontrolled;
                }
                CardInstanceSponsorshipFactionDestination::Faction(target) => {
                    self.instance_mut(instance_id)?.enhanced_faction_seat = Some(target.seat_id);
                }
            }
            if self.prompt_propaganda_race(instance_id)? {
                return Ok(());
            }
            return self.open_character_sponsored_responses();
        }
        if let Some(enhancement) = behavior.as_ref().and_then(|b| b.enhancement.as_ref())
            && enhancement.name_non_shadow_event_on_sponsor == Some(true) {
                guard(self.instance(instance_id)?.definition_id != "owner:1635", "finishSponsor: Vorlon Order")?;
                return self.prompt_vorlon_order(actor, instance_id, generation);
            }
        if let Some(host) = host_id {
            return self.apply_attach_enhancement(actor, instance_id, &host, true);
        }
        if let Some(enhancement) = behavior.as_ref().and_then(|b| b.enhancement.as_ref()) {
            if enhancement.target_faction == Some(true)
                || enhancement
                    .faction_cost
                    .as_ref()
                    .is_some_and(|c| js_name(&c.scope).as_deref() == Some("target"))
                || enhancement.faction_build_limit.is_some()
                || enhancement.blocks_standard_victory_at_unrest.is_some()
                || js_name(&enhancement.paid_draw_cost).as_deref() == Some("hand-groups-of-four")
                || enhancement.requires_conflict_win_to_check_victory == Some(true)
                || enhancement.block_fleet_repair.is_some()
            {
                return self.prompt_enhance_faction(actor, instance_id, generation);
            }
            let attach = js_name(&enhancement.attach_to);
            if enhancement.squadron == Some(true) || attach.as_deref() == Some("fleet") {
                return self.prompt_attach_to_fleet(destination, instance_id, true);
            }
            if matches!(
                attach.as_deref(),
                Some("character" | "location" | "any-in-play")
            ) {
                return self.prompt_attach_to_host(destination, instance_id, true);
            }
        }
        if let Some(pending) = self.state.pending.as_mut()
            && matches!(pending.flow(), Some("tualakh-ability" | "fleet-mode"))
        {
            pending
                .resume
                .insert("openResponses".to_owned(), Value::Bool(true))?;
            return Ok(());
        }
        self.open_character_sponsored_responses()
    }

    fn prompt_sponsor_investment(
        &mut self, actor: &str, id: &str, sponsor: &str, destination: &str, maximum: f64,
    ) -> EngineResult<()> {
        guard(!maximum.is_finite() || maximum > f64::from(u32::MAX - 1), "sponsor-investment: amount range")?;
        let card = self.instance(id)?;
        let host_id = card.sponsorship_host_id.as_deref().ok_or(EngineError::Invariant("sponsor-investment: a selected host"))?;
        let host_generation = card.sponsorship_host_generation.ok_or(EngineError::Invariant("sponsor-investment: a selected host generation"))?;
        #[expect(clippy::cast_possible_truncation, clippy::cast_sign_loss, reason = "range guarded above; negatives saturate to zero")]
        let count = maximum as u32;
        let options: Vec<_> = (0..=count).map(|amount| json!({
            "id": format!("amount:{amount}"),
            "label": format!("Apply {amount}; removal will cost {}", amount + 1),
        })).collect();
        let partial = json!({
            "chooserSeat": actor, "kind": "amount", "optional": false, "visibility": "public",
            "prompt": "Choose how much influence to apply to Unrelenting Pressure.",
            "publicPrompt": format!("{} is choosing an investment.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        });
        let resume = Map::from_iter([
            ("flow".to_owned(), json!("sponsor-investment")),
            ("sourceId".to_owned(), json!(id)),
            ("generation".to_owned(), json!(card.entry_generation)),
            ("sponsorId".to_owned(), json!(sponsor)),
            ("destinationSeat".to_owned(), json!(destination)),
            ("maximum".to_owned(), json!(count)),
            ("hostId".to_owned(), json!(host_id)),
            ("hostGeneration".to_owned(), json!(host_generation)),
        ]);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    fn prompt_shadow_upgrade(
        &mut self,
        actor: &str,
        instance_id: &str,
        sponsor_id: &str,
        destination: &str,
        holders: &[String],
    ) -> EngineResult<()> {
        let mut options = Vec::new();
        let mut entries = Map::new();
        for id in holders {
            let holder = self.instance(id)?;
            options.push(json!({"id": id, "label": self.def(holder)?.name}));
            entries.insert(id.clone(), json!(holder.entry_generation));
        }
        let resume = literal(json!({
            "flow": "shadow-upgrade-purge", "sourceId": instance_id,
            "generation": self.instance(instance_id)?.entry_generation, "sponsorId": sponsor_id,
            "destinationSeat": destination, "holders": entries,
        }))?;
        let choice = self.choice(json!({
            "chooserSeat": actor, "kind": "target", "optional": false, "visibility": "public",
            "prompt": "Choose a Shadow Mark to purge.",
            "publicPrompt": format!("{} is paying a Shadow Mark.", self.name(actor)),
            "options": options, "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: the shadow-upgrade-purge answer of Engine.resolveOptionNative
    fn finish_shadow_upgrade(&mut self, actor: &str, resume: &Map<String, Value>, option: &str) -> EngineResult<()> {
        let id = text(resume, "sourceId")?;
        let sponsor = text(resume, "sponsorId")?;
        let destination = text(resume, "destinationSeat")?;
        let generation = self.must_control_hand(actor, id)?.entry_generation;
        let entry = resume.get("holders").and_then(|holders| holders.get(option)).and_then(Value::as_i64);
        let holder = self.state.instances.get(option).map(|holder| holder.entry_generation);
        if Some(generation) != resume.get("generation").and_then(Value::as_i64)
            || holder.is_none()
            || holder != entry
            || !self.mark_cost_sources(actor, MarkName::Shadow)?.iter().any(|id| id == option)
        {
            return rejected("That Shadow Mark changed.");
        }
        let payment = literal(json!({"id": option, "generation": entry}))?;
        self.instance_mut(id)?.upgrade_mark_payment = Some(payment);
        self.finish_sponsor(actor, id, sponsor, destination)
    }

    fn finish_sponsor_investment(
        &mut self, actor: &str, resume: &Map<String, Value>, option: &str,
    ) -> EngineResult<()> {
        let id = text(resume, "sourceId")?;
        let host_id = text(resume, "hostId")?;
        let sponsor = text(resume, "sponsorId")?;
        let destination = text(resume, "destinationSeat")?;
        let card = self.must_control_hand(actor, id)?;
        let amount = option.strip_prefix("amount:").and_then(|amount| amount.parse::<u32>().ok());
        let Some(amount) = amount.filter(|amount| {
            resume.get("maximum").and_then(Value::as_u64).is_some_and(|maximum| u64::from(*amount) <= maximum)
        }) else {
            return rejected("That sponsorship investment changed.");
        };
        let host_generation = resume.get("hostGeneration").and_then(Value::as_i64);
        if card.definition_id != "owner:1603"
            || Some(card.entry_generation) != resume.get("generation").and_then(Value::as_i64)
            || card.sponsorship_host_id.as_deref() != Some(host_id)
            || card.sponsorship_host_generation != host_generation
            || self.state.instances.get(host_id).is_none_or(|host| Some(host.entry_generation) != host_generation)
        {
            return rejected("That sponsorship investment changed.");
        }
        self.instance_mut(id)?.quoted_investment = Some(crate::model::JsNumber(f64::from(amount)));
        self.finish_sponsor(actor, id, sponsor, destination)
    }

    fn vorlon_order_event_allowed(&self, definition: &crate::model::CardDefinition) -> EngineResult<bool> {
        Ok(definition.primary_type == CardType::Event
            && !self.definition_played_mark(Some(definition), MarkName::Shadow)?
            && !matches!(definition.id.as_str(),
                "owner:49" | "owner:223" | "owner:228" | "owner:264" | "owner:494"
                | "owner:539" | "owner:544" | "owner:548" | "owner:634" | "owner:684"
                | "owner:759" | "owner:834" | "owner:1042" | "owner:1171" | "owner:1336"
                | "owner:1341" | "owner:1388" | "owner:1592"))
    }

    fn prompt_vorlon_order(&mut self, actor: &str, source: &str, generation: i64) -> EngineResult<()> {
        let mut names = std::collections::BTreeMap::new();
        for definition in self.content.definitions() {
            if self.vorlon_order_event_allowed(definition)? {
                names.insert(definition.name.encode_utf16().collect::<Vec<_>>(), definition);
            }
        }
        let options: Vec<_> = names.into_values().map(|definition| {
            json!({"id": definition.id, "label": definition.name})
        }).collect();
        let partial = json!({
            "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
            "prompt": "Name an event that does not require Shadow Marks.",
            "publicPrompt": "Choose the event prohibited by Vorlon Order.",
            "options": options, "min": 1, "max": 1,
        });
        let resume = Map::from_iter([
            ("flow".to_owned(), json!("name-vorlon-order")),
            ("sourceId".to_owned(), json!(source)),
            ("generation".to_owned(), json!(generation)),
        ]);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    fn finish_vorlon_order(
        &mut self, actor: &str, resume: &Map<String, Value>, option: &str,
    ) -> EngineResult<()> {
        let id = text(resume, "sourceId")?;
        let source = self.state.instances.get(id);
        let definition = self.content.definition(option);
        if let (Some(source), Some(definition)) = (source, definition)
            && source.definition_id == "owner:1635"
            && self.in_play(source)
            && Some(source.entry_generation) == resume.get("generation").and_then(Value::as_i64)
            && source.controller_seat == actor && self.vorlon_order_event_allowed(definition)?
        {
            let name = definition.name.clone();
            self.instance_mut(id)?.named_event = Some(name);
            return self.open_character_sponsored_responses();
        }
        rejected("That event name is not permitted.")
    }

    fn prompt_enhance_faction(
        &mut self,
        actor: &str,
        instance_id: &str,
        generation: i64,
    ) -> EngineResult<()> {
        let card = self
            .state
            .instances
            .get(instance_id)
            .ok_or(EngineError::Invariant("an enhancement: the card"))?;
        let targets = self.legal_faction_enhancement_targets(card, false)?;
        if targets.is_empty() {
            return rejected("That faction enhancement has no legal target.");
        }
        let options: Vec<Value> = targets
            .iter()
            .map(|seat| json!({ "id": seat, "label": self.name(seat) }))
            .collect();
        let partial = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": "Choose a faction to enhance.",
            "publicPrompt": format!("{} is choosing a faction to enhance.", self.name(actor)),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("enhance-faction"));
        resume.insert("instanceId".to_owned(), json!(instance_id));
        resume.insert("sourceGeneration".to_owned(), json!(generation));
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolvePending, flow "good-press-saving"
    pub(crate) fn finish_good_press_saving(&mut self, actor: &str, option: &str, pending: &PendingChoice) -> EngineResult<()> {
        let resume = &pending.resume;
        let text = |key: &str| resume.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        let source_id = text("sourceId");
        let live = self.state.instances.get(&source_id).is_some_and(|card| {
            self.zone_seat(card) == actor
                && card.zone == ZoneName::Hand
                && Some(card.entry_generation) == resume.get("generation").and_then(Value::as_i64)
        });
        if !live
            || Some(self.state.turn) != resume.get("turn").and_then(Value::as_i64)
            || !matches!(option, "use" | "keep")
        {
            return rejected("That sponsorship choice changed.");
        }
        let turn = self.state.turn;
        let card = self.instance_mut(&source_id)?;
        card.good_press_selection = Some(crate::model::CardInstanceGoodPressSelection {
            turn,
            generation: card.entry_generation,
            r#use: option == "use",
        }.into());
        let ask = text("acolytePhase") != "apply";
        self.finish_sponsor_phased(actor, &source_id, &text("sponsorId"), &text("destinationSeat"), ask)
    }

    // ts: Engine.resolvePending, flow "faction-enhancement-destination"
    /// The chosen faction or shared ISA host, then sponsorship again.
    pub(crate) fn finish_faction_enhancement_destination(
        &mut self,
        actor: &str,
        option: &str,
        pending: &PendingChoice,
    ) -> EngineResult<()> {
        let source_id = pending.resume.get("sourceId").and_then(Value::as_str).unwrap_or_default().to_owned();
        let source = self.state.instances.get(&source_id).filter(|source| {
            Some(source.entry_generation) == pending.resume.get("sourceGeneration").and_then(Value::as_i64)
                && source.zone == ZoneName::Hand
                && self.zone_seat(source) == actor
        });
        let Some(source) = source else {
            return rejected("That faction enhancement source changed.");
        };
        let destination = if let Some(host_id) = option.strip_prefix("relay:") {
            let host = self
                .legal_isa_enhancement_hosts(source)?
                .into_iter()
                .find(|host| host.id == host_id)
                .map(|host| (host.id.clone(), host.entry_generation));
            let listed = |id: &str, generation: i64| {
                pending.resume.get("hosts").and_then(Value::as_array).is_some_and(|hosts| {
                    hosts.iter().any(|entry| {
                        entry.get("id").and_then(Value::as_str) == Some(id)
                            && entry.get("generation").and_then(Value::as_i64) == Some(generation)
                    })
                })
            };
            match host {
                Some((id, generation)) if listed(&id, generation) => {
                    CardInstanceSponsorshipFactionDestination::IsaRelay(
                        crate::model::CardInstanceSponsorshipFactionDestinationIsaRelay { host_id: id, generation },
                    )
                }
                _ => return rejected("That shared enhancement host changed."),
            }
        } else {
            let seat_id = option.get("faction:".len()..).unwrap_or_default();
            if !option.starts_with("faction:")
                || !self.legal_faction_enhancement_targets(source, false)?.iter().any(|seat| seat == seat_id)
            {
                return rejected("That faction target is no longer legal.");
            }
            CardInstanceSponsorshipFactionDestination::Faction(
                crate::model::CardInstanceSponsorshipFactionDestinationFaction { seat_id: seat_id.to_owned() },
            )
        };
        self.instance_mut(&source_id)?.sponsorship_faction_destination = Some(destination);
        self.begin_sponsor(actor, &source_id, None)
    }

    /// The consumption of a sponsorship's allowances: the restricted scheduled influence and the
    /// ambassador's assistant discounts.
    fn consume_sponsorship_allowances(
        &mut self,
        actor: &str,
        instance_id: &str,
        sponsor_id: &str,
        cost: f64,
        definition: &crate::model::CardDefinition,
    ) -> EngineResult<()> {
        let card = self
            .state
            .instances
            .get(instance_id)
            .ok_or(EngineError::Invariant("finishSponsor: the card"))?;
        let seat = faction(&self.state, actor)?;
        let alternate = card.alternate_price.is_some();
        let banked = if alternate { 0.0 } else { seat.sponsor_discount as f64 };
        let allowance = self.character_sponsor_allowance(seat, definition);
        let text = self.sponsor_text_application(definition)?;
        let mut restricted = js::min(allowance, js::max(0.0, cost - banked - text));
        let turn = self.state.turn;
        let index = self.seat_index(actor)?;
        let seat = super::helpers::at_mut(&mut self.state.factions, index, "factions")?;
        for grant in seat.scheduled_influence.iter_mut().flatten() {
            let end = grant.end_turn.map_or(grant.turn as f64, |end| end.0);
            if grant.turn <= turn
                && end >= turn as f64
                && grant.activated == Some(true)
                && js_name(&grant.purpose).as_deref() == Some("character-sponsor")
                && restricted > 0.0
            {
                let remaining = grant.remaining.unwrap_or(grant.amount);
                let used = js::min(restricted, remaining as f64);
                let spent = crate::model::JsNumber(used)
                    .to_safe_integer()
                    .ok_or_else(|| EngineError::Unrepresentable(format!("an allowance {used}")))?;
                grant.remaining = Some(remaining - spent);
                restricted -= used;
            }
        }
        let cult = self.state.cult_sponsorship.is_some();
        let index = self.seat_index(actor)?;
        let seat = super::helpers::at_mut(&mut self.state.factions, index, "factions")?;
        for grant in seat.assistant_discounts.iter_mut().flatten() {
            if !alternate && !cult && grant.turn == turn && grant.ambassador_id == sponsor_id {
                grant.consumed = Some(true);
            }
        }
        Ok(())
    }

    // ts: Engine.sponsorDrakh, for a single legal sponsor
    pub(super) fn sponsor_drakh(&mut self, actor: &str, instance_id: &str, chosen: Option<&str>) -> EngineResult<()> {
        let card = self.must_control_hand(actor, instance_id)?;
        let Some((cost, sponsors)) = self.drakh_sponsorship_plan(actor, card)? else {
            return Err(EngineError::Rejected(
                "A legal Drakh Ambassador and ready non-Drakh Inner Circle sponsor must pay the costs."
                    .to_owned(),
            ));
        };
        if chosen.is_none() && sponsors.len() > 1 {
            let mut options = Vec::new();
            let mut generations = Map::new();
            for source in &sponsors {
                options.push(json!({"id": source.id, "label": self.def(source)?.name}));
                generations.insert(source.id.clone(), json!(source.entry_generation));
            }
            let resume = literal(json!({
                "flow": "sponsor-pick", "mode": "drakh", "instanceId": instance_id,
                "sourceGeneration": card.entry_generation, "sourceKey": card.secret_key,
                "sponsorGenerations": generations,
            }))?;
            let choice = self.choice(json!({
                "chooserSeat": actor, "kind": "list", "optional": false, "visibility": "public",
                "prompt": "Choose a sponsor for your first Drakh Ambassador.",
                "publicPrompt": format!("{} is choosing a Drakh sponsor.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }), resume)?;
            self.prompt(choice);
            return Ok(());
        }
        let sponsor = match chosen {
            Some(chosen) => sponsors.iter().find(|source| source.id == chosen),
            None => sponsors.first(),
        };
        let Some(sponsor_id) = sponsor.map(|source| source.id.clone()) else {
            return Err(EngineError::Rejected("That Drakh sponsor changed.".to_owned()));
        };
        if let Some(error) = self.reaction_card_payment(actor, instance_id, cost)? {
            return Err(EngineError::Rejected(error));
        }
        self.rotate_for_sponsorship(&sponsor_id)?;
        self.begin_card_action(&sponsor_id, "sponsor")?;
        let seat = self.faction_mut(actor)?;
        seat.banked_sponsorship_discount = Some(0);
        seat.drakh = true;
        seat.standard_victory_eligible = false;
        if !seat.designations.iter().any(|name| name == "drakh") {
            seat.designations.push("drakh".to_owned());
        }
        let original_race = seat.original_race.clone();
        self.enter_play_sponsored(instance_id, ZoneName::InnerCircle, actor, actor, Some(&sponsor_id))?;
        let card = self.instance(instance_id)?;
        let record = literal(json!({
            "actor": actor,
            "targetId": card.id,
            "generation": card.entry_generation,
            "definitionId": card.definition_id,
            "sequence": self.state.sequence,
            "paid": crate::model::JsNumber(cost),
        }))?;
        self.state.ongoing_sponsorships.get_or_insert_default().push(record);
        self.assign_ambassador(actor, instance_id)?;
        self.log(
            "public",
            &format!("{} installs a Drakh ambassador. Original race {original_race} remains.", self.name(actor)),
            None,
        )?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.rotateForSponsorship, with Engine.rotateCard for a cost
    fn rotate_for_sponsorship(&mut self, id: &str) -> EngineResult<()> {
        let card = self
            .state
            .instances
            .get(id)
            .ok_or(EngineError::Invariant("rotateForSponsorship: the card"))?;
        let seat = self.character_action_seat(card)?.to_owned();
        if !self.agenda_round_sources(AgendaBehaviorAgendaRoundPolicy::Mobilization, Some(&seat))?.is_empty() {
            return Ok(());
        }
        let card = self.instance(id)?;
        let controller = card.controller_seat.clone();
        guard(
            !self.foreign_character_frames().is_empty(),
            "rotateForSponsorship: a foreign action",
        )?;
        self.rotate_for_cost(id, &controller)?;
        let turn = self.state.turn;
        self.instance_mut(id)?.rotation_purpose = Some(literal(json!({
            "turn": turn,
            "action": "sponsor",
        }))?);
        Ok(())
    }

    // ts: Engine.removePriorAgendasForReplacement
    /// The attachments that the caller moves to the new agenda once it is in play.
    pub(super) fn remove_prior_agendas_for_replacement(
        &mut self,
        actor: &str,
        replacement: &str,
    ) -> EngineResult<Vec<String>> {
        if self
            .active_turn_rules(TurnRuleKind::AgendaLock)
            .iter()
            .any(|rule| rule.target_seat.as_deref() == Some(actor))
        {
            return rejected("That player cannot change agendas this turn.");
        }
        let incoming = self.instance(replacement)?;
        let incoming_generation = incoming.entry_generation;
        let incoming_identity = self.def(incoming)?.identity_key.clone();
        let mut priors = Vec::new();
        for card in controlled(&self.state.instances, actor).filter(|card| card.zone == ZoneName::Agenda) {
            if self.has_friendless_attachments(card)? && self.def(card)?.identity_key == incoming_identity {
                return rejected("Friendless & Forgotten prevents replacing that agenda with another copy.");
            }
            priors.push(card.id.clone());
        }
        let mut transfers = Vec::new();
        for prior in &priors {
            let mut attachments = Vec::new();
            for attachment in self.state.instances.values() {
                if attachment.attached_to.as_deref() == Some(prior.as_str())
                    && self.in_play(attachment)
                    && !self.host_text_blanked(attachment)?
                    && self.behavior(attachment)?.is_some_and(|b| {
                        b.aftermath
                            .as_ref()
                            .is_some_and(|a| a.transfer_on_agenda_replacement == Some(true))
                    })
                {
                    attachments.push(attachment.id.clone());
                }
            }
            for attachment in attachments {
                self.instance_mut(&attachment)?.attached_to = None;
                transfers.push(attachment);
            }
            let card = self.instance(prior)?;
            let generation = card.entry_generation;
            let definition = self.def(card)?;
            if matches!(
                js_name(&definition.identity_class).as_deref(),
                Some("limited" | "unique")
            ) {
                let identity = definition.identity_key.clone();
                if !self.state.banned_identity_keys.contains(&identity) {
                    self.state.banned_identity_keys.push(identity);
                }
            }
            let card = self.instance(prior)?;
            let seeds = self.behavior(card)?.is_some_and(|b| {
                b.agenda
                    .as_ref()
                    .is_some_and(|a| a.agenda_round_policy == Some(AgendaBehaviorAgendaRoundPolicy::Seeds))
            }) && !card.face_down
                && !self.host_text_blanked(card)?;
            let recover = seeds
                && self
                    .continuity_rule_decision(
                        actor,
                        prior,
                        "seeds-return",
                        vec![json!(replacement), json!(incoming_generation), json!(generation)],
                        vec![
                            json!({"id": "remove", "label": "Remove the old agenda"}),
                            json!({"id": "hand", "label": "Return Seeds of Destruction to hand"}),
                        ],
                        false,
                    )?
                    .as_deref()
                    == Some("hand");
            self.remove_instance(prior, ZoneName::Removed)?;
            if recover {
                self.move_zone(prior, ZoneName::Hand)?;
            }
        }
        Ok(transfers)
    }

    // ts: Engine.foreignCharacterSponsored
    pub(crate) fn foreign_character_sponsored(
        &mut self,
        actor: &str,
        instance_id: &str,
    ) -> EngineResult<()> {
        let card = self
            .state
            .instances
            .get(instance_id)
            .ok_or(EngineError::Invariant("finishSponsor: the card"))?;
        let seat = faction(&self.state, actor)?;
        if self.def(card)?.primary_type != CardType::Character
            || self.race(card)?.is_none_or(|race| race.is_empty())
            || self.loyal_to(card, Some("Neutral"))?
            || self.loyal_to(card, Some(&seat.race))?
        {
            return Ok(());
        }
        let sources = self.instance_ids();
        for source_id in sources {
            let amount = {
                let source = self.instance(&source_id)?;
                let Some(amount) = self.behavior(source)?
                    .and_then(|behavior| behavior.enhancement.as_ref()
                        .and_then(|enhancement| enhancement.unrest_on_target_foreign_character_sponsor))
                    .map(|amount| amount.0)
                else { continue; };
                if amount == 0.0
                    || !self.in_play(source)
                    || self.host_text_blanked(source)?
                    || !self.faction_enhancement_targets(source)?.iter().any(|target| target == actor)
                {
                    continue;
                }
                amount
            };
            let before = faction(&self.state, actor)?.unrest;
            if self.context.command_checkpoint.is_some() {
                self.context.foreign_sponsor_unrest_started = true;
            }
            self.set_unrest(actor, before as f64 + amount, &source_id, actor)?;
            let after = faction(&self.state, actor)?.unrest;
            self.record_unrest_change(actor, after - before)?;
        }
        Ok(())
    }
}

impl Engine {
    // ts: Engine.unitedFleetReady (with unitedFleetMarksClear and unitedFleetPossible)
    pub(crate) fn united_fleet_ready(&self, actor: &str, card: &CardInstance) -> EngineResult<bool> {
        if card.zone != ZoneName::Hand
            || self.zone_seat(card) != actor
            || self.ongoing_sponsorship_banned(actor, card)?
            || self.united_fleet(card)?.is_none()
        {
            return Ok(false);
        }
        let seat = faction(&self.state, actor)?;
        Ok(self.faction_mark_total(seat, MarkName::Shadow)? == 0.0
            && self.faction_mark_total(seat, MarkName::Vorlon)? == 0.0
            && self.identity_allows(&*self.def(card)?, Some(actor))?
            && self.united_fleet_qualifies(&self.united_fleet_candidates(actor)?)?)
    }

    // ts: Engine.unitedReplacementIdentity
    fn united_replacement_identity(
        &self,
        card: &CardInstance,
    ) -> EngineResult<(Option<String>, Option<String>)> {
        let definition = self.def(card)?;
        let species = definition.species.first().cloned();
        if definition.printed_race.as_deref() == Some("Neutral") {
            return Ok((None, species));
        }
        if babylon5_fleet(&definition) {
            return Ok((Some("Babylon 5".to_owned()), None));
        }
        if self.united_fleet(card)?.is_some()
            || definition.name.to_ascii_lowercase().contains("united fleet")
        {
            return Ok((Some("United".to_owned()), None));
        }
        Ok((self.race(card)?, species))
    }

    // ts: Engine.unitedFleetCandidates
    fn united_fleet_candidates(&self, actor: &str) -> EngineResult<Vec<&CardInstance>> {
        let mut fleets = Vec::new();
        for card in self.state.instances.values() {
            if card.controller_seat == actor
                && self.in_play(card)
                && self.def(card)?.primary_type == CardType::Fleet
            {
                fleets.push(card);
            }
        }
        Ok(fleets)
    }

    fn united_military(&self, fleet: &CardInstance) -> EngineResult<f64> {
        let definition = self.def(fleet)?;
        self.reader().current_ability(fleet, &definition, AbilityName::Military)
    }

    // ts: Engine.unitedFleetQualifies
    fn united_fleet_qualifies(&self, fleets: &[&CardInstance]) -> EngineResult<bool> {
        let mut military = 0.0;
        let mut races = BTreeSet::new();
        let mut species = BTreeSet::new();
        for fleet in fleets {
            military += self.united_military(fleet)?;
            let (race, kind) = self.united_replacement_identity(fleet)?;
            races.extend(race.filter(|r| !r.is_empty()));
            species.extend(kind.filter(|s| !s.is_empty()));
        }
        Ok(fleets.len() >= 2 && military >= 15.0 && (races.len() >= 2 || species.len() >= 2))
    }

    // ts: Engine.beginUnitedFleet
    pub(super) fn begin_united_fleet(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let Some(card) = self.state.instances.get(option) else {
            return rejected("That United Fleet cannot be sponsored.");
        };
        if !self.united_fleet_ready(actor, card)? {
            return rejected("That United Fleet cannot be sponsored.");
        }
        let mut options = Vec::new();
        let mut generations = Map::new();
        for fleet in self.united_fleet_candidates(actor)? {
            let (race, species) = self.united_replacement_identity(fleet)?;
            options.push(json!({ "id": fleet.id, "label": format!(
                "{}: Military {} ({})",
                self.def(fleet)?.name,
                self.united_military(fleet)?,
                species.or(race).as_deref().unwrap_or("no race"),
            ) }));
            generations.insert(fleet.id.clone(), json!(fleet.entry_generation));
        }
        let partial = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": "Discard fleets you control with at least 15 current Military and two different races or species.",
            "publicPrompt": format!("{} is choosing fleets to discard.", self.name(actor)),
            "min": 2,
            "max": options.len(),
            "options": options,
        });
        let resume = Map::from_iter([
            ("flow".to_owned(), json!("united-fleet")),
            ("instanceId".to_owned(), json!(card.id)),
            ("sourceGeneration".to_owned(), json!(card.entry_generation)),
            ("fleetGenerations".to_owned(), Value::Object(generations)),
        ]);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishUnitedFleet
    pub(super) fn finish_united_fleet(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        ids: &[String],
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let generation = resume.get("sourceGeneration").and_then(Value::as_i64);
        let card = resume
            .get("instanceId")
            .and_then(Value::as_str)
            .and_then(|id| self.state.instances.get(id))
            .filter(|card| Some(card.entry_generation) == generation);
        let Some(card) = card else {
            return rejected("That United Fleet changed.");
        };
        if !self.united_fleet_ready(actor, card)? {
            return rejected("That United Fleet changed.");
        }
        if ids.iter().collect::<BTreeSet<_>>().len() != ids.len() {
            return rejected("Choose each fleet once.");
        }
        let mut fleets = Vec::new();
        for id in ids {
            let expected = resume
                .get("fleetGenerations")
                .and_then(|entries| entries.get(id))
                .and_then(Value::as_i64);
            let Some(fleet) = self.state.instances.get(id) else {
                return rejected("That fleet changed.");
            };
            if Some(fleet.entry_generation) != expected
                || fleet.controller_seat != actor
                || !self.in_play(fleet)
                || self.def(fleet)?.primary_type != CardType::Fleet
            {
                return rejected("That fleet changed.");
            }
            fleets.push(fleet);
        }
        if !self.united_fleet_qualifies(&fleets)? {
            return rejected("Those fleets need 15 current Military and two different races or species.");
        }
        let card_id = card.id.clone();
        for id in ids {
            self.release_fleet_leaders(id);
        }
        for id in ids {
            self.remove_instance(id, ZoneName::Discard)?;
        }
        self.context.preserve_sponsor_discounts = true;
        let entered = self.enter_play_sponsored(&card_id, ZoneName::Support, actor, actor, None);
        self.context.preserve_sponsor_discounts = false;
        entered?;
        let card = self.instance(&card_id)?;
        let name = self.def(card)?.name.clone();
        let record = literal(json!({
            "actor": actor,
            "targetId": card.id,
            "generation": card.entry_generation,
            "definitionId": card.definition_id,
            "sequence": self.state.sequence,
            "paid": 0,
        }))?;
        self.state.ongoing_sponsorships.get_or_insert_default().push(record);
        self.log("public", &format!("{} sponsors {name}.", self.name(actor)), None)?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }

    // ts: Engine.copyEntryShadowAct
    pub(super) fn copy_entry_shadow_act(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let refused = "That card cannot be sponsored with Shadow of a Shadow.";
        let (source_id, card_id) = option.split_once(':').unwrap_or((option, ""));
        let Some(card) = self.state.instances.get(card_id) else {
            return rejected(refused);
        };
        let source = self
            .copy_entry_shadow_sources(actor, card)?
            .into_iter()
            .find(|source| source.id == source_id);
        let Some(source) = source else {
            return rejected(refused);
        };
        if self.def(card)?.primary_type == CardType::Conflict
            || !self.can_sponsor(faction(&self.state, actor)?, card, false, false)?
        {
            return rejected(refused);
        }
        let selected = literal(json!({
            "id": source.id,
            "generation": source.entry_generation,
            "cardGeneration": card.entry_generation,
        }))?;
        self.instance_mut(card_id)?.shadow_of_shadow_selected_source = Some(selected);
        self.begin_sponsor(actor, card_id, None)
    }

    // ts: Engine.releaseFleetLeaders
    fn release_fleet_leaders(&mut self, fleet: &str) {
        let mut stopped = Vec::new();
        for leader in self.state.instances.values_mut() {
            if leader.leader_of.as_deref() == Some(fleet) {
                leader.leader_of = None;
            }
            if let Some(additional) = &mut leader.additional_leader_of {
                additional.retain(|id| id != fleet);
            }
            stopped.push((leader.id.clone(), leader.entry_generation));
        }
        for action in self.state.source_actions.iter_mut().flatten() {
            if action.leading_fleet_id.as_deref() == Some(fleet)
                && stopped
                    .iter()
                    .any(|(id, generation)| *id == action.source_id && *generation == action.generation)
            {
                action.stopped = Some(true);
            }
        }
    }
}
