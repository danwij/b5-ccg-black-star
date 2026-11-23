use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct RuleSource<'a> {
    pub(crate) id: &'a str,
    pub(crate) generation: u64,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RuleAnswer {
    pub(crate) key: String,
    pub(crate) chooser: String,
    pub(crate) option_id: String,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub(crate) struct RuleOption {
    pub(crate) id: String,
    pub(crate) label: String,
}

impl RuleOption {
    pub(crate) fn new(id: impl Into<String>, label: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            label: label.into(),
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct RulePrompt<'a> {
    pub(crate) source: RuleSource<'a>,
    pub(crate) chooser: &'a str,
    pub(crate) kind: &'static str,
    pub(crate) key: String,
    pub(crate) options: Vec<RuleOption>,
    pub(crate) private_choice: bool,
}

impl<'a> RulePrompt<'a> {
    pub(crate) fn new(
        source: RuleSource<'a>,
        chooser: &'a str,
        kind: &'static str,
        key_parts: Vec<Value>,
        options: Vec<RuleOption>,
        private_choice: bool,
    ) -> Self {
        let mut key = vec![json!(kind), json!(source.id), json!(source.generation)];
        key.extend(key_parts);
        Self {
            source,
            chooser,
            kind,
            key: Value::Array(key).to_string(),
            options,
            private_choice,
        }
    }

    pub(crate) fn accepts(&self, answer: &RuleAnswer) -> bool {
        answer.key == self.key
            && answer.chooser == self.chooser
            && self
                .options
                .iter()
                .any(|option| option.id == answer.option_id)
    }
}

pub(crate) struct RuleCommandFrame<'a> {
    pub(crate) checkpoint: &'a Value,
    pub(crate) actor: &'a str,
    pub(crate) command: &'a Value,
    pub(crate) answers: &'a [RuleAnswer],
}

pub(crate) fn suspend_rule_choice(
    state: &mut Value,
    frame: &RuleCommandFrame<'_>,
    prompt: &RulePrompt<'_>,
    source_name: &str,
) -> Result<(), crate::KernelError> {
    use crate::{KernelError, MAX_SAFE_INTEGER};

    let invalid = || KernelError::InvalidSnapshot("rule choice prompt");
    let source = state["instances"]
        .get(prompt.source.id)
        .ok_or_else(invalid)?;
    let zone = source["zone"].as_str().ok_or_else(invalid)?;
    let seq = state["sequence"].as_u64().ok_or_else(invalid)?;
    let serial = state["nextSerial"].as_u64().ok_or_else(invalid)?;
    let next = serial
        .checked_add(1)
        .filter(|serial| *serial <= MAX_SAFE_INTEGER)
        .ok_or_else(invalid)?;
    if source["id"] != prompt.source.id
        || source["entryGeneration"] != prompt.source.generation
        || frame.checkpoint["matchId"] != state["matchId"]
        || frame.command["matchId"] != state["matchId"]
        || frame.command["expectedVersion"]
            .as_u64()
            .zip(frame.checkpoint["version"].as_u64())
            .is_none_or(|(expected, version)| expected > version)
    {
        return Err(invalid());
    }
    let chooser_name = state["factions"]
        .as_array()
        .and_then(|seats| seats.iter().find(|seat| seat["seatId"] == prompt.chooser))
        .and_then(|seat| seat["displayName"].as_str())
        .ok_or_else(invalid)?;
    let facedown = source["faceDown"].as_bool().ok_or_else(invalid)?;
    let visible_zone = matches!(
        zone,
        "innerCircle" | "support" | "discard" | "removed" | "agenda"
    );
    let revealed = source["secretKey"].as_str().is_some_and(|key| {
        source["revealedHandKey"] == key || source["publicDeclarationKey"] == key
    });
    let public = !facedown && visible_zone || revealed;
    let private_choice = prompt.private_choice || facedown;
    let mut known_to = Vec::new();
    if zone == "hand" {
        known_to.push(source["ownerSeat"].as_str().ok_or_else(invalid)?);
    } else if visible_zone {
        known_to.push(source["controllerSeat"].as_str().ok_or_else(invalid)?);
    }
    let pending = json!({
        "questionSourceId":prompt.source.id,"chooserSeat":prompt.chooser,"kind":"list","optional":true,
        "visibility":if private_choice {"chooser"} else {"public"},"prompt":format!("Use {source_name}?"),
        "publicPrompt":if private_choice {format!("{chooser_name} has an optional response.")}
            else {format!("{chooser_name} may use {source_name}.")},
        "options":prompt.options,"min":1,"max":1,
        "resume":{
            "flow":"continuity-rule-choice","key":prompt.key,"questionSourceId":prompt.source.id,
            "questionSourceIdentity":{
                "id":prompt.source.id,"definitionId":source["definitionId"],
                "ownerSeat":source["ownerSeat"],"controllerSeat":source["controllerSeat"],
                "zone":zone,"public":public,"knownTo":known_to,
            },
        },
        "decisionId":format!("dec-{seq}-{serial}"),
    });
    let mut continuation = json!({
        "checkpoint":frame.checkpoint,"actor":frame.actor,"command":frame.command,"answers":[],
        "key":prompt.key,"chooser":prompt.chooser,"sourceId":prompt.source.id,
        "generation":prompt.source.generation,"kind":prompt.kind,
        "options":prompt.options.iter().map(|option| &option.id).collect::<Vec<_>>(),
    });
    if !frame.answers.is_empty() {
        continuation["guardAnswers"] = json!(frame.answers);
    }
    state["continuityRuleChoice"] = continuation;
    state["pending"] = pending;
    state["activeSeat"] = prompt.chooser.into();
    state["nextSerial"] = next.into();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_choice_keeps_the_typescript_continuation_format()
    -> Result<(), Box<dyn std::error::Error>> {
        let mut state = json!({
            "matchId":"fixture","version":16,"sequence":20,"nextSerial":370,
            "factions":[{"seatId":"a","displayName":"A"},{"seatId":"b","displayName":"B"}],
            "instances":{"event":{"id":"event","definitionId":"owner:1712","ownerSeat":"a",
                "controllerSeat":"a","zone":"hand","faceDown":false,"entryGeneration":1}}
        });
        let checkpoint = state.clone();
        let command = json!({"matchId":"fixture","commandId":"play-event","expectedVersion":16,
            "kind":"playEvent","args":{"instanceId":"event"}});
        let source = RuleSource {
            id: "event",
            generation: 1,
        };
        let options = vec![RuleOption::new("candidate", "Drakh Ambassador")];
        let prompt = RulePrompt::new(
            source,
            "a",
            "expendable-search",
            vec![
                json!(1),
                json!("old"),
                json!(2),
                json!([["candidate", 1, "private-key"]]),
            ],
            options,
            true,
        );
        let frame = RuleCommandFrame {
            checkpoint: &checkpoint,
            actor: "a",
            command: &command,
            answers: &[],
        };

        suspend_rule_choice(&mut state, &frame, &prompt, "You Are Expendable")?;
        assert_eq!(state["pending"]["visibility"], "chooser");
        assert_eq!(
            state["pending"]["publicPrompt"],
            "A has an optional response."
        );
        assert_eq!(state["pending"]["decisionId"], "dec-20-370");
        assert_eq!(state["activeSeat"], "a");
        let key = r#"["expendable-search","event",1,1,"old",2,[["candidate",1,"private-key"]]]"#;
        assert_eq!(
            state["continuityRuleChoice"],
            json!({
                "checkpoint":checkpoint,"actor":"a","command":command,"answers":[],
                "key":key,"chooser":"a","sourceId":"event","generation":1,"kind":"expendable-search",
                "options":["candidate"]
            })
        );

        let mut answer: RuleAnswer = serde_json::from_value(json!({
            "key":state["pending"]["resume"]["key"],"chooser":"a","optionId":"candidate"
        }))?;
        assert!(prompt.accepts(&answer));
        answer.chooser = "b".into();
        assert!(!prompt.accepts(&answer));
        answer.chooser = "a".into();
        answer.option_id = "old".into();
        assert!(!prompt.accepts(&answer));
        Ok(())
    }
}
