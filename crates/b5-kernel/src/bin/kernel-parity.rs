use b5_kernel::{CommandHeader, ResidentMatch};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    error::Error,
    io::{self, Write},
};

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "kebab-case")]
enum Request {
    Load { snapshot: Value },
    Admit { command: CommandHeader },
    DecisionStamp,
    Snapshot,
}

fn run(state: &mut Option<ResidentMatch>, request: Request) -> Result<Value, Box<dyn Error>> {
    if let Request::Load { snapshot } = request {
        *state = Some(ResidentMatch::from_value(snapshot)?);
        return Ok(Value::Null);
    }
    let engine = state.as_mut().ok_or("load a checkpoint first")?;
    Ok(match request {
        Request::Load { .. } => unreachable!(),
        Request::Admit { command } => serde_json::to_value(engine.admit(&command)?)?,
        Request::DecisionStamp => serde_json::to_value(engine.decision_stamp())?,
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
