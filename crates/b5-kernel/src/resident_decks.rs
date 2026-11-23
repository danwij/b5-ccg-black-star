use crate::deck_validation::{DeckValidationError, validate_deck};
use crate::resident_setup::SetupBoard;
use crate::{Admission, KernelError, MAX_SAFE_INTEGER, ResidentMatch};
use serde_json::{Value, json};

pub(crate) fn submitted_instance(owner: &str, definition_id: &str, serial: u64) -> Value {
    json!({
        "id": format!("inst-{serial}"),
        "definitionId": definition_id, "ownerSeat": owner, "controllerSeat": owner, "zone": "submitted",
        "rotated": false, "neutralized": false, "neutralizedAtTurn": null,
        "normalDamage": 0, "severeDamage": 0, "marks": {}, "entryGeneration": 1,
        "secretKey": format!("secret-{}", serial + 1), "faceDown": false,
        "attachedTo": null, "linkedInstanceId": null, "freeReplaceWithName": null, "suppressedBoldTraits": [],
        "leaderOf": null, "sustainLeadership": false, "continuous": [], "printedDelta": {}, "zeroed": false,
        "resolutionDouble": false, "chaos": 0, "suppressed": false, "capturedFromSeat": null,
        "captureMethod": null, "controlUntilEotPriorSeat": null, "suppressionClearedUntilEot": false,
        "suppressedUntilTurn": null, "temporaryUntilEndOfTurn": false, "dustNeutralizeAtEot": false,
        "dustStartedZeroPsi": false, "storedInstanceIds": [], "storedOnInstanceId": null, "lastEntryMethod": null,
    })
}

impl ResidentMatch {
    /// Pin the definition ID ordering of the reference runtime at open time.
    /// It only affects the normalized deck list, not physical card creation.
    pub fn with_deck_catalog_order(mut self, order: Vec<String>) -> Result<Self, KernelError> {
        let catalog = self
            .event_catalog
            .as_ref()
            .ok_or(KernelError::InvalidSnapshot("deck catalog order"))?;
        if order.len() != catalog.len() || order.iter().any(|id| !catalog.contains_key(id)) {
            return Err(KernelError::InvalidSnapshot("deck catalog order"));
        }
        let ranks: std::collections::HashMap<_, _> = order
            .into_iter()
            .enumerate()
            .map(|(index, id)| (id, index))
            .collect();
        if ranks.len() != catalog.len() {
            return Err(KernelError::InvalidSnapshot("deck catalog order"));
        }
        self.deck_catalog_order = Some(ranks);
        Ok(self)
    }

    pub(crate) fn submit_deck(
        &mut self,
        actor: &str,
        command_id: &str,
        args: &Value,
    ) -> Result<Admission, KernelError> {
        if !args.is_object() {
            return Ok(Admission::NeedsGameplay);
        }
        if self.snapshot["configFrozen"] == true {
            return Ok(self.reject_deck(command_id, "Decks are locked."));
        }
        if self.snapshot["pending"]["chooserSeat"] == actor
            || (!self.supports_setup_board(SetupBoard::Submitted) && !self.supports_openings())
        {
            return Ok(Admission::NeedsGameplay);
        }
        let Some(seat) = self.snapshot["factions"]
            .as_array()
            .and_then(|seats| seats.iter().find(|seat| seat["seatId"] == actor))
        else {
            return Ok(Admission::NeedsGameplay);
        };
        if self.snapshot["acknowledged"][actor] != true {
            return Ok(self.reject_deck(
                command_id,
                "Acknowledge the manifest before submitting a deck.",
            ));
        }
        let (Some(catalog), Some(order)) = (&self.event_catalog, &self.deck_catalog_order) else {
            return Ok(Admission::NeedsGameplay);
        };
        let race = seat["race"]
            .as_str()
            .expect("seat race checked by the setup guard");
        let ruleset = self.snapshot["manifest"]["rulesetId"]
            .as_str()
            .ok_or(KernelError::InvalidSnapshot("manifest.rulesetId"))?;
        let minimum = self.snapshot["manifest"]["deckMinimum"]
            .as_u64()
            .ok_or(KernelError::InvalidSnapshot("manifest.deckMinimum"))?;
        let mut deck = match validate_deck(&args["deck"], race, ruleset, minimum, catalog) {
            Ok(deck) => deck,
            Err(DeckValidationError::Illegal(message)) => {
                return Ok(self.reject_deck(command_id, &message));
            }
            Err(DeckValidationError::Data(error)) => return Err(error),
        };

        let version = self.next_version()?;
        let sequence = self.next_event_sequence()?;
        let mut serial = self.snapshot["nextSerial"]
            .as_u64()
            .expect("serial checked by the setup guard");
        if serial
            .checked_add(2 * deck.total)
            .is_none_or(|next| next > MAX_SAFE_INTEGER)
        {
            return Err(KernelError::InvalidSnapshot("nextSerial"));
        }
        let name = seat["displayName"].as_str().unwrap_or(actor);
        let message = format!("{name} submitted a deck of {} cards.", deck.total);
        let mut added = Vec::new();
        for entry in &deck.entries {
            for _ in 0..entry.count {
                added.push((
                    format!("inst-{serial}"),
                    submitted_instance(actor, entry.definition_id, serial),
                ));
                serial += 2;
            }
        }
        deck.entries.sort_by_key(|entry| order[entry.definition_id]);
        let cards: Vec<_> = deck
            .entries
            .iter()
            .map(|entry| json!({"definitionId":entry.definition_id,"count":entry.count}))
            .collect();

        self.reconcile_empty_setup()?;
        self.snapshot["currentArgs"] = args.clone();
        let instances = self.snapshot["instances"]
            .as_object_mut()
            .expect("instances were checked");
        instances.retain(|_, instance| instance["ownerSeat"] != actor);
        instances.extend(added);
        self.snapshot["nextSerial"] = serial.into();
        self.snapshot["decksSubmitted"][actor] = true.into();
        if self.snapshot.get("submittedDeckLists").is_none() {
            self.snapshot["submittedDeckLists"] = json!({});
        }
        self.snapshot["submittedDeckLists"][actor] = json!({"factionRace":deck.race,"cards":cards});
        self.snapshot["openingsSelected"][actor] = false.into();
        self.append_public_event(actor, message, sequence);
        Ok(self.complete_success(command_id, version))
    }

    fn reject_deck(&mut self, id: &str, message: &str) -> Admission {
        let result = json!({
            "ok":false,"commandId":id,"version":self.version,
            "error":{"code":"illegal","message":message},"events":[],
        });
        self.record_receipt(id, result)
    }
}
