//! Seat projection: the monitored-deal view of a recipient.
use super::{
    Engine,
    error::{EngineError, EngineResult},
};
use crate::model::{MonitoredContext, MonitoredContextStatus, MonitoredDraft};
use serde::Serialize;
use serde_json::{Map, Value};

/// A typed value written as the JSON the projection carries (TypeScript `structuredClone`).
fn serialized<T: Serialize>(value: &T) -> EngineResult<Value> {
    serde_json::to_value(value)
        .map_err(|error| EngineError::Unrepresentable(format!("monitored projection: {error}")))
}

impl Engine {
    // ts: Engine.monitoredDealProjection
    pub(crate) fn monitored_deal_projection(&self, recipient: Option<&str>) -> EngineResult<Value> {
        // TypeScript `recipient ? ... : ...` treats the empty string as absent.
        let recipient = recipient.filter(|seat| !seat.is_empty());
        let (all_contexts, all_drafts, contracts) = match self.state.monitored_deals.as_ref() {
            Some(state) => (
                state.contexts.as_slice(),
                state.drafts.as_slice(),
                state.contracts.as_slice(),
            ),
            // `emptyMonitoredState()` when the match has no monitored deals.
            None => (&[][..], &[][..], &[][..]),
        };
        let drafts: Vec<&MonitoredDraft> = match recipient {
            Some(seat) => all_drafts
                .iter()
                .filter(|draft| draft.audience.0 == seat || draft.audience.1 == seat)
                .collect(),
            None => Vec::new(),
        };
        let contexts: Vec<&MonitoredContext> = match recipient {
            Some(seat) => all_contexts
                .iter()
                .filter(|context| {
                    matches!(
                        context.status,
                        MonitoredContextStatus::Available
                            | MonitoredContextStatus::Drafting
                            | MonitoredContextStatus::Reversed
                    ) && (context.proposer_seat == seat
                        || drafts.iter().any(|draft| draft.context_id == context.id))
                })
                .collect(),
            None => Vec::new(),
        };
        let acceptance_open = self.monitored_acceptance_open()?;

        let mut projection = Map::new();
        projection.insert("contexts".to_owned(), serialized(&contexts)?);
        projection.insert("drafts".to_owned(), serialized(&drafts)?);
        projection.insert("contracts".to_owned(), serialized(&contracts)?);
        projection.insert("acceptanceOpen".to_owned(), Value::Bool(acceptance_open));
        if !acceptance_open {
            projection.insert(
                "acceptanceReason".to_owned(),
                Value::String("Finish the current required choice; acceptance opens at an ordinary public Action or public ballot.".to_owned()),
            );
        }
        if !contexts.is_empty() || !drafts.is_empty() {
            projection.insert("authoring".to_owned(), serialized(&self.monitored_deal_facts()?)?);
        }
        if let Some(seat) = recipient {
            if let Some(breach) = self
                .state
                .monitored_breach
                .as_deref()
                .filter(|breach| breach.actor == seat)
            {
                projection.insert("warning".to_owned(), serialized(&breach.assessment)?);
            }
            projection.insert(
                "fulfillmentChoices".to_owned(),
                Value::Array(self.monitored_fulfillment_choices(seat)?),
            );
        }
        Ok(Value::Object(projection))
    }
}
