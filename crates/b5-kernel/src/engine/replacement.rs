//! The replacement answers of the Action Round (gameplay spine, milestone 26): a named or free
//! character replacement with its transfers, and the free Multiple Homeworld replacement.
//! Replacement choices, additional discard costs and the Zathras returns are not translated.

use super::{
    Engine,
    entry::EntryMethod,
    error::{EngineError, EngineResult},
    helpers::{active_factions, controlled, faction, length_i64, literal},
    sponsor_costs::js_name,
    stat_reads::led_fleet_ids,
};
use crate::model::{
    AbilityName, Behavior, CardInstance, CardInstanceEntryPromotionPresident,
    CardInstanceEntryPromotionPresidentProfile, CardType, CharacterBehaviorNamedSuccessor, ChoiceOptionReplacement,
    ConflictStateStatus, IdGeneration, JsNumber, MarkName, PremonitionReplaysResumeStackType,
    PendingChoice, PublicCardMarks, ZathrasReplacementReturns, ZoneName, js,
};
use serde_json::{Value, json};

/// ts: the permission of `finishReplace`'s options.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ReplacePermission {
    Defector,
    Expendable,
    Mindwipe,
}

/// ts: the `opts` of `Engine.finishReplace`. `selection` and `aftermaths` are the answers of the
/// replacement transfer prompts.
#[derive(Debug, Clone, Default)]
pub(crate) struct ReplaceOptions {
    pub(crate) free: bool,
    pub(crate) transfer_marks: bool,
    pub(crate) permission: Option<ReplacePermission>,
    pub(crate) expendable_source: Option<IdGeneration>,
    pub(crate) selection: Option<Vec<String>>,
    pub(crate) aftermaths: Option<Vec<IdGeneration>>,
}

impl ReplaceOptions {
    /// The action menu's options: a free replacement also transfers marks.
    pub(crate) fn menu(free: bool) -> Self {
        Self { free, transfer_marks: free, ..Self::default() }
    }
}

/// The `opts` a replacement prompt's resume keeps, as TypeScript stores them.
fn opts_record(opts: &ReplaceOptions) -> Value {
    let mut record = serde_json::Map::new();
    record.insert("free".to_owned(), json!(opts.free));
    record.insert("transferMarks".to_owned(), json!(opts.transfer_marks));
    if let Some(permission) = opts.permission {
        let name = match permission {
            ReplacePermission::Defector => "defector",
            ReplacePermission::Expendable => "expendable",
            ReplacePermission::Mindwipe => "mindwipe",
        };
        record.insert("permission".to_owned(), json!(name));
    }
    if let Some(source) = &opts.expendable_source {
        record.insert("expendableSource".to_owned(), json!({"id": source.id, "generation": source.generation}));
    }
    if let Some(selection) = &opts.selection {
        record.insert("selection".to_owned(), json!(selection));
    }
    if let Some(aftermaths) = &opts.aftermaths {
        record.insert("aftermaths".to_owned(), json!(aftermaths));
    }
    Value::Object(record)
}

fn opts_from_record(record: Option<&Value>) -> EngineResult<ReplaceOptions> {
    let flag = |key: &str| record.and_then(|r| r.get(key)).and_then(Value::as_bool) == Some(true);
    let permission = match record.and_then(|r| r.get("permission")).and_then(Value::as_str) {
        None => None,
        Some("defector") => Some(ReplacePermission::Defector),
        Some("expendable") => Some(ReplacePermission::Expendable),
        Some("mindwipe") => Some(ReplacePermission::Mindwipe),
        // `replaceOptionsRecord` writes only the three permissions.
        Some(_) => return Err(EngineError::Invariant("finishReplacementDiscard: another permission")),
    };
    let expendable_source = record
        .and_then(|r| r.get("expendableSource"))
        .map(|source| serde_json::from_value(source.clone()))
        .transpose()
        .map_err(|error| EngineError::Unrepresentable(format!("an expendable source: {error}")))?;
    let selection = record
        .and_then(|r| r.get("selection"))
        .map(|ids| serde_json::from_value::<Vec<String>>(ids.clone()))
        .transpose()
        .map_err(|error| EngineError::Unrepresentable(format!("a replacement transfer selection: {error}")))?;
    let aftermaths = record
        .and_then(|r| r.get("aftermaths"))
        .map(|entries| serde_json::from_value(entries.clone()))
        .transpose()
        .map_err(|error| EngineError::Unrepresentable(format!("replacement aftermaths: {error}")))?;
    Ok(ReplaceOptions {
        free: flag("free"),
        transfer_marks: flag("transferMarks"),
        permission,
        expendable_source,
        selection,
        aftermaths,
    })
}

fn rejected<T>(message: impl Into<String>) -> EngineResult<T> {
    Err(EngineError::Rejected(message.into()))
}

fn yes(value: Option<bool>) -> bool {
    value == Some(true)
}

/// A mark's JSON key, as TypeScript names it.
pub(crate) fn mark_key(mark: MarkName) -> &'static str {
    match mark {
        MarkName::Conspiracy => "conspiracy",
        MarkName::Destiny => "destiny",
        MarkName::Doom => "doom",
        MarkName::Strife => "strife",
        MarkName::Shadow => "shadow",
        MarkName::Vorlon => "vorlon",
    }
}

fn empty_marks() -> PublicCardMarks {
    PublicCardMarks { conspiracy: None, destiny: None, doom: None, strife: None, shadow: None, vorlon: None }
}

fn set_mark(marks: &mut PublicCardMarks, mark: MarkName, amount: i64) {
    let slot = match mark {
        MarkName::Conspiracy => &mut marks.conspiracy,
        MarkName::Destiny => &mut marks.destiny,
        MarkName::Doom => &mut marks.doom,
        MarkName::Strife => &mut marks.strife,
        MarkName::Shadow => &mut marks.shadow,
        MarkName::Vorlon => &mut marks.vorlon,
    };
    *slot = Some(amount);
}

const MARKS: [MarkName; 6] = [
    MarkName::Destiny,
    MarkName::Doom,
    MarkName::Strife,
    MarkName::Conspiracy,
    MarkName::Shadow,
    MarkName::Vorlon,
];

impl Engine {
    // ts: the `replace:` and `replace-free:` answers of Engine.resolveActionNative
    pub(crate) fn replace_option(
        &mut self,
        actor: &str,
        option: &str,
        free: bool,
    ) -> EngineResult<()> {
        let mut parts = option.split(':').skip(1);
        let target = parts.next().unwrap_or_default().to_owned();
        let replacement = parts.next().unwrap_or_default().to_owned();
        self.finish_replace(actor, &target, &replacement, &ReplaceOptions::menu(free))?;
        self.note_chance(actor, true)?;
        let choosing = matches!(
            self.state.pending.as_ref().and_then(|pending| pending.flow()),
            Some("replacement-aftermaths" | "replacement-transfer")
        );
        if choosing {
            self.defer(actor, true, PremonitionReplaysResumeStackType::AfterAction)
        } else {
            self.after_action(actor, true)
        }
    }

    // ts: Engine.successorTerms
    fn successor_terms(
        &self,
        target: &CardInstance,
        replacement: &CardInstance,
    ) -> EngineResult<Option<CharacterBehaviorNamedSuccessor>> {
        let name = self.def(replacement)?.name.clone();
        Ok(self
            .behavior(target)?
            .and_then(|b| b.character.as_ref().and_then(|c| c.named_successor.clone()))
            .filter(|terms| terms.name == name))
    }

    // ts: Engine.replacementDiscardRequirement
    pub(super) fn replacement_discard_requirement(
        &self,
        target: &CardInstance,
        actor: &str,
    ) -> EngineResult<f64> {
        if target.controller_seat != actor || self.host_text_blanked(target)? {
            return Ok(0.0);
        }
        Ok(self
            .behavior(target)?
            .and_then(|b| b.character.as_ref()?.replacement_discard_cost)
            .map_or(0.0, |cost| cost.0))
    }

    // ts: Engine.replacementDiscardAvailable
    fn replacement_discard_available(
        &self,
        target: &CardInstance,
        replacement: &CardInstance,
    ) -> EngineResult<bool> {
        let others = self
            .hand(&replacement.owner_seat)?
            .into_iter()
            .filter(|card| card.id != replacement.id)
            .count();
        let required = self.replacement_discard_requirement(target, &replacement.owner_seat)?;
        Ok(others as f64 >= required)
    }

    /// `replaceForeignNamed`: the hand owner pays, whoever controls the target.
    fn replaces_foreign_named(&self, replacement: &CardInstance) -> EngineResult<bool> {
        Ok(self.behavior(replacement)?
            .is_some_and(|b| b.character.as_ref().is_some_and(|c| yes(c.replace_foreign_named))))
    }

    // ts: Engine.replacementInfluenceCost
    pub(crate) fn replacement_influence_cost(
        &self,
        target: &CardInstance,
        replacement: &CardInstance,
    ) -> EngineResult<f64> {
        let payer = if self.replaces_foreign_named(replacement)? {
            replacement.owner_seat.as_str()
        } else {
            target.controller_seat.as_str()
        };
        let definition = self.def(replacement)?;
        let zathras = self.zathras_next_card_cost(payer, Some(&definition));
        let spec = self
            .behavior(replacement)?
            .and_then(|b| b.character.as_ref().and_then(|c| c.replacement_terms.clone()));
        let before = if let Some(successor) = self.successor_terms(target, replacement)? {
            js::max(0.0, successor.cost.0 - self.next_card_saving(payer)) + zathras
        } else if let Some(spec) = spec {
            let controller = target.controller_seat.as_str();
            let mut discount = 0.0;
            if let Some(traits) = spec.discount_traits.as_ref() {
                for card in controlled(&self.state.instances, controller) {
                    if !self.in_play(card)
                        || self.def(card)?.primary_type != CardType::Character
                    {
                        continue;
                    }
                    let definition = self.def(card)?;
                    for wanted in traits {
                        if self.has_character_trait(Some(card), &definition, wanted)? {
                            discount += 1.0;
                            break;
                        }
                    }
                }
            }
            js::max(0.0, spec.cost.0 - discount - self.next_card_saving(controller))
                + self.zathras_next_card_cost(controller, Some(&definition))
        } else {
            zathras
        };
        Ok(before
            + self.aid_entry_fee(payer, &definition, None)?
            + self.agenda_round_fee(payer)?)
    }

    // ts: Engine.replacementPreview, the two automatic upgrades on a public board
    pub(crate) fn automatic_replacement_preview(
        &self,
        actor: &str,
        target: &CardInstance,
        incoming: &CardInstance,
        behavior: &Behavior,
        cost: f64,
    ) -> EngineResult<ChoiceOptionReplacement> {
        let Some(influence_cost) = JsNumber(cost).to_safe_integer() else {
            return Err(EngineError::Unrepresentable(format!("replacementPreview: an influence cost of {cost}")));
        };
        // The menu already excluded all face-down cards in play, including attachments.
        let mut fully_modeled = target.controller_seat == actor
            && !target.face_down
            && !self.host_text_blanked(target)?
            && target.sustained_ability.is_none();
        if fully_modeled {
            for mark in MARKS {
                // The incoming card is in hand, so it is absent from the in-play blocker scan.
                if self.mark_total(target, mark)? != 0.0 && !self.mark_gain_allowed(incoming, mark)? {
                    fully_modeled = false;
                    break;
                }
            }
        }

        let character = behavior.character.as_ref();
        let fleet = character.and_then(|character| character.sponsor_discount_while_leading.as_ref());
        let trait_discount = character.and_then(|character| character.trait_cost_discount_per_mark.as_ref());
        let deck = self.state.submitted_deck_lists.as_ref().and_then(|lists| lists.get(actor));
        let mut discounted_definition_ids = Vec::new();
        for entry in deck.into_iter().flat_map(|deck| &deck.cards) {
            let Some(definition) = self.content.definition(&entry.definition_id) else {
                continue;
            };
            let mut discounted = false;
            if let Some(fleet) = fleet {
                discounted = (definition.primary_type == CardType::Fleet
                    && definition.printed_race.as_deref() == Some(fleet.fleet_race.as_str()))
                    || self.has_character_trait(None, definition, &fleet.character_trait)?;
            } else if let Some(trait_discount) = trait_discount {
                for trait_name in &trait_discount.traits {
                    if self.has_character_trait(None, definition, trait_name)? {
                        discounted = true;
                        break;
                    }
                }
            }
            if discounted {
                discounted_definition_ids.push(entry.definition_id.clone());
            }
        }

        let lost_commitments = self.state.conflicts.iter().filter(|conflict| {
            conflict.status == ConflictStateStatus::Initiated
                && conflict.commitments.iter().any(|entry| entry.instance_id == target.id)
        }).count();
        Ok(ChoiceOptionReplacement {
            plans: None,
            controller_seat: None,
            target_ref: target.id.clone(),
            incoming_ref: incoming.id.clone(),
            influence_cost,
            fully_modeled,
            lost_leadership: length_i64(led_fleet_ids(&self.state, target).len(), "replacementPreview: lost leadership")?,
            lost_commitments: length_i64(lost_commitments, "replacementPreview: lost commitments")?,
            discounted_definition_ids,
        })
    }

    // ts: Engine.replacementTermsLegal
    pub(super) fn replacement_terms_legal(
        &self,
        target: &CardInstance,
        replacement: &CardInstance,
        free: bool,
    ) -> EngineResult<bool> {
        let behavior = self.behavior(replacement)?;
        let character = behavior.as_ref().and_then(|b| b.character.as_ref());
        if character.is_some_and(|c| yes(c.entry_promotion_president)) {
            let name = &self.def(target)?.name;
            if target.controller_seat != replacement.owner_seat
                || !matches!(name.as_str(), "John Sheridan" | "Sheridan Reborn")
                || (name == "John Sheridan" && self.mark_total(target, MarkName::Destiny)? < 9.0)
            {
                return Ok(false);
            }
        }
        if character.and_then(|c| c.round_character.as_ref()).and_then(js_name).as_deref()
            == Some("forsaken")
            && (target.controller_seat != replacement.owner_seat
                || self.def(target)?.name != "G'Kar"
                || self.mark_total(target, MarkName::Shadow)? < 1.0)
        {
            return Ok(false);
        }
        if character.is_some_and(|c| yes(c.entilzha_entry_gate)) {
            let seat = faction(&self.state, &target.controller_seat)?;
            let need = crate::model::MarkAmount { mark: MarkName::Vorlon, amount: 3 };
            let marks = if free {
                self.faction_mark_total(seat, need.mark)? >= self.required_play_marks(&need, 0.0)?
            } else {
                self.entry_mark_requirement_met(&seat.seat_id, &need, None)?
            };
            let granted = free
                && target.free_replace_with_name.as_deref() == Some(self.def(replacement)?.name.as_str());
            if !marks || (!granted && !self.sheridan_history_satisfied()?) {
                return Ok(false);
            }
        }
        let definition = self.def(replacement)?;
        let seat = faction(&self.state, &target.controller_seat)?;
        let ranger = definition
            .bold_traits
            .iter()
            .chain(character.and_then(|c| c.inherent_traits.as_ref()).into_iter().flatten())
            .any(|name| js::contains_word_ignore_ascii_case(name, "Ranger"));
        if ranger && self.faction_has_mark(seat, MarkName::Shadow)? {
            return Ok(false);
        }
        if let Some(race) = character
            .and_then(|c| c.required_controller_race.as_deref())
            .filter(|race| !race.is_empty())
            && seat.race != race
        {
            return Ok(false);
        }
        if self
            .behavior(target)?
            .as_ref()
            .and_then(|b| b.character.as_ref())
            .and_then(|c| c.forbid_replacement_names.as_ref())
            .is_some_and(|names| names.contains(&definition.name))
        {
            return Ok(false);
        }
        if let Some(maximum) = character.and_then(|c| c.incoming_tension_replacement_maximum) {
            for other in active_factions(&self.state) {
                if other.seat_id != target.controller_seat
                    && self.reader().faction_tension(other, seat) > maximum.0
                {
                    return Ok(false);
                }
            }
        }
        let payer = if self.replaces_foreign_named(replacement)? {
            faction(&self.state, &replacement.owner_seat)?
        } else {
            seat
        };
        let spendable = self.payment_spendable(payer)?;
        if self.successor_terms(target, replacement)?.is_some() {
            return Ok(free || spendable >= self.replacement_influence_cost(target, replacement)?);
        }
        let Some(spec) = character.and_then(|c| c.replacement_terms.as_ref()) else {
            return Ok(free
                || spendable
                    >= self.zathras_next_card_cost(&payer.seat_id, Some(&definition)));
        };
        if let Some(need) = spec.target_ability.as_ref() {
            let target_definition = self.def(target)?;
            if self
                .reader()
                .current_ability(target, &target_definition, need.ability)?
                <= need.above.0
            {
                return Ok(false);
            }
        }
        if yes(spec.ambassador_only)
            && seat.ambassador_instance_id.as_deref() != Some(target.id.as_str())
        {
            return Ok(false);
        }
        let name = &self.def(target)?.name;
        if let Some(need) = spec
            .target_marks
            .iter()
            .flatten()
            .find(|need| &need.name == name)
            && self.mark_total(target, need.mark)? < need.minimum.0
        {
            return Ok(false);
        }
        Ok(free || self.payment_spendable(seat)? >= self.replacement_influence_cost(target, replacement)?)
    }

    // ts: Engine.canFreeReplace
    pub(super) fn can_free_replace(
        &self,
        target: &CardInstance,
        replacement: &CardInstance,
    ) -> EngineResult<bool> {
        let payer = faction(&self.state, &replacement.controller_seat)?;
        if self.payment_spendable(payer)? < self.agenda_round_fee(&replacement.controller_seat)? {
            return Ok(false);
        }
        if self
            .behavior(replacement)?
            .is_some_and(|b| b.character.as_ref().is_some_and(|c| yes(c.chrysalis_required)))
            && !self.context.chrysalis_replacement.get()
        {
            return Ok(false);
        }
        if !self.replacement_discard_available(target, replacement)?
            || !self.replacement_terms_legal(target, replacement, true)?
        {
            return Ok(false);
        }
        let Some(wanted) = target
            .free_replace_with_name
            .as_deref()
            .filter(|name| !name.is_empty())
        else {
            return Ok(false);
        };
        Ok(self.def(replacement)?.name.to_lowercase() == wanted.to_lowercase())
    }

    // ts: Engine.leadersWorldCitizenReplacement
    fn citizen_replacement_target(&self, target: &CardInstance, actor: &str) -> EngineResult<bool> {
        if !self.in_play(target) || self.def(target)?.name != "G'Kar" {
            return Ok(false);
        }
        let controller = &target.controller_seat;
        if controller == actor {
            return Ok(true);
        }
        let prior_turn = self.state.turn - 1;
        if let Some(losses) = &self.state.leaders_world_conflict_losses {
            return Ok(losses.iter().any(|loss| {
                loss.turn == prior_turn && &loss.seat_id == controller && &loss.initiator_seat != controller
            }));
        }
        // Snapshots from before the occurrence history retain only printed conflict operations.
        Ok(self.state.operations.iter().any(|operation| {
            operation.kind == crate::model::OperationKind::LoseInfluence
                && operation.amount > 0 && !operation.reversed
                && operation.aftermath_play_id.as_ref().is_none_or(String::is_empty)
                && &operation.seat_id == controller
                && operation.conflict_id.as_ref().is_some_and(|id| {
                    self.state.conflicts.iter().any(|conflict| {
                        &conflict.id == id && &conflict.initiator_seat != controller
                            && conflict.resolved_turn.or(conflict.initiated_turn).or(conflict.declared_turn) == Some(prior_turn)
                    })
                })
        }))
    }

    // ts: Engine.canNamedReplace, outside a search
    pub(crate) fn can_named_replace(
        &self,
        target: &CardInstance,
        replacement: &CardInstance,
    ) -> EngineResult<bool> {
        self.can_named_replace_with_search(target, replacement, false)
    }

    pub(crate) fn can_named_replace_with_search(
        &self, target: &CardInstance, replacement: &CardInstance, search_only: bool,
    ) -> EngineResult<bool> {
        let behavior = self.behavior(replacement)?;
        let character = behavior.as_ref().and_then(|b| b.character.as_ref());
        let own = self.behavior(target)?;
        let target_character = own.as_ref().and_then(|b| b.character.as_ref());
        let citizen = character.and_then(|c| c.leaders_world_character.as_ref())
            .and_then(js_name).as_deref() == Some("citizen");
        if citizen && !self.citizen_replacement_target(target, &replacement.owner_seat)? {
            return Ok(false);
        }
        if target_character.and_then(|c| c.leaders_world_character.as_ref())
            .and_then(js_name).as_deref() == Some("citizen")
            && self.def(replacement)?.name == "G'Kar Enlightened"
        {
            return Ok(false);
        }
        if character.is_some_and(|c| yes(c.chrysalis_required)) && !self.context.chrysalis_replacement.get() {
            return Ok(false);
        }
        if (!search_only && !self.replacement_discard_available(target, replacement)?)
            || !self.replacement_terms_legal(target, replacement, search_only)?
        {
            return Ok(false);
        }
        let seat = faction(&self.state, &target.controller_seat)?;
        if let Some(need) = character.and_then(|c| c.entry_faction_marks_required.as_ref()) {
            let enough = if search_only {
                self.faction_mark_total(seat, need.mark)? >= self.required_play_marks(need, 0.0)?
            } else {
                self.entry_mark_requirement_met(&target.controller_seat, need, None)?
            };
            if !enough {
                return Ok(false);
            }
        }
        if let Some(mark) = character.and_then(|c| c.forbid_replace_faction_mark)
            && self.faction_mark_total(seat, mark)? > 0.0
        {
            return Ok(false);
        }
        if character.is_some_and(|c| yes(c.zathras_replacement))
            && self.is_zathras(self.def(target)?.as_ref())
        {
            if !self.in_play(target)
                || !self.is_current_zathras_character(target)?
                || target.controller_seat != replacement.owner_seat
            {
                return Ok(false);
            }
            // replacementIdentityAllows temporarily moves the outgoing entry before counting
            // identities. Keep that movement and its side effects local to the eligibility read.
            let incoming = self.def(replacement)?.into_owned();
            let mut probe = self.clone();
            probe.move_zone(&target.id, ZoneName::Removed)?;
            let allowed = probe.identity_allows(&incoming, None);
            probe.move_zone(&target.id, target.zone)?;
            return allowed;
        }
        let disillusioned = character.filter(|character| yes(character.disillusioned_replacement));
        if let Some(disillusioned) = disillusioned
            && self.loyal_to(target, Some("Human"))?
        {
            let definition = self.def(target)?;
            if disillusioned
                .personality_names
                .as_ref()
                .is_some_and(|names| names.contains(&definition.name))
            {
                let doom = self.mark_total(target, MarkName::Doom)?;
                let mut lost = 0.0;
                for card in self.state.instances.values() {
                    if card.attached_to.as_deref() == Some(target.id.as_str())
                        && self.in_play(card)
                        && self.def(card)?.name == "Lost"
                    {
                        lost += 1.0;
                    }
                }
                let diplomacy = self.reader().current_ability(
                    target,
                    &definition,
                    AbilityName::Diplomacy,
                )?;
                if doom + lost > diplomacy {
                    return Ok(true);
                }
            }
        }
        let target_name = self.def(target)?.name.to_lowercase();
        let name = self.def(replacement)?.name.to_lowercase();
        Ok(character
            .and_then(|c| c.can_replace_named.as_ref())
            .is_some_and(|names| names.iter().any(|n| n.to_lowercase() == target_name))
            || self.successor_terms(target, replacement)?.is_some()
            || target_character
                .and_then(|c| c.replaceable_by_names.as_ref())
                .is_some_and(|names| names.iter().any(|n| n.to_lowercase() == name)))
    }

    // ts: Engine.recoveryReplacement: quote a search successor without committing replacement.
    pub(super) fn recovery_replacement(&self, host: &CardInstance, incoming: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(incoming)?;
        if definition.primary_type != CardType::Character {
            return Ok(false);
        }
        let host_definition = self.def(host)?;
        let outgoing = self.behavior(host)?;
        let incoming_behavior = self.behavior(incoming)?;
        let outgoing = outgoing.as_ref().and_then(|behavior| behavior.character.as_ref());
        let entering = incoming_behavior.as_ref().and_then(|behavior| behavior.character.as_ref());
        let named = entering.is_some_and(|character| {
            yes(character.zathras_replacement) && self.is_zathras(&host_definition)
                || yes(character.disillusioned_replacement)
                    && character.personality_names.iter().flatten().any(|name| name == &host_definition.name)
                || character.can_replace_named.iter().flatten()
                    .any(|name| name.to_lowercase() == host_definition.name.to_lowercase())
        }) || outgoing.is_some_and(|character| {
            character.named_successor.as_ref().is_some_and(|successor| successor.name == definition.name)
                || character.replaceable_by_names.iter().flatten()
                    .any(|name| name.to_lowercase() == definition.name.to_lowercase())
        });
        if named && self.can_named_replace_with_search(host, incoming, true)? {
            return Ok(true);
        }
        if host.free_replace_with_name.as_deref().is_some_and(|name| name.to_lowercase() == definition.name.to_lowercase()) {
            return self.can_free_replace(host, incoming);
        }
        Ok(false)
    }

    /// ts: Engine.withChrysalis around canNamedReplace and replacementIdentityAllows
    fn chrysalis_allows(&self, target: &CardInstance, replacement: &CardInstance) -> EngineResult<bool> {
        let before = self.context.chrysalis_replacement.replace(true);
        let allowed = self
            .can_named_replace(target, replacement)
            // ts: Engine.replacementIdentityAllows, without moving the target
            .and_then(|named| {
                let incoming = self.def(replacement)?;
                Ok(named && self.identity_allows_without(&incoming, None, Some(&target.id))?)
            });
        self.context.chrysalis_replacement.set(before);
        allowed
    }

    // ts: Engine.chrysalisPairs, as (old, replacement) ids
    pub(crate) fn chrysalis_pairs(&self, actor: &str) -> EngineResult<Vec<(String, String)>> {
        let mut triluminary = false;
        for card in self.state.instances.values() {
            triluminary = triluminary
                || (self.in_play(card) && !card.face_down && self.def(card)?.name == "Triluminary");
        }
        let mut pairs = Vec::new();
        if !triluminary {
            return Ok(pairs);
        }
        for old in controlled(&self.state.instances, actor) {
            if self.def(old)?.name != "Delenn"
                || !self.search_cost_character_ready(actor, old)?
                || !self.can_rotate_card_for_cost(old)?
                || self.host_rotate_influence_cost(old)?
                    > self.payment_spendable(faction(&self.state, actor)?)?
            {
                continue;
            }
            for card in self.hand(actor)? {
                if self
                    .behavior(card)?
                    .is_some_and(|b| b.character.as_ref().is_some_and(|c| yes(c.chrysalis_required)))
                    && self.chrysalis_allows(old, card)?
                {
                    pairs.push((old.id.clone(), card.id.clone()));
                }
            }
        }
        Ok(pairs)
    }

    fn chrysalis_choice(
        &self,
        source: &str,
        old: &str,
        replacement: &str,
    ) -> EngineResult<crate::model::CardInstanceChrysalisChoice> {
        literal(serde_json::json!({
            "oldId":old,"oldGeneration":self.instance(old)?.entry_generation,
            "replacementId":replacement,"replacementGeneration":self.instance(replacement)?.entry_generation,
            "sourceGeneration":self.instance(source)?.entry_generation,
        }))
    }

    // ts: Engine.prepareChrysalis; true when it prompted
    pub(crate) fn prepare_chrysalis(&mut self, actor: &str, source: &str) -> EngineResult<bool> {
        let pairs = self.chrysalis_pairs(actor)?;
        let card = self.instance(source)?;
        if let Some(chosen) = card.chrysalis_choice.as_deref() {
            let current = chosen.source_generation == card.entry_generation
                && pairs.iter().any(|(old, replacement)| {
                    *old == chosen.old_id
                        && *replacement == chosen.replacement_id
                        && self.state.instances.get(old).is_some_and(|c| c.entry_generation == chosen.old_generation)
                        && self.state.instances.get(replacement)
                            .is_some_and(|c| c.entry_generation == chosen.replacement_generation)
                });
            return if current {
                Ok(false)
            } else {
                rejected("That Chrysalis pair changed.")
            };
        }
        if pairs.is_empty() {
            return rejected("Chrysalis needs a ready Delenn, Delenn Transformed in your hand, and the Triluminary in play.");
        }
        let generation = card.entry_generation;
        let mut options = Vec::new();
        let mut choices = Vec::new();
        for (index, (old, replacement)) in pairs.iter().enumerate() {
            options.push(serde_json::json!({"id":format!("pair:{index}"),"label":format!(
                "{} → {}", self.def(self.instance(old)?)?.name, self.def(self.instance(replacement)?)?.name)}));
            choices.push(self.chrysalis_choice(source, old, replacement)?);
        }
        let choice = self.choice(serde_json::json!({
            "questionSourceId":source,"chooserSeat":actor,"kind":"list","optional":false,"visibility":"chooser",
            "prompt":"Choose Delenn and the copy of Delenn Transformed to enter.",
            "publicPrompt":format!("{} is choosing a transformation.", self.name(actor)),
            "options":options,"min":1,"max":1,
        }), literal(serde_json::json!({
            "flow":"chrysalis-choice","sourceId":source,"sourceGeneration":generation,
            "turn":self.state.turn,"pairs":choices,
        }))?)?;
        self.prompt(choice);
        Ok(true)
    }

    // ts: Engine.finishChrysalisChoice
    pub(crate) fn finish_chrysalis_choice(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That transformation opportunity changed.".to_owned());
        let resume = |key: &str| pending.resume.get(key);
        let pair = option
            .strip_prefix("pair:")
            .and_then(|index| index.parse::<usize>().ok())
            .and_then(|index| resume("pairs")?.get(index))
            .cloned()
            .ok_or_else(changed)?;
        let source = resume("sourceId").and_then(Value::as_str).ok_or_else(changed)?;
        let card = self.instance(source)?;
        if self.zone_seat(card) != actor
            || card.zone != ZoneName::Hand
            || resume("sourceGeneration").and_then(Value::as_i64) != Some(card.entry_generation)
            || resume("turn").and_then(Value::as_i64) != Some(self.state.turn)
        {
            return Err(changed());
        }
        self.instance_mut(source)?.chrysalis_choice = Some(Box::new(literal(pair)?));
        self.finish_play(actor, source, None)
    }

    // ts: Engine.applyApplicableOps, chrysalis
    pub(crate) fn apply_chrysalis(&mut self, actor: &str, source: &str) -> EngineResult<()> {
        let chosen = self
            .instance(source)?
            .chrysalis_choice
            .clone()
            .ok_or(EngineError::Invariant("Chrysalis: a chosen pair"))?;
        let waiver = self.chrysalis_waiver(actor)?;
        let before = self.context.chrysalis_replacement.replace(true);
        let replaced = self.finish_replace(actor, &chosen.old_id, &chosen.replacement_id, &ReplaceOptions::menu(false));
        self.context.chrysalis_replacement.set(before);
        replaced?;
        if !waiver {
            let op = literal(serde_json::json!({"op":"adjustUnrest","amount":2,"who":"actor"}))?;
            self.apply_ops(actor, source, &[op], &[])?;
        }
        let op = literal(serde_json::json!({"op":"neutralizeTarget"}))?;
        self.apply_ops(actor, source, &[op], std::slice::from_ref(&chosen.replacement_id))
    }

    pub(super) fn known_recovery_replacement(&self, actor: &str, host: &CardInstance) -> EngineResult<bool> {
        use crate::model::CoverageState;
        let ruleset = &self.state.manifest.ruleset_id;
        for definition in self.content.definitions().filter(|definition| {
            definition.primary_type == CardType::Character
                && definition.coverage_by_ruleset.get(ruleset) == Some(&CoverageState::Enabled)
        }) {
            let mut candidate = host.clone();
            candidate.definition_id = definition.id.clone();
            candidate.owner_seat = actor.to_owned();
            if self.recovery_replacement(host, &candidate)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn prompt_replacement_discard(
        &mut self,
        actor: &str,
        target_id: &str,
        replacement_id: &str,
        opts: &ReplaceOptions,
        cost: f64,
        candidates: &[(String, i64, String)],
    ) -> EngineResult<()> {
        let options: Vec<Value> = candidates
            .iter()
            .map(|(id, _, label)| serde_json::json!({"id":id,"label":label}))
            .collect();
        let entries: serde_json::Map<String, Value> = candidates
            .iter()
            .map(|(id, generation, _)| (id.clone(), serde_json::json!(generation)))
            .collect();
        let cost = super::helpers::safe_integer(cost, "a replacement discard cost")?;
        let resume = literal(serde_json::json!({
            "flow":"replacement-discard-cost","targetId":target_id,"replacementId":replacement_id,
            "targetGeneration":self.instance(target_id)?.entry_generation,
            "replacementGeneration":self.instance(replacement_id)?.entry_generation,
            "opts":opts_record(opts),"entries":entries,
        }))?;
        let choice = self.choice(serde_json::json!({
            "questionSourceId":replacement_id,"chooserSeat":actor,"kind":"list","optional":false,
            "visibility":"chooser",
            "prompt":format!("Choose {cost} cards to discard as the additional replacement cost."),
            "publicPrompt":format!("{} is paying a replacement cost.", self.name(actor)),
            "options":options,"min":cost,"max":cost,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.replacementMarkPools
    /// The target's own marks, less what each attached provider placed there.
    pub(crate) fn replacement_mark_pools(
        &self,
        target: &CardInstance,
    ) -> EngineResult<(PublicCardMarks, Vec<(String, PublicCardMarks)>)> {
        let mut native = target.marks.clone();
        let mut provided: Vec<(String, PublicCardMarks)> = Vec::new();
        for source in self.state.instances.values() {
            if source.attached_to.as_deref() != Some(target.id.as_str()) || !self.in_play(source) {
                continue;
            }
            let Some(grant) = source.provided_host_marks_state.as_deref() else { continue };
            if !grant.active
                || grant.host_id != target.id
                || grant.host_generation != target.entry_generation
                || grant.source_generation != source.entry_generation
            {
                continue;
            }
            for mark in MARKS {
                let Some(value) = grant.marks.get(mark) else { continue };
                let amount = native.get(mark).unwrap_or(0).min(value);
                if amount == 0 {
                    continue;
                }
                let index = match provided.iter().position(|(id, _)| *id == source.id) {
                    Some(index) => index,
                    None => {
                        provided.push((source.id.clone(), literal(json!({}))?));
                        provided.len() - 1
                    }
                };
                if let Some((_, marks)) = provided.get_mut(index) {
                    set_mark(marks, mark, amount);
                }
                let left = native.get(mark).unwrap_or(0) - amount;
                set_mark(&mut native, mark, left);
            }
        }
        Ok((native, provided))
    }

    // ts: Engine.replacementTransferOptions
    /// (id, label) of each attached card and each single mark the replacement may take.
    pub(crate) fn replacement_transfer_options(&self, target: &CardInstance) -> EngineResult<Vec<(String, String)>> {
        let mut options = Vec::new();
        for card in self.state.instances.values() {
            if card.attached_to.as_deref() == Some(target.id.as_str()) && self.in_play(card) {
                let label = if card.face_down {
                    "Transfer face-down attached card".to_owned()
                } else {
                    format!("Transfer {}", self.def(card)?.name)
                };
                options.push((format!("attachment:{}", card.id), label));
            }
        }
        let add = |options: &mut Vec<(String, String)>, prefix: String, mark: &str, amount: i64| {
            for index in 0..amount.max(0) {
                options.push((format!("{prefix}:{index}"), format!("Transfer {mark} mark ({}/{amount})", index + 1)));
            }
        };
        let (native, _) = self.replacement_mark_pools(target)?;
        let printed = self.def(target)?.printed_marks.clone();
        for mark in MARKS {
            let key = mark_key(mark);
            add(&mut options, format!("mark:{key}"), key, native.get(mark).unwrap_or(0));
            let purged = target.purged_printed_marks.as_ref().and_then(|marks| marks.get(mark)).unwrap_or(0);
            add(&mut options, format!("printed:{key}"), key, (printed.get(mark).unwrap_or(0) - purged).max(0));
        }
        for (index, grant) in target.temporary_mark_grants.iter().flatten().enumerate() {
            if grant.turn >= self.state.turn {
                add(&mut options, format!("temporary:{index}"), mark_key(grant.mark), grant.amount);
            }
        }
        for (index, grant) in target.contextual_mark_grants.iter().flatten().enumerate() {
            let attached_source = grant.source.as_ref().is_some_and(|source| {
                self.state.instances.get(&source.id).is_some_and(|card| card.attached_to.as_deref() == Some(target.id.as_str()))
            });
            if self.reader().contextual_mark_active(target, grant)? && !attached_source {
                add(&mut options, format!("context:{index}"), mark_key(grant.mark), (grant.amount - grant.purged).max(0));
            }
        }
        Ok(options)
    }

    // ts: Engine.replacementTransferSignature
    /// What the transfer prompt offered: a later answer must find the target unchanged.
    fn replacement_transfer_signature(&self, target: &CardInstance) -> EngineResult<String> {
        let mut context = Vec::new();
        for grant in target.contextual_mark_grants.iter().flatten() {
            let mut value = serde_json::to_value(grant)
                .map_err(|error| EngineError::Unrepresentable(format!("a contextual mark grant: {error}")))?;
            if let Some(fields) = value.as_object_mut() {
                // `remove` would move the last key into the gap and change the signature.
                fields.shift_remove("gainPending");
                fields.shift_remove("gainWasActive");
            }
            context.push(value);
        }
        let attachments: Vec<Value> = self.state.instances.values()
            .filter(|card| card.attached_to.as_deref() == Some(target.id.as_str()) && self.in_play(card))
            .map(|card| json!([card.id, card.entry_generation]))
            .collect();
        let signature = json!({
            "generation": target.entry_generation, "marks": target.marks,
            "printed": self.def(target)?.printed_marks, "purged": target.purged_printed_marks,
            "temporary": target.temporary_mark_grants,
            "context": target.contextual_mark_grants.as_ref().map(|_| context),
            "attachments": attachments,
        });
        Ok(signature.to_string())
    }

    fn prompt_replacement_transfers(
        &mut self,
        actor: &str,
        target_id: &str,
        replacement_id: &str,
        opts: &ReplaceOptions,
    ) -> EngineResult<()> {
        let target = self.instance(target_id)?;
        let options: Vec<Value> = self.replacement_transfer_options(target)?.into_iter()
            .map(|(id, label)| json!({"id": id, "label": label}))
            .collect();
        let resume = literal(json!({
            "flow": "replacement-transfer", "targetId": target_id, "replacementId": replacement_id,
            "targetGeneration": target.entry_generation,
            "replacementGeneration": self.instance(replacement_id)?.entry_generation,
            "signature": self.replacement_transfer_signature(target)?,
            "opts": opts_record(opts),
        }))?;
        let count = options.len();
        let choice = self.choice(json!({
            "questionSourceId": replacement_id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": "chooser", "prompt": "Choose any attached cards and marks to transfer (or none).",
            "publicPrompt": format!("{} is choosing replacement transfers.", self.name(actor)),
            "options": options, "min": 0, "max": count,
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.finishReplaceWithBudgetQuote, the attached aftermaths of `chooseReplacementAftermaths`
    fn prompt_replacement_aftermaths(
        &mut self,
        actor: &str,
        target_id: &str,
        replacement_id: &str,
        opts: &ReplaceOptions,
        candidates: &[(String, i64, String)],
    ) -> EngineResult<()> {
        let options: Vec<Value> = candidates.iter().map(|(id, _, label)| json!({"id": id, "label": label})).collect();
        let entries: serde_json::Map<String, Value> =
            candidates.iter().map(|(id, generation, _)| (id.clone(), json!(generation))).collect();
        let resume = literal(json!({
            "flow": "replacement-aftermaths", "targetId": target_id, "replacementId": replacement_id,
            "targetGeneration": self.instance(target_id)?.entry_generation,
            "replacementGeneration": self.instance(replacement_id)?.entry_generation,
            "opts": opts_record(opts), "entries": entries,
        }))?;
        let choice = self.choice(json!({
            "questionSourceId": replacement_id, "chooserSeat": actor, "kind": "list", "optional": false,
            "visibility": "public", "prompt": "Choose any attached aftermaths to transfer.",
            "publicPrompt": format!("{} is choosing aftermaths to transfer.", self.name(actor)),
            "options": options, "min": 0, "max": candidates.len(),
        }), resume)?;
        self.prompt(choice);
        Ok(())
    }

    // ts: Engine.resolveOptionNative, the replacement-aftermaths flow
    pub(crate) fn finish_replacement_aftermaths(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        ids: &[String],
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("A replacement entry changed.".to_owned());
        let resume = |key: &str| pending.resume.get(key);
        let target = resume("targetId").and_then(Value::as_str).ok_or_else(changed)?;
        let replacement = resume("replacementId").and_then(Value::as_str).ok_or_else(changed)?;
        for (id, key) in [(target, "targetGeneration"), (replacement, "replacementGeneration")] {
            if self.state.instances.get(id).map(|card| card.entry_generation)
                != resume(key).and_then(Value::as_i64)
            {
                return Err(changed());
            }
        }
        let aftermaths = ids
            .iter()
            .map(|id| {
                resume("entries")
                    .and_then(|entries| entries.get(id))
                    .and_then(Value::as_i64)
                    .filter(|generation| *generation != 0)
                    .map(|generation| IdGeneration { id: id.clone(), generation })
                    .ok_or_else(|| EngineError::Rejected("Choose offered aftermaths.".to_owned()))
            })
            .collect::<EngineResult<Vec<_>>>()?;
        let mut opts = opts_from_record(resume("opts"))?;
        opts.aftermaths = Some(aftermaths);
        self.finish_replace(actor, target, replacement, &opts)
    }

    // ts: Engine.resolveOptionNative, the replacement-transfer flow
    pub(crate) fn finish_replacement_transfer(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        ids: &[String],
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("A replacement transfer entry changed.".to_owned());
        let resume = |key: &str| pending.resume.get(key);
        let target = resume("targetId").and_then(Value::as_str).ok_or_else(changed)?;
        let replacement = resume("replacementId").and_then(Value::as_str).ok_or_else(changed)?;
        for (id, key) in [(target, "targetGeneration"), (replacement, "replacementGeneration")] {
            if self.state.instances.get(id).map(|card| card.entry_generation)
                != resume(key).and_then(Value::as_i64)
            {
                return Err(changed());
            }
        }
        if resume("signature").and_then(Value::as_str)
            != Some(self.replacement_transfer_signature(self.instance(target)?)?.as_str())
        {
            return Err(changed());
        }
        let mut opts = opts_from_record(resume("opts"))?;
        opts.selection = Some(ids.to_vec());
        self.finish_replace(actor, target, replacement, &opts)
    }

    // ts: Engine.finishReplacementDiscard
    pub(crate) fn finish_replacement_discard(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        ids: &[String],
    ) -> EngineResult<()> {
        let changed = || EngineError::Rejected("That replacement entry changed.".to_owned());
        let resume = |key: &str| pending.resume.get(key);
        let target = resume("targetId").and_then(Value::as_str).ok_or_else(changed)?;
        let replacement = resume("replacementId").and_then(Value::as_str).ok_or_else(changed)?;
        for (id, key) in [(target, "targetGeneration"), (replacement, "replacementGeneration")] {
            if self.state.instances.get(id).map(|card| card.entry_generation)
                != resume(key).and_then(Value::as_i64)
            {
                return Err(changed());
            }
        }
        let discards = ids
            .iter()
            .map(|id| {
                resume("entries")
                    .and_then(|entries| entries.get(id))
                    .and_then(Value::as_i64)
                    .map(|generation| (id.clone(), generation))
                    .ok_or_else(|| EngineError::Rejected("Choose offered discard costs.".to_owned()))
            })
            .collect::<EngineResult<Vec<_>>>()?;
        let opts = opts_from_record(resume("opts"))?;
        self.context.replacement_cost_discards = Some(discards);
        let result = self.finish_replace(actor, target, replacement, &opts);
        self.context.replacement_cost_discards = None;
        result
    }

    // ts: Engine.mindwipeCandidate
    fn mindwipe_candidate(&self, target: &CardInstance, card: &CardInstance) -> EngineResult<bool> {
        let definition = self.def(card)?;
        let (Some(cost), Some(limit)) = (definition.printed_cost, self.def(target)?.printed_cost) else {
            return Ok(false);
        };
        if definition.primary_type != CardType::Character
            || yes(definition.undefined_influence_cost)
            || cost > limit
            || (target.zone == ZoneName::InnerCircle && self.promotion_restriction(card)?)
        {
            return Ok(false);
        }
        let mut in_hand = card.clone();
        in_hand.zone = ZoneName::Hand;
        self.can_sponsor(faction(&self.state, &target.owner_seat)?, &in_hand, false, true)
    }

    // ts: Engine.applyContinuityCard, mindwipe
    /// The winner pays the target's printed cost; the first character in its owner's deck that
    /// fits replaces it.
    pub(super) fn continuity_mindwipe(&mut self, actor: &str) -> EngineResult<()> {
        let Some(conflict) = self.current_resolving()? else { return Ok(()) };
        let conflict_id = conflict.id.clone();
        let Some(target) = self.live_conflict_card_target(conflict) else { return Ok(()) };
        if faction(&self.state, &target.controller_seat)?.ambassador_instance_id.as_deref() == Some(target.id.as_str()) {
            return Ok(());
        }
        let (target_id, owner) = (target.id.clone(), target.owner_seat.clone());
        let definition = self.def(target)?;
        let Some(cost) = definition.printed_cost.filter(|_| !yes(definition.undefined_influence_cost)) else {
            return Ok(());
        };
        let cost = cost as f64;
        if self.payment_spendable(faction(&self.state, actor)?)? < cost {
            return Ok(());
        }
        if let Some(error) = self.pay_influence(actor, cost)? {
            return rejected(error);
        }
        let mut next = None;
        for id in self.deck(&owner) {
            if self.mindwipe_candidate(self.instance(&target_id)?, self.instance(&id)?)? {
                next = Some(id);
                break;
            }
        }
        let Some(next) = next else {
            return self.shuffle_owned_deck(&owner, "mindwipe-empty");
        };
        self.conference_irreversible("Mindwipe replaces a character with a previously private deck entry.");
        self.move_zone(&next, ZoneName::Hand)?;
        let frame = crate::model::FreeCharacterEntries {
            combat_search_valen: None,
            after_conflict_id: Some(conflict_id),
            card_id: next.clone(),
            pending: None,
            active_seat: self.state.active_seat.clone(),
            response_queue: self.state.response_queue.clone(),
            response_index: self.state.response_index,
            revealed_this_trigger: self.state.revealed_this_trigger.clone(),
            trigger_serial: self.state.trigger_serial,
            acolyte_uses: self.state.acolyte_uses.clone(),
        };
        self.state.free_character_entries.get_or_insert_default().push(frame);
        self.state.pending = None;
        self.state.acolyte_uses = None;
        self.state.resume_stack.push(crate::model::PremonitionReplaysResumeStack {
            r#type: PremonitionReplaysResumeStackType::AfterFreeEntry,
            actor: owner.clone(),
            substantive: false,
        });
        let opts = ReplaceOptions { free: true, permission: Some(ReplacePermission::Mindwipe), ..ReplaceOptions::default() };
        self.finish_replace(&owner, &target_id, &next, &opts)?;
        self.shuffle_owned_deck(&owner, "mindwipe")
    }

    // ts: Engine.finishReplace, for a replacement from the action menu
    pub(crate) fn finish_replace(
        &mut self,
        actor: &str,
        target_id: &str,
        replacement_id: &str,
        opts: &ReplaceOptions,
    ) -> EngineResult<()> {
        self.with_reaction_budget(actor, Some(replacement_id), |engine| {
            engine.finish_replace_with_budget_quote(actor, target_id, replacement_id, opts)
        })
    }

    // ts: Engine.finishReplaceWithBudgetQuote
    fn finish_replace_with_budget_quote(
        &mut self,
        actor: &str,
        target_id: &str,
        replacement_id: &str,
        opts: &ReplaceOptions,
    ) -> EngineResult<()> {
        let free = opts.free;
        let expendable = opts.permission == Some(ReplacePermission::Expendable);
        let Some(target) = self
            .state
            .instances
            .get(target_id)
        else {
            return rejected("Choose a character to replace.");
        };
        let mindwipe = opts.permission == Some(ReplacePermission::Mindwipe);
        if target.controller_seat != actor && !mindwipe {
            let Some(replacement) = self.state.instances.get(replacement_id) else {
                return rejected("Choose a character to replace.");
            };
            if free
                || !self.replaces_foreign_named(replacement)?
                || !self.can_named_replace(target, replacement)?
            {
                return rejected("Choose a character to replace.");
            }
        }
        let Some(replacement) = self
            .state
            .instances
            .get(replacement_id)
            .filter(|card| card.zone == ZoneName::Hand && self.zone_seat(card) == actor)
        else {
            return rejected("Choose a replacement from your hand.");
        };
        if expendable {
            let seat = faction(&self.state, actor)?;
            let grant = opts
                .expendable_source
                .as_ref()
                .and_then(|source| self.state.instances.get(&source.id).map(|card| (card, source)));
            let allowed = grant.is_some_and(|(grant, source)| {
                grant.entry_generation == source.generation
                    && grant.owner_seat == actor
                    && target.id.as_str() == seat.ambassador_instance_id.as_deref().unwrap_or_default()
            }) && match grant {
                Some((grant, _)) => self.behavior(grant)?.is_some_and(|b| {
                    b.event.as_ref().and_then(|e| e.remaining_tactics)
                        == Some(crate::model::IsaOrWorldOrExpendable::Expendable)
                }),
                None => false,
            } && self.behavior(replacement)?.is_some_and(|b| {
                    b.character.as_ref().is_some_and(|c| yes(c.drakh_ambassador))
                });
            if !allowed {
                return rejected("That Drakh replacement permission changed.");
            }
        }
        let defector = opts.permission == Some(ReplacePermission::Defector);
        if defector && !self.entry_promotion_defector_allowed(actor, target, replacement)? {
            return rejected("That Disaffected replacement changed.");
        }
        if free && !expendable && !mindwipe && !defector {
            if !self.can_free_replace(target, replacement)? {
                return rejected("That free replace is not available.");
            }
        } else if !free && !self.can_named_replace(target, replacement)? {
            return rejected("That replace is not legal.");
        }
        if !self.in_play(target)
            || self.def(target)?.primary_type != CardType::Character
            || self.def(replacement)?.primary_type != CardType::Character
        {
            return rejected("That replacement cannot enter play.");
        }
        let controller = target.controller_seat.clone();
        let incoming = self.def(replacement)?.into_owned();
        // ts: Engine.replacementIdentityAllows: the target leaves for the test and returns.
        let zone = target.zone;
        self.move_zone(target_id, ZoneName::Removed)?;
        let allowed = self.identity_allows(&incoming, None);
        self.move_zone(target_id, zone)?;
        if !allowed? {
            return rejected("That replacement cannot enter play.");
        }
        self.finish_legal_replace(actor, target_id, replacement_id, &controller, opts)
    }

    fn finish_legal_replace(
        &mut self,
        actor: &str,
        target_id: &str,
        replacement_id: &str,
        controller: &str,
        opts: &ReplaceOptions,
    ) -> EngineResult<()> {
        let free = opts.free;
        let expendable = opts.permission == Some(ReplacePermission::Expendable);
        let mindwipe = opts.permission == Some(ReplacePermission::Mindwipe);
        let choose = !mindwipe && self.behavior(self.instance(replacement_id)?)?
            .is_some_and(|b| b.character.as_ref().is_some_and(|c| yes(c.choose_replacement_transfers)));
        if choose && opts.selection.is_none() {
            return self.prompt_replacement_transfers(actor, target_id, replacement_id, opts);
        }
        if let Some(selection) = &opts.selection {
            let offered = self.replacement_transfer_options(self.instance(target_id)?)?;
            if selection.iter().any(|id| !offered.iter().any(|(option, _)| option == id)) {
                return rejected("A selected replacement transfer changed.");
            }
        }
        let target = self.instance(target_id)?;
        let replacement = self.instance(replacement_id)?;
        let behavior = self.behavior(replacement)?;
        let b = behavior.as_deref();
        let character = b.and_then(|b| b.character.as_ref());
        if !mindwipe && character.is_some_and(|c| yes(c.choose_replacement_aftermaths)) {
            let mut candidates = Vec::new();
            for card in self.state.instances.values() {
                if card.attached_to.as_deref() == Some(target_id)
                    && self.in_play(card)
                    && self.def(card)?.primary_type == CardType::Aftermath
                {
                    candidates.push((card.id.clone(), card.entry_generation, self.def(card)?.name.clone()));
                }
            }
            match &opts.aftermaths {
                None if !candidates.is_empty() => {
                    return self.prompt_replacement_aftermaths(actor, target_id, replacement_id, opts, &candidates);
                }
                Some(chosen) if chosen.iter().any(|entry| {
                    !candidates.iter().any(|(id, generation, _)| *id == entry.id && *generation == entry.generation)
                }) => return rejected("A selected aftermath changed."),
                _ => {}
            }
        }
        let discard_cost = self.replacement_discard_requirement(target, actor)?;
        let discards = self.context.replacement_cost_discards.take();
        if discard_cost != 0.0 {
            let mut candidates = Vec::new();
            for card in self.hand(actor)? {
                if card.id != replacement_id {
                    candidates.push((card.id.clone(), card.entry_generation, self.def(card)?.name.clone()));
                }
            }
            let Some(chosen) = &discards else {
                return self.prompt_replacement_discard(
                    actor, target_id, replacement_id, opts, discard_cost, &candidates,
                );
            };
            let distinct: std::collections::BTreeSet<&str> =
                chosen.iter().map(|(id, _)| id.as_str()).collect();
            if chosen.len() as f64 != discard_cost
                || distinct.len() != chosen.len()
                || chosen.iter().any(|(id, generation)| {
                    !candidates.iter().any(|(card, entry, _)| card == id && entry == generation)
                })
            {
                return rejected("That additional replacement cost changed.");
            }
        }
        let target = self.instance(target_id)?;
        let replacement = self.instance(replacement_id)?;
        let behavior = self.behavior(replacement)?;
        let b = behavior.as_deref();
        let character = b.and_then(|b| b.character.as_ref());
        let outgoing_zathras = self.is_zathras(self.def(target)?.as_ref());
        let family_discard = self.is_current_zathras_character(target)? && self.family_zathras_active(actor)?;
        let zathras_return = if outgoing_zathras && character.is_some_and(|c| yes(c.zathras_replacement)) {
            Some(ZathrasReplacementReturns {
                actor: actor.to_owned(),
                target_id: target.id.clone(),
                generation: target.entry_generation,
                owner: target.owner_seat.clone(),
                family_discard: Some(family_discard),
            })
        } else {
            None
        };
        let excluded: Vec<MarkName> = character
            .and_then(|c| c.excluded_replacement_marks.clone())
            .unwrap_or_default();
        let bonus_marks = character.is_some_and(|c| yes(c.bonus_transferred_mark_types));
        let successor = self.successor_terms(target, replacement)?;
        let cost = if free {
            self.agenda_round_fee(actor)?
        } else {
            self.replacement_influence_cost(target, replacement)?
        };
        let incoming = self.def(replacement)?.into_owned();
        if let Some(error) = self.reaction_card_payment(actor, replacement_id, cost)? {
            return rejected(error);
        }
        self.copy_entry_shadow_pay(actor, replacement_id)?;
        if let Some(chosen) = discards.filter(|_| discard_cost != 0.0) {
            self.with_discard_batch(|engine| {
                for (id, _) in &chosen {
                    engine.remove_instance(id, ZoneName::Discard)?;
                }
                Ok(())
            })?;
        }
        let target = self.instance(target_id)?;
        let prior_zone = target.zone;
        let outgoing = self.def(target)?.into_owned();
        let was_ambassador = faction(&self.state, controller)?
            .ambassador_instance_id
            .as_deref()
            == Some(target_id);
        let transfer_attachments =
            !mindwipe && character.is_some_and(|c| yes(c.transfer_replacement_attachments));
        let transfer_all = !mindwipe
            && (character.is_some_and(|c| yes(c.transfer_all_replacement_attachments))
                || successor
                    .as_ref()
                    .is_some_and(|terms| terms.transfer_all_attachments));
        let transfer_marks = !mindwipe
            && (opts.transfer_marks
                || character.is_some_and(|c| yes(c.transfer_replacement_marks))
                || successor.as_ref().is_some_and(|terms| terms.transfer_marks));
        let native_marks = transfer_marks
            || character.is_some_and(|c| yes(c.transfer_native_replacement_marks));
        let moving = transfer_attachments || transfer_all;
        let kinds = character
            .and_then(|c| c.replacement_attachment_types.clone())
            .unwrap_or_else(|| vec![CardType::Enhancement, CardType::Aftermath]);
        let mut attachments = Vec::new();
        for card in self.state.instances.values() {
            if card.attached_to.as_deref() != Some(target_id) || !self.in_play(card) {
                continue;
            }
            let primary = match card.converted_card_type {
                Some(converted) => js_name(&converted),
                None => js_name(&self.def(card)?.primary_type),
            };
            if transfer_all
                || kinds
                    .iter()
                    .any(|kind| js_name(kind) == primary)
            {
                attachments.push(card.id.clone());
            }
        }
        // Only the chosen aftermaths transfer.
        if character.is_some_and(|c| yes(c.choose_replacement_aftermaths)) {
            let mut kept = Vec::new();
            for id in attachments {
                if self.def(self.instance(&id)?)?.primary_type != CardType::Aftermath
                    || opts.aftermaths.iter().flatten().any(|entry| entry.id == id)
                {
                    kept.push(id);
                }
            }
            attachments = kept;
        }
        let mut continuous = Vec::new();
        if moving {
            for modifier in &target.continuous {
                let from_attachment = attachments.iter().any(|id| {
                    id == &modifier.source_id
                        && self.state.instances.get(id).is_some_and(|source| {
                            modifier
                                .source_generation
                                .is_none_or(|at| at == source.entry_generation)
                        })
                });
                if from_attachment {
                    continuous.push(modifier.clone());
                }
            }
        }
        let selected = opts.selection.as_ref();
        if let Some(selection) = selected {
            attachments.retain(|id| selection.contains(&format!("attachment:{id}")));
        }
        let selected_count = |prefix: &str, maximum: i64| -> i64 {
            match selected {
                Some(selection) => (0..maximum.max(0))
                    .filter(|index| selection.contains(&format!("{prefix}:{index}")))
                    .fold(0, |count, _| count + 1),
                None => maximum,
            }
        };
        let (native_pool, provided_pool) = self.replacement_mark_pools(target)?;
        let mut contextual = Vec::new();
        for (index, grant) in target.contextual_mark_grants.iter().flatten().enumerate() {
            let carried = grant.source.as_ref().is_some_and(|source| {
                attachments.contains(&source.id)
                    && self.state.instances.get(&source.id)
                        .is_some_and(|card| card.entry_generation == source.generation)
            });
            let mut grant = grant.clone();
            if selected.is_some() && !carried {
                let left = (grant.amount - grant.purged).max(0);
                grant.amount = selected_count(&format!("context:{index}"), left) + grant.purged;
            }
            if grant.amount > 0
                && !excluded.contains(&grant.mark)
                && ((moving && carried)
                    || (transfer_marks && self.reader().contextual_mark_active(target, &grant)?))
            {
                contextual.push(grant);
            }
        }
        let mut marks: Vec<(MarkName, i64)> = Vec::new();
        if transfer_marks {
            for mark in MARKS {
                let native = if selected.is_some() {
                    native_pool.get(mark).unwrap_or(0)
                } else {
                    target.marks.get(mark).unwrap_or(0)
                };
                let mut amount = selected_count(&format!("mark:{}", mark_key(mark)), native);
                if selected.is_some() {
                    for (id, provided) in &provided_pool {
                        if attachments.contains(id) {
                            amount += provided.get(mark).unwrap_or(0);
                        }
                    }
                }
                if native_marks {
                    let purged = target
                        .purged_printed_marks
                        .as_ref()
                        .and_then(|purged| purged.get(mark))
                        .unwrap_or(0);
                    let printed = (outgoing.printed_marks.get(mark).unwrap_or(0) - purged).max(0);
                    amount += selected_count(&format!("printed:{}", mark_key(mark)), printed);
                }
                marks.push((mark, amount));
            }
        }
        marks.retain(|(mark, _)| !excluded.contains(mark));
        let temporary = native_marks.then(|| {
            target
                .temporary_mark_grants
                .iter()
                .flatten()
                .enumerate()
                .map(|(index, grant)| {
                    let mut grant = grant.clone();
                    grant.amount = selected_count(&format!("temporary:{index}"), grant.amount);
                    grant
                })
                .filter(|grant| grant.amount > 0 && !excluded.contains(&grant.mark))
                .collect::<Vec<_>>()
        });
        let purged = match (native_marks, target.purged_attached_marks.clone()) {
            (true, Some(purged)) => Some(purged),
            (true, None) => Some(literal(json!({}))?),
            (false, _) => None,
        };
        let mut retained_providers = Vec::new();
        if was_ambassador && transfer_marks {
            for provider in self.state.instances.values() {
                let follows = provider
                    .provided_ambassador_marks
                    .as_ref()
                    .and_then(|grants| grants.get(controller))
                    .is_some_and(|grant| {
                        grant.active
                            && grant.host_id == target.id
                            && grant.host_generation == target.entry_generation
                            && excluded.iter().all(|mark| grant.marks.get(*mark).is_none())
                    });
                if follows && self.grants_ambassador_marks(provider)? {
                    retained_providers.push(provider.id.clone());
                }
            }
        }
        let ban = character.is_some_and(|c| yes(c.on_replace_ban_target));
        self.move_zone(target_id, ZoneName::Removed)?;
        self.instance_mut(target_id)?.free_replace_with_name = None;
        if let Some(personality) = outgoing
            .personality_key
            .as_ref()
            .filter(|key| !key.is_empty())
            && !self.is_zathras(&outgoing)
        {
            self.state.removed_personalities.push(personality.clone());
        }
        if ban
            && !self
                .state
                .banned_identity_keys
                .contains(&outgoing.identity_key)
        {
            self.state
                .banned_identity_keys
                .push(outgoing.identity_key.clone());
        }
        let hosted: Vec<String> = self
            .state
            .instances
            .values()
            .filter(|card| card.attached_to.as_deref() == Some(target_id))
            .map(|card| card.id.clone())
            .collect();
        self.with_discard_batch(|engine| {
            for id in &hosted {
                if moving && attachments.contains(id) {
                    continue;
                }
                for child in engine.attached_descendants(id)? {
                    engine.move_zone(&child, ZoneName::Discard)?;
                }
                engine.move_zone(id, ZoneName::Discard)?;
                engine.instance_mut(id)?.attached_to = None;
            }
            Ok(())
        })?;
        if outgoing.name == "Jeffrey Sinclair" && incoming.name == "John Sheridan" {
            self.state.sheridan_succeeded_sinclair = Some(true);
        }
        let prior_entry = std::mem::replace(&mut self.context.expendable_entry, expendable);
        let entered = self.enter_play_by(
            replacement_id,
            prior_zone,
            controller,
            actor,
            EntryMethod::Replace { explicit: free },
        );
        self.context.expendable_entry = prior_entry;
        entered?;
        // ts: finishReplace `entryPromotionProfile`: which Sheridan the President replaced.
        if character.is_some_and(|c| yes(c.entry_promotion_president)) {
            let card = self.instance_mut(replacement_id)?;
            card.entry_promotion_president = Some(Box::new(CardInstanceEntryPromotionPresident {
                generation: card.entry_generation,
                profile: if outgoing.name == "John Sheridan" {
                    CardInstanceEntryPromotionPresidentProfile::John
                } else {
                    CardInstanceEntryPromotionPresidentProfile::Reborn
                },
            }));
        }
        let card = self.instance(replacement_id)?;
        let record = literal(json!({
            "definitionId": card.definition_id,
            "instanceId": card.id,
            "generation": card.entry_generation,
            "playerSeat": actor,
            "turn": self.state.turn,
        }))?;
        self.state
            .special_card_play_history
            .get_or_insert_default()
            .push(record);
        if was_ambassador {
            self.assign_ambassador_retaining(controller, replacement_id, &retained_providers)?;
        }
        let card = self.instance_mut(replacement_id)?;
        let generation = card.entry_generation;
        card.contextual_mark_grants.get_or_insert_default().extend(contextual.into_iter().map(|mut grant| {
            let id = format!("transferred:{replacement_id}:{generation}:{}", grant.id);
            let prior = std::mem::replace(&mut grant.id, id);
            grant.origin_id.get_or_insert(prior);
            grant.recipient_generation = generation;
            grant
        }));
        if native_marks {
            card.temporary_mark_grants = temporary;
            card.purged_attached_marks = purged;
        }
        if moving {
            for id in &attachments {
                let attached = self.instance(id)?;
                let buyout = attached.ongoing_promotion.is_some()
                    && self.behavior(attached)?.is_some_and(|behavior| {
                        behavior.aftermath.as_ref().is_some_and(|spec| spec.promotion_buyout == Some(true))
                    });
                if buyout {
                    self.instance_mut(id)?.ongoing_promotion = None;
                    self.remove_instance(id, ZoneName::Discard)?;
                    continue;
                }
                // An active host grant follows the attachment unless it holds an excluded mark.
                let follows = transfer_marks && self.instance(id)?.provided_host_marks_state.as_deref()
                    .is_none_or(|grant| !grant.active || [MarkName::Conspiracy, MarkName::Destiny, MarkName::Doom,
                        MarkName::Strife, MarkName::Shadow, MarkName::Vorlon].into_iter()
                        .all(|mark| grant.marks.get(mark).is_none() || !excluded.contains(&mark)));
                self.transfer_attachment(id, replacement_id, generation, follows)?;
            }
        }
        let mut carried = Vec::new();
        for modifier in continuous {
            if self
                .state
                .instances
                .get(&modifier.source_id)
                .is_some_and(|source| source.attached_to.as_deref() == Some(replacement_id))
            {
                carried.push(modifier);
            }
        }
        self.instance_mut(replacement_id)?.continuous.extend(carried);
        for (mark, amount) in marks {
            if amount == 0 {
                continue;
            }
            let card = self.instance(replacement_id)?;
            if !self.mark_gain_allowed_except(card, mark, Some(replacement_id))? {
                continue;
            }
            let card = self.instance_mut(replacement_id)?;
            let slot = match mark {
                MarkName::Conspiracy => &mut card.marks.conspiracy,
                MarkName::Destiny => &mut card.marks.destiny,
                MarkName::Doom => &mut card.marks.doom,
                MarkName::Shadow => &mut card.marks.shadow,
                MarkName::Strife => &mut card.marks.strife,
                MarkName::Vorlon => &mut card.marks.vorlon,
            };
            *slot = Some(slot.unwrap_or(0) + amount);
        }
        for mark in &excluded {
            let raw = self.attached_mark_total_raw(self.instance(replacement_id)?, *mark)?;
            let raw = super::helpers::safe_integer(raw, "an excluded attached mark")?;
            let card = self.instance_mut(replacement_id)?;
            let purged = card.purged_attached_marks.get_or_insert_with(|| Box::new(empty_marks()));
            set_mark(purged, *mark, raw);
        }
        if bonus_marks {
            for mark in MARKS {
                let card = self.instance(replacement_id)?;
                let printed = self.def(card)?.printed_marks.get(mark).unwrap_or(0) as f64;
                if self.mark_total(card, mark)? > printed && self.mark_gain_allowed(card, mark)? {
                    let card = self.instance_mut(replacement_id)?;
                    let next = card.marks.get(mark).unwrap_or(0) + 1;
                    set_mark(&mut card.marks, mark, next);
                }
            }
        }
        self.complete_character_entry(replacement_id, controller, b.map(|b| &**b))?;
        if self.behavior(self.instance(replacement_id)?)?.is_some_and(|behavior| {
            behavior.character.as_ref().is_some_and(|character| {
                yes(character.rotate_neutralize_on_replace)
            })
        }) {
            self.instance_mut(replacement_id)?.replacement_treatment_pending = Some(true);
            self.reconcile_replacement_treatments()?;
        }
        if let Some(entry) = zathras_return {
            self.state.zathras_replacement_returns.get_or_insert_default().push(entry);
        } else if family_discard && self.instance(target_id)?.zone == ZoneName::Removed {
            self.move_zone(target_id, ZoneName::Discard)?;
        }
        if character
            .and_then(|c| c.character_policy.as_ref())
            .and_then(js_name)
            .as_deref()
            == Some("juphar")
        {
            let draw = literal(json!({ "actor": controller, "sourceId": replacement_id }))?;
            self.state.juphar_draws.get_or_insert_default().push(draw);
        }
        let summary = format!(
            "{} replaces {} with {}.",
            self.name(actor),
            outgoing.name,
            incoming.name
        );
        self.log("public", &summary, None)?;
        if expendable {
            self.finish_expendable_entry(actor, replacement_id, opts)?;
        }
        Ok(())
    }

    /// ts: `finishReplace`'s expendable continuation, after all native replacement costs.
    fn finish_expendable_entry(
        &mut self,
        actor: &str,
        replacement_id: &str,
        opts: &ReplaceOptions,
    ) -> EngineResult<()> {
        self.shuffle_owned_deck(actor, "you-are-expendable")?;
        let source = opts
            .expendable_source
            .as_ref()
            .ok_or(EngineError::Invariant("an expendable replacement source"))?
            .id
            .clone();
        let replacement = self.instance(replacement_id)?;
        let search = self
            .behavior(replacement)?
            .and_then(|b| b.character.as_ref()?.on_sponsor_drakh_search);
        let Some(filter) = search else { return Ok(()) };
        if !self.in_play(replacement) || self.host_text_blanked(replacement)? {
            return Ok(());
        }
        let parts = vec![json!(replacement.id), json!(replacement.entry_generation)];
        let options = vec![
            json!({"id": "yes", "label": "Use the Drakh Ambassador's sponsored entry text"}),
            json!({"id": "no", "label": "Do not use its entry text"}),
        ];
        match self
            .continuity_rule_decision(actor, &source, "expendable-entry", parts, options, false)?
            .as_deref()
        {
            Some("yes") => {
                let request = literal(json!({"actor": actor, "sourceId": replacement_id, "filter": filter}))?;
                self.state.character_searches.get_or_insert_default().push(request);
                Ok(())
            }
            Some("no") => Ok(()),
            _ => rejected("Choose whether to use the entry text."),
        }
    }

    fn family_zathras_active(&self, actor: &str) -> EngineResult<bool> {
        for source in controlled(&self.state.instances, actor) {
            if self.in_play(source) && !source.neutralized && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|b| {
                    b.group.as_ref().is_some_and(|group| yes(group.family_zathras))
                })
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn settle_zathras_decline(&mut self, entry: &ZathrasReplacementReturns) -> EngineResult<()> {
        let discard = match entry.family_discard {
            Some(discard) => discard,
            None => self.family_zathras_active(&entry.actor)?,
        };
        if discard && self.state.instances.get(&entry.target_id).is_some_and(|target| {
            target.zone == ZoneName::Removed && target.entry_generation == entry.generation
        }) {
            self.move_zone(&entry.target_id, ZoneName::Discard)?;
        }
        Ok(())
    }

    // ts: Engine.promptZathrasReturn
    pub(crate) fn prompt_zathras_return(&mut self) -> EngineResult<bool> {
        if self.pending_flow() == Some("zathras-replacement-return") {
            return Ok(false);
        }
        while let Some(entry) = self.state.zathras_replacement_returns.as_ref()
            .and_then(|entries| entries.first()).cloned()
        {
            if self.payment_spendable(faction(&self.state, &entry.actor)?)? < 3.0 {
                self.settle_zathras_decline(&entry)?;
                self.state.zathras_replacement_returns.get_or_insert_default().remove(0);
                continue;
            }
            let mut resume = serde_json::Map::new();
            resume.insert("flow".to_owned(), json!("zathras-replacement-return"));
            resume.extend(literal::<serde_json::Map<String, Value>>(json!(entry))?);
            resume.insert("previous".to_owned(), json!(self.state.pending));
            let choice = self.choice(json!({
                "chooserSeat": entry.actor, "kind": "list", "optional": true, "visibility": "public",
                "prompt": "Apply 3 influence to return the replaced Zathras to its owner's hand?",
                "publicPrompt": format!("{} may return the replaced Zathras.", self.name(&entry.actor)),
                "options": [
                    {"id": "pay", "label": "Apply 3 influence and return Zathras"},
                    {"id": "decline", "label": "Leave Zathras removed"}
                ],
                "min": 1, "max": 1
            }), resume)?;
            self.prompt(choice);
            return Ok(true);
        }
        Ok(false)
    }

    // ts: Engine.finishZathrasReturn
    pub(super) fn answer_zathras_return(
        &mut self,
        actor: &str,
        pending: &PendingChoice,
        option: &str,
    ) -> EngineResult<()> {
        let unavailable = || EngineError::Rejected("That replaced Zathras is no longer available.".to_owned());
        let entry = self.state.zathras_replacement_returns.as_ref()
            .and_then(|entries| entries.first()).cloned().ok_or_else(unavailable)?;
        if entry.actor != actor
            || pending.resume.get("targetId").and_then(Value::as_str) != Some(entry.target_id.as_str())
            || pending.resume.get("generation").and_then(Value::as_i64) != Some(entry.generation)
            || pending.resume.get("owner").and_then(Value::as_str) != Some(entry.owner.as_str())
        {
            return Err(unavailable());
        }
        if option == "pay" {
            let target = self.state.instances.get(&entry.target_id).filter(|target| {
                target.zone == ZoneName::Removed && target.entry_generation == entry.generation
                    && target.owner_seat == entry.owner && target.zathras_removed_by_effect != Some(true)
            }).ok_or_else(unavailable)?;
            let definition = self.def(target)?;
            if !self.is_zathras(definition.as_ref()) {
                return Err(unavailable());
            }
            let definition_id = target.definition_id.clone();
            let name = definition.name.clone();
            if let Some(error) = self.pay_influence(actor, 3.0)? {
                return rejected(error);
            }
            let fresh_id = self.make_instance(&entry.owner, &definition_id, ZoneName::Hand)?;
            let mut fresh = self.state.instances.remove(&fresh_id)
                .ok_or(EngineError::Invariant("a fresh returned Zathras"))?;
            fresh.id = entry.target_id.clone();
            fresh.entry_generation = entry.generation + 1;
            fresh.face_down = false;
            fresh.revealed_hand_key = Some(fresh.secret_key.clone());
            self.state.instances.insert(entry.target_id.clone(), fresh)?;
            self.log("public", &format!("{name} returns to {}'s hand.", self.name(&entry.owner)), None)?;
        } else if option == "decline" {
            self.settle_zathras_decline(&entry)?;
        } else {
            return rejected("Choose whether to pay for the returned Zathras.");
        }
        self.state.zathras_replacement_returns.get_or_insert_default().remove(0);
        let previous: Option<PendingChoice> = literal(
            pending.resume.get("previous").cloned().unwrap_or(Value::Null),
        )?;
        if let Some(previous) = previous {
            if previous.flow() == Some("action") {
                self.state.pending = Some(previous);
                return self.prompt_action(false);
            }
            self.prompt(previous);
        }
        Ok(())
    }

    /// One attached card moving to the replacement, with what is bound to its host.
    fn transfer_attachment(
        &mut self,
        id: &str,
        host_id: &str,
        host_generation: i64,
        transfer_marks: bool,
    ) -> EngineResult<()> {
        self.move_zone(id, ZoneName::Support)?;
        let contingency =
            self.def(self.instance(id)?)?.primary_type == CardType::Contingency;
        let card = self.instance_mut(id)?;
        card.attached_to = Some(host_id.to_owned());
        if transfer_marks
            && let Some(grant) = card.provided_host_marks_state.as_mut()
            && grant.active
        {
            grant.host_id = host_id.to_owned();
            grant.host_generation = host_generation;
        }
        if contingency {
            card.contingency_host_generation = Some(host_generation);
        }
        if let Some(selection) = card.host_ability_selection.as_mut() {
            selection.host_generation = host_generation;
        }
        if let Some(snapshot) = card.host_ability_snapshot.as_mut() {
            snapshot.host_generation = host_generation;
        }
        if let Some(control) = card.aftermath_control.as_mut() {
            control.host_generation = host_generation;
        }
        if let Some(development) = card.aftermath_development.as_mut() {
            development.host_generation = JsNumber(host_generation as f64);
        }
        if let Some(promotion) = card.ongoing_promotion.as_mut() {
            host_id.clone_into(&mut promotion.host_id);
            promotion.host_generation = host_generation;
        }
        Ok(())
    }

    fn grants_ambassador_marks(&self, card: &CardInstance) -> EngineResult<bool> {
        Ok(self.behavior(card)?.is_some_and(|b| {
            b.enhancement.as_ref().is_some_and(|e| e.ambassador_granted_marks.is_some())
        }))
    }

    pub(crate) fn assign_ambassador(&mut self, actor: &str, card_id: &str) -> EngineResult<()> {
        self.assign_ambassador_retaining(actor, card_id, &[])
    }

    // ts: Engine.assignAmbassador
    pub(super) fn assign_ambassador_retaining(&mut self, actor: &str, card_id: &str, retained: &[String]) -> EngineResult<()> {
        let card = self.instance(card_id)?;
        if !self.can_become_ambassador(actor, card)? {
            return rejected("That character cannot become your ambassador.");
        }
        let prior = faction(&self.state, actor)?.ambassador_instance_id.clone();
        if self.behavior(card)?.is_some_and(|behavior| {
            behavior.character.as_ref().is_some_and(|character| {
                yes(character.assumes_sinclair_replacement)
            })
        }) {
            self.assume_sinclair_replacement();
        }
        if faction(&self.state, actor)?.race == "Human" {
            let mut succeeded = false;
            for id in [Some(card_id), prior.as_deref()].into_iter().flatten() {
                if let Some(entry) = self.state.instances.get(id) {
                    succeeded |= matches!(
                        self.def(entry)?.name.as_str(),
                        "John Sheridan" | "Captain Sheridan"
                    );
                }
            }
            if succeeded {
                self.state.sheridan_succeeded_sinclair = Some(true);
            }
        }
        let index = self.seat_index(actor)?;
        super::helpers::at_mut(&mut self.state.factions, index, "factions")?
            .ambassador_instance_id = Some(card_id.to_owned());
        // ts: Engine.agendaVictoryAmbassador
        let agendas: Vec<String> = self
            .agenda_victory_sources(crate::model::ContinuityCardPolicy::PeopleFirst, Some(actor))?
            .into_iter()
            .map(|source| source.id.clone())
            .collect();
        for source in agendas {
            let op = literal(json!({"op": "grantTrait", "trait": "Nightwatch"}))?;
            self.apply_ops(actor, &source, &[op], &[card_id.to_owned()])?;
        }
        // Rebind retained provider marks before checking the new ambassador's derived values.
        let generation = self.instance(card_id)?.entry_generation;
        for id in retained {
            let Some(source) = self.state.instances.get(id) else { continue };
            if !self.in_play(source) || !self.grants_ambassador_marks(source)? || self.host_text_blanked(source)? {
                continue;
            }
            let record = source.provided_ambassador_marks.as_ref().and_then(|grants| grants.get(actor)).cloned();
            if let Some(mut grant) = record {
                grant.host_id = card_id.to_owned();
                grant.host_generation = generation;
                grant.active = true;
                self.save_provider_record(id, Some(actor), grant)?;
            }
        }
        let Some(prior) = prior.filter(|prior| prior != card_id) else {
            return Ok(());
        };
        let mut moved = Vec::new();
        for attachment in self.state.instances.values() {
            if attachment.attached_to.as_deref() != Some(prior.as_str())
                || !self.in_play(attachment)
            {
                continue;
            }
            let behavior = self.behavior(attachment)?;
            if behavior.as_ref().is_some_and(|b| {
                b.aftermath
                    .as_ref()
                    .is_some_and(|a| yes(a.ambassador_only_attachment))
                    || b.enhancement
                        .as_ref()
                        .is_some_and(|e| yes(e.require_host_ambassador))
            }) {
                moved.push(attachment.id.clone());
            }
        }
        for id in moved {
            self.instance_mut(&id)?.attached_to = Some(card_id.to_owned());
        }
        if self
            .state
            .instances
            .get(&prior)
            .is_some_and(|card| self.in_play(card))
        {
            self.check_neutralization(&prior)?;
        }
        self.check_neutralization(card_id)
    }

    // ts: Engine.replaceHomeworld
    pub(crate) fn replace_homeworld(&mut self, actor: &str, option: &str) -> EngineResult<()> {
        let mut parts = option.split(':').skip(1);
        let target_id = parts.next().unwrap_or_default().to_owned();
        let replacement_id = parts.next().unwrap_or_default().to_owned();
        let refusal = "Choose a Limited racial Homeworld controlled by its own race and a legal \
                       replacement from your hand.";
        let (Some(target), Some(replacement)) = (
            self.state.instances.get(&target_id),
            self.state.instances.get(&replacement_id),
        ) else {
            return rejected(refusal);
        };
        if !self.homeworld_replacement_legal(actor, target, replacement)? {
            return rejected(refusal);
        }
        let controller = target.controller_seat.clone();
        let identity = self.def(target)?.identity_key.clone();
        let mut attachments: Vec<IdGeneration> = Vec::new();
        for card in self.state.instances.values() {
            if card.attached_to.as_deref() == Some(target_id.as_str()) && self.in_play(card) {
                attachments.push(IdGeneration {
                    id: card.id.clone(),
                    generation: card.entry_generation,
                });
            }
        }
        for attachment in &attachments {
            self.instance_mut(&attachment.id)?.attached_to = None;
        }
        if !self.state.banned_identity_keys.contains(&identity) {
            self.state.banned_identity_keys.push(identity);
        }
        // A replaced location earns no burn counter; `moveZone` refuses a live burn source.
        let replacing = self.context.leaders_world_replacing_location.replace(target_id.clone());
        let removed = self.remove_instance(&target_id, ZoneName::Removed);
        self.context.leaders_world_replacing_location = replacing;
        removed?;
        self.enter_play_by(
            &replacement_id,
            ZoneName::Support,
            &controller,
            actor,
            EntryMethod::Replace { explicit: false },
        )?;
        for attachment in &attachments {
            self.instance_mut(&attachment.id)?.attached_to = Some(replacement_id.clone());
        }
        self.reconcile_attached_mark_purges()?;
        let summary = format!(
            "{} replaces {} with {}.",
            self.name(actor),
            self.def(self.instance(&target_id)?)?.name,
            self.def(self.instance(&replacement_id)?)?.name
        );
        self.log("public", &summary, None)?;
        self.note_chance(actor, true)?;
        self.after_action(actor, true)
    }
}
