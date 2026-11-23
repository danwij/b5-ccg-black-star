//! Process-local, privileged migration sessions. The live gateway does not use these handles.

use crate::{ReplayAudience, ResidentCommand, ResidentMatch};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::{cell::RefCell, collections::HashMap, error::Error};

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "kebab-case")]
enum Request {
    Open {
        snapshot: Value,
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

#[derive(Default)]
struct Sessions {
    next: u32,
    live: HashMap<u32, ResidentMatch>,
}

impl Sessions {
    fn get(&self, handle: u32) -> Result<&ResidentMatch, Box<dyn Error>> {
        self.live
            .get(&handle)
            .ok_or_else(|| "unknown resident match handle".into())
    }

    fn execute(&mut self, request: Request) -> Result<Value, Box<dyn Error>> {
        Ok(match request {
            Request::Open {
                snapshot,
                event_catalog,
                deck_catalog_order,
                complete_catalog,
            } => {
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
                let engine = match deck_catalog_order {
                    Some(order) => engine.with_deck_catalog_order(order)?,
                    None => engine,
                };
                let handle = self
                    .next
                    .checked_add(1)
                    .ok_or("resident match handles exhausted")?;
                self.next = handle;
                self.live.insert(handle, engine);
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

pub(super) fn invalidate_sessions() {
    SESSIONS.with_borrow_mut(|sessions| sessions.live.clear());
}
