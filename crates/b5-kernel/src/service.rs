//! The match engine as a service process for the Node server: resident matches over one shared
//! catalog (`b5_kernel::match_host`, the same code as the Node add-on).
//!
//! Framing: each message is a 4-byte big-endian length, then that many bytes of UTF-8 JSON, on
//! stdin (requests) and stdout (responses). Messages do not depend on the pipe, so a socket can
//! carry them unchanged. Every request has a numeric `id`, echoed in its response; responses may
//! come out of order, since requests run on a bounded worker pool (`B5_ENGINE_WORKERS`, default
//! the CPU count up to 4). The caller runs one request at a time per match.
//!
//! Requests (`op`):
//! - `catalog` `{key, catalog?}`: `{known}`, false when the key is new and no catalog came with it.
//! - `open` `{key, snapshot}`: `{handle, state, views}`, the state in Rust's own form.
//! - `apply` `{handle, actor, command}`: `{result, state, views}`, state and views as changes
//!   to the previous ones (`match_host::diff`); `unsupported` or `poisoned` on failure.
//! - `decide` `{handle, seat, request}`: one computer decision.
//! - `close` `{handle}`: `{closed}`.
//! - `inject-panic` `{handle}`: only with `B5_RUST_ALLOW_TEST_PANIC` set.
//!
//! Every view is the named seat's authorized projection; hidden state reaches only the `state`
//! field, which is the caller's save.

#![expect(clippy::print_stderr, reason = "a service reports its own failures on standard error")]

use crate::match_host;
use serde::Deserialize;
use serde_json::{Value, json, value::RawValue};
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;

/// The operation's fields; `id` is read apart, so that a malformed request is still answered.
#[derive(Deserialize)]
struct Request {
    op: String,
    handle: Option<u32>,
    key: Option<String>,
    catalog: Option<Box<RawValue>>,
    snapshot: Option<Box<RawValue>>,
    actor: Option<String>,
    command: Option<Box<RawValue>>,
    seat: Option<String>,
    request: Option<Box<RawValue>>,
}

/// Only the request id: the other fields are skipped, not built into a tree.
#[derive(Deserialize)]
struct Id {
    id: Option<u64>,
}

fn request_id(body: &[u8]) -> Option<u64> {
    serde_json::from_slice::<Id>(body).ok()?.id
}

fn missing(field: &str) -> String {
    format!("the request has no {field}")
}

fn raw<'r>(value: &'r Option<Box<RawValue>>, field: &str) -> Result<&'r str, String> {
    value.as_deref().map(RawValue::get).ok_or_else(|| missing(field))
}

fn answer(request: Request) -> Result<Value, String> {
    let handle = || request.handle.ok_or_else(|| missing("handle"));
    let text = |value: &Option<String>, field: &str| value.clone().ok_or_else(|| missing(field));
    Ok(match request.op.as_str() {
        "catalog" => {
            let key = text(&request.key, "key")?;
            let known = match_host::register_catalog(key, request.catalog.as_ref().map(|catalog| catalog.get()))?;
            json!({"ok": true, "known": known})
        }
        "open" => {
            let handle = match_host::open(&text(&request.key, "key")?, raw(&request.snapshot, "snapshot")?)?;
            let mut opened = match_host::snapshot(handle);
            if let Value::Object(fields) = &mut opened {
                fields.insert("handle".to_owned(), json!(handle));
            }
            opened
        }
        "apply" => match_host::apply(handle()?, &text(&request.actor, "actor")?, raw(&request.command, "command")?, true),
        "decide" => match_host::decide(handle()?, &text(&request.seat, "seat")?, raw(&request.request, "request")?),
        "close" => json!({"ok": true, "closed": match_host::close(handle()?)}),
        "inject-panic" if std::env::var_os("B5_RUST_ALLOW_TEST_PANIC").is_some() => match_host::injected_panic(handle()?),
        other => return Err(format!("unknown operation {other}")),
    })
}

fn respond(body: &[u8]) -> Value {
    // The id is read first, so even a malformed request gets an answer the caller can match.
    let id = request_id(body);
    let mut answer = match serde_json::from_slice::<Request>(body) {
        Ok(request) => answer(request).unwrap_or_else(|error| json!({"ok": false, "error": error})),
        Err(error) => json!({"ok": false, "error": error.to_string()}),
    };
    if let Value::Object(fields) = &mut answer {
        fields.insert("id".to_owned(), id.map_or(Value::Null, Value::from));
    }
    answer
}

fn write_frame(out: &Mutex<BufWriter<io::Stdout>>, answer: &Value) -> io::Result<()> {
    let body = serde_json::to_vec(answer)?;
    let length = u32::try_from(body.len()).map_err(|_| io::Error::other("response over 4 GiB"))?;
    let mut out = out.lock().map_err(|_| io::Error::other("stdout lock poisoned"))?;
    out.write_all(&length.to_be_bytes())?;
    out.write_all(&body)?;
    out.flush()
}

/// Serves requests from stdin until it closes. The `engine-service` binaries call only this.
pub fn run() -> io::Result<()> {
    // Memory toggle, read once: `B5_PLANNER_KNOWN=digest` keeps a digest per searched state.
    crate::engine::planner::keep_known_digests(std::env::var("B5_PLANNER_KNOWN").is_ok_and(|mode| mode == "digest"));
    let workers = std::env::var("B5_ENGINE_WORKERS")
        .ok()
        .and_then(|value| value.parse::<usize>().ok())
        .unwrap_or_else(|| thread::available_parallelism().map_or(1, |count| count.get().min(4)))
        .max(1);
    let out = Arc::new(Mutex::new(BufWriter::new(io::stdout())));
    let (send, receive) = mpsc::channel::<Vec<u8>>();
    let receive = Arc::new(Mutex::new(receive));
    let pool: Vec<_> = (0..workers)
        .map(|_| {
            let (receive, out) = (receive.clone(), out.clone());
            thread::spawn(move || {
                loop {
                    // The lock is held only to take the next request.
                    let next = match receive.lock() {
                        Ok(receive) => receive.recv(),
                        Err(_) => return,
                    };
                    let Ok(body) = next else { return };
                    // A panic outside a match's own guard must not take the worker with it.
                    let answer = std::panic::catch_unwind(|| respond(&body)).unwrap_or_else(|_| {
                        json!({"ok": false, "id": request_id(&body), "error": "the engine service failed"})
                    });
                    if let Err(error) = write_frame(&out, &answer) {
                        eprintln!("engine-service: cannot write a response: {error}");
                        std::process::exit(1);
                    }
                }
            })
        })
        .collect();
    let mut input = BufReader::new(io::stdin());
    let mut length = [0_u8; 4];
    // End of input is the caller's request to stop.
    while input.read_exact(&mut length).is_ok() {
        let mut body = vec![0_u8; usize::try_from(u32::from_be_bytes(length)).map_err(io::Error::other)?];
        input.read_exact(&mut body)?;
        send.send(body).map_err(io::Error::other)?;
    }
    drop(send);
    for worker in pool {
        if worker.join().is_err() {
            eprintln!("engine-service: a worker failed");
        }
    }
    Ok(())
}
