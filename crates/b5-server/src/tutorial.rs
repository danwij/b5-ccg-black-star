//! The guided tutorial (`tutorial.ts`): an arranged practice match whose lessons, permitted player
//! choices and teaching-opponent replies are derived from the authoritative state. The lesson texts
//! come from the export (`TUTORIAL_TEXT`); this module keeps the logic and its inline wording.

use crate::gateway::{Live, Thrown, engine_apply};
use crate::tables::Tables;
use b5_kernel::model::{Tutorial, TutorialStage};
use serde_json::{Map, Value, json};

const YOU: &str = "seat-1";

fn player(message: impl Into<String>) -> Thrown {
    Thrown::Player(message.into())
}

fn s<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn list<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    value.get(key).and_then(Value::as_array).map_or(&[], Vec::as_slice)
}

fn number(value: &Value, key: &str) -> i64 {
    value.get(key).and_then(Value::as_i64).unwrap_or_default()
}

/// What one lesson computation reads: the state as JSON (TypeScript's field names), the learner's
/// projection and the tutorial record.
struct View<'a> {
    tables: &'a Tables,
    state: Value,
    own: Value,
    tutorial: Tutorial,
}

impl<'a> View<'a> {
    fn new(tables: &'a Tables, live: &Live) -> Result<Self, Thrown> {
        let tutorial = live.state.tutorial.clone().ok_or_else(|| player("No tutorial at this seat."))?;
        let state = serde_json::to_value(&live.state).map_err(|error| Thrown::Internal(error.to_string()))?;
        let own = live.project(&tables.content, YOU)?;
        Ok(Self { tables, state, own, tutorial })
    }

    fn text(&self) -> &Value {
        &self.tables.tutorial
    }
    fn stage(&self) -> String {
        stage_name(self.tutorial.stage)
    }
    fn curriculum(&self) -> i64 {
        self.tutorial.curriculum.unwrap_or_default()
    }
    fn read(&self, id: &str) -> bool {
        self.tutorial.read_lessons.as_ref().is_some_and(|lessons| lessons.iter().any(|lesson| lesson == id))
    }
    fn instance(&self, id: &str) -> Option<&Value> {
        self.state.get("instances").and_then(|instances| instances.get(id))
    }
    fn card_field(&self, definition: &str, key: &str) -> String {
        self.tables.card(definition).map(|card| s(card, key).to_owned()).unwrap_or_default()
    }
    fn name_of_instance(&self, id: &str) -> Option<String> {
        self.instance(id).and_then(|card| self.tables.card(s(card, "definitionId"))).map(|card| s(card, "name").to_owned())
    }
    fn printing(&self, number: i64) -> String {
        self.tables.practice_printing(number).unwrap_or_default()
    }
    fn part(&self) -> usize {
        let stage = self.stage();
        let stages = list(self.text(), "partStages");
        stages.iter().position(|part| part.as_array().is_some_and(|stages| stages.iter().any(|entry| entry.as_str() == Some(stage.as_str())))).map_or(0, |index| index + 1)
    }
    fn intro_lessons(&self) -> &[Value] {
        list(self.text(), if self.curriculum() != 0 { "quickStart" } else { "legacyIntro" })
    }
    fn draws(&self) -> Vec<&Value> {
        let limit = list(self.text(), "types").len();
        list(&self.state, "drawHistory").iter().filter(|draw| s(draw, "seatId") == YOU).take(limit).collect()
    }
    fn drawn_card(&self, index: i64) -> Option<&Value> {
        let index = usize::try_from(index).ok()?;
        self.draws().get(index).and_then(|record| self.instance(s(record, "instanceId")))
    }
    fn combat_conflict(&self) -> Option<&Value> {
        let taught = self.tutorial.conflict_id.as_deref();
        list(&self.state, "conflicts").iter().find(|conflict| s(conflict, "initiatorSeat") == YOU && Some(s(conflict, "id")) != taught)
    }
    fn own_card(&self, matches: impl Fn(&Value) -> bool) -> Option<&Value> {
        self.state.get("instances").and_then(Value::as_object).and_then(|instances| instances.values().find(|card| s(card, "ownerSeat") == YOU && matches(card)))
    }
    fn susan(&self) -> Option<&Value> {
        let definition = self.printing(1437);
        self.own_card(|card| s(card, "definitionId") == definition)
    }
    fn training_card(&self, name: &str) -> Option<&Value> {
        self.own_card(|card| self.card_field(s(card, "definitionId"), "name") == name)
    }
    fn zone_of(card: Option<&Value>) -> &str {
        card.map_or("", |card| s(card, "zone"))
    }
    fn rating(&self) -> i64 {
        list(&self.own, "factions").iter().find(|faction| s(faction, "seatId") == YOU).map_or(0, |faction| number(faction, "influenceRating"))
    }
    fn own_action(&self) -> bool {
        let pending = self.own.get("pending");
        pending.and_then(|pending| pending.get("youAreChooser")).and_then(Value::as_bool) == Some(true)
            && pending.and_then(|pending| pending.pointer("/decision/kind")).and_then(Value::as_str) == Some("action")
    }
    fn card_ref(&self, definition: &str) -> Option<String> {
        list(&self.own, "hand").iter().chain(list(&self.own, "cards")).find(|card| s(card, "definitionId") == definition).map(|card| s(card, "viewRef").to_owned())
    }
    fn ready_for_conflicts(&self) -> bool {
        usize::try_from(self.tutorial.explained_draws).unwrap_or_default() >= list(self.text(), "types").len()
            && Self::zone_of(self.susan()) == "innerCircle"
            && self.rating() >= 10
    }
    fn ambassador(&self) -> &str {
        list(&self.state, "factions").first().map_or("", |faction| s(faction, "ambassadorInstanceId"))
    }

    /// `contextLesson`.
    fn context_lesson(&self) -> Option<Value> {
        let curriculum = self.curriculum();
        if curriculum == 0 {
            return None;
        }
        let part = self.part();
        if curriculum >= 5 && part > 1 && !self.read(&format!("part-{part}")) {
            let parts = list(self.text(), "parts");
            let title = parts.get(part - 1).and_then(Value::as_str).unwrap_or_default();
            let intro = list(self.text(), "partIntros").get(part - 1).and_then(Value::as_str).unwrap_or_default();
            return Some(json!({"id": format!("part-{part}"), "title": format!("Part {part} of {}: {title}", parts.len()),
                "body": format!("{intro} Choose Exit to stop here; Learn to play can start any part.")}));
        }
        if curriculum >= 5 && self.read("skipped") && !self.read("routine-skips") {
            return Some(json!({"id": "routine-skips", "title": "Routine steps are now automatic",
                "body": "To keep each lesson focused, the tutorial now repeats routine choices you have already made once: keeping your hand, declining extra cards and continuing past reactions. It just did one for you. In practice games these choices are yours."}));
        }
        let stage = self.stage();
        if stage == "combat" {
            let conflict = self.combat_conflict()?;
            let attack = list(&self.state, "attackHistory").iter().find(|entry| entry.get("completed") == Some(&Value::Bool(true)) && s(entry, "conflictId") == s(conflict, "id"))?;
            if !self.read("combat-damage") {
                return Some(json!({"id": "combat-damage", "title": "Inspect Sinclair's damage", "cardRef": s(attack, "attackerId"),
                    "body": "Both characters dealt damage using their Diplomacy before the attack. Narn Aide dealt 2. Inspect Sinclair: his 2 normal damage lowered Diplomacy from 4 to 2 and Leadership from 3 to 1."}));
            }
            if !self.read("combat-neutralized") {
                return Some(json!({"id": "combat-neutralized", "title": "Inspect the neutralized Aide", "cardRef": s(attack, "targetId"),
                    "body": "Sinclair dealt 4. The first 2 reached the Aide's highest undamaged ability and neutralized it. The other 2 became severe damage. Inspect the Aide: its abilities are now zero, so it contributes no opposition."}));
            }
            return None;
        }
        // The current course teaches the conflict area, reward and power during play.
        let lessons = self.text().get("contextualLessons").and_then(|lessons| lessons.get(&stage)).and_then(Value::as_array)?;
        lessons
            .iter()
            .find(|lesson| !self.read(s(lesson, "id")) && !(curriculum >= 3 && ["conflict-area", "reward", "power", "special-victory"].contains(&s(lesson, "id"))))
            .cloned()
    }

    /// `readingLesson`.
    fn reading_lesson(&self) -> bool {
        let stage = self.stage();
        matches!(stage.as_str(), "intro" | "victory" | "complete") || self.context_lesson().is_some() || self.drawn_card(self.tutorial.explained_draws).is_some()
    }

    /// `tutorialLesson`.
    fn lesson(&self) -> Option<Map<String, Value>> {
        let stage = self.stage();
        let types: Vec<String> = self.draws().iter().map(|draw| self.instance(s(draw, "instanceId")).map(|card| self.card_field(s(card, "definitionId"), "primaryType")).unwrap_or_default()).collect();
        let opening: Vec<&str> = list(self.text(), "openingTypes").iter().filter_map(Value::as_str).collect();
        let intro = self.tutorial.intro;
        let opening_types: Vec<&str> = if self.curriculum() != 0 {
            opening
                .iter()
                .copied()
                .filter(|kind| match *kind {
                    "character" => stage != "intro" || intro > 0,
                    "agenda" => stage != "intro",
                    _ => self.read("opening-event"),
                })
                .collect()
        } else if stage == "intro" {
            opening.iter().copied().take(usize::try_from((intro - 1).clamp(0, 3)).unwrap_or_default()).collect()
        } else {
            opening
        };
        let explained = usize::try_from(self.tutorial.explained_draws).unwrap_or_default();
        let explained_types: Vec<String> = opening_types.iter().map(|kind| (*kind).to_owned()).chain(types.iter().take(explained).cloned()).collect();
        let explained_count = explained_types.len();
        let mut base = Map::new();
        base.insert("revision".to_owned(), json!(self.tutorial.revision));
        base.insert("part".to_owned(), json!(self.part()));
        base.insert("turn".to_owned(), self.state.get("turn").cloned().unwrap_or(Value::Null));
        base.insert("phase".to_owned(), self.state.get("phase").cloned().unwrap_or(Value::Null));
        base.insert("drawnTypes".to_owned(), json!(types));
        base.insert("explainedTypes".to_owned(), json!(explained_types));
        base.insert("hideOpponent".to_owned(), json!(["intro", "sponsor-agenda", "sponsor-fleet", "develop", "recruit", "promote"].contains(&stage.as_str())));
        base.insert("complete".to_owned(), json!(stage == "complete"));
        let with = |fields: &[(&str, Option<Value>)]| {
            let mut lesson = base.clone();
            for (key, value) in fields {
                if let Some(value) = value {
                    lesson.insert((*key).to_owned(), value.clone());
                }
            }
            Some(lesson)
        };
        let reading = if stage == "intro" { usize::try_from(intro).ok().and_then(|index| self.intro_lessons().get(index)).cloned() } else { self.context_lesson() };
        if let Some(reading) = reading {
            let card_ref = reading.get("cardRef").filter(|value| !value.is_null()).cloned().or_else(|| {
                reading.get("printing").and_then(Value::as_i64).and_then(|printing| self.card_ref(&self.printing(printing))).map(Value::from)
            });
            return with(&[
                ("title", reading.get("title").cloned()),
                ("body", reading.get("body").cloned()),
                ("area", reading.get("area").cloned()),
                ("cardRef", card_ref),
                ("action", Some(json!("Continue"))),
            ]);
        }
        if let Some(card) = self.drawn_card(self.tutorial.explained_draws) {
            let definition = s(card, "definitionId");
            let (name, kind) = (self.card_field(definition, "name"), self.card_field(definition, "primaryType"));
            let example = self.text().get("drawnExamples").and_then(|examples| examples.get(&name)).and_then(Value::as_str).filter(|_| self.curriculum() >= 3);
            let explanation = example.or_else(|| self.text().get("explanations").and_then(|all| all.get(&kind)).and_then(Value::as_str)).unwrap_or_default();
            return with(&[
                ("title", Some(json!(format!("New type {}/10: {kind}", explained_count + 1)))),
                ("body", Some(json!(format!("{name}. {explanation}")))),
                ("action", Some(json!("Continue"))),
                ("cardRef", Some(card.get("id").cloned().unwrap_or(Value::Null))),
            ]);
        }
        let rating = self.rating();
        let fixed = |title: &str, body: &str, action: &str, card: Option<String>| {
            with(&[("title", Some(json!(title))), ("body", Some(json!(body))), ("action", Some(json!(action))), ("cardRef", card.map(Value::from))])
        };
        let training_ref = |name: &str| self.training_card(name).and_then(|card| self.card_ref(s(card, "definitionId")));
        match stage.as_str() {
            "sponsor-agenda" => fixed("Play A Rising Power", "An agenda guides your strategy. Sponsor A Rising Power for 0 influence. Sinclair must still rotate to sponsor it. The agenda stays beside your ambassador.", "Sponsor A Rising Power", self.card_ref(&self.printing(16))),
            "sponsor-fleet" => fixed("Sponsor Picket Fleet", "Pay 3 available influence and rotate Sinclair. Your rating stays at 4; your budget falls to 1. The fleet enters support.", "Sponsor Picket Fleet", training_ref("Picket Fleet")),
            "develop" => {
                let build = list(&self.own, "legalActions").iter().any(|action| s(action, "id").starts_with("build:"));
                let second = Self::zone_of(self.susan()) == "innerCircle";
                let title = format!("{} · {rating}/10", if second { "Build with two characters" } else { "Build influence" });
                let body = if rating >= 10 {
                    "You reached the building ceiling. Conflicts and card effects can raise your rating further. Finish the remaining card-type introductions before your first conflict."
                } else if second {
                    "Each ready Inner Circle character can build separately. Pay 3 available influence and rotate the highlighted builder to gain 1 rating. You can build twice this turn if both are ready and you can pay."
                } else {
                    "Pay 3 available influence and rotate Sinclair to raise your rating by 1. The new point is immediately available. Building stops at rating ten."
                };
                let action = if build && rating < 10 { "Use the highlighted builder" } else { "Finish the turn" };
                with(&[("title", Some(json!(title))), ("body", Some(json!(body))), ("action", Some(json!(action)))])
            }
            "recruit" => fixed("Recruit Susan", "Sponsor Susan for 4 influence and rotate Sinclair. She enters support. Characters in support cannot build influence; promotion will bring her into the Inner Circle.", "Sponsor Susan", self.card_ref(&self.printing(1437))),
            "promote" => fixed("Promote Susan", "Promotion costs Susan's printed 4 plus 1 for your existing Inner Circle member: 5 influence. Sinclair rotates to promote her. Susan joins the Inner Circle ready.", "Promote Susan", self.card_ref(&self.printing(1437))),
            "declare" => fixed("Declare Affirmation of Power", "Declare this diplomatic conflict in the Conflict round. Read its success and failure results first. Declaring it does not commit a character to support it.", "Declare the conflict", None),
            "support" => fixed("Commit Sinclair to support", "Find Affirmation of Power in the center of the table. It starts with zero support. Rotate Sinclair to add his 4 Diplomacy. Other factions can commit eligible cards to either side.", "Support with Sinclair", None),
            "resolve" => fixed("Pass toward resolution", "Once all factions pass, conflicts proceed toward resolution. Support must beat opposition unless the conflict says otherwise. Its printed result and any aftermath opportunities follow.", "Pass", None),
            "combat" => fixed("Attack a conflict participant", "Watch for Narn Aide to oppose the conflict. Once it commits, Sinclair can attack it using Diplomacy.", "Use the table controls", None),
            "victory" => fixed("Ready for practice", "In practice, your deck is shuffled and your opponent can oppose a conflict or attack a participant. Read the conflict reward before committing your characters. Open Topics for combat, protection and table politics.", "Finish tutorial", None),
            _ if self.curriculum() >= 4 => fixed("Ready to play", "You have met all ten card types. In your last conflict, Susan provided the winning support and Sinclair removed the opposition by attacking. Keep exploring here or leave the table to start computer practice.", "Keep exploring", None),
            _ => fixed("Ready to play", "You have met all ten card types and completed your first conflict. Open Topics for a short refresher, or keep exploring with normal legal actions. Leave the table to start computer practice.", "Keep exploring", None),
        }
    }

    /// `tutorialChoice`: the one permitted player intent at the current decision.
    fn choice(&self) -> Result<Option<Choice>, Thrown> {
        if self.reading_lesson() {
            return Ok(None);
        }
        let pending = self.own.get("pending").filter(|pending| !pending.is_null());
        let decision = pending.and_then(|pending| pending.get("decision")).filter(|decision| !decision.is_null());
        let (Some(pending), Some(decision)) = (pending, decision) else { return Ok(None) };
        if pending.get("youAreChooser").and_then(Value::as_bool) != Some(true) {
            return Ok(None);
        }
        let stage = self.stage();
        let kind = s(decision, "kind");
        let extended = self.curriculum() >= 3 && stage == "resolve";
        let options = list(decision, "options");
        let find = |predicate: &dyn Fn(&str) -> bool| options.iter().find(|option| predicate(s(option, "id")));
        let named_instance = |id: &str, prefix: &str, name: &str| id.strip_prefix(prefix).and_then(|rest| self.name_of_instance(rest)).as_deref() == Some(name);
        let (mut action, mut title, mut body): (Option<&Value>, Option<&str>, Option<&str>) = (None, None, None);
        let card_id = |card: Option<&Value>| card.map(|card| s(card, "id").to_owned()).unwrap_or_default();
        if kind == "action" {
            let susan = card_id(self.susan());
            match stage.as_str() {
                "sponsor-agenda" => action = find(&|id| id == format!("sponsor:{}", card_id(self.training_card("A Rising Power")))),
                "sponsor-fleet" => action = find(&|id| id == format!("sponsor:{}", card_id(self.training_card("Picket Fleet")))),
                "develop" => action = find(&|id| id.starts_with("build:")),
                "recruit" => action = find(&|id| id == format!("sponsor:{susan}")),
                "promote" => action = find(&|id| id == format!("promote:{susan}")),
                "support" => action = find(&|id| id.starts_with(&format!("support:{}:", self.ambassador()))),
                _ => {}
            }
            if extended {
                let taught = self.tutorial.conflict_id.clone().unwrap_or_default();
                action = find(&|id| id == format!("support:{susan}:{taught}"));
                if action.is_some() {
                    title = Some("Add Susan's Diplomacy");
                    body = Some("Sinclair supplied 4 support. Susan adds 1 more. The larger reward on Affirmation of Power needs a winning margin of ten, so keep your agenda ready for the next action.");
                } else {
                    action = find(&|id| id == format!("activate:{}", card_id(self.training_card("A Rising Power"))));
                    title = Some("Use your agenda for 5 more support");
                    body = Some("Your characters supplied 5 support together. Rotate A Rising Power to add 5 more. Its ability applies because this Diplomacy conflict can give you influence.");
                }
            }
        }
        if extended && kind == "aftermath" {
            action = find(&|id| named_instance(id, "aftermath:", "Diplomatic Advantage"));
            title = Some("Play your first aftermath");
            body = Some("You won by ten. Affirmation of Power gives you and Babylon 5 two influence each. That same margin lets you play Diplomatic Advantage on Sinclair. It will offer you a second free card in the Draw round.");
        }
        if kind == "declare" && (stage == "declare" || stage == "combat") {
            action = find(&|id| named_instance(id, "declare:", "Affirmation of Power"));
        }
        if stage == "combat" {
            if kind == "declare" {
                title = Some("Start a contested conflict");
                body = Some("Declare your second Affirmation of Power. This time the Narn will oppose you. Keep Sinclair ready to attack a character once it joins the conflict.");
            }
            if kind == "action" {
                let conflict = self.combat_conflict().map(|conflict| s(conflict, "id").to_owned()).unwrap_or_else(|| "undefined".to_owned());
                let aide = list(&self.own, "cards").iter().find(|card| s(card, "controllerSeat") != YOU && s(card, "zone") == "support" && s(card, "name") == "Narn Aide");
                let aide = aide.map_or_else(|| "undefined".to_owned(), |card| s(card, "viewRef").to_owned());
                action = find(&|id| id == format!("attack:{}:{aide}:{conflict}", self.ambassador()));
                if action.is_some() {
                    title = Some("Attack Narn Aide with Sinclair");
                    body = Some("Narn Aide rotated to oppose with 2 Diplomacy, making it a legal target. Attack with Sinclair's 4 Diplomacy. Both characters deal damage at the same time. Susan supplies your conflict support.");
                } else {
                    action = find(&|id| id == format!("support:{}:{conflict}", card_id(self.susan())));
                    title = Some("Send Susan to support");
                    body = Some("Commit Susan's 1 Diplomacy to the conflict. Sinclair stays ready. Once Narn Aide commits to opposition, Sinclair can attack it.");
                }
            }
        }
        let choice = |ids: Vec<String>, card_ref: Option<String>, title: Option<&str>, body: Option<&str>, instruction: String, routine: Option<&'static str>| {
            Ok(Some(Choice { ids, card_ref, title: title.map(str::to_owned), body: body.map(str::to_owned), instruction, routine }))
        };
        if let Some(action) = action {
            let id = s(action, "id");
            let reference = id.split(':').nth(1).unwrap_or_default().to_owned();
            let name = self.name_of_instance(&reference).unwrap_or_default();
            // Option labels carry live detail ("(diplomacy), started by … — support is 0"); the guide names only the action.
            let label = guide_label(s(action, "label"));
            return choice(vec![id.to_owned()], Some(reference), title, body, format!("Click or tap {name}, then choose “{label}”."), None);
        }
        if extended
            && decision.get("freeDrawCount").is_some_and(|count| !count.is_null())
            && let Some(extra) = find(&|id| id == "free-draw:2")
        {
            return choice(vec![s(extra, "id").to_owned()], None, Some("Use your extra free draw"),
                Some("Diplomatic Advantage is attached to Sinclair. You can now draw one or two free cards. Take two this time. Check your hand afterward to see what your conflict earned."),
                format!("Choose “{}” in the table controls.", s(extra, "label")), None);
        }
        let min = number(decision, "min");
        if kind == "sponsor-pick" {
            let ambassador = self.ambassador().to_owned();
            if let Some(sponsor) = find(&|id| id == ambassador).or_else(|| options.first()) {
                let id = s(sponsor, "id").to_owned();
                let name = self.name_of_instance(&id).unwrap_or_else(|| s(sponsor, "label").to_owned());
                return choice(vec![id.clone()], Some(id), Some("Choose the sponsor"),
                    Some("Select the highlighted Inner Circle character as sponsor. This pays the cost and rotates that character. You can choose directly on the board; the choice list is also available."),
                    format!("Click or tap {name}."), None);
            }
        }
        let safe = find(&|id| ["pass", "decline", "none", "abstain", "done"].contains(&id)).or_else(|| if min > 0 { options.first() } else { None });
        if safe.is_none() && min > 0 {
            return Err(player("The tutorial has no permitted player choice at this decision."));
        }
        let ids: Vec<String> = safe.map(|safe| vec![s(safe, "id").to_owned()]).unwrap_or_default();
        let label = safe.map_or("Confirm 0 selections", |safe| s(safe, "label"));
        let instruction = format!("Choose “{label}” in the table controls.");
        let plain = |title: &str, body: &str, routine: Option<&'static str>| choice(ids.clone(), None, Some(title), Some(body), instruction.clone(), routine);
        if stage == "combat" && kind == "buy" {
            return plain("Take your new conflict into combat", "Your free draws included another Affirmation of Power. Decline the extra purchase to start the next turn with both characters ready.", None);
        }
        if stage == "combat" && kind == "response" {
            return plain("Let Narn Aide enter play", "G'Kar sponsored Narn Aide. Let that action stand. The Aide can join the conflict on a later action this round.", None);
        }
        if stage == "combat" && kind == "action" {
            return plain("Resolve the contested conflict", "Inspect the totals. Susan still supplies 1 support. Narn Aide contributes 0 opposition after the attack. Pass to resolve Affirmation of Power.", None);
        }
        if kind == "declare" {
            return plain("Decline a conflict for now", "Decline this conflict opportunity while you develop your faction. Later, you will declare a conflict from its card.", None);
        }
        if kind == "action" && stage == "declare" {
            return plain("Ten influence: finish your actions", "Your builders are rotated. Pass now to finish your actions. Next turn, declare Affirmation of Power in the Conflict round.", None);
        }
        if kind == "action" {
            let title = if stage == "resolve" { "Pass to resolve the conflict" } else { "Pass this action" };
            let body = if extended {
                "You have 10 support against 0 opposition. Pass to let the conflict resolve. If everyone passes in succession, the Action round ends and the printed result takes effect."
            } else {
                "A pass gives the next faction an opportunity. You may act again if another faction takes an action. When all factions pass in succession, the Action round ends."
            };
            return plain(title, body, None);
        }
        if kind == "response" {
            return plain("Finish the reaction opportunity", "Some cards can respond to an action. Nothing responds here, so continue. In ordinary play, eligible card responses appear at this point.", Some("response"));
        }
        if kind == "discard" {
            let body = if number(&self.state, "turn") == 1 {
                "This is the Draw round. Keep your hand and take your free card. Next turn, Ready refreshes Sinclair and your spending budget before the Conflict and Action rounds."
            } else if extended {
                "Keep the cards in your hand. With Diplomatic Advantage on your ambassador, you get to choose how many free cards to draw next."
            } else {
                "Keep these cards for the next turn. Ending discards moves you to your free draw."
            };
            return plain("Keep your hand", body, if extended { None } else { Some("discard") });
        }
        if kind == "buy" {
            return plain("Take only the free draw", "Extra cards cost 3 influence each after the free draw. Decline purchases for this lesson so new card types arrive one at a time.", Some("buy"));
        }
        plain("Complete the turn's choice", "Use the indicated table control to finish this choice. Open the action prompt if its choices are collapsed.", None)
    }
}

/// `action.label.split(/\. | \(|, started/)[0].replace(/\.$/, "")`.
fn guide_label(label: &str) -> String {
    let cut = [". ", " (", ", started"].iter().filter_map(|separator| label.find(separator)).min().unwrap_or(label.len());
    let head = label.get(..cut).unwrap_or(label);
    head.strip_suffix('.').unwrap_or(head).to_owned()
}

/// `TutorialChoice`.
struct Choice {
    ids: Vec<String>,
    card_ref: Option<String>,
    title: Option<String>,
    body: Option<String>,
    instruction: String,
    routine: Option<&'static str>,
}

fn stage_name(stage: TutorialStage) -> String {
    serde_json::to_value(stage).ok().and_then(|value| value.as_str().map(str::to_owned)).unwrap_or_default()
}

fn set_stage(live: &mut Live, name: &str) -> Result<(), Thrown> {
    let stage: TutorialStage = serde_json::from_value(json!(name)).map_err(|error| Thrown::Internal(error.to_string()))?;
    if let Some(tutorial) = &mut live.state.tutorial {
        tutorial.stage = stage;
    }
    Ok(())
}

fn tutorial_mut(live: &mut Live) -> Result<&mut Tutorial, Thrown> {
    live.state.tutorial.as_mut().ok_or_else(|| player("No tutorial at this seat."))
}

fn read_lessons(live: &mut Live) -> Result<&mut Vec<String>, Thrown> {
    Ok(tutorial_mut(live)?.read_lessons.get_or_insert_with(Vec::new))
}

fn choose_command(live: &Live, decision_id: &Value, ids: &[String], command_id: String, version: &Value) -> Value {
    json!({"matchId": live.state.match_id, "commandId": command_id, "expectedVersion": version, "kind": "submitChoice",
        "args": {"decisionId": decision_id, "optionIds": ids}})
}

fn result_message(result: &Value) -> Option<String> {
    result.pointer("/error/message").and_then(Value::as_str).map(str::to_owned)
}

fn ok(result: &Value) -> bool {
    result.get("ok").and_then(Value::as_bool) == Some(true)
}

/// `chooseComputer`: the teaching opponent's reply.
fn choose_computer(tables: &Tables, live: &mut Live) -> Result<(), Thrown> {
    let view = View::new(tables, live)?;
    let chooser = view.state.pointer("/pending/chooserSeat").and_then(Value::as_str).filter(|seat| *seat != YOU).map(str::to_owned);
    let Some(chooser) = chooser else { return Err(player("The player must make their own tutorial choices.")) };
    let observation = live.project(&tables.content, &chooser)?;
    let decision = observation.pointer("/pending/decision").cloned().unwrap_or(Value::Null);
    let options = list(&decision, "options");
    let conflict = if view.stage() == "combat" { view.combat_conflict() } else { None };
    let mut combat = None;
    if let Some(conflict) = conflict.filter(|conflict| s(conflict, "status") == "initiated" && s(&decision, "kind") == "action") {
        let aide = list(&observation, "cards")
            .iter()
            .find(|card| s(card, "controllerSeat") == chooser && s(card, "zone") == "support" && s(card, "name") == "Narn Aide")
            .or_else(|| list(&observation, "hand").iter().find(|card| s(card, "name") == "Narn Aide"));
        if let Some(aide) = aide {
            let id = if s(aide, "zone") == "hand" { format!("sponsor:{}", s(aide, "viewRef")) } else { format!("oppose:{}:{}", s(aide, "viewRef"), s(conflict, "id")) };
            combat = options.iter().find(|option| s(option, "id") == id);
        }
    }
    let fallback = options.iter().find(|option| ["pass", "decline", "none", "abstain"].contains(&s(option, "id")));
    let ids: Vec<String> = match combat.or(fallback) {
        Some(choice) => vec![s(choice, "id").to_owned()],
        None => options.iter().take(usize::try_from(number(&decision, "min")).unwrap_or_default()).map(|option| s(option, "id").to_owned()).collect(),
    };
    let command_id = format!("tutorial-{}-{}", live.state.version, view.tutorial.revision);
    let command = choose_command(live, decision.get("decisionId").unwrap_or(&Value::Null), &ids, command_id, observation.get("version").unwrap_or(&Value::Null));
    let result = engine_apply(tables, live, &chooser, &command)?;
    if !ok(&result) {
        return Err(player(result_message(&result).unwrap_or_else(|| "The tutorial action was rejected.".to_owned())));
    }
    Ok(())
}

fn move_to<'a>(tables: &'a Tables, view: &mut View<'a>, live: &mut Live, to: &str) -> Result<String, Thrown> {
    set_stage(live, to)?;
    *view = View::new(tables, live)?;
    Ok(to.to_owned())
}

/// `settleTutorial`: advance only computer decisions; player choices, including passes, stop here.
pub fn settle(tables: &Tables, live: &mut Live) -> Result<(), Thrown> {
    if live.state.tutorial.is_none() {
        return Ok(());
    }
    for _ in 0..150 {
        let mut view = View::new(tables, live)?;
        let mut stage = view.stage();
        if stage == "sponsor-agenda" && View::zone_of(view.training_card("A Rising Power")) == "agenda" {
            stage = move_to(tables, &mut view, live, "sponsor-fleet")?;
        }
        if stage == "sponsor-fleet" && View::zone_of(view.training_card("Picket Fleet")) == "support" {
            stage = move_to(tables, &mut view, live, "develop")?;
        }
        if stage == "recruit" && View::zone_of(view.susan()) == "support" {
            stage = move_to(tables, &mut view, live, "promote")?;
        }
        if stage == "promote" && View::zone_of(view.susan()) == "innerCircle" {
            stage = move_to(tables, &mut view, live, "develop")?;
        }
        if stage == "develop" && view.ready_for_conflicts() {
            stage = move_to(tables, &mut view, live, "declare")?;
        }
        // `startEarlyRecruitment`.
        if stage == "develop" && view.own_action() && View::zone_of(view.susan()) == "hand" && view.rating() >= 6 {
            stage = move_to(tables, &mut view, live, "recruit")?;
        }
        let initiated = list(&view.state, "conflicts").iter().find(|conflict| s(conflict, "initiatorSeat") == YOU && s(conflict, "status") == "initiated").map(|conflict| s(conflict, "id").to_owned());
        if stage == "declare"
            && let Some(conflict) = initiated
        {
            let rating = view.rating();
            let tutorial = tutorial_mut(live)?;
            tutorial.conflict_id = Some(conflict);
            tutorial.influence_before_conflict = Some(rating);
            stage = move_to(tables, &mut view, live, "support")?;
        }
        let taught_id = view.tutorial.conflict_id.clone();
        let taught = list(&view.state, "conflicts").iter().find(|conflict| Some(s(conflict, "id")) == taught_id.as_deref()).cloned();
        if stage == "support" && taught.as_ref().is_some_and(|taught| list(taught, "commitments").iter().any(|commitment| s(commitment, "instanceId") == view.ambassador())) {
            stage = move_to(tables, &mut view, live, "resolve")?;
        }
        let turn = number(&view.state, "turn");
        let free_draw = list(&view.state, "drawHistory").iter().any(|draw| s(draw, "seatId") == YOU && number(draw, "turn") == turn && s(draw, "kind") == "free");
        if stage == "resolve" && taught.as_ref().is_some_and(|taught| s(taught, "status") == "resolved") && (view.curriculum() < 3 || free_draw) {
            let next = if view.curriculum() >= 4 { "combat" } else { "victory" };
            stage = move_to(tables, &mut view, live, next)?;
        }
        if stage == "combat" && view.combat_conflict().is_some_and(|conflict| s(conflict, "status") == "resolved") {
            stage = move_to(tables, &mut view, live, "victory")?;
        }
        let pending = view.state.get("pending").filter(|pending| !pending.is_null());
        if (stage != "complete" && view.reading_lesson()) || pending.is_none() {
            return Ok(());
        }
        if pending.is_some_and(|pending| s(pending, "chooserSeat") != YOU) {
            choose_computer(tables, live)?;
            continue;
        }
        // The learner makes each routine choice once; after that the tutorial repeats it and says so.
        let choice = view.choice()?;
        let routine = choice.as_ref().and_then(|choice| choice.routine);
        let (Some(choice), Some(routine)) = (choice.filter(|_| view.curriculum() >= 5), routine) else { return Ok(()) };
        if !view.read(&format!("did-{routine}")) {
            return Ok(());
        }
        let command_id = format!("tutorial-routine-{}-{}", live.state.version, view.tutorial.revision);
        let decision = view.own.pointer("/pending/decision/decisionId").cloned().unwrap_or(Value::Null);
        let command = choose_command(live, &decision, &choice.ids, command_id, view.own.get("version").unwrap_or(&Value::Null));
        let result = engine_apply(tables, live, YOU, &command)?;
        if !ok(&result) {
            return Err(player(result_message(&result).unwrap_or_else(|| "The tutorial could not repeat a routine step.".to_owned())));
        }
        let lessons = read_lessons(live)?;
        if !lessons.iter().any(|lesson| lesson == "skipped") {
            lessons.push("skipped".to_owned());
        }
    }
    Err(player("The teaching opponent could not finish its decision."))
}

/// `tutorialView`.
pub fn view(tables: &Tables, live: &Live) -> Result<Option<Value>, Thrown> {
    if live.state.tutorial.is_none() || serde_json::to_value(live.state.status).ok() == Some(json!("finished")) {
        return Ok(None);
    }
    let view = View::new(tables, live)?;
    let Some(mut lesson) = view.lesson() else { return Ok(None) };
    if lesson.get("complete") == Some(&Value::Bool(true)) || view.reading_lesson() {
        return Ok(Some(Value::Object(lesson)));
    }
    let choice = view.choice()?;
    let pick = |from: Option<&String>, key: &str, lesson: &Map<String, Value>| from.map(|text| json!(text)).or_else(|| lesson.get(key).cloned());
    let title = pick(choice.as_ref().and_then(|choice| choice.title.as_ref()), "title", &lesson);
    let body = pick(choice.as_ref().and_then(|choice| choice.body.as_ref()), "body", &lesson);
    let set = |lesson: &mut Map<String, Value>, key: &str, value: Option<Value>| match value {
        Some(value) => {
            lesson.insert(key.to_owned(), value);
        }
        None => {
            lesson.shift_remove(key);
        }
    };
    set(&mut lesson, "title", title);
    set(&mut lesson, "body", body);
    let card_ref = choice.as_ref().and_then(|choice| choice.card_ref.clone());
    set(&mut lesson, "cardRef", card_ref.clone().map(Value::from));
    lesson.insert("waitingForAction".to_owned(), json!(true));
    let instruction = choice.as_ref().map_or_else(|| "Waiting for the teaching opponent's decision.".to_owned(), |choice| choice.instruction.clone());
    lesson.insert("instruction".to_owned(), json!(instruction));
    lesson.insert("action".to_owned(), json!(if card_ref.is_some() { "Use the highlighted card" } else { "Use the table controls" }));
    Ok(Some(Value::Object(lesson)))
}

/// `advanceTutorial`: Continue acknowledges explanations; it can never perform a player action.
pub fn advance(tables: &Tables, live: &mut Live, revision: Option<&Value>) -> Result<(), Thrown> {
    let view = View::new(tables, live).map_err(|_| player("This tutorial step has already changed."))?;
    if revision.and_then(Value::as_f64) != Some(view.tutorial.revision as f64) {
        return Err(player("This tutorial step has already changed."));
    }
    let stage = view.stage();
    if let Some(reading) = view.context_lesson() {
        read_lessons(live)?.push(s(&reading, "id").to_owned());
    } else if stage == "intro" {
        let lessons = view.intro_lessons().len();
        let tutorial = tutorial_mut(live)?;
        tutorial.intro += 1;
        if usize::try_from(tutorial.intro).ok() == Some(lessons) {
            set_stage(live, "sponsor-agenda")?;
        }
    } else if view.drawn_card(view.tutorial.explained_draws).is_some() {
        tutorial_mut(live)?.explained_draws += 1;
    } else if stage == "victory" {
        set_stage(live, "complete")?;
    } else {
        return Err(player("Perform the indicated card or table action to progress."));
    }
    tutorial_mut(live)?.revision += 1;
    settle(tables, live)
}

/// `applyTutorialCommand`: only the indicated choice is accepted.
pub fn apply_command(tables: &Tables, live: &mut Live, actor: &str, command: &Value) -> Result<Value, Thrown> {
    let view = View::new(tables, live)?;
    let choice = view.choice()?;
    let decision = view.own.pointer("/pending/decision").filter(|decision| !decision.is_null());
    let ids = command.pointer("/args/optionIds").and_then(Value::as_array);
    let allowed = match (&choice, decision, ids) {
        (Some(choice), Some(decision), Some(ids)) => {
            actor == YOU
                && s(command, "matchId") == live.state.match_id
                && s(command, "kind") == "submitChoice"
                && command.pointer("/args/decisionId") == decision.get("decisionId")
                && ids.len() == choice.ids.len()
                && ids.iter().zip(&choice.ids).all(|(id, expected)| id.as_str() == Some(expected.as_str()))
        }
        _ => false,
    };
    if !allowed {
        return Ok(json!({"ok": false, "commandId": command.get("commandId"), "version": live.state.version, "events": [],
            "error": {"code": "tutorial", "message": "Only the indicated tutorial action is available. Follow the guide and use its highlighted card or table control."}}));
    }
    let result = engine_apply(tables, live, actor, command)?;
    if ok(&result) {
        if let Some(routine) = choice.and_then(|choice| choice.routine) {
            let done = format!("did-{routine}");
            let lessons = read_lessons(live)?;
            if !lessons.contains(&done) {
                lessons.push(done);
            }
        }
        tutorial_mut(live)?.revision += 1;
        settle(tables, live)?;
    }
    Ok(result)
}

/// `tutorialObservation`: a solo table until the opponent arrives, and only the guided choice.
pub fn observation(tables: &Tables, live: &Live, seat: &str) -> Result<Value, Thrown> {
    let mut observation = live.project(&tables.content, seat)?;
    let Some(view) = view(tables, live)? else { return Ok(observation) };
    let guided = view.get("complete") != Some(&Value::Bool(true));
    let choice = if guided { View::new(tables, live)?.choice()? } else { None };
    let allowed: Vec<String> = choice.as_ref().map(|choice| choice.ids.clone()).unwrap_or_default();
    let hide = view.get("hideOpponent") == Some(&Value::Bool(true));
    let Value::Object(fields) = &mut observation else { return Ok(observation) };
    let card_ref = view.get("cardRef").and_then(Value::as_str);
    if let (Some(card_ref), Some(Value::Array(hand))) = (card_ref, fields.get_mut("hand")) {
        let (first, rest): (Vec<Value>, Vec<Value>) = hand.drain(..).partition(|card| s(card, "viewRef") == card_ref);
        hand.extend(first.into_iter().chain(rest));
    }
    if hide {
        let keep = |key: &str, fields: &mut Map<String, Value>, predicate: &dyn Fn(&Value) -> bool| {
            if let Some(Value::Array(items)) = fields.get_mut(key) {
                items.retain(|item| predicate(item));
            }
        };
        keep("factions", fields, &|faction| s(faction, "seatId") == seat);
        keep("initiative", fields, &|id| id.as_str() == Some(seat));
        if fields.get("activeSeat").and_then(Value::as_str) != Some(seat) {
            fields.insert("activeSeat".to_owned(), Value::Null);
        }
        keep("cards", fields, &|card| s(card, "controllerSeat") == seat || card.get("uncontrolledGlobal").is_some_and(truthy));
        fields.insert("opponentHandCounts".to_owned(), json!({}));
    }
    if guided {
        if let Some(Value::Array(actions)) = fields.get_mut("legalActions") {
            actions.retain(|action| allowed.iter().any(|id| id == s(action, "id")));
        }
        if let Some(Value::Object(pending)) = fields.get_mut("pending") {
            pending.insert("youAreChooser".to_owned(), json!(choice.is_some()));
            let prompt = view.get("instruction").filter(|value| !value.is_null()).or_else(|| view.get("title")).cloned().unwrap_or(Value::Null);
            pending.insert("publicPrompt".to_owned(), prompt);
            let decision = match (&choice, pending.get("decision").filter(|decision| !decision.is_null())) {
                (Some(choice), Some(Value::Object(decision))) => {
                    let mut decision = decision.clone();
                    if let Some(Value::Array(options)) = decision.get_mut("options") {
                        options.retain(|option| allowed.iter().any(|id| id == s(option, "id")));
                    }
                    decision.insert("min".to_owned(), json!(choice.ids.len()));
                    decision.insert("max".to_owned(), json!(choice.ids.len()));
                    decision.insert("prompt".to_owned(), view.get("instruction").cloned().unwrap_or(Value::Null));
                    Value::Object(decision)
                }
                _ => Value::Null,
            };
            pending.insert("decision".to_owned(), decision);
        }
    }
    Ok(observation)
}

fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(flag) => *flag,
        Value::Number(number) => number.as_f64().is_some_and(|number| number != 0.0),
        Value::String(text) => !text.is_empty(),
        _ => true,
    }
}

/// `createTutorialEngine`: the arranged practice match, advanced to the chosen part.
pub fn create(tables: &Tables, live: &mut Live, part: f64) -> Result<(), Thrown> {
    let state = serde_json::to_value(&live.state).map_err(|error| Thrown::Internal(error.to_string()))?;
    let instance_field = |id: &str, key: &str| tables.card(s(state.pointer(&format!("/instances/{id}")).unwrap_or(&Value::Null), "definitionId")).map(|card| s(card, key).to_owned()).unwrap_or_default();
    let order: Vec<String> = live.state.deck_order.get(YOU).cloned().unwrap_or_default();
    let mut used: Vec<String> = Vec::new();
    let mut chosen = Vec::new();
    for kind in list(&tables.tutorial, "types").iter().filter_map(Value::as_str) {
        let wanted = |id: &String| {
            !used.contains(id)
                && instance_field(id, "primaryType") == kind
                && (kind != "conflict" || instance_field(id, "name") == "Affirmation of Power")
                && (kind != "fleet" || instance_field(id, "name") == "Picket Fleet")
                && (kind != "aftermath" || instance_field(id, "name") == "Diplomatic Advantage")
        };
        let id = order.iter().find(|id| wanted(id)).cloned().ok_or_else(|| player(format!("Tutorial deck is missing {kind}.")))?;
        used.push(id.clone());
        chosen.push(id);
    }
    let remaining: Vec<String> = order.iter().filter(|id| !used.contains(id)).cloned().collect();
    let second = remaining.iter().find(|id| instance_field(id, "name") == "Affirmation of Power").cloned();
    let opponent = live.state.factions.get(1).map(|faction| faction.seat_id.clone()).unwrap_or_default();
    let opponent_deck: Vec<String> = live.state.deck_order.get(opponent.as_str()).cloned().unwrap_or_default();
    let aide = opponent_deck.iter().find(|id| instance_field(id, "name") == "Narn Aide").cloned();
    let (Some(second), Some(aide)) = (second, aide) else {
        return Err(player("The combat lesson needs a second Affirmation of Power and a Narn Aide."));
    };
    let mut rest: Vec<String> = remaining.into_iter().filter(|id| *id != second).collect();
    // After the turn-eight draw, in the two-card aftermath reward.
    rest.insert(rest.len().min(1), second);
    chosen.extend(rest);
    let mut opponent_order = vec![aide.clone()];
    opponent_order.extend(opponent_deck.into_iter().filter(|id| *id != aide));
    if let Some(order) = live.state.deck_order.get_mut(YOU) {
        *order = chosen;
    }
    if let Some(order) = live.state.deck_order.get_mut(&opponent) {
        *order = opponent_order;
    }
    live.state.tutorial = serde_json::from_value(json!({"revision": 0, "stage": "intro", "intro": 0, "explainedDraws": 0, "curriculum": 5, "readLessons": []}))
        .map_err(|error| Thrown::Internal(error.to_string()))?;
    let parts = list(&tables.tutorial, "parts").len();
    let target = part.min(parts as f64);
    let mut guard = 0;
    loop {
        let view = View::new(tables, live)?;
        if view.part() as f64 >= target {
            break;
        }
        if guard > 300 {
            return Err(player("The tutorial could not reach the chosen part."));
        }
        if view.reading_lesson() {
            let revision = json!(view.tutorial.revision);
            advance(tables, live, Some(&revision))?;
        } else {
            let ids = view.choice()?.map(|choice| choice.ids).unwrap_or_default();
            let decision = view.own.pointer("/pending/decision/decisionId").cloned().unwrap_or(Value::Null);
            let command = choose_command(live, &decision, &ids, format!("tutorial-skip-{guard}"), view.own.get("version").unwrap_or(&Value::Null));
            let result = apply_command(tables, live, YOU, &command)?;
            if !ok(&result) {
                return Err(player(result_message(&result).unwrap_or_else(|| "The tutorial could not reach the chosen part.".to_owned())));
            }
        }
        guard += 1;
    }
    // Someone starting at a later part has not seen the routine-steps notice; show it at their first skipped step.
    read_lessons(live)?.retain(|id| id != "skipped" && id != "routine-skips");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::guide_label;

    #[test]
    fn guide_labels_drop_live_detail() {
        assert_eq!(guide_label("Support Affirmation of Power (diplomacy), started by Human — support is 0"), "Support Affirmation of Power");
        assert_eq!(guide_label("Sponsor Picket Fleet."), "Sponsor Picket Fleet");
        assert_eq!(guide_label("Pass. Then wait"), "Pass");
        assert_eq!(guide_label("Declare X, started by Y"), "Declare X");
    }
}
