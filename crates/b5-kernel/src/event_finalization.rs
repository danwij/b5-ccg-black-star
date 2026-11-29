use crate::{KernelError, ResidentMatch, field};
use serde_json::{Map, Value};

pub(crate) struct EventPlayUpdate {
    index: usize,
    definition: Option<Value>,
    actual_amount: Option<Value>,
    context: Value,
}

impl ResidentMatch {
    /// Install the same trusted definition lookup a TypeScript engine receives.
    /// An explicit empty lookup models a catalog with no matching definitions.
    pub fn with_event_catalog(
        mut self,
        catalog: impl Into<std::sync::Arc<Map<String, Value>>>,
    ) -> Result<Self, KernelError> {
        let catalog = catalog.into();
        if catalog.iter().any(|(id, definition)| {
            id.is_empty() || !definition.is_object() || definition["id"] != id.as_str()
        }) {
            return Err(KernelError::InvalidSnapshot("event catalog"));
        }
        self.event_catalog = Some(catalog);
        self.sinclair_identity_keys = None;
        Ok(self)
    }

    /// Compute all writebacks first so an unported or malformed record cannot
    /// partially settle earlier records or mutate the enclosing command.
    pub(crate) fn plan_event_finalization(
        &self,
    ) -> Result<Option<Vec<EventPlayUpdate>>, KernelError> {
        let records = field(&self.snapshot, "eventPlays")
            .as_array()
            .ok_or(KernelError::InvalidSnapshot("eventPlays"))?;
        let mut updates = Vec::new();
        for (index, play) in records.iter().enumerate() {
            if play["effectiveDefinition"].is_object() && play["applicationContext"].is_object() {
                continue;
            }

            let id = play["definitionId"]
                .as_str()
                .ok_or(KernelError::InvalidSnapshot("eventPlays.definitionId"))?;
            let source = play["sourceInstanceId"]
                .as_str()
                .and_then(|id| field(&self.snapshot, "instances").get(id));
            let mut current = None;
            if let Some(source) = source {
                let start = &source["eventApplicationStart"];
                if !start.is_null() {
                    let start_sequence =
                        start["sequence"]
                            .as_f64()
                            .ok_or(KernelError::InvalidSnapshot(
                                "eventApplicationStart.sequence",
                            ))?;
                    let play_sequence = play["sequence"]
                        .as_f64()
                        .ok_or(KernelError::InvalidSnapshot("eventPlays.sequence"))?;
                    if play_sequence > start_sequence {
                        current = Some(source);
                    }
                }
            }

            let saved_definition = current
                .map(|source| &source["eventDefinitionSnapshot"])
                .filter(|definition| !definition.is_null());
            let definition = match (saved_definition, &self.event_catalog) {
                (Some(definition), _) if definition.is_object() => Some(definition.clone()),
                (Some(_), _) => {
                    return Err(KernelError::InvalidSnapshot("eventDefinitionSnapshot"));
                }
                (None, Some(catalog)) => catalog.get(id).cloned(),
                (None, None) => return Ok(None),
            };

            let actual = current
                .map(|source| &source["eventApplicationActual"])
                .filter(|actual| !actual.is_null())
                .map(|actual| &actual["amount"]);
            let amount = actual.unwrap_or(&play["influencePaid"]);
            if !amount.is_number() {
                return Err(KernelError::InvalidSnapshot("eventPlays.influencePaid"));
            }

            let mut context = match current.map(|source| &source["eventApplicationDraft"]) {
                None | Some(Value::Null) => Map::new(),
                Some(Value::Object(draft)) => draft.clone(),
                Some(_) => return Err(KernelError::InvalidSnapshot("eventApplicationDraft")),
            };
            context.insert("amount".into(), amount.clone());
            updates.push(EventPlayUpdate {
                index,
                definition,
                actual_amount: actual.cloned(),
                context: Value::Object(context),
            });
        }
        Ok(Some(updates))
    }

    pub(crate) fn apply_event_finalization(
        &mut self,
        updates: Vec<EventPlayUpdate>,
    ) -> Result<(), KernelError> {
        let plays = self
            .snapshot
            .get_mut("eventPlays")
            .and_then(Value::as_array_mut)
            .ok_or(KernelError::InvalidSnapshot("eventPlays"))?;
        // The plan read these indexes from the same list; check them all before writing any.
        if updates.iter().any(|update| update.index >= plays.len()) {
            return Err(KernelError::InvalidSnapshot("eventPlays"));
        }
        for update in updates {
            let Some(play) = plays.get_mut(update.index) else {
                return Err(KernelError::InvalidSnapshot("eventPlays"));
            };
            if let Some(definition) = update.definition {
                play["effectiveDefinition"] = definition;
            }
            if let Some(amount) = update.actual_amount {
                play["influencePaid"] = amount;
            }
            play["applicationContext"] = update.context;
        }
        Ok(())
    }
}
