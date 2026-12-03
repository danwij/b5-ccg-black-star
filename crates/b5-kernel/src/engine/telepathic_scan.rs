//! Telepathic Scan: inspect a privately sampled hand, then discard a single shown card.

use super::{
    Engine,
    error::{EngineError, EngineResult},
    helpers::{literal, safe_integer},
    random::random_shuffle,
};
use crate::model::{AbilityName, IdGenerationKey, PendingChoice, PhaseName, ZoneName};
use serde::Deserialize;
use serde_json::{Map, Value, json};

const REWARD_KIND: &str = "first-psi-hand-discard";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScanDiscard {
    kind: String,
    conflict_id: String,
    seat_id: String,
    source_id: String,
    zone: ZoneName,
    entries: Vec<IdGenerationKey>,
    remaining: i64,
}

fn entry_refs(entries: &[IdGenerationKey]) -> Vec<Value> {
    entries
        .iter()
        .map(|entry| json!({"id":entry.id,"key":entry.key,"generation":entry.generation}))
        .collect()
}

fn inspection_page(option: &str) -> EngineResult<usize> {
    option.strip_prefix("page:")
        .ok_or_else(|| EngineError::Rejected("Finish reviewing the hand.".to_owned()))?
        .parse()
        .map_err(|_| EngineError::Rejected("Choose a hand page.".to_owned()))
}

fn object(value: Value) -> EngineResult<Map<String, Value>> {
    match value {
        Value::Object(fields) => Ok(fields),
        _ => Err(EngineError::Invariant("Telepathic Scan resume should be an object")),
    }
}

impl Engine {
    // ts: Engine.beginFollowInspection and Engine.startFollowReview, first-psi-hand-discard
    pub(super) fn begin_telepathic_scan(&mut self, id: &str) -> EngineResult<()> {
        self.conflict_mut(id)?.inspection_reward_done = Some(true);
        let conflict = self.conflict(id)?;
        let Some(seat) = conflict.target_faction_seat.clone().filter(|seat| !seat.is_empty()) else {
            return Ok(());
        };
        let Some(first) = conflict.first_rotated_supporter.as_ref() else {
            return Ok(());
        };
        let psi = match self.state.instances.get(&first.id) {
            Some(card) if card.entry_generation == first.generation && self.in_play(card) => {
                safe_integer(self.resting_ability(card, AbilityName::Psi)?, "Telepathic Scan base Psi")?
            }
            _ => first.base_psi,
        };
        let source = conflict.card_instance_id.clone().or_else(|| conflict.inspection_source_id.clone());
        let actor = conflict.initiator_seat.clone();
        let first = self.conflict_mut(id)?.first_rotated_supporter.as_mut()
            .ok_or(EngineError::Invariant("Telepathic Scan lost its first supporter"))?;
        first.base_psi = psi;
        if psi <= 0 {
            return Ok(());
        }

        let hand: Vec<_> = self.hand(&seat)?.into_iter().map(|card| card.id.clone()).collect();
        let amount = usize::try_from(psi).map_err(|_| EngineError::Unsupported("Telepathic Scan: a prefix length"))?;
        let picked = random_shuffle(&mut self.state, hand, &format!("scan:{id}"))?;
        let mut entries = Vec::new();
        let mut titles = Vec::new();
        for card_id in picked.into_iter().take(amount) {
            let card = self.instance(&card_id)?;
            titles.push(self.def(card)?.name.clone());
            entries.push(IdGenerationKey {
                id: card_id,
                key: card.secret_key.clone(),
                generation: card.entry_generation,
            });
        }
        if entries.is_empty() {
            return Ok(());
        }
        let source = source.ok_or(EngineError::Unsupported("Telepathic Scan: no inspection source"))?;
        let titles = titles.join(", ");
        self.log("chooser", &format!("You show {}: {titles}.", self.name(&actor)), Some(&seat))?;
        if let Some(play) = self
            .state
            .event_plays
            .iter_mut()
            .rev()
            .find(|play| play.source_instance_id.as_deref() == Some(source.as_str()))
        {
            play.irreversible_reason = Some("Private information cannot be unrevealed (REV03).".to_owned());
        }
        self.log("chooser", &format!("Shown cards: {titles}."), Some(&actor))?;
        let next = json!({
            "kind":"follow-reward","rewardKind":REWARD_KIND,"conflictId":id,"seatId":seat,
            "sourceId":source,"zone":"hand","entries":entry_refs(&entries),"remaining":1
        });
        self.prompt_hand_review(&actor, &source, &entries, 0, Some(next))
    }

    // ts: Engine.beginCardInspection, the compulsory Mind's Eye review
    pub(super) fn begin_minds_eye_inspection(
        &mut self,
        actor: &str,
        source: &str,
        target_seat: &str,
    ) -> EngineResult<()> {
        let mut cards = Vec::new();
        let mut names = Vec::new();
        for card in self.hand(target_seat)?.into_iter().filter(|card| card.id != source) {
            cards.push(IdGenerationKey {
                id: card.id.clone(),
                key: card.secret_key.clone(),
                generation: card.entry_generation,
            });
            names.push(self.def(card)?.name.clone());
        }
        if cards.is_empty() {
            return Ok(());
        }
        if let Some(play) = self.state.event_plays.iter_mut().rev()
            .find(|play| play.source_instance_id.as_deref() == Some(source))
        {
            play.irreversible_reason = Some("Private information cannot be unrevealed (REV03).".to_owned());
        }
        self.log("chooser", &format!("Shown cards: {}.", names.join(", ")), Some(actor))?;
        self.prompt_hand_review(actor, source, &cards, 0, None)
    }

    // ts: Engine.promptHandInspection, hand-only review
    fn prompt_hand_review(
        &mut self,
        actor: &str,
        source: &str,
        cards: &[IdGenerationKey],
        page: usize,
        next: Option<Value>,
    ) -> EngineResult<()> {
        if let Some(conflict) = self.current_resolving()?
            && conflict.card_instance_id.as_deref() == Some(source)
            && !cards.is_empty()
        {
            let id = conflict.id.clone();
            self.conflict_mut(&id)?.irreversible_effect_reason =
                Some("A printed conflict effect revealed private information (REV03).".to_owned());
        }
        let pages = cards.len().div_ceil(3);
        if page >= pages {
            return Err(EngineError::Rejected("Choose a hand page.".to_owned()));
        }
        let mut options = Vec::new();
        if page > 0 {
            options.push(json!({"id":format!("page:{}", page-1),"label":"Previous cards"}));
        }
        if page + 1 < pages {
            options.push(json!({"id":format!("page:{}", page+1),"label":"Next cards"}));
        }
        options.push(json!({"id":"done","label":"Finished reviewing"}));
        let mut choice = self.choice(
            json!({
                "chooserSeat":actor,"kind":"hand-inspection","optional":false,"visibility":"chooser",
                "prompt":format!("Review the shown hand (page {} of {pages}). Tap a card to inspect it.", page+1),
                "publicPrompt":format!("{} is reviewing shown cards.", self.name(actor)),
                "options":options,"min":1,"max":1
            }),
            object(json!({"flow":"hand-inspection","sourceId":source,"cards":entry_refs(cards),"page":page,"zone":"hand"}))?,
        )?;
        if let Some(next) = next {
            choice.resume.insert("inspectionNext".to_owned(), next)?;
        }
        self.prompt(choice);
        Ok(())
    }

    fn scan_entry_live(&self, seat: &str, entry: &IdGenerationKey) -> bool {
        self.state.instances.get(&entry.id).is_some_and(|card| {
            card.zone == ZoneName::Hand && card.owner_seat == seat
                && card.secret_key == entry.key && card.entry_generation == entry.generation
        })
    }

    fn finish_telepathic_inspection(&mut self, id: &str) -> EngineResult<()> {
        if self.state.phase == PhaseName::Resolution
            && self.state.resolving_conflict_id.as_deref() == Some(id)
            && self.state.conflicts.iter().any(|conflict| conflict.id == id)
        {
            self.continue_resolved_conflict(id)?;
        }
        Ok(())
    }

    pub(super) fn answer_telepathic_scan(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let review = pending.flow() == Some("hand-inspection");
        if review
            && resume.get("inspectionNext").is_none()
            && resume.get("zone").and_then(Value::as_str) == Some("hand")
            && let Some(source) = resume.get("sourceId").and_then(Value::as_str)
            && let Some(card) = self.state.instances.get(source)
            && self.definition_behavior(self.def(card)?.as_ref())?
                .is_some_and(|behavior| behavior.id == "event.minds-eye")
        {
            if option == "done" {
                return Ok(());
            }
            let page = inspection_page(option)?;
            let cards: Vec<IdGenerationKey> = literal(resume.get("cards").cloned().unwrap_or(Value::Null))?;
            return self.prompt_hand_review(actor, source, &cards, page, None);
        }
        let context = if review {
            resume.get("inspectionNext").cloned().unwrap_or(Value::Null)
        } else {
            serde_json::to_value(resume).map_err(|error| EngineError::Unrepresentable(error.to_string()))?
        };
        if context.get("rewardKind").and_then(Value::as_str) != Some(REWARD_KIND) {
            return Err(EngineError::Unsupported("resolveOptionNative: an untranslated flow"));
        }
        let mut scan: ScanDiscard = literal(context.clone())?;
        if scan.kind != "follow-reward" || scan.zone != ZoneName::Hand || scan.remaining != 1
            || context.get("optionalDiscard").is_some()
        {
            return Err(EngineError::Unsupported("Telepathic Scan: a different inspection reward"));
        }
        if review {
            if option != "done" {
                let page = inspection_page(option)?;
                let cards: Vec<IdGenerationKey> = literal(resume.get("cards").cloned().unwrap_or(Value::Null))?;
                return self.prompt_hand_review(actor, &scan.source_id, &cards, page, Some(context));
            }
            scan.entries.retain(|entry| self.scan_entry_live(&scan.seat_id, entry));
            if scan.entries.is_empty() {
                return self.finish_telepathic_inspection(&scan.conflict_id);
            }
            let options = scan.entries.iter().map(|entry| {
                Ok(json!({"id":entry.id,"label":self.def(self.instance(&entry.id)?)?.name}))
            }).collect::<EngineResult<Vec<_>>>()?;
            let mut context = object(context)?;
            context.insert("flow".to_owned(), json!("follow-discard"));
            context.insert("entries".to_owned(), json!(entry_refs(&scan.entries)));
            let choice = self.choice(json!({
                "chooserSeat":actor,"kind":"list","optional":false,"visibility":"chooser",
                "prompt":"Choose an inspected card to discard (1 remaining).",
                "publicPrompt":format!("{} is resolving inspected cards.",self.name(actor)),
                "options":options,"min":1,"max":1
            }),context)?;
            self.prompt(choice);
            return Ok(());
        }
        if !scan.entries.iter().any(|entry| entry.id == option && self.scan_entry_live(&scan.seat_id, entry)) {
            return Err(EngineError::Rejected("That inspected card changed.".to_owned()));
        }
        self.remove_instance(option, ZoneName::Discard)?;
        let card = self.instance_mut(option)?;
        card.face_down = false;
        let generation = card.entry_generation;
        let previous = std::mem::replace(&mut self.context.recording_event_effects, true);
        let recorded = self.record_benefit(json!({
            "kind":"handDiscard","seatId":scan.seat_id,"amount":1,"targetInstanceId":option,
            "targetEntryGeneration":generation,"conflictId":scan.conflict_id,"sourceInstanceId":scan.source_id
        }));
        self.context.recording_event_effects = previous;
        recorded?;
        self.finish_telepathic_inspection(&scan.conflict_id)
    }
}
