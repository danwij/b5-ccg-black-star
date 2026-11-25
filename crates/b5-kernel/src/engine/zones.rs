//! Zone changes (`Engine.moveZone`, the boundary every production zone write crosses) and the
//! opening selection that places a seat's ambassador, hand and deck.

use super::{
    Engine,
    blanking::unstuck_placeholder,
    error::{EngineError, EngineResult},
    helpers::{at_mut, faction, length_i64, safe_integer},
    random::random_shuffle,
    setup::CommandError,
};
use crate::model::{
    CardType, CharacterBehaviorCharacterPolicy, CharacterBehaviorRoundCharacter,
    EnhancementBehaviorMagePolicy, FactionStateRoundGambler, ZoneName, js,
};
use serde_json::Value;

const PLAY_ZONES: [ZoneName; 3] = [ZoneName::Support, ZoneName::InnerCircle, ZoneName::Agenda];

fn in_play_zone(zone: ZoneName) -> bool {
    PLAY_ZONES.contains(&zone)
}

impl Engine {
    // ts: Engine.effectApplicationAllows
    /// Outside an effect-application scope every recipient is allowed.
    pub(crate) fn effect_application_allows(&self, _recipient: &str) -> EngineResult<bool> {
        if self.context.effect_application.is_none() {
            return Ok(true);
        }
        Err(EngineError::Unsupported("effectSourceApplies"))
    }

    // ts: Engine.takeOverBlocks
    /// Under an active Take Over enhancement on its faction, only Techno-mages may join the Inner
    /// Circle. The terms are pure reads, so the board scan runs before the trait read it guards.
    pub(crate) fn take_over_blocks(&self, id: &str) -> EngineResult<bool> {
        let card = self.instance_ref(id)?;
        if self.def(card)?.primary_type != CardType::Character
            || faction(&self.state, &card.controller_seat)?
                .ambassador_instance_id
                .as_deref()
                == Some(card.id.as_str())
        {
            return Ok(false);
        }
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|behavior| {
                    behavior.enhancement.as_ref().and_then(|e| e.mage_policy)
                        == Some(EnhancementBehaviorMagePolicy::TakeOver)
                })
            {
                return Err(EngineError::Unsupported("factionEnhancementTargets"));
            }
        }
        Ok(false)
    }

    fn instance_ref(&self, id: &str) -> EngineResult<&crate::model::CardInstance> {
        self.state
            .instances
            .get(id)
            .ok_or_else(|| EngineError::Rejected(format!("Missing instance {id}.")))
    }

    fn instance_mut_ref(&mut self, id: &str) -> EngineResult<&mut crate::model::CardInstance> {
        self.state
            .instances
            .get_mut(id)
            .ok_or_else(|| EngineError::Rejected(format!("Missing instance {id}.")))
    }

    // ts: Engine.moveZone
    /// Move a card, clearing what belongs to its old zone. Branches that need a card leaving
    /// play, a discard, or a gameplay helper not translated yet return `Unsupported`.
    pub(crate) fn move_zone(&mut self, id: &str, zone: ZoneName) -> EngineResult<()> {
        if !self.effect_application_allows(id)? {
            return Ok(());
        }
        let card = self.instance_ref(id)?;
        if unstuck_placeholder(Some(card))
            && zone != card.zone
            && !self.context.unstuck_transition
            && !faction(&self.state, &card.controller_seat)?.eliminated
        {
            return Err(EngineError::Rejected(
                "Unstuck in Time cannot be affected by that movement.".to_owned(),
            ));
        }
        let custody = self
            .state
            .private_zone_custody
            .as_ref()
            .and_then(|custody| custody.get(id))
            .cloned();
        let custody_seat = match &custody {
            Some(entry) if entry.generation == card.entry_generation => entry.seat_id.clone(),
            _ => card.owner_seat.clone(),
        };
        if !matches!(
            zone,
            ZoneName::Hand | ZoneName::Deck | ZoneName::Submitted | ZoneName::Crusade
        ) && custody.is_some()
        {
            if card.zone == ZoneName::Deck {
                let order: Vec<String> = self
                    .state
                    .deck_order
                    .get(&custody_seat)
                    .into_iter()
                    .flatten()
                    .filter(|entry| entry.as_str() != id)
                    .cloned()
                    .collect();
                self.set_deck_order(&custody_seat, order)?;
            }
            if let Some(custody) = self.state.private_zone_custody.as_mut() {
                custody.remove(id);
            }
        }
        let card = self.instance_ref(id)?;
        let was_in_play = self.in_play(card);
        let leaving_play = was_in_play && !in_play_zone(zone);
        if leaving_play {
            return Err(EngineError::Unsupported("moveZone: a card leaving play"));
        }
        let from = card.zone;
        let card = self.instance_mut_ref(id)?;
        if !in_play_zone(zone) {
            card.reaction_entry_applications = None;
            card.aid_entry_paid = None;
            card.politics_refuge = None;
            card.colony_text_permission = None;
            card.agenda_victory_home = None;
            card.agenda_victory_home_capture_revision = None;
        }
        if zone != ZoneName::Hand {
            card.shadow_war_sponsorship = None;
        }
        if from != zone && (from == ZoneName::Deck || zone == ZoneName::Deck) {
            self.forget_deck_order(&custody_seat);
        }
        if zone == ZoneName::Discard && from != ZoneName::Discard {
            return Err(EngineError::Unsupported("discardService().origin"));
        }
        if zone == ZoneName::InnerCircle && from != zone {
            if self.take_over_blocks(id)? {
                return Err(EngineError::Rejected(
                    "Only Techno-mages may join this Inner Circle.".to_owned(),
                ));
            }
            let card = self.instance_ref(id)?;
            let cannot = !self.host_text_blanked(card)?
                && self.behavior(card)?.is_some_and(|behavior| {
                    behavior
                        .character
                        .as_ref()
                        .is_some_and(|character| character.cannot_inner_circle == Some(true))
                });
            if cannot {
                return Err(EngineError::Unsupported("promotionPermission"));
            }
        }
        let card = self.instance_mut_ref(id)?;
        if from != zone {
            // `zone === "discard"` was handled above, so the card is not being discarded.
            card.discarded_from_play = None;
            card.alternate_price = None;
        }
        if from != zone
            && matches!(from, ZoneName::Support | ZoneName::InnerCircle)
            && matches!(zone, ZoneName::Support | ZoneName::InnerCircle)
        {
            card.row_revision = Some(card.row_revision.unwrap_or(0) + 1);
        }
        if zone == ZoneName::Hand {
            card.event_mode = None;
            card.selected_attack_id = None;
            card.selected_participation = None;
        }
        if from == ZoneName::Hand && zone != ZoneName::Hand {
            card.sponsorship_faction_destination = None;
        }
        if self.context.command_checkpoint.is_none() && self.context.discard_batch.is_none() {
            self.reconcile_discard_ledger()?;
        }
        if from == zone {
            return Ok(());
        }
        if from == ZoneName::Discard {
            return Err(EngineError::Unsupported("removeDiscardOrderEntry"));
        }
        let card = self.instance_mut_ref(id)?;
        card.zone = zone;
        let rating = card.aftermath_influence_amount.is_some();
        let card = self.instance_ref(id)?;
        let sponsored = self.behavior(card)?.is_some_and(|behavior| {
            behavior.enhancement.as_ref().is_some_and(|enhancement| {
                enhancement
                    .direct_sponsor_rating_bonus
                    .is_some_and(|bonus| js::truthy_number(bonus.0))
            })
        });
        if rating || sponsored {
            self.reconcile_direct_rating()?;
        }
        Ok(())
    }

    // ts: Engine.selectOpening
    /// Place the seat's starting ambassador in the Inner Circle, its opening cards in hand and
    /// the shuffled rest in its deck. The selection that completes every seat's opening starts
    /// the match (`freezeAndStart`), which belongs to the gameplay spine.
    pub(crate) fn select_opening(
        &mut self,
        actor: &str,
        args: &serde_json::Map<String, Value>,
    ) -> EngineResult<Option<CommandError>> {
        if self.state.pending.as_ref().and_then(|p| p.flow()) == Some("crusade-pile") {
            return Ok(Some(CommandError::illegal(
                "Finish the Crusade pile choice first.",
            )));
        }
        if self.state.decks_submitted.get(actor) != Some(&true) {
            return Ok(Some(CommandError::illegal("Submit a deck first.")));
        }
        let race = faction(&self.state, actor)?.race.clone();
        let home_faction = faction(&self.state, actor)?.home_faction;
        let ambassador_id = js_string(args.get("ambassadorId"))?;
        // `(args.otherIds as string[] | undefined) ?? []`: the IDs are used as given.
        let others: Vec<String> = match args.get("otherIds") {
            None | Some(Value::Null) => Vec::new(),
            Some(Value::Array(items)) => items
                .iter()
                .map(|item| {
                    item.as_str()
                        .map(str::to_owned)
                        .ok_or(EngineError::Unsupported(
                            "selectOpening: a non-string opening ID",
                        ))
                })
                .collect::<EngineResult<_>>()?,
            Some(_) => {
                return Err(EngineError::Unsupported(
                    "selectOpening: otherIds not a list",
                ));
            }
        };
        let ambassador = match self.state.instances.get(&ambassador_id) {
            Some(card) if card.owner_seat == actor && card.zone == ZoneName::Submitted => card,
            _ => {
                return Ok(Some(CommandError::illegal(
                    "Choose a starting ambassador from the deck.",
                )));
            }
        };
        let definition = self.def(ambassador)?;
        let behavior = self.behavior(ambassador)?;
        let character = behavior
            .as_ref()
            .and_then(|behavior| behavior.character.clone());
        let assumes = character
            .as_ref()
            .is_some_and(|c| c.assumes_sinclair_replacement == Some(true));
        let sinclair_in_play = assumes && {
            let mut found = false;
            for card in self.state.instances.values() {
                if self.in_play(card) && self.def(card)?.name == "Jeffrey Sinclair" {
                    found = true;
                    break;
                }
            }
            found
        };
        if (self.state.sinclair_assumed_replaced == Some(true)
            && definition.name == "Jeffrey Sinclair")
            || sinclair_in_play
        {
            return Ok(Some(CommandError::illegal(
                "Captain Sheridan treats Jeffrey Sinclair as already replaced.",
            )));
        }
        if !definition.starting_ambassador
            || definition.printed_race.as_deref() != Some(race.as_str())
        {
            return Ok(Some(CommandError::illegal(
                "That card is not this faction's starting ambassador.",
            )));
        }
        if character
            .as_ref()
            .is_some_and(|c| c.starting_home_faction == Some(true))
            && !home_faction
        {
            return Ok(Some(CommandError::illegal(
                "That starting ambassador requires a Home Faction.",
            )));
        }
        let extra = character
            .as_ref()
            .and_then(|c| c.opening_extra_cards)
            .map_or(0.0, |n| n.0);
        let opening = 3.0 + extra;
        if others.len() as f64 != opening {
            let message = if opening == 0.0 {
                "This ambassador has no other opening cards."
            } else if opening == 3.0 {
                "Choose three opening cards besides the ambassador."
            } else {
                "Choose four opening cards besides the ambassador."
            };
            return Ok(Some(CommandError::illegal(message)));
        }
        let mut distinct: Vec<&String> = Vec::new();
        for id in &others {
            if !distinct.contains(&id) {
                distinct.push(id);
            }
        }
        if distinct.len() as f64 != opening {
            return Ok(Some(CommandError::illegal(if opening == 3.0 {
                "Choose three different physical opening cards."
            } else {
                "Choose four different physical opening cards."
            })));
        }
        let mut types: Vec<CardType> = Vec::new();
        for id in &others {
            let card = match self.state.instances.get(id) {
                Some(card)
                    if card.owner_seat == actor
                        && card.zone == ZoneName::Submitted
                        && card.id != ambassador_id =>
                {
                    card
                }
                _ => {
                    return Ok(Some(CommandError::illegal(
                        "Opening cards must come from the remaining deck.",
                    )));
                }
            };
            let behavior = self.behavior(card)?;
            let forbidden = behavior.as_ref().is_some_and(|behavior| {
                behavior
                    .event
                    .as_ref()
                    .is_some_and(|event| event.forbid_opening == Some(true))
                    || behavior.character.as_ref().is_some_and(|character| {
                        character.character_policy == Some(CharacterBehaviorCharacterPolicy::Sprach)
                    })
            });
            if forbidden {
                return Ok(Some(CommandError::illegal(
                    "That card cannot be selected for the starting hand.",
                )));
            }
            if behavior.as_ref().is_some_and(|behavior| {
                behavior
                    .contingency
                    .as_ref()
                    .is_some_and(|contingency| contingency.opening_type_exempt == Some(true))
            }) {
                continue;
            }
            let kind = self.def(card)?.primary_type;
            if types.contains(&kind) {
                return Ok(Some(CommandError::illegal(if opening == 3.0 {
                    "The three opening cards need distinct primary types."
                } else {
                    "The four opening cards need distinct primary types."
                })));
            }
            types.push(kind);
        }
        let mut secondary: Option<String> = None;
        if race == "Non-Aligned" {
            let id = js_string(args.get("secondaryAmbassadorId"))?;
            let Some(card) = self
                .state
                .instances
                .get(&id)
                .filter(|card| card.owner_seat == actor)
            else {
                return Ok(Some(CommandError::illegal(
                    "Choose a secondary species ambassador.",
                )));
            };
            let secondary_definition = self.def(card)?;
            if !secondary_definition.starting_ambassador
                || secondary_definition.species.first() == definition.species.first()
            {
                return Ok(Some(CommandError::illegal(
                    "The secondary ambassador must be a different species.",
                )));
            }
            secondary = Some(id);
        }
        let crusade = match self.crusade_selection(
            actor,
            args,
            &ambassador_id,
            &others,
            secondary.as_deref(),
        )? {
            Err(error) => return Ok(Some(error)),
            Ok(CrusadeSelection::Prompted) => return Ok(None),
            Ok(CrusadeSelection::None) => None,
            Ok(CrusadeSelection::Chosen { id, pile }) => Some((id, pile)),
        };
        let starting_influence = character.as_ref().and_then(|c| c.starting_influence);
        let gambler = character.as_ref().and_then(|c| c.round_character)
            == Some(CharacterBehaviorRoundCharacter::Gambler);
        let starting_unrest = character.as_ref().and_then(|c| c.starting_unrest);
        self.move_zone(&ambassador_id, ZoneName::InnerCircle)?;
        let card = self.instance_mut_ref(&ambassador_id)?;
        card.face_down = false;
        let generation = card.entry_generation;
        let seat_index = self
            .state
            .factions
            .iter()
            .position(|seat| seat.seat_id == actor)
            .ok_or_else(|| EngineError::Rejected(format!("Unknown seat {actor}")))?;
        at_mut(&mut self.state.factions, seat_index, "ambassador seat")?.ambassador_instance_id =
            Some(ambassador_id.clone());
        if assumes {
            self.assume_sinclair_replacement();
        }
        if let Some(influence) = starting_influence {
            at_mut(&mut self.state.factions, seat_index, "ambassador seat")?.influence_rating =
                safe_integer(influence.0, "influenceRating")?;
        }
        if gambler {
            at_mut(&mut self.state.factions, seat_index, "ambassador seat")?.round_gambler =
                Some(FactionStateRoundGambler {
                    id: ambassador_id.clone(),
                    generation,
                    cards_drawn: 0,
                    marks_seen: false,
                });
        }
        if let Some(unrest) = starting_unrest {
            at_mut(&mut self.state.factions, seat_index, "ambassador seat")?.unrest =
                safe_integer(unrest.0, "unrest")?;
        }
        for id in &others {
            self.move_zone(id, ZoneName::Hand)?;
            self.instance_mut_ref(id)?.face_down = true;
        }
        if let Some(id) = secondary.filter(|id| !others.contains(id) && *id != ambassador_id) {
            self.move_zone(&id, ZoneName::Hand)?;
            self.instance_mut_ref(&id)?.face_down = true;
        }
        if let Some((crusade_id, chosen)) = &crusade {
            // D04: play with ambassador; not a starting-hand card. The chosen subset is the pile.
            self.move_zone(crusade_id, ZoneName::Support)?;
            let card = self.instance_mut_ref(crusade_id)?;
            card.face_down = false;
            card.rotated = false;
            self.state
                .crusade_host_id
                .insert(actor.to_owned(), Some(crusade_id.clone()))?;
            let pile = random_shuffle(
                &mut self.state,
                chosen.clone(),
                &format!("crusade-pile:{actor}"),
            )?;
            for id in &pile {
                self.move_zone(id, ZoneName::Crusade)?;
                let serial = self.state.next_serial;
                self.state.next_serial += 1;
                let card = self.instance_mut_ref(id)?;
                card.face_down = true;
                card.secret_key = format!("crusade-{serial}");
            }
            self.state.crusade_order.insert(actor.to_owned(), pile)?;
        }
        let rest: Vec<String> = self
            .state
            .instances
            .values()
            .filter(|card| card.owner_seat == actor && card.zone == ZoneName::Submitted)
            .map(|card| card.id.clone())
            .collect();
        let shuffled = random_shuffle(&mut self.state, rest, &format!("shuffle:{actor}"))?;
        self.set_deck_order(actor, shuffled.clone())?;
        for id in &shuffled {
            self.move_zone(id, ZoneName::Deck)?;
            let serial = self.state.next_serial;
            self.state.next_serial += 1;
            let card = self.instance_mut_ref(id)?;
            card.face_down = true;
            card.secret_key = format!("secret-{serial}");
        }
        self.state
            .openings_selected
            .insert(actor.to_owned(), true)?;
        let summary = format!(
            "{} selected an opening{}.",
            self.name(actor),
            if crusade.is_some() {
                " with a Crusade pile"
            } else {
                ""
            }
        );
        self.log("public", &summary, None)?;
        if self
            .state
            .factions
            .iter()
            .all(|seat| self.state.openings_selected.get(&seat.seat_id) == Some(&true))
        {
            return Err(EngineError::Unsupported("freezeAndStart"));
        }
        Ok(None)
    }
}

/// What `selectOpening`'s Crusade arguments ask for.
enum CrusadeSelection {
    /// No `crusadeId`.
    None,
    /// No `pileIds` yet: the seat is asked to choose the pile (the command succeeds here).
    Prompted,
    /// A legal pile, in the order chosen.
    Chosen { id: String, pile: Vec<String> },
}

impl Engine {
    /// The Crusade part of `selectOpening` (D04): validate the Crusade and its pile, or ask for
    /// the pile. An illegal selection is the `Err` of the inner result.
    fn crusade_selection(
        &mut self,
        actor: &str,
        args: &serde_json::Map<String, Value>,
        ambassador_id: &str,
        others: &[String],
        secondary: Option<&str>,
    ) -> EngineResult<Result<CrusadeSelection, CommandError>> {
        fn illegal(message: &str) -> EngineResult<Result<CrusadeSelection, CommandError>> {
            Ok(Err(CommandError::illegal(message)))
        }
        if !js_truthy(args.get("crusadeId")) {
            return Ok(Ok(CrusadeSelection::None));
        }
        let crusade_id = js_string(args.get("crusadeId"))?;
        let Some(crusade) = self
            .state
            .instances
            .get(&crusade_id)
            .filter(|card| card.owner_seat == actor && card.zone == ZoneName::Submitted)
        else {
            return illegal("Choose A Crusade from the submitted deck.");
        };
        let Some(trait_name) = self
            .behavior(crusade)?
            .and_then(|behavior| behavior.crusade.as_ref().map(|c| c.pile_trait.clone()))
        else {
            return illegal("That card is not a Crusade setup enhancement.");
        };
        if others.contains(&crusade_id)
            || crusade_id == ambassador_id
            || secondary == Some(crusade_id.as_str())
        {
            return illegal("A Crusade is not one of the three opening-hand cards (D04).");
        }
        for card in self.state.instances.values() {
            if card.owner_seat == actor
                && card.zone == ZoneName::Submitted
                && card.id != crusade_id
                && self.behavior(card)?.is_some_and(|b| b.crusade.is_some())
            {
                return illegal("A faction can include only one A Crusade setup enhancement.");
            }
        }
        // `new Set([ambassador, crusade, ...others, secondary])`.
        let mut reserved: Vec<&str> = vec![ambassador_id, crusade_id.as_str()];
        reserved.extend(others.iter().map(String::as_str));
        reserved.extend(secondary);
        reserved.sort_unstable();
        reserved.dedup();
        let wanted = trait_name.to_lowercase();
        let mut eligible: Vec<(String, String)> = Vec::new();
        let mut submitted = 0usize;
        for card in self.state.instances.values() {
            if card.owner_seat != actor || card.zone != ZoneName::Submitted {
                continue;
            }
            submitted += 1;
            if reserved.contains(&card.id.as_str()) {
                continue;
            }
            if self
                .effective_bold_traits(card)?
                .iter()
                .any(|entry| entry.to_lowercase() == wanted)
            {
                eligible.push((card.id.clone(), self.def(card)?.name.clone()));
            }
        }
        // Small integers, so `Math.min(eligible.length, pool - 70)` is exact in `i64`.
        let pool = length_i64(submitted, "Crusade submitted count")?
            - length_i64(reserved.len(), "Crusade reserved count")?;
        let maximum = length_i64(eligible.len(), "Crusade eligible count")?.min(pool - 70);
        if eligible.len() < 20 {
            return illegal(
                "Crusade pile must contain at least 20 eligible cards after extraction (D04).",
            );
        }
        if maximum < 20 {
            return illegal(
                "After Crusade extraction, at least 70 cards must remain in the draw deck (D04).",
            );
        }
        let Some(pile_value) = args.get("pileIds") else {
            let mut resume = serde_json::Map::new();
            resume.insert("flow".to_owned(), Value::from("crusade-pile"));
            resume.insert("ambassadorId".to_owned(), Value::from(ambassador_id));
            resume.insert("otherIds".to_owned(), Value::from(others.to_vec()));
            resume.insert("crusadeId".to_owned(), Value::from(crusade_id.as_str()));
            if let Some(secondary) = secondary {
                resume.insert("secondaryAmbassadorId".to_owned(), Value::from(secondary));
            }
            resume.insert("trait".to_owned(), Value::from(trait_name.as_str()));
            let options: Vec<Value> = eligible
                .iter()
                .map(|(id, label)| serde_json::json!({ "id": id, "label": label }))
                .collect();
            let prompt = format!(
                "Choose {trait_name} cards for your Crusade pile. Keep at least 20 in the pile and at least 70 in your deck."
            );
            let partial = serde_json::json!({
                "questionSourceId": crusade_id,
                "chooserSeat": actor,
                "kind": "list",
                "optional": false,
                "visibility": "chooser",
                "prompt": prompt,
                "publicPrompt": format!("{} is choosing a Crusade pile.", self.name(actor)),
                "options": options,
                "min": 20,
                "max": maximum,
            });
            let choice = self.choice(partial, resume)?;
            self.prompt(choice);
            return Ok(Ok(CrusadeSelection::Prompted));
        };
        let Value::Array(items) = pile_value else {
            return illegal("Choose each Crusade pile card once.");
        };
        let mut pile: Vec<String> = Vec::with_capacity(items.len());
        for item in items {
            if let Value::String(id) = item
                && !pile.contains(id)
            {
                pile.push(id.clone());
            } else {
                return illegal("Choose each Crusade pile card once.");
            }
        }
        if pile
            .iter()
            .any(|id| !eligible.iter().any(|(eligible, _)| eligible == id))
        {
            return illegal("Crusade pile cards must have the matching boldface keyword.");
        }
        if pile.len() < 20 {
            return illegal(
                "Crusade pile must contain at least 20 eligible cards after extraction (D04).",
            );
        }
        if length_i64(pile.len(), "Crusade pile size")? > maximum {
            return illegal(
                "After Crusade extraction, at least 70 cards must remain in the draw deck (D04).",
            );
        }
        Ok(Ok(CrusadeSelection::Chosen {
            id: crusade_id,
            pile,
        }))
    }
}

/// `String(value)` for a JSON command argument (`undefined` when missing). Arrays and objects
/// stringify by JavaScript rules the port does not need yet.
fn js_string(value: Option<&Value>) -> EngineResult<String> {
    Ok(match value {
        None => "undefined".to_owned(),
        Some(Value::String(text)) => text.clone(),
        Some(Value::Null) => "null".to_owned(),
        Some(Value::Bool(flag)) => flag.to_string(),
        Some(Value::Number(number)) => number
            .as_f64()
            .map_or_else(|| number.to_string(), js::number_to_string),
        Some(_) => return Err(EngineError::Unsupported("String() of an array or object")),
    })
}

/// JavaScript truthiness of a JSON command argument (missing is `undefined`).
pub(crate) fn js_truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(Value::Number(number)) => number.as_f64().is_some_and(js::truthy_number),
        Some(Value::String(text)) => !text.is_empty(),
        Some(_) => true,
    }
}
