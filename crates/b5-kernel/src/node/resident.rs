//! Process-local, privileged migration sessions. The live gateway does not use these handles.

use crate::{ReplayAudience, ResidentCommand, ResidentMatch};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::{cell::RefCell, collections::HashMap, error::Error};

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "kebab-case")]
enum Request {
    /// Store a catalog once per process. Callers name it by a content key they choose, so a
    /// later caller can find it again without sending it.
    RegisterCatalog {
        key: String,
        #[serde(rename = "eventCatalog")]
        event_catalog: Map<String, Value>,
        #[serde(rename = "deckCatalogOrder")]
        deck_catalog_order: Option<Vec<String>>,
        #[serde(default, rename = "completeCatalog")]
        complete_catalog: bool,
    },
    FindCatalog {
        key: String,
    },
    /// Load a checkpoint into the typed model and export it again (the round-trip gate).
    ModelRoundTrip {
        snapshot: Value,
    },
    Open {
        snapshot: Value,
        /// A registered catalog. Exclusive with the inline catalog fields.
        catalog: Option<u32>,
        #[serde(rename = "eventCatalog")]
        event_catalog: Option<Map<String, Value>>,
        #[serde(rename = "deckCatalogOrder")]
        deck_catalog_order: Option<Vec<String>>,
        #[serde(default, rename = "completeCatalog")]
        complete_catalog: bool,
    },
    Apply {
        handle: u32,
        actor: String,
        command: ResidentCommand,
    },
    Snapshot {
        handle: u32,
    },
    /// The translated engine methods `probe` can run.
    ProbeMethods,
    /// Run translated read-only engine methods (the query probes) on a match's current state, or
    /// on a given checkpoint with a registered catalog.
    Probe {
        handle: Option<u32>,
        snapshot: Option<Value>,
        catalog: Option<u32>,
        calls: Vec<ProbeCall>,
    },
    /// Run one command on the structural engine (`engine::Engine::apply`) from a checkpoint with a
    /// registered catalog, and answer with its result and the state it leaves.
    StructuralApply {
        catalog: u32,
        snapshot: Value,
        actor: String,
        command: Value,
        /// The performer records TypeScript holds for the state, if any.
        offers: Option<Value>,
    },
    DecisionStamp {
        handle: u32,
    },
    ReconstructionVisibility {
        handle: u32,
        recipient: String,
    },
    SeatVisibility {
        handle: u32,
        recipient: String,
    },
    ProjectEvents {
        handle: u32,
        recipient: Option<String>,
    },
    ExportReplay {
        handle: u32,
        audience: ReplayAudience,
    },
    FinishedView {
        handle: u32,
    },
    Close {
        handle: u32,
    },
}

#[derive(Deserialize)]
struct ProbeCall {
    method: String,
    #[serde(default)]
    args: Vec<Value>,
}

/// Immutable once registered, so a contained panic leaves it valid.
struct Catalog {
    /// Shared with every match opened on it, which only reads it.
    event_catalog: std::sync::Arc<Map<String, Value>>,
    deck_catalog_order: Option<Vec<String>>,
    complete_catalog: bool,
    /// The catalog typed for the structural engine, built on the first probe.
    content: std::cell::OnceCell<std::sync::Arc<crate::engine::content::Content>>,
}

#[derive(Default)]
struct Sessions {
    next: u32,
    live: HashMap<u32, ResidentMatch>,
    next_catalog: u32,
    catalogs: HashMap<u32, Catalog>,
    catalog_keys: HashMap<String, u32>,
    /// The registered catalog each match was opened with, for the structural engine.
    match_catalogs: HashMap<u32, u32>,
}

fn open_match(
    snapshot: Value,
    event_catalog: Option<std::sync::Arc<Map<String, Value>>>,
    deck_catalog_order: Option<Vec<String>>,
    complete_catalog: bool,
) -> Result<ResidentMatch, Box<dyn Error>> {
    let engine = ResidentMatch::from_value(snapshot)?;
    let engine = match event_catalog {
        Some(catalog) => engine.with_event_catalog(catalog)?,
        None => engine,
    };
    let engine = if complete_catalog {
        engine.with_complete_catalog()?
    } else {
        engine
    };
    Ok(match deck_catalog_order {
        Some(order) => engine.with_deck_catalog_order(order)?,
        None => engine,
    })
}

impl Sessions {
    fn get(&self, handle: u32) -> Result<&ResidentMatch, Box<dyn Error>> {
        self.live
            .get(&handle)
            .ok_or_else(|| "unknown resident match handle".into())
    }

    /// The typed content of a registered catalog, built once and shared by every engine on it.
    fn typed_content(
        &self,
        catalog_id: u32,
    ) -> Result<std::sync::Arc<crate::engine::content::Content>, Box<dyn Error>> {
        let catalog = self
            .catalogs
            .get(&catalog_id)
            .ok_or("unknown resident catalog handle")?;
        Ok(match catalog.content.get() {
            Some(content) => content.clone(),
            None => {
                let typed = std::sync::Arc::new(crate::engine::content::Content::from_catalog(
                    &catalog.event_catalog,
                )?);
                catalog.content.get_or_init(|| typed).clone()
            }
        })
    }

    fn execute(&mut self, request: Request) -> Result<Value, Box<dyn Error>> {
        Ok(match request {
            Request::RegisterCatalog {
                key,
                event_catalog,
                deck_catalog_order,
                complete_catalog,
            } => {
                if key.is_empty() {
                    return Err("a registered catalog needs a key".into());
                }
                if let Some(id) = self.catalog_keys.get(&key) {
                    return Ok((*id).into());
                }
                let id = self
                    .next_catalog
                    .checked_add(1)
                    .ok_or("resident catalog handles exhausted")?;
                self.next_catalog = id;
                self.catalogs.insert(
                    id,
                    Catalog {
                        event_catalog: std::sync::Arc::new(event_catalog),
                        deck_catalog_order,
                        complete_catalog,
                        content: std::cell::OnceCell::new(),
                    },
                );
                self.catalog_keys.insert(key, id);
                id.into()
            }
            Request::ModelRoundTrip { snapshot } => {
                crate::model::MatchState::from_value(snapshot)?.to_value()?
            }
            Request::FindCatalog { key } => self
                .catalog_keys
                .get(&key)
                .map_or(Value::Null, |id| (*id).into()),
            Request::Open {
                snapshot,
                catalog,
                event_catalog,
                deck_catalog_order,
                complete_catalog,
            } => {
                let engine = match catalog {
                    Some(id) => {
                        if event_catalog.is_some()
                            || deck_catalog_order.is_some()
                            || complete_catalog
                        {
                            return Err(
                                "pass either a registered catalog or an inline catalog".into()
                            );
                        }
                        let stored = self
                            .catalogs
                            .get(&id)
                            .ok_or("unknown resident catalog handle")?;
                        open_match(
                            snapshot,
                            Some(stored.event_catalog.clone()),
                            stored.deck_catalog_order.clone(),
                            stored.complete_catalog,
                        )?
                    }
                    None => open_match(
                        snapshot,
                        event_catalog.map(Into::into),
                        deck_catalog_order,
                        complete_catalog,
                    )?,
                };
                let handle = self
                    .next
                    .checked_add(1)
                    .ok_or("resident match handles exhausted")?;
                self.next = handle;
                self.live.insert(handle, engine);
                if let Some(id) = catalog {
                    self.match_catalogs.insert(handle, id);
                }
                handle.into()
            }
            Request::Apply {
                handle,
                actor,
                command,
            } => {
                let engine = self
                    .live
                    .get_mut(&handle)
                    .ok_or("unknown resident match handle")?;
                serde_json::to_value(engine.apply(&actor, &command)?)?
            }
            Request::Snapshot { handle } => self.get(handle)?.snapshot().clone(),
            Request::ProbeMethods => json!(crate::engine::probe::METHODS),
            Request::Probe {
                handle,
                snapshot,
                catalog,
                calls,
            } => {
                // One typed copy of the state serves every call in the batch.
                let (snapshot, catalog_id) = match (handle, snapshot, catalog) {
                    (Some(handle), None, None) => (
                        self.get(handle)?.snapshot().clone(),
                        *self
                            .match_catalogs
                            .get(&handle)
                            .ok_or("probes need a match opened with a registered catalog")?,
                    ),
                    (None, Some(snapshot), Some(catalog)) => (snapshot, catalog),
                    _ => return Err("probe takes a handle, or a snapshot and a catalog".into()),
                };
                let state = crate::model::MatchState::from_value(snapshot)?;
                let content = self.typed_content(catalog_id)?;
                let engine = crate::engine::Engine::new(state, content);
                Value::Array(
                    calls
                        .iter()
                        .map(|call| {
                            match crate::engine::probe::call(&engine, &call.method, &call.args) {
                                Ok(value) => json!({"ok": true, "value": value}),
                                Err(error) if error.is_unsupported() => {
                                    json!({"ok": false, "unsupported": true, "error": error.to_string()})
                                }
                                Err(error) if error.rejection().is_some() => {
                                    json!({"ok": false, "rejected": error.rejection(), "error": error.to_string()})
                                }
                                Err(error) => json!({"ok": false, "error": error.to_string()}),
                            }
                        })
                        .collect(),
                )
            }
            Request::StructuralApply {
                catalog,
                snapshot,
                actor,
                command,
                offers,
            } => {
                let state = crate::model::MatchState::from_value(snapshot)?;
                let command: crate::model::MatchCommand = serde_json::from_value(command)?;
                let content = self.typed_content(catalog)?;
                let mut engine = crate::engine::Engine::new(state, content);
                if let Some(offers) = offers {
                    engine.offers = serde_json::from_value(offers)?;
                }
                match engine.apply(&actor, &command) {
                    Ok(result) => {
                        json!({"ok": true, "value":
                            {"result": result, "state": engine.state, "offers": engine.offers}})
                    }
                    Err(error @ crate::engine::error::EngineError::Unsupported(_)) => {
                        json!({"ok": false, "unsupported": true, "error": error.to_string()})
                    }
                    Err(error) => json!({"ok": false, "error": error.to_string()}),
                }
            }
            Request::DecisionStamp { handle } => {
                serde_json::to_value(self.get(handle)?.decision_stamp())?
            }
            Request::ReconstructionVisibility { handle, recipient } => {
                self.get(handle)?.reconstruction_visibility(&recipient)?
            }
            Request::SeatVisibility { handle, recipient } => {
                self.get(handle)?.seat_visibility(&recipient)?
            }
            Request::ProjectEvents { handle, recipient } => {
                serde_json::to_value(self.get(handle)?.project_events(recipient.as_deref())?)?
            }
            Request::ExportReplay { handle, audience } => {
                serde_json::to_value(self.get(handle)?.export_replay(audience)?)?
            }
            Request::FinishedView { handle } => {
                serde_json::to_value(self.get(handle)?.finished_view()?)?
            }
            Request::Close { handle } => {
                self.live
                    .remove(&handle)
                    .ok_or("unknown resident match handle")?;
                self.match_catalogs.remove(&handle);
                Value::Null
            }
        })
    }
}

thread_local! {
    static SESSIONS: RefCell<Sessions> = RefCell::new(Sessions::default());
}

pub(super) fn resident_response(input: &str) -> String {
    let result = serde_json::from_str::<Request>(input)
        .map_err(Box::<dyn Error>::from)
        .and_then(|request| SESSIONS.with_borrow_mut(|sessions| sessions.execute(request)));
    match result {
        Ok(value) => json!({"ok":true,"value":value}),
        Err(error) => json!({"ok":false,"error":error.to_string()}),
    }
    .to_string()
}

/// Drop every match after a contained panic. Registered catalogs are never mutated, so they stay.
pub(super) fn invalidate_sessions() {
    SESSIONS.with_borrow_mut(|sessions| sessions.live.clear());
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(sessions: &mut Sessions, request: Value) -> Result<Value, Box<dyn Error>> {
        sessions.execute(serde_json::from_value(request)?)
    }

    fn checkpoint() -> Value {
        json!({"manifest":{"schemaVersion":1},"matchId":"m","version":0,"receipts":{},"pending":null})
    }

    #[test]
    fn registered_catalogs_are_found_by_key_and_opened_by_id() -> Result<(), Box<dyn Error>> {
        let mut sessions = Sessions::default();
        let catalog = json!({"a":{"id":"a"},"b":{"id":"b"}});
        assert_eq!(
            run(&mut sessions, json!({"op":"find-catalog","key":"k"}))?,
            Value::Null
        );
        let register = json!({"op":"register-catalog","key":"k","eventCatalog":catalog,"deckCatalogOrder":["a","b"]});
        let id = run(&mut sessions, register.clone())?;
        assert_eq!(run(&mut sessions, register)?, id);
        assert_eq!(
            run(&mut sessions, json!({"op":"find-catalog","key":"k"}))?,
            id
        );
        let handle = run(
            &mut sessions,
            json!({"op":"open","snapshot":checkpoint(),"catalog":id}),
        )?;
        let handle = handle.as_u64().ok_or("open returns a handle")?;
        let handle = u32::try_from(handle)?;
        assert!(sessions.live.contains_key(&handle));
        Ok(())
    }

    #[test]
    fn model_round_trip_reports_undeclared_fields() -> Result<(), Box<dyn Error>> {
        let mut sessions = Sessions::default();
        let unknown = run(
            &mut sessions,
            json!({"op":"model-round-trip","snapshot":{"notAField":1}}),
        );
        let message = unknown
            .err()
            .map(|error| error.to_string())
            .unwrap_or_default();
        assert!(message.contains("notAField"), "{message}");
        Ok(())
    }

    #[test]
    fn open_rejects_unknown_or_mixed_catalogs() -> Result<(), Box<dyn Error>> {
        let mut sessions = Sessions::default();
        assert!(
            run(
                &mut sessions,
                json!({"op":"open","snapshot":checkpoint(),"catalog":7})
            )
            .is_err()
        );
        let id = run(
            &mut sessions,
            json!({"op":"register-catalog","key":"k","eventCatalog":{"a":{"id":"a"}}}),
        )?;
        let mixed =
            json!({"op":"open","snapshot":checkpoint(),"catalog":id,"completeCatalog":true});
        assert!(run(&mut sessions, mixed).is_err());
        assert!(
            run(
                &mut sessions,
                json!({"op":"register-catalog","key":"","eventCatalog":{}})
            )
            .is_err()
        );
        Ok(())
    }
}
