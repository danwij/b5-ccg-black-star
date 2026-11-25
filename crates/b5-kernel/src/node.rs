//! Node-API adapter for the optional addon.

use crate::classify_command;
use crate::influence_payment::plan_influence_payment;
use neon::prelude::*;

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

#[neon::main]
fn register(mut cx: ModuleContext<'_>) -> NeonResult<()> {
    cx.export_function("admit", admit)?;
    cx.export_function("planInfluencePayment", influence_payment)?;
    cx.export_function("residentRequest", resident_request)?;
    let abi = cx.number(2);
    cx.export_value("abi", abi)?;
    Ok(())
}
