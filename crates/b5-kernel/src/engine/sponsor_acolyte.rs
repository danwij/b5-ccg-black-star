//! The optional Acolyte discount of a sponsorship: the offer, its two answers and the payment
//! (gameplay spine milestone 28). The discount on a promotion is not translated.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{controlled, faction, literal},
    sponsor_costs::{Price, js_name},
};
use crate::model::{
    AcolyteUses, CardInstance, CardInstanceSponsorActionMode, CardType, SponsorOrPromote, ZoneName, js,
};
use serde_json::{Map, Value, json};
use std::cmp::Ordering;

fn rejected<T>(message: impl Into<String>) -> EngineResult<T> {
    Err(EngineError::Rejected(message.into()))
}

fn text<'a>(resume: &'a Map<String, Value>, key: &str) -> EngineResult<&'a str> {
    resume
        .get(key)
        .and_then(Value::as_str)
        .ok_or(EngineError::Invariant("an acolyte answer without a string resume field (TypeScript reads String(undefined) only after its own entry checks)"))
}

fn uses_of(resume: &Map<String, Value>) -> EngineResult<Vec<AcolyteUses>> {
    match resume.get("uses") {
        None | Some(Value::Null) => Ok(Vec::new()),
        Some(value) => literal(value.clone()),
    }
}

/// `sort((left, right) => left.id.localeCompare(right.id))`
pub(crate) fn by_id(cards: &mut [&CardInstance]) -> EngineResult<()> {
    if cards
        .iter()
        .any(|card| js::locale_compare(&card.id, &card.id).is_none())
    {
        // Instance ids are minted by the engine as ASCII, so the ICU collation is never needed.
        return Err(EngineError::Invariant("a non-ASCII card instance id"));
    }
    cards.sort_by(|a, b| js::locale_compare(&a.id, &b.id).unwrap_or(Ordering::Equal));
    Ok(())
}

impl Engine {
    // ts: Engine.acolyteCandidates
    fn acolyte_candidates(
        &self,
        actor: &str,
        uses: &[AcolyteUses],
    ) -> EngineResult<Vec<&CardInstance>> {
        let mut candidates = Vec::new();
        for card in controlled(&self.state.instances, actor) {
            let spec = self.behavior(card)?.is_some_and(|b| {
                b.character
                    .as_ref()
                    .is_some_and(|c| c.optional_sponsor_discount.is_some())
            });
            if spec
                && self.in_play(card)
                && !card.rotated
                && !card.neutralized
                && card.neutralized_at_turn != Some(self.state.turn)
                && !uses.iter().any(|used| used.source_id == card.id)
                && !self.host_text_blanked(card)?
            {
                candidates.push(card);
            }
        }
        by_id(&mut candidates)?;
        Ok(candidates)
    }

    // ts: Engine.acolyteDiscards
    fn acolyte_discards(
        &self,
        actor: &str,
        subject: &CardInstance,
    ) -> EngineResult<Vec<&CardInstance>> {
        let event = subject.sponsor_action_event_id.as_deref();
        let mut cards: Vec<&CardInstance> = self
            .hand(actor)?
            .into_iter()
            .filter(|card| card.id != subject.id && Some(card.id.as_str()) != event)
            .collect();
        by_id(&mut cards)?;
        Ok(cards)
    }

    // ts: Engine.offerAcolyte, its `ask` phase
    /// Returns whether it prompted.
    pub(crate) fn offer_acolyte_sponsorship(
        &mut self,
        actor: &str,
        instance_id: &str,
        sponsor_id: &str,
        destination: &str,
        action: SponsorOrPromote,
    ) -> EngineResult<bool> {
        let promote = action == SponsorOrPromote::Promote;
        let card = if promote { self.instance(instance_id)? } else { self.must_control_hand(actor, instance_id)? };
        if card.alternate_price.is_some()
            || card.sponsor_action_mode == Some(CardInstanceSponsorActionMode::Seductive)
            || !(if promote { self.promotion_acolyte_eligible(actor, card)? } else { self.acolyte_eligible(actor, card)? })
        {
            return Ok(false);
        }
        let seat = faction(&self.state, actor)?;
        let definition = self.def(card)?;
        let uses = self.state.acolyte_uses.clone().unwrap_or_default();
        let mut candidates = Vec::new();
        for source in self.acolyte_candidates(actor, &uses)? {
            let race = self.behavior(source)?.and_then(|b| {
                b.character
                    .as_ref()
                    .and_then(|c| c.optional_sponsor_discount.as_ref())
                    .map(|discount| discount.race.clone())
            });
            if race.as_deref() == definition.printed_race.as_deref() {
                candidates.push(source);
            }
        }
        let discards = self.acolyte_discards(actor, card)?;
        let quote = if promote {
            Price::Cost(self.promotion_action_cost(actor, card, Some(sponsor_id))?)
        } else {
            self.sponsor_action_cost(actor, card, Some(sponsor_id))?
        };
        let Price::Cost(quoted) = quote else {
            return rejected("That card's cost is undefined.");
        };
        let payable = |amount: f64| if promote { Ok(amount) } else { self.sponsor_payable(seat, &definition, amount) };
        let spendable = self.payment_spendable(seat)?;
        let can_decline = spendable >= payable(quoted)?;
        if candidates.is_empty() || discards.is_empty() {
            if !can_decline {
                return rejected("Not enough influence.");
            }
            return Ok(false);
        }
        let with_all = js::max(0.0, quoted - candidates.len() as f64 * 2.0);
        if !can_decline && spendable < payable(with_all)? {
            return rejected("Not enough influence.");
        }
        let mut options = Vec::new();
        if can_decline {
            options.push(json!({ "id": "decline", "label": "Do not use another discount" }));
        }
        for source in candidates {
            options.push(json!({
                "id": source.id,
                "label": format!("{}: discard a card and rotate for -2", self.def(source)?.name),
            }));
        }
        let prompt = if can_decline {
            "Discard a card and rotate an Acolyte to reduce this cost by 2, or decline."
        } else {
            "Discard a card and rotate an Acolyte to pay for this action."
        };
        let partial = json!({
            "chooserSeat": actor,
            "kind": "list",
            "optional": false,
            "visibility": "public",
            "prompt": prompt,
            "publicPrompt": format!(
                "{} is choosing an optional sponsorship discount.",
                self.name(actor)
            ),
            "options": options,
            "min": 1,
            "max": 1,
        });
        let mut resume = Map::new();
        resume.insert("flow".to_owned(), json!("acolyte-use"));
        resume.insert("instanceId".to_owned(), json!(instance_id));
        resume.insert("sponsorId".to_owned(), json!(sponsor_id));
        resume.insert("destination".to_owned(), json!(destination));
        resume.insert("action".to_owned(), json!(if promote { "promote" } else { "sponsor" }));
        resume.insert("sourceGeneration".to_owned(), json!(card.entry_generation));
        if let Some(event) = card.sponsor_action_event_id.as_deref() {
            resume.insert("eventId".to_owned(), json!(event));
        }
        resume.insert("uses".to_owned(), json!(uses));
        self.state.acolyte_uses = Some(uses);
        let choice = self.choice(partial, resume)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.resolveOptionNative, the `acolyte-use` and `acolyte-discard` flows
    pub(crate) fn finish_acolyte_choice(
        &mut self,
        actor: &str,
        resume: &Map<String, Value>,
        option: &str,
    ) -> EngineResult<()> {
        let promote = resume.get("action").and_then(Value::as_str) == Some("promote");
        let using = resume.get("flow").and_then(Value::as_str) == Some("acolyte-use");
        let mut uses = uses_of(resume)?;
        let subject_id = text(resume, "instanceId")?;
        let generation = resume.get("sourceGeneration").and_then(Value::as_i64);
        let subject = self
            .state
            .instances
            .get(subject_id)
            .filter(|card| Some(card.entry_generation) == generation);
        let destination = resume
            .get("destination")
            .and_then(Value::as_str)
            .unwrap_or(actor);
        if using {
            let Some(subject) = subject else {
                return rejected("That character changed.");
            };
            let sponsor_id = if promote {
                resume.get("sponsorId").and_then(Value::as_str).unwrap_or("faction")
            } else {
                text(resume, "sponsorId")?
            };
            let resume_sponsor_or_faction = sponsor_id;
            if option == "decline" {
                self.state.acolyte_uses = Some(uses);
                if promote {
                    return self.finish_promote_phased(actor, subject_id, resume_sponsor_or_faction, false);
                }
                return self.finish_sponsor_phased(
                    actor,
                    subject_id,
                    sponsor_id,
                    destination,
                    false,
                );
            }
            let Some(source) = self
                .acolyte_candidates(actor, &uses)?
                .into_iter()
                .find(|card| card.id == option)
            else {
                return rejected("That discount character changed.");
            };
            let discards = self.acolyte_discards(actor, subject)?;
            if discards.is_empty() {
                return rejected("There is no card to discard.");
            }
            let mut options = Vec::new();
            for card in discards {
                options.push(json!({ "id": card.id, "label": self.def(card)?.name }));
            }
            let partial = json!({
                "questionSourceId": source.id,
                "chooserSeat": actor,
                "kind": "list",
                "optional": false,
                "visibility": "public",
                "prompt": "Choose a card in your hand to discard.",
                "publicPrompt": format!("{} is discarding a card.", self.name(actor)),
                "options": options,
                "min": 1,
                "max": 1,
            });
            let mut next = Map::new();
            next.insert("flow".to_owned(), json!("acolyte-discard"));
            next.insert("instanceId".to_owned(), json!(subject.id));
            next.insert("sponsorId".to_owned(), json!(sponsor_id));
            next.insert("destination".to_owned(), json!(destination));
            next.insert("action".to_owned(), json!(if promote { "promote" } else { "sponsor" }));
            next.insert("sourceGeneration".to_owned(), json!(subject.entry_generation));
            next.insert("discountId".to_owned(), json!(source.id));
            next.insert("discountGeneration".to_owned(), json!(source.entry_generation));
            next.insert("uses".to_owned(), json!(uses));
            let choice = self.choice(partial, next)?;
            self.prompt(choice);
            return Ok(());
        }
        let discarded = self.state.instances.get(option);
        let (Some(subject), Some(discarded)) = (subject, discarded) else {
            return rejected("That discarded card changed.");
        };
        if discarded.zone != ZoneName::Hand
            || self.zone_seat(discarded) != actor
            || !self
                .acolyte_discards(actor, subject)?
                .iter()
                .any(|card| card.id == discarded.id)
        {
            return rejected("That discarded card changed.");
        }
        uses.push(literal(json!({
            "sourceId": text(resume, "discountId")?,
            "sourceGeneration": resume.get("discountGeneration"),
            "discardId": discarded.id,
            "discardGeneration": discarded.entry_generation,
            "discardKey": discarded.secret_key,
        }))?);
        self.state.acolyte_uses = Some(uses);
        if promote {
            let sponsor_id = resume.get("sponsorId").and_then(Value::as_str).unwrap_or("faction");
            return self.finish_promote_phased(actor, subject_id, sponsor_id, true);
        }
        let sponsor_id = text(resume, "sponsorId")?;
        self.finish_sponsor_phased(actor, subject_id, sponsor_id, destination, true)
    }

    // ts: Engine.applyAcolyteUses, with Engine.markRotated
    pub(crate) fn apply_acolyte_uses(
        &mut self,
        actor: &str,
        uses: &[AcolyteUses],
    ) -> EngineResult<(Vec<Value>, Vec<Value>)> {
        let mut rotations_done = Vec::new();
        let mut discards_done = Vec::new();
        for used in uses {
            let ready = match self.state.instances.get(&used.source_id) {
                Some(source) => {
                    !self.host_text_blanked(source)?
                        && self.behavior(source)?.is_some_and(|b| {
                            b.character
                                .as_ref()
                                .is_some_and(|c| c.optional_sponsor_discount.is_some())
                        })
                        && source.entry_generation == used.source_generation
                        && self.in_play(source)
                        && !source.rotated
                        && !source.neutralized
                }
                None => false,
            };
            if !ready {
                return rejected("That discount character changed.");
            }
            let held = self.state.instances.get(&used.discard_id).is_some_and(|card| {
                card.entry_generation == used.discard_generation
                    && card.secret_key == used.discard_key
                    && card.zone == ZoneName::Hand
                    && self.zone_seat(card) == actor
            });
            if !held {
                return rejected("That discarded card changed.");
            }
            self.move_zone(&used.discard_id, ZoneName::Discard)?;
            self.instance_mut(&used.discard_id)?.face_down = false;
            discards_done.push(serde_json::json!({
                "id": used.discard_id,
                "generation": used.discard_generation,
                "key": used.discard_key,
            }));
            let card = self.instance(&used.source_id)?;
            if card.rotated {
                continue;
            }
            let character = match card.converted_card_type {
                Some(converted) => js_name(&converted).as_deref() == Some("character"),
                None => self.def(card)?.primary_type == CardType::Character,
            };
            let sequence = self.state.next_serial;
            self.state.next_serial += 1;
            let turn = self.state.turn;
            let card = self.instance_mut(&used.source_id)?;
            card.rotated = true;
            card.rotation_sequence = Some(sequence);
            let generation = card.entry_generation;
            rotations_done.push(serde_json::json!({
                "id": used.source_id,
                "generation": generation,
                "sequence": sequence,
            }));
            if character {
                let record = literal(json!({
                    "id": used.source_id,
                    "generation": generation,
                    "turn": turn,
                    "sequence": sequence,
                }))?;
                let rotations = self.state.native_character_rotations.get_or_insert_default();
                rotations.retain(|rotation| rotation.turn >= turn - 1);
                rotations.push(record);
            }
        }
        self.state.acolyte_uses = None;
        Ok((rotations_done, discards_done))
    }
}
