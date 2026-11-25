#![forbid(unsafe_code)]

use b5_kernel::{CommandHeader, ReplayAudience, ResidentCommand, ResidentMatch};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::{
    error::Error,
    io::{self, Write},
};

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "kebab-case")]
enum Request {
    Load {
        snapshot: Value,
        #[serde(rename = "eventCatalog")]
        event_catalog: Option<Map<String, Value>>,
        #[serde(rename = "deckCatalogOrder")]
        deck_catalog_order: Option<Vec<String>>,
        #[serde(default, rename = "completeCatalog")]
        complete_catalog: bool,
    },
    Admit {
        command: CommandHeader,
    },
    Apply {
        actor: String,
        command: ResidentCommand,
    },
    DecisionStamp,
    ReconstructionVisibility {
        recipient: String,
    },
    SeatVisibility {
        recipient: String,
    },
    ProjectEvents {
        recipient: Option<String>,
    },
    ExportReplay {
        audience: ReplayAudience,
    },
    FinishedView,
    Snapshot,
}

fn run(state: &mut Option<ResidentMatch>, request: Request) -> Result<Value, Box<dyn Error>> {
    if let Request::Load {
        snapshot,
        event_catalog,
        deck_catalog_order,
        complete_catalog,
    } = request
    {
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
        *state = Some(match deck_catalog_order {
            Some(order) => engine.with_deck_catalog_order(order)?,
            None => engine,
        });
        return Ok(Value::Null);
    }
    let engine = state.as_mut().ok_or("load a checkpoint first")?;
    Ok(match request {
        // `load` returned above.
        Request::Load { .. } => return Err("load is handled before the other requests".into()),
        Request::Admit { command } => serde_json::to_value(engine.admit(&command)?)?,
        Request::Apply { actor, command } => serde_json::to_value(engine.apply(&actor, &command)?)?,
        Request::DecisionStamp => serde_json::to_value(engine.decision_stamp())?,
        Request::ReconstructionVisibility { recipient } => {
            engine.reconstruction_visibility(&recipient)?
        }
        Request::SeatVisibility { recipient } => engine.seat_visibility(&recipient)?,
        Request::ProjectEvents { recipient } => {
            serde_json::to_value(engine.project_events(recipient.as_deref())?)?
        }
        Request::ExportReplay { audience } => {
            serde_json::to_value(engine.export_replay(audience)?)?
        }
        Request::FinishedView => serde_json::to_value(engine.finished_view()?)?,
        Request::Snapshot => engine.snapshot().clone(),
    })
}

fn main() -> Result<(), Box<dyn Error>> {
    let mut state = None;
    let stdout = io::stdout();
    let mut output = io::BufWriter::new(stdout.lock());
    for line in io::stdin().lines() {
        let response = serde_json::from_str(&line?)
            .map_err(Box::<dyn Error>::from)
            .and_then(|request| run(&mut state, request));
        let envelope = match response {
            Ok(value) => json!({"ok":true,"value":value}),
            Err(error) => json!({"ok":false,"error":error.to_string()}),
        };
        serde_json::to_writer(&mut output, &envelope)?;
        output.write_all(b"\n")?;
    }
    output.flush()?;
    Ok(())
}
