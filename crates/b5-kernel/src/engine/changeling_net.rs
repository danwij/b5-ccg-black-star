//! Changeling Net's action: its wearer is shielded from attacks or gains another character's
//! ordinary text, and a coin decides whether the wearer survives.

use super::{
    Engine,
    attack_choices::rejected,
    error::{EngineError, EngineResult},
    helpers::literal,
    random::random_float,
};
use crate::model::{
    BehaviorCopyEntryKind, CardDefinition, CardInstance, CardInstanceChangelingNet, CardInstanceChangelingNetMode,
    CardInstanceCopiedCard, CardInstanceCopiedCardScope, CardType, JsRecord, PendingChoice, ZoneName,
    js::contains_word_ignore_ascii_case,
};
use serde_json::{Map, Value, json};

const ACTION: &str = "copy-entry:changeling";

/// ts: ordinaryCopiedText (copied-definition.ts)
/// Bold and classification text stays with the physical character.
fn ordinary_copied_text(text: &str, donor: &CardDefinition) -> String {
    let mut headers = vec!["Unique.".to_owned(), "Limited.".to_owned(), "Multiple.".to_owned()];
    for name in &donor.bold_traits {
        let name = name.trim();
        headers.push(if name.ends_with('.') { name.to_owned() } else { format!("{name}.") });
    }
    let mut result = text.trim().to_owned();
    while let Some(rest) = headers.iter().find_map(|header| {
        if !result.to_lowercase().starts_with(&header.to_lowercase()) {
            return None;
        }
        let rest: String = result.chars().skip(header.chars().count()).collect();
        rest.chars().next().is_none_or(|next| next == '.' || next.is_whitespace()).then_some(rest)
    }) {
        rest.trim_start_matches(|c: char| c == '.' || c.is_whitespace()).clone_into(&mut result);
    }
    result
}

/// `/\bRotate\s+<name>\b[^.!?]*\bto\b/i.test(text)`
fn names_own_rotation(text: &str, name: &str) -> bool {
    let word = |c: char| c.is_ascii_alphanumeric() || c == '_';
    let (text, name) = (text.to_lowercase(), name.to_lowercase());
    text.match_indices("rotate").any(|(start, verb)| {
        let (before, rest) = text.split_at(start);
        let rest = rest.strip_prefix(verb).unwrap_or_default();
        let named = rest.trim_start();
        let Some(tail) = named.strip_prefix(name.as_str()) else { return false };
        let ends_in_word = name.chars().next_back().is_some_and(word);
        !before.chars().next_back().is_some_and(word)
            && named.len() < rest.len()
            && tail.chars().next().is_some_and(word) != ends_in_word
            && tail.split(['.', '!', '?']).next().is_some_and(|clause| contains_word_ignore_ascii_case(clause, "to"))
    })
}

/// ts: copiedTextBehaviorRef (packages/card-behaviors/src/index.ts)
fn copied_text_behavior_ref(
    donor: &str, original: Option<&String>, donor_name: &str, recipient_name: &str, text: &str,
) -> EngineResult<String> {
    let upstream: Option<Value> = donor.strip_prefix("copied-text:").map(serde_json::from_str).transpose()
        .map_err(|_| EngineError::Invariant("a copied-text reference"))?;
    let kept = |key: &str| upstream.as_ref().and_then(|spec| spec.get(key)).and_then(Value::as_str);
    let cost_name = kept("costName").unwrap_or(donor_name);
    let mut spec = Map::new();
    spec.insert("donor".to_owned(), json!(kept("donor").unwrap_or(donor)));
    if let Some(original) = original {
        spec.insert("original".to_owned(), json!(original));
    }
    let named = cost_name != recipient_name && names_own_rotation(text, cost_name);
    spec.insert("namedRotation".to_owned(), json!(named));
    spec.insert("costName".to_owned(), json!(cost_name));
    Ok(format!("copied-text:{}", Value::Object(spec)))
}

/// ts: composeCopiedDefinition, for the scope "text"
pub(super) fn compose_text_copy(raw: &CardDefinition, donor: &CardDefinition) -> EngineResult<CardDefinition> {
    let mut texts = JsRecord::new();
    for (ruleset, value) in donor.effective_text_by_ruleset.iter() {
        texts.insert(ruleset.clone(), ordinary_copied_text(value, donor))?;
    }
    let mut refs = JsRecord::new();
    for (ruleset, reference) in donor.behavior_refs_by_ruleset.iter() {
        let text = donor.effective_text_by_ruleset.get(ruleset).unwrap_or(&donor.printed_text);
        let original = raw.behavior_refs_by_ruleset.get(ruleset);
        refs.insert(ruleset.clone(), copied_text_behavior_ref(reference, original, &donor.name, &raw.name, text)?)?;
    }
    Ok(CardDefinition {
        printed_text: ordinary_copied_text(&donor.printed_text, donor),
        effective_text_by_ruleset: texts,
        behavior_refs_by_ruleset: refs,
        ..raw.clone()
    })
}

impl Engine {
    // ts: Engine.copyEntryNetHost, with copyEntryPhysicalKind
    pub(super) fn copy_entry_net_host(&self, source: &CardInstance) -> EngineResult<Option<&CardInstance>> {
        if !self.in_play(source) || source.neutralized || self.host_text_blanked(source)? {
            return Ok(None);
        }
        let physical = match self.content.definition(&source.definition_id) {
            Some(definition) => self.definition_behavior(definition)?.and_then(|behavior| behavior.copy_entry_kind),
            None => None,
        };
        if physical != Some(BehaviorCopyEntryKind::Changeling) {
            return Ok(None);
        }
        let host = source.attached_to.as_ref().and_then(|id| self.state.instances.get(id));
        Ok(match host {
            Some(host) if self.in_play(host) && self.def(host)?.primary_type == CardType::Character => Some(host),
            _ => None,
        })
    }

    fn copy_entry_net_offered(&self, actor: &str, source: &CardInstance) -> EngineResult<bool> {
        let mut collected = super::action_options::Collected::default();
        self.copy_entry_net_actions(actor, &mut collected)?;
        let id = format!("copy-net:{}", source.id);
        Ok(collected.options.iter().any(|option| option.get("id").and_then(Value::as_str) == Some(id.as_str())))
    }

    // ts: Engine.copyEntryNetPrompt
    pub(super) fn copy_entry_net_prompt(&mut self, actor: &str, source_id: &str) -> EngineResult<()> {
        let source = self.state.instances.get(source_id);
        let host = source.map(|source| self.copy_entry_net_host(source)).transpose()?.flatten();
        let (Some(source), Some(host)) = (source, host) else {
            return rejected("That character cannot use Changeling Net.");
        };
        if !self.copy_entry_net_offered(actor, source)? {
            return rejected("That character cannot use Changeling Net.");
        }
        let resume = literal(json!({
            "flow": "copy-entry-net", "sourceId": source.id, "generation": source.entry_generation,
            "hostId": host.id, "hostGeneration": host.entry_generation,
        }))?;
        let choice = self.choice(json!({
            "questionSourceId": source_id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": "public", "prompt": "Choose Changeling Net's effect.",
            "publicPrompt": format!("{} is choosing Changeling Net's effect.", self.name(actor)),
            "options": [
                {"id": "shield", "label": "The enhanced character suffers no damage when attacked"},
                {"id": "copy", "label": "Replace the enhanced character's ordinary effect text"},
            ],
            "min": 1, "max": 1,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.copyEntryNetFinish
    pub(super) fn copy_entry_net_finish(
        &mut self, actor: &str, ids: &[String], pending: &PendingChoice,
    ) -> EngineResult<()> {
        let resume = &pending.resume;
        let number = |key: &str| resume.get(key).and_then(Value::as_i64);
        let source = resume.get("sourceId").and_then(Value::as_str).and_then(|id| self.state.instances.get(id));
        let host = source.map(|source| self.copy_entry_net_host(source)).transpose()?.flatten();
        let ([chosen], Some(source), Some(host)) = (ids, source, host) else {
            return rejected("That Changeling Net choice changed.");
        };
        if number("generation") != Some(source.entry_generation)
            || resume.get("hostId").and_then(Value::as_str) != Some(host.id.as_str())
            || number("hostGeneration") != Some(host.entry_generation)
            || !self.copy_entry_net_offered(actor, source)?
        {
            return rejected("That Changeling Net choice changed.");
        }
        let donors = resume.get("donors");
        if donors.is_none() && chosen == "copy" {
            let mut options = Vec::new();
            let mut entries = Map::new();
            for card in self.state.instances.values() {
                if card.id == host.id || !self.in_play(card) {
                    continue;
                }
                let definition = self.def(card)?;
                if definition.primary_type != CardType::Character {
                    continue;
                }
                let label = if card.face_down { "Face-down character" } else { &definition.name };
                options.push(json!({"id": card.id, "label": label}));
                entries.insert(card.id.clone(), json!(card.entry_generation));
            }
            if options.is_empty() {
                return rejected("There is no other character whose text can be copied.");
            }
            let source_id = source.id.clone();
            let mut next = resume.clone();
            next.insert("donors".to_owned(), Value::Object(entries))?;
            let choice = self.choice(json!({
                "questionSourceId": source_id, "chooserSeat": actor, "kind": "list", "optional": false,
                "visibility": "public", "prompt": "Choose another character's ordinary effect text.",
                "publicPrompt": format!("{} is choosing copied character text.", self.name(actor)),
                "options": options, "min": 1, "max": 1,
            }), literal(json!(next))?)?;
            self.prompt(choice);
            return Ok(());
        }
        let donor = match donors {
            None if chosen != "shield" => return rejected("Choose a Changeling Net effect."),
            None => None,
            Some(entries) => match self.state.instances.get(chosen) {
                Some(donor)
                    if donor.id != host.id
                        && self.in_play(donor)
                        && self.def(donor)?.primary_type == CardType::Character
                        && entries.get(&donor.id).and_then(Value::as_i64) == Some(donor.entry_generation) =>
                {
                    Some((donor.id.clone(), donor.entry_generation))
                }
                _ => return rejected("That copied character changed."),
            },
        };
        let (source_id, host_id) = (source.id.clone(), host.id.clone());
        let (generation, host_generation) = (source.entry_generation, host.entry_generation);
        let host_action = self.begin_card_action(&host_id, ACTION)?;
        self.rotate_for_cost(&source_id, actor)?;
        let action = self.begin_card_action(&source_id, ACTION)?;
        self.instance_mut(&source_id)?.changeling_net = Some(Box::new(CardInstanceChangelingNet {
            generation,
            host_id: host_id.clone(),
            host_generation,
            mode: if donor.is_some() { CardInstanceChangelingNetMode::CopyValue } else { CardInstanceChangelingNetMode::Shield },
            action_id: action.clone(),
            host_action_id: host_action.clone(),
        }));
        if let Some((donor_id, donor_generation)) = donor {
            let donor = self.instance(&donor_id)?;
            let mut definition = self.def(donor)?.into_owned();
            if self.host_text_blanked(donor)? {
                definition.printed_text.clear();
                definition.effective_text_by_ruleset = JsRecord::new();
                definition.behavior_refs_by_ruleset = JsRecord::new();
            }
            let raw = self.content.definition(&self.instance(&host_id)?.definition_id)
                .ok_or(EngineError::Invariant("Changeling Net: the wearer's printing"))?;
            let copied = literal::<CardInstanceCopiedCard>(json!({
                "generation": host_generation, "scope": CardInstanceCopiedCardScope::Text,
                "definition": compose_text_copy(raw, &definition)?,
                "source": {"id": donor_id, "generation": donor_generation},
                "grantingSource": {"id": source_id, "generation": generation},
                "actionId": host_action, "grantingActionId": action,
            }))?;
            self.instance_mut(&host_id)?.copied_card = Some(copied.into());
        }
        let label = format!("changeling-net:{source_id}:{generation}:{action}");
        let heads = random_float(&mut self.state, &label)? < 0.5;
        self.log("public", &format!("Changeling Net's coin is {}.", if heads { "heads" } else { "tails" }), None)?;
        if !heads {
            self.remove_instance(&host_id, ZoneName::Removed)?;
        }
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }
}

#[cfg(test)]
mod tests {
    use super::names_own_rotation;

    #[test]
    fn a_named_rotation_needs_the_name_and_a_purpose_in_one_sentence() {
        assert!(names_own_rotation("You may rotate G'Kar to gain 1 influence.", "G'Kar"));
        assert!(!names_own_rotation("Rotate G'Karian to gain 1 influence.", "G'Kar"));
        assert!(!names_own_rotation("Rotate G'Kar. Then add 1 to it.", "G'Kar"));
        assert!(!names_own_rotation("Rotate Londo to gain 1 influence.", "G'Kar"));
    }
}
