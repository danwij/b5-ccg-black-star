use crate::MAX_SAFE_INTEGER;
use serde_json::{Value, json};

pub(crate) fn demotion_controller<'a>(
    snapshot: &Value,
    id: &str,
    card: &'a Value,
) -> Option<&'a str> {
    let controller = card["controllerSeat"].as_str()?;
    let faction = snapshot["factions"]
        .as_array()?
        .iter()
        .find(|seat| seat["seatId"] == controller)?;
    (card["zone"] == "innerCircle" && faction["ambassadorInstanceId"] != id).then_some(controller)
}

pub(crate) fn move_character_row(card: &mut Value, to: &str) -> Option<u64> {
    let from = card["zone"].as_str()?;
    if !matches!(
        (from, to),
        ("support", "innerCircle") | ("innerCircle", "support")
    ) {
        return None;
    }
    let previous = match card.get("rowRevision") {
        Some(value) => value.as_u64()?,
        None => 0,
    };
    let revision = previous.checked_add(1).filter(|n| *n <= MAX_SAFE_INTEGER)?;
    let fields = card.as_object_mut()?;
    fields.shift_remove("discardedFromPlay");
    fields.shift_remove("alternatePrice");
    fields.insert("zone".into(), to.into());
    fields.insert("rowRevision".into(), revision.into());
    Some(revision)
}

pub(crate) fn row_demotion_receipt(
    serial: u64,
    target: &str,
    generation: u64,
    controller: &str,
    revision: u64,
) -> Value {
    json!({"id":format!("op-{serial}"),"kind":"rowTransition","seatId":controller,
        "amount":1,"targetInstanceId":target,"targetEntryGeneration":generation,
        "rowReceipt":{"before":"innerCircle","after":"support","revision":revision,
            "controller":controller},"reversible":true,"reversed":false})
}

pub(crate) fn reverse_row_transition(staged: &mut Value, receipt: &Value) -> Option<()> {
    let row = &receipt["rowReceipt"];
    let (before, after) = (row["before"].as_str()?, row["after"].as_str()?);
    if !matches!(
        (before, after),
        ("support", "innerCircle") | ("innerCircle", "support")
    ) {
        return None;
    }
    let controller = row["controller"].as_str()?;
    let generation = receipt["targetEntryGeneration"].as_u64()?;
    let revision = row["revision"].as_u64()?;
    if let Some(card) = staged["instances"].get_mut(receipt["targetInstanceId"].as_str()?)
        && card["controllerSeat"] == controller
        && card["entryGeneration"] == generation
        && card["zone"] == after
        && card["rowRevision"] == revision
    {
        move_character_row(card, before)?;
    }
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reversal_checks_entry_controller_and_row_revision() -> Result<(), &'static str> {
        let mut card = json!({"zone":"innerCircle","rowRevision":1,"entryGeneration":2,
            "controllerSeat":"a","discardedFromPlay":false,"alternatePrice":{"amount":2}});
        let revision =
            move_character_row(&mut card, "support").ok_or_else(|| "expected a legal demotion")?;
        assert_eq!(
            card,
            json!({"zone":"support","rowRevision":2,"entryGeneration":2,
            "controllerSeat":"a"})
        );
        let receipt = row_demotion_receipt(8, "target", 2, "a", revision);
        assert_eq!(revision, 2);
        for (field, changed) in [
            ("rowRevision", 4.into()),
            ("entryGeneration", 3.into()),
            ("controllerSeat", "b".into()),
            ("zone", "discard".into()),
        ] {
            let mut staged = json!({"instances":{"target":card.clone()}});
            staged["instances"]["target"][field] = changed;
            let before = staged.clone();
            reverse_row_transition(&mut staged, &receipt).ok_or_else(|| "invalid receipt")?;
            assert_eq!(staged, before);
        }
        let mut staged = json!({"instances":{"target":card}});
        reverse_row_transition(&mut staged, &receipt).ok_or_else(|| "invalid receipt")?;
        assert_eq!(staged["instances"]["target"]["zone"], "innerCircle");
        assert_eq!(staged["instances"]["target"]["rowRevision"], 3);
        Ok(())
    }
}
