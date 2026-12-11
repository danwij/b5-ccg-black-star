//! Node-API adapter for the optional addon.

use crate::classify_command;
use crate::influence_payment::plan_influence_payment;
use neon::prelude::*;

use crate::match_host as bridge;
mod resident;

fn check_arity(cx: &mut FunctionContext<'_>, count: usize, message: &str) -> NeonResult<()> {
    if cx.len() != count {
        return cx.throw_type_error(message);
    }
    Ok(())
}

fn argument<'cx, T: Value>(
    cx: &mut FunctionContext<'cx>,
    index: usize,
    message: &str,
) -> JsResult<'cx, T> {
    match cx
        .argument_opt(index)
        .and_then(|value| value.downcast(cx).ok())
    {
        Some(value) => Ok(value),
        None => cx.throw_type_error(message),
    }
}

fn admit(mut cx: FunctionContext<'_>) -> JsResult<'_, JsNumber> {
    const MESSAGE: &str = "Expected receipt flag and two match versions.";
    check_arity(&mut cx, 3, MESSAGE)?;
    let has_receipt = argument::<JsBoolean>(&mut cx, 0, MESSAGE)?.value(&mut cx);
    let version = argument::<JsNumber>(&mut cx, 1, MESSAGE)?.value(&mut cx);
    let expected = argument::<JsNumber>(&mut cx, 2, MESSAGE)?.value(&mut cx);
    Ok(cx.number(classify_command(has_receipt, &version, &expected) as u32))
}

fn influence_payment(mut cx: FunctionContext<'_>) -> JsResult<'_, JsValue> {
    const MESSAGE: &str = "Expected six payment numbers and an automatic flag.";
    check_arity(&mut cx, 7, MESSAGE)?;
    let mut values = [0.0; 6];
    for (index, value) in values.iter_mut().enumerate() {
        *value = argument::<JsNumber>(&mut cx, index, MESSAGE)?.value(&mut cx);
    }
    let automatic = argument::<JsBoolean>(&mut cx, 6, MESSAGE)?.value(&mut cx);
    let [amount, available, reserve, limit, ordinary, temporary] = values;
    let split = (!automatic).then_some((ordinary, temporary));
    match plan_influence_payment(amount, available, reserve, limit, split) {
        Err(error) => Ok(cx.number(error as u32).upcast()),
        Ok((ordinary, temporary)) => {
            let result = JsArray::new(&mut cx, 2);
            let ordinary = cx.number(ordinary);
            let temporary = cx.number(temporary);
            result.set(&mut cx, 0, ordinary)?;
            result.set(&mut cx, 1, temporary)?;
            Ok(result.upcast())
        }
    }
}

fn resident_request(mut cx: FunctionContext<'_>) -> JsResult<'_, JsString> {
    const MESSAGE: &str = "Invalid resident kernel request.";
    check_arity(&mut cx, 1, MESSAGE)?;
    let input = argument::<JsString>(&mut cx, 0, MESSAGE)?.value(&mut cx);
    match std::panic::catch_unwind(|| resident::resident_response(&input)) {
        Ok(response) => cx
            .try_string(response)
            .or_else(|_| cx.throw_type_error(MESSAGE)),
        Err(_) => {
            resident::invalidate_sessions();
            cx.throw_type_error(MESSAGE)
        }
    }
}

fn string_argument(cx: &mut FunctionContext<'_>, index: usize) -> NeonResult<String> {
    Ok(argument::<JsString>(cx, index, "Expected a string.")?.value(cx))
}

fn handle_argument(cx: &mut FunctionContext<'_>) -> NeonResult<u32> {
    let value = argument::<JsNumber>(cx, 0, "Expected a match handle.")?.value(cx);
    // A handle is a small positive integer; anything else names no match.
    match format!("{value}").parse() {
        Ok(handle) => Ok(handle),
        Err(_) => cx.throw_type_error("Expected a match handle."),
    }
}

/// `registerCatalog(key, catalogJson?)`: false when the key is unknown and no catalog was given.
fn register_catalog(mut cx: FunctionContext<'_>) -> JsResult<'_, JsBoolean> {
    let key = string_argument(&mut cx, 0)?;
    let catalog = cx
        .argument_opt(1)
        .and_then(|value| value.downcast::<JsString, _>(&mut cx).ok())
        .map(|value| value.value(&mut cx));
    match bridge::register_catalog(key, catalog.as_deref()) {
        Ok(known) => Ok(cx.boolean(known)),
        Err(error) => cx.throw_error(error),
    }
}

fn match_open(mut cx: FunctionContext<'_>) -> JsResult<'_, JsNumber> {
    let (catalog, snapshot) = (string_argument(&mut cx, 0)?, string_argument(&mut cx, 1)?);
    match bridge::open(&catalog, &snapshot) {
        Ok(handle) => Ok(cx.number(handle)),
        Err(error) => cx.throw_error(error),
    }
}

fn match_close(mut cx: FunctionContext<'_>) -> JsResult<'_, JsBoolean> {
    let handle = handle_argument(&mut cx)?;
    Ok(cx.boolean(bridge::close(handle)))
}

fn match_apply_sync(mut cx: FunctionContext<'_>) -> JsResult<'_, JsString> {
    let handle = handle_argument(&mut cx)?;
    let (actor, command) = (string_argument(&mut cx, 1)?, string_argument(&mut cx, 2)?);
    Ok(cx.string(bridge::apply(handle, &actor, &command, false).to_string()))
}

/// `matchApply`: the same on the libuv thread pool, resolving to the answer text.
fn match_apply(mut cx: FunctionContext<'_>) -> JsResult<'_, JsPromise> {
    let handle = handle_argument(&mut cx)?;
    let (actor, command) = (string_argument(&mut cx, 1)?, string_argument(&mut cx, 2)?);
    Ok(cx
        .task(move || bridge::apply(handle, &actor, &command, false).to_string())
        .promise(|mut cx, answer| Ok(cx.string(answer))))
}

/// `matchDecide`: a computer seat's decision, on the libuv thread pool.
fn match_decide(mut cx: FunctionContext<'_>) -> JsResult<'_, JsPromise> {
    let handle = handle_argument(&mut cx)?;
    let (seat, request) = (string_argument(&mut cx, 1)?, string_argument(&mut cx, 2)?);
    Ok(cx
        .task(move || bridge::decide(handle, &seat, &request).to_string())
        .promise(|mut cx, answer| Ok(cx.string(answer))))
}

/// Test only, and only when the process asks for it.
fn match_inject_panic(mut cx: FunctionContext<'_>) -> JsResult<'_, JsString> {
    let handle = handle_argument(&mut cx)?;
    if std::env::var_os("B5_RUST_ALLOW_TEST_PANIC").is_none() {
        return cx.throw_error("Panic injection is disabled.");
    }
    Ok(cx.string(bridge::injected_panic(handle).to_string()))
}

#[neon::main]
fn register(mut cx: ModuleContext<'_>) -> NeonResult<()> {
    cx.export_function("admit", admit)?;
    cx.export_function("planInfluencePayment", influence_payment)?;
    cx.export_function("residentRequest", resident_request)?;
    cx.export_function("registerCatalog", register_catalog)?;
    cx.export_function("matchOpen", match_open)?;
    cx.export_function("matchClose", match_close)?;
    cx.export_function("matchApply", match_apply)?;
    cx.export_function("matchApplySync", match_apply_sync)?;
    cx.export_function("matchDecide", match_decide)?;
    cx.export_function("matchInjectPanic", match_inject_panic)?;
    let abi = cx.number(2);
    cx.export_value("abi", abi)?;
    Ok(())
}
