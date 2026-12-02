use super::Fallible;
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};

fn object<'a>(value: &'a Value, label: &str) -> Fallible<&'a Map<String, Value>> {
    value
        .as_object()
        .ok_or_else(|| format!("{label} must be an object").into())
}

fn list<'a>(value: Option<&'a Value>, label: &str) -> Fallible<&'a [Value]> {
    match value {
        Some(value) => value
            .as_array()
            .map(Vec::as_slice)
            .ok_or_else(|| format!("{label} must be an array").into()),
        None => Ok(&[]),
    }
}

fn string<'a>(value: Option<&'a Value>, label: &str) -> Fallible<&'a str> {
    value
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .ok_or_else(|| format!("{label} must be a nonempty string").into())
}

fn parameter_name(name: &str) -> bool {
    let mut bytes = name.bytes();
    bytes
        .next()
        .is_some_and(|byte| byte.is_ascii_alphabetic() || byte == b'_')
        && bytes.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
}

fn interpolate(text: &str, bindings: &HashMap<&str, &str>) -> String {
    let mut output = String::new();
    let mut rest = text;
    while let Some((before, after)) = rest.split_once("${") {
        let Some((name, tail)) = after.split_once('}') else {
            break;
        };
        output.push_str(before);
        if let Some(value) = bindings.get(name) {
            output.push_str(value);
        } else {
            output.push_str("${");
            output.push_str(name);
            output.push('}');
        }
        rest = tail;
    }
    output.push_str(rest);
    output
}

fn substitute(value: &Value, bindings: &HashMap<&str, &str>, location: &str) -> Fallible<Value> {
    Ok(match value {
        Value::String(text) => Value::String(interpolate(text, bindings)),
        Value::Array(values) => Value::Array(
            values
                .iter()
                .map(|value| substitute(value, bindings, location))
                .collect::<Fallible<_>>()?,
        ),
        Value::Object(entries) => {
            let mut out = Map::new();
            for (key, child) in entries {
                let key = interpolate(key, bindings);
                if out.contains_key(&key) {
                    return Err(format!("{location} produces duplicate key {key}").into());
                }
                out.insert(key, substitute(child, bindings, location)?);
            }
            Value::Object(out)
        }
        Value::Null | Value::Bool(_) | Value::Number(_) => value.clone(),
    })
}

pub(super) fn expand(mut case: Value, file: &str) -> Fallible<Value> {
    let source = case
        .as_object_mut()
        .ok_or_else(|| format!("{file} must be an object"))?;
    let template_values = source.remove("templates");
    let instance_values = source.remove("instances");
    if template_values.is_none() && instance_values.is_none() {
        return Ok(case);
    }

    let mut tests = list(source.get("tests"), &format!("{file} tests"))?.to_vec();
    let mut names: HashSet<String> = tests
        .iter()
        .filter_map(|test| test.get("name").and_then(Value::as_str).map(str::to_owned))
        .collect();
    let mut templates = HashMap::new();
    for value in list(template_values.as_ref(), &format!("{file} templates"))? {
        let template = object(value, &format!("{file} template"))?;
        let id = string(template.get("id"), &format!("{file} template id"))?;
        let location = format!("{file} template {id}");
        if templates.contains_key(id) {
            return Err(format!("{location} is declared more than once").into());
        }
        let params = template
            .get("params")
            .ok_or_else(|| format!("{location} params must be an array"))?;
        let params = list(Some(params), &format!("{location} params"))?
            .iter()
            .map(|param| string(Some(param), &format!("{location} parameter")))
            .collect::<Fallible<Vec<_>>>()?;
        if params.iter().any(|name| !parameter_name(name))
            || params.iter().collect::<HashSet<_>>().len() != params.len()
        {
            return Err(format!("{location} has invalid or duplicate parameter names").into());
        }
        let steps = template
            .get("steps")
            .ok_or_else(|| format!("{location} steps must be an array"))?;
        for step in list(Some(steps), &format!("{location} steps"))? {
            let step = object(step, &format!("{location} step"))?;
            string(step.get("op"), &format!("{location} step op"))?;
        }
        let notes = template.get("notes");
        for note in list(notes, &format!("{location} notes"))? {
            string(Some(note), &format!("{location} note"))?;
        }
        templates.insert(id, (params, steps, notes));
    }

    for value in list(instance_values.as_ref(), &format!("{file} instances"))? {
        let instance = object(value, &format!("{file} instance"))?;
        let name = string(instance.get("name"), &format!("{file} instance name"))?;
        let location = format!("{file} instance {name}");
        if !names.insert(name.to_owned()) {
            return Err(format!("{location} duplicates a test name").into());
        }
        let id = string(instance.get("template"), &format!("{location} template"))?;
        let (params, steps, notes) = templates
            .get(id)
            .ok_or_else(|| format!("{location} references unknown template {id}"))?;
        let args = instance
            .get("args")
            .ok_or_else(|| format!("{location} args must be an object"))?;
        let args = object(args, &format!("{location} args"))?;
        let mut bindings = HashMap::new();
        for param in params {
            let arg = args
                .get(*param)
                .ok_or_else(|| format!("{location} is missing argument {param}"))?;
            let arg = arg
                .as_str()
                .ok_or_else(|| format!("{location} argument {param} must be a string"))?;
            bindings.insert(*param, arg);
        }
        for arg in args.keys() {
            if !bindings.contains_key(arg.as_str()) {
                return Err(format!("{location} has unexpected argument {arg}").into());
            }
        }
        let steps = substitute(steps, &bindings, &location)?;
        let mut test = Map::from_iter([
            ("name".to_owned(), json!(name)),
            ("steps".to_owned(), steps),
        ]);
        if let Some(notes) = notes {
            test.insert("notes".to_owned(), substitute(notes, &bindings, &location)?);
        }
        tests.push(Value::Object(test));
    }
    source.insert("tests".to_owned(), Value::Array(tests));
    Ok(case)
}

#[test]
fn expands_matrix_template_contract() -> Fallible<()> {
    let contract: Value = serde_json::from_str(include_str!(
        "../../../../tools/cases/matrix-template-contract.json"
    ))?;
    let input = contract
        .get("input")
        .cloned()
        .ok_or("missing template input")?;
    let expected = contract.get("expected").ok_or("missing ordinary cases")?;
    assert_eq!(&expand(input, "matrix template contract")?, expected);
    Ok(())
}
