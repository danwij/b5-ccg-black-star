//! Character, fleet and location abilities (`stats.ts`): the printed layer, continuous
//! modifiers, and the card-specific bonuses of `uncachedPreDamageAbility`, then damage and the
//! ability multipliers of `currentAbility`.
//!
//! Totals are JavaScript numbers; translations compute in `f64` with the `js` helpers. The
//! TypeScript read-scope caches only memoize, so these read uncached. Where TypeScript reads a
//! detached copy (`{ ...card, neutralized: false }`, or a state whose Zathras or counted-aura
//! groups are suppressed), the port reads a clone the same way: identity checks are pointer
//! comparisons, so a copy is a different object exactly as in TypeScript, and a copied state gets
//! a fresh reader (no recipient, fresh recursion guards) as a new state object does.

use super::{
    Engine,
    blanking::{Identity, Reader, inactive_character_body, unstuck_placeholder},
    content::get_behavior,
    error::{EngineError, EngineResult},
    helpers::{action_active, card_in_play, controlled, faction},
    stat_reads::{
        WhileBonus, active, conflict_can_change_babylon, conflict_targets_controller,
        conflict_targets_seat, controller_at_war, leaders_for_fleet, led_fleet_ids, length,
        live_conflict, pair_targets_include, same_entry, unique_strings, word_in,
    },
    traits::{babylon5_fleet, js_whitespace},
};
use crate::model::{
    ABILITIES, AbilityName, AbilityWhileBonus, ActionGrantKind, AgendaBehaviorAgendaRoundPolicy,
    AgendaBehaviorConditionAgenda, CardDefinition, CardInstance,
    CardInstanceEntryPromotionPresidentProfile, CardInstanceFleetMode, CardType,
    CharacterBehaviorCharacterPolicy, CombatRestriction, CommitmentRole,
    ConflictBehaviorCivicOutcome, ConflictBehaviorCosmicOutcome, ConflictBehaviorLateConflictKind,
    ConflictBehaviorResolutionPackage, ConflictBehaviorSettlement,
    ConflictBehaviorTargetConversion, ConflictPolicyKind, ConflictState, ConflictStateStatus,
    ContinuityCardPolicy, ContinuousMod, ContinuousModUntil, EffectOpObject70Kind,
    EnhancementBehaviorFactionMilitaryAuraRecipients, EnhancementBehaviorFleetPolicy,
    EnhancementBehaviorHostAbilityWhenFactionTargetedFaction, EnhancementOrContingencyOrAftermath,
    FactionState, FleetBehaviorUnitedFleet, MarkName, MatchState, MilitaryWhileBonus,
    OngoingCardPolicy, OperationKind, ParticipationPolicyKind, PhaseName, ResponseCardPolicy,
    TurnRuleKind, ZoneName, js,
};
use serde_json::Value;

/// `{ key, value }` pairs of an ability survey, in survey order.
type Survey = Vec<(AbilityName, f64)>;

/// What TypeScript reads an ability value with: an ability, or the type of an attacked conflict,
/// which may name none. Such a type matches no ability, and each term decides for itself.
#[derive(Debug, Clone, Copy)]
pub(crate) struct StatAbility(Option<AbilityName>);

impl StatAbility {
    /// `conflict.type as AbilityName`
    pub(crate) fn of_type(conflict_type: &str) -> Self {
        Self(super::participation::ability_named(conflict_type))
    }
}

impl From<AbilityName> for StatAbility {
    fn from(ability: AbilityName) -> Self {
        Self(Some(ability))
    }
}

impl PartialEq<AbilityName> for StatAbility {
    fn eq(&self, other: &AbilityName) -> bool {
        self.0 == Some(*other)
    }
}

impl PartialEq<StatAbility> for AbilityName {
    fn eq(&self, other: &StatAbility) -> bool {
        other == self
    }
}

/// `(map[ability] ?? 0)` for an optional abilities record.
fn ability_of(abilities: Option<&crate::model::PublicCardAbilities>, ability: impl Into<StatAbility>) -> f64 {
    abilities
        .zip(ability.into().0)
        .and_then(|(abilities, ability)| abilities.get(ability))
        .unwrap_or(0) as f64
}

/// `card.effectCounters?.[name] ?? 0`.
fn counter(card: &CardInstance, name: &str) -> f64 {
    card.effect_counters
        .as_ref()
        .and_then(|counters| counters.get(name))
        .copied()
        .unwrap_or(0) as f64
}

/// `card.convertedCardType ?? definition.primaryType`, compared with a card type.
fn current_type_is(card: &CardInstance, definition: &CardDefinition, kind: CardType) -> bool {
    match card.converted_card_type {
        Some(converted) => matches!(
            (converted, kind),
            (
                EnhancementOrContingencyOrAftermath::Enhancement,
                CardType::Enhancement
            ) | (
                EnhancementOrContingencyOrAftermath::Aftermath,
                CardType::Aftermath
            ) | (
                EnhancementOrContingencyOrAftermath::Contingency,
                CardType::Contingency
            )
        ),
        None => definition.primary_type == kind,
    }
}

/// `checkingTargets?.has(key)`.
fn checking_has(checking: &[String], key: &str) -> bool {
    checking.iter().any(|entry| entry == key)
}

/// `new Set(checkingTargets).add(key)`.
fn with_guard(checking: &[String], key: String) -> Vec<String> {
    let mut next = checking.to_vec();
    if !next.contains(&key) {
        next.push(key);
    }
    next
}

/// `canonicalName` (zathras-family.ts): trimmed, whitespace runs as one space, curly apostrophes
/// straightened, lower case.
fn canonical_name(name: &str) -> String {
    let trimmed = name.trim_matches(js_whitespace);
    let mut out = String::with_capacity(trimmed.len());
    let mut in_space = false;
    for c in trimmed.chars() {
        if js_whitespace(c) {
            if !in_space {
                out.push(' ');
            }
            in_space = true;
            continue;
        }
        in_space = false;
        out.push(if c == '\u{2018}' || c == '\u{2019}' {
            '\''
        } else {
            c
        });
    }
    out.to_lowercase()
}

// ts: isZathrasCharacter (zathras-family.ts)
fn is_zathras_character(definition: &CardDefinition) -> bool {
    definition.primary_type == CardType::Character
        && [
            "zathras",
            "z'athras",
            "za'thras",
            "zat'hras",
            "zath'ras",
            "zathr'as",
            "zathra's",
            "zathras'",
            "zathras who was",
        ]
        .contains(&canonical_name(&definition.name).as_str())
}

// ts: isZathrasFamilyCard (zathras-family.ts)
fn is_zathras_family_card(definition: &CardDefinition) -> bool {
    is_zathras_character(definition)
        || (definition.primary_type == CardType::Group
            && canonical_name(&definition.name) == "the family zathras")
}

// ts: isCurrentZathrasCharacter (zathras-family.ts)
fn is_current_zathras_character(card: &CardInstance, definition: Option<&CardDefinition>) -> bool {
    definition.is_some_and(|definition| {
        current_type_is(card, definition, CardType::Character) && is_zathras_family_card(definition)
    })
}

/// `/Babylon\s*4/i.test(text)`.
pub(super) fn names_babylon4(text: &str) -> bool {
    let chars: Vec<char> = text.chars().collect();
    let word: Vec<char> = "babylon".chars().collect();
    (0..chars.len()).any(|start| {
        let matches = chars.get(start..start + word.len()).is_some_and(|window| {
            window
                .iter()
                .zip(&word)
                .all(|(c, w)| c.to_ascii_lowercase() == *w)
        });
        if !matches {
            return false;
        }
        let mut index = start + word.len();
        while chars.get(index).is_some_and(|c| js_whitespace(*c)) {
            index += 1;
        }
        chars.get(index) == Some(&'4')
    })
}

/// `has(ops)` in `higherCallingDestiny`: an `addMark` of destiny to the actor's ambassador,
/// searched through nested `ops`.
fn grants_ambassador_destiny(ops: &[Value]) -> bool {
    ops.iter().any(|op| {
        let truthy = |value: Option<&Value>| match value {
            None | Some(Value::Null) => false,
            Some(Value::Bool(flag)) => *flag,
            Some(Value::Number(number)) => number.as_f64().is_some_and(js::truthy_number),
            Some(Value::String(text)) => !text.is_empty(),
            Some(_) => true,
        };
        (op.get("op").and_then(Value::as_str) == Some("addMark")
            && op.get("mark").and_then(Value::as_str) == Some("destiny")
            && truthy(op.get("toActorAmbassador")))
            || op
                .get("ops")
                .and_then(Value::as_array)
                .is_some_and(|nested| grants_ambassador_destiny(nested))
    })
}

/// Which providers `abilityModifierSources` indexes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum SourceKind {
    Ready,
    Inner,
    Shared,
    FleetDefense,
    FleetGrant,
}

impl<'a> Reader<'a> {
    /// The seat whose `ambassadorInstanceId` is the card.
    fn is_controller_ambassador(&self, card: &CardInstance) -> bool {
        self.state.factions.iter().any(|seat| {
            seat.seat_id == card.controller_seat
                && seat.ambassador_instance_id.as_deref() == Some(card.id.as_str())
        })
    }

    /// `factionEnhancementSeats(state, source, { textActive: !cardTextBlanked, identity })`.
    fn stat_faction_seats(
        &self,
        source: &'a CardInstance,
        identity: Identity,
    ) -> EngineResult<Vec<&'a str>> {
        let text_active =
            |entry: &'a CardInstance| -> EngineResult<bool> { Ok(!self.card_text_blanked(entry)?) };
        self.faction_enhancement_seats_with(source, Some(&text_active), identity, None)
    }

    /// A text-active check without the effect recipient (`withEffectRecipient(state, undefined, â€¦)`).
    fn unblanked_effect_applies(
        &self,
        source: &'a CardInstance,
        recipient: &'a CardInstance,
    ) -> EngineResult<bool> {
        let unblanked = self.with_recipient(None);
        let text_active = |entry: &'a CardInstance| -> EngineResult<bool> {
            Ok(!unblanked.card_text_blanked(entry)?)
        };
        self.card_effect_applies(source, recipient, Some(&text_active))
    }

    /// The aftermath "host cannot increase abilities except healing" lock on a host.
    fn host_cannot_increase(&self, card: &'a CardInstance) -> EngineResult<bool> {
        for source in self.effect_attachments(Some(&card.id))? {
            if self.host_effect_applies(source, card)?
                && !source.neutralized
                && active(source)
                && !self.card_text_blanked(source)?
                && self
                    .card_behavior(source)?
                    .and_then(|behavior| {
                        behavior
                            .aftermath
                            .as_ref()?
                            .host_cannot_increase_abilities_except_healing
                    })
                    .unwrap_or(false)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// `[...(state.sourceActions ?? [])].reverse().find(leading this fleet entry â€¦)`.
    fn last_lead_action(
        &self,
        leader: &CardInstance,
        fleet: &CardInstance,
        unstopped: bool,
    ) -> Option<&'a crate::model::CardActionRecord> {
        self.state
            .source_actions
            .iter()
            .flatten()
            .rev()
            .find(|action| {
                action.source_id == leader.id
                    && action.generation == leader.entry_generation
                    && action.leading_fleet_id.as_deref() == Some(fleet.id.as_str())
                    && action.leading_fleet_generation == Some(fleet.entry_generation)
                    && (!unstopped || !action.stopped.unwrap_or(false))
                    && action_active(self.state, Some(&action.id))
            })
    }

    // ts: currentAbility (stats.ts)
    pub(crate) fn current_ability(
        &self,
        card: &'a CardInstance,
        definition: &CardDefinition,
        ability: impl Into<StatAbility>,
    ) -> EngineResult<f64> {
        let ability = ability.into();
        super::repeat_probe::probed!("current_ability", self.probe_point(), (&card.id, super::repeat_probe::address(card), &definition.id, super::repeat_probe::address(definition), format!("{ability:?}")), super::repeat_probe::out_debug, {
        let state = self.state;
        let abandoned = state
            .abandoned_sources
            .as_ref()
            .is_some_and(|sources| !sources.is_empty());
        if (abandoned || unstuck_placeholder(Some(card)) || self.recipient.is_some())
            && !self.is_recipient(card)
        {
            return self.recipient_stat_read(card, |reader| {
                reader.current_ability(card, definition, ability)
            });
        }
        if unstuck_placeholder(Some(card)) {
            return Ok(0.0);
        }
        let definition = self.effective_instance_definition(card, definition)?;
        if card.neutralized || card.zeroed {
            return Ok(0.0);
        }
        if ability == AbilityName::Military
            && definition.primary_type == CardType::Location
            && let Some(revision) = card.agenda_victory_home_capture_revision
            && card
                .location_control_revision
                .is_some_and(|control| revision == control)
            && card.agenda_victory_home.iter().flatten().any(|home| {
                home.generation == card.entry_generation && home.actor == card.controller_seat
            })
        {
            return Ok(0.0);
        }
        if self.host_zero_highest_ability(card, definition, ability)? {
            return Ok(0.0);
        }
        let behavior = self.definition_behavior(definition)?;
        let character = behavior
            .as_ref()
            .and_then(|behavior| behavior.character.as_deref());
        let ignores_damage = card.ignore_normal_damage_until_eot.unwrap_or(false)
            || self.action_grant_amount(card, ActionGrantKind::IgnoreDamage, None)? > 0
            || (character.is_some_and(|character| {
                character.ignores_damage_ability_reduction.unwrap_or(false)
            }) && !self.card_text_blanked(card)?);
        let damage = if ignores_damage {
            0.0
        } else {
            card.normal_damage as f64
        };
        let mut total = js::max(
            0.0,
            self.pre_damage_ability(card, definition, ability, &[])? - damage,
        );
        let doubled = character.and_then(|character| character.double_ability_while.as_ref());
        let fight_legends = |policy: &crate::model::ParticipationPolicies| {
            policy.kind == ParticipationPolicyKind::FightLegends
                && policy.turn == state.turn
                && policy.target_id.as_deref() == Some(card.id.as_str())
                && policy.generation == Some(card.entry_generation)
        };
        let blocks_increase = if doubled.is_some_and(|doubled| doubled.ability == ability)
            || (ability == AbilityName::Leadership
                && state
                    .participation_policies
                    .iter()
                    .flatten()
                    .any(&fight_legends))
        {
            self.host_cannot_increase(card)?
        } else {
            false
        };
        if !blocks_increase
            && let Some(doubled) = doubled.filter(|doubled| doubled.ability == ability)
            && !self.card_text_blanked(card)?
        {
            let attacked = doubled.attacked.unwrap_or(false)
                && state
                    .attack_context
                    .as_ref()
                    .is_some_and(|attack| attack.target_id == card.id);
            let opposing = doubled
                .opposing_conflict_type
                .as_deref()
                .filter(|kind| !kind.is_empty())
                .is_some_and(|kind| {
                    state.conflicts.iter().any(|conflict| {
                        live_conflict(conflict)
                            && conflict.r#type == kind
                            && conflict.commitments.iter().any(|entry| {
                                entry.instance_id == card.id
                                    && entry.role == CommitmentRole::Oppose
                                    && same_entry(entry.entry_generation, card)
                            })
                    })
                });
            if attacked || opposing {
                total *= 2.0;
            }
        }
        if !blocks_increase
            && ability == AbilityName::Leadership
            && let Some(attack) = state.attack_context.as_ref()
        {
            let led = led_fleet_ids(state, card);
            let other_id = if led.contains(&attack.attacker_id.as_str()) {
                Some(attack.target_id.as_str())
            } else if led.contains(&attack.target_id.as_str()) {
                Some(attack.attacker_id.as_str())
            } else {
                None
            };
            let other = other_id
                .filter(|id| !id.is_empty())
                .and_then(|id| state.instances.get(id));
            if let Some(other) = other
                && let Some(other_definition) = self.effective_catalog_definition(other)?
                && other_definition.primary_type == CardType::Fleet
                && self
                    .effective_loyalties(other, other_definition)?
                    .iter()
                    .any(|race| matches!(race.as_deref(), Some("Shadow" | "Vorlon")))
            {
                for policy in state.participation_policies.iter().flatten() {
                    if fight_legends(policy)
                        && action_active(state, policy.card_action_id.as_deref())
                    {
                        total *= 2.0;
                    }
                }
            }
        }
        Ok(total)
        })
    }

    // ts: hostZeroHighestAbility (stats.ts)
    /// Protests: attached aftermath zeroes the host's highest ability value(s).
    fn host_zero_highest_ability(
        &self,
        card: &'a CardInstance,
        definition: &CardDefinition,
        ability: StatAbility,
    ) -> EngineResult<bool> {
        let definition = self.effective_instance_definition(card, definition)?;
        let mut zeroing = false;
        for other in self.effect_attachments(Some(&card.id))? {
            if !self.host_effect_applies(other, card)? || other.neutralized || !active(other) {
                continue;
            }
            let Some(other_definition) = self.effective_catalog_definition(other)? else {
                continue;
            };
            let zeroes = self
                .definition_behavior_or_first(other_definition)?
                .and_then(|behavior| behavior.aftermath.as_deref()?.host_zero_highest_ability)
                .unwrap_or(false);
            if zeroes {
                if self.card_text_blanked(other)? {
                    continue;
                }
                zeroing = true;
                break;
            }
        }
        if !zeroing {
            return Ok(false);
        }
        let mut values = vec![0.0];
        for entry in ABILITIES {
            values.push(self.pre_damage_ability(card, definition, entry, &[])?);
        }
        let highest = js::max_of(values);
        if highest <= 0.0 {
            return Ok(false);
        }
        Ok(self.pre_damage_ability(card, definition, ability, &[])? == highest)
    }

    // ts: preDamageAbility (stats.ts)
    pub(crate) fn pre_damage_ability(
        &self,
        card: &'a CardInstance,
        definition: &CardDefinition,
        ability: impl Into<StatAbility>,
        checking: &[String],
    ) -> EngineResult<f64> {
        let ability = ability.into();
        if checking.is_empty() {
            return self.kept_ability(card, definition, ability.0, || self.read_pre_damage_ability(card, definition, ability, checking));
        }
        self.read_pre_damage_ability(card, definition, ability, checking)
    }

    fn read_pre_damage_ability(
        &self,
        card: &'a CardInstance,
        definition: &CardDefinition,
        ability: StatAbility,
        checking: &[String],
    ) -> EngineResult<f64> {
        super::repeat_probe::probed!("pre_damage_ability", self.probe_point(), (&card.id, super::repeat_probe::address(card), &definition.id, super::repeat_probe::address(definition), format!("{ability:?}"), checking), super::repeat_probe::out_debug, {
        let abandoned = self
            .state
            .abandoned_sources
            .as_ref()
            .is_some_and(|sources| !sources.is_empty());
        if (abandoned || unstuck_placeholder(Some(card)) || self.recipient.is_some())
            && !self.is_recipient(card)
        {
            return self.recipient_stat_read(card, |reader| {
                reader.pre_damage_ability(card, definition, ability, checking)
            });
        }
        if unstuck_placeholder(Some(card)) {
            return Ok(0.0);
        }
        let definition = self.effective_instance_definition(card, definition)?;
        self.uncached_pre_damage_ability(card, definition, ability, checking)
        })
    }

    /// `preDamageAbility({ ...state, instances }, instances[card.id], definition, ability, catalog)`
    /// with the members whose behavior matches `suppress` replaced by suppressed copies.
    fn suppressed_state_ability(
        &self,
        card: &CardInstance,
        definition: &CardDefinition,
        ability: StatAbility,
        suppress: impl Fn(&crate::model::Behavior) -> bool,
    ) -> EngineResult<f64> {
        let mut copy: MatchState = self.state.clone();
        let ids: Vec<String> = self
            .state
            .instances
            .values()
            .map(|member| member.id.clone())
            .collect();
        for id in ids {
            let Some(member) = self.state.instances.get(&id) else {
                continue;
            };
            let suppressed = self
                .card_behavior(member)?
                .is_some_and(|behavior| suppress(&behavior));
            if suppressed && let Some(entry) = copy.instances.get_mut(&id) {
                entry.suppressed = true;
            }
        }
        let reader = Reader::detached(&copy, self.content);
        let target = copy
            .instances
            .get(&card.id)
            // TypeScript reads `instances[card.id]`: undefined, then dereferenced.
            .ok_or(EngineError::Invariant(
                "preDamageAbility: a suppressed read of a card not in the state",
            ))?;
        reader.pre_damage_ability(target, definition, ability, &[])
    }

    /// `abilityWhileBonus` (stats.ts).
    fn ability_while_bonus(
        &self,
        card: &'a CardInstance,
        bonus: &AbilityWhileBonus,
        ability: StatAbility,
    ) -> EngineResult<f64> {
        if bonus.ability != ability {
            return Ok(0.0);
        }
        Ok(
            if self.while_bonus_applies(card, &WhileBonus::from_ability(bonus))? {
                bonus.amount.0
            } else {
                0.0
            },
        )
    }

    /// `militaryWhileBonus` (stats.ts).
    fn military_while_bonus(
        &self,
        card: &'a CardInstance,
        bonus: &MilitaryWhileBonus,
    ) -> EngineResult<f64> {
        Ok(
            if self.while_bonus_applies(card, &WhileBonus::from_military(bonus))? {
                bonus.amount.0
            } else {
                0.0
            },
        )
    }

    // ts: abilityModifierSources (stats.ts)
    /// Possible providers only; resolution still checks every live restriction. The scan reads
    /// the state and the catalog alone, so it is kept for the read scope by ability and kind.
    fn ability_modifier_sources(
        &self,
        ability: StatAbility,
        kind: SourceKind,
    ) -> EngineResult<Vec<&'a CardInstance>> {
        let Some(cache) = self.cacheable() else {
            return self.uncached_ability_modifier_sources(ability, kind);
        };
        let instances = &self.state.instances;
        let key = (ability.0, kind);
        if let Some(kept) = cache.modifier_sources(key) {
            return Ok(kept
                .into_iter()
                .filter_map(|position| instances.get_index(position).map(|(_, card)| card))
                .collect());
        }
        let sources = self.uncached_ability_modifier_sources(ability, kind)?;
        let positions = sources
            .iter()
            .map(|card| js::position_of(instances, card))
            .collect::<Option<Vec<_>>>();
        if let Some(positions) = positions {
            cache.keep_modifier_sources(key, positions);
        }
        Ok(sources)
    }

    fn uncached_ability_modifier_sources(
        &self,
        ability: StatAbility,
        kind: SourceKind,
    ) -> EngineResult<Vec<&'a CardInstance>> {
        let mut sources = Vec::new();
        for source in self.active_stat_sources() {
            // Inside a read scope TypeScript's candidates are only cards in play; every caller
            // checks its zones again.
            if !card_in_play(source) {
                continue;
            }
            let Some(definition) = self.effective_catalog_definition(source)? else {
                continue;
            };
            let effect = self.definition_behavior_or_first(definition)?;
            let effect = effect.as_deref();
            let character = effect.and_then(|effect| effect.character.as_ref());
            let enhancement = effect.and_then(|effect| effect.enhancement.as_ref());
            let group = effect.and_then(|effect| effect.group.as_ref());
            let agenda = effect.and_then(|effect| effect.agenda.as_ref());
            let keep = match kind {
                SourceKind::Ready => character
                    .and_then(|character| character.ready_character_ability_aura.as_ref())
                    .is_some_and(|aura| aura.ability == ability),
                SourceKind::Inner => character
                    .and_then(|character| character.inner_circle_ability_aura.as_ref())
                    .is_some_and(|aura| aura.ability == ability),
                SourceKind::FleetDefense => effect
                    .and_then(|effect| effect.location.as_ref())
                    .is_some_and(|location| {
                        location.controlled_fleet_military_on_defense.is_some()
                    }),
                SourceKind::FleetGrant => enhancement
                    .is_some_and(|effect| effect.controlled_fleets_military_while.is_some()),
                SourceKind::Shared => {
                    effect.is_some_and(|effect| effect.aftermath.is_some())
                        || enhancement.is_some_and(|effect| {
                            effect
                                .ambassador_all_abilities
                                .is_some_and(|amount| js::truthy_number(amount.0))
                                || effect
                                    .faction_character_ability
                                    .as_ref()
                                    .is_some_and(|bonus| bonus.ability == ability)
                        })
                        || group.is_some_and(|group| {
                            group
                                .character_ability_auras
                                .iter()
                                .flatten()
                                .any(|aura| aura.abilities.iter().any(|entry| *entry == ability))
                                || group.family_zathras.unwrap_or(false)
                                || (ability == AbilityName::Psi
                                    && group.psi_per_mark_aura.is_some())
                                || group
                                    .counted_character_auras
                                    .as_ref()
                                    .is_some_and(|auras| !auras.is_empty())
                                || group
                                    .ability_aura
                                    .as_ref()
                                    .is_some_and(|aura| aura.ability == ability)
                                || group
                                    .ambassador_ability_bonus
                                    .as_ref()
                                    .is_some_and(|bonus| bonus.ability == ability)
                        })
                        || agenda.is_some_and(|agenda| {
                            agenda
                                .inner_circle_ability_bonus
                                .as_ref()
                                .is_some_and(|bonus| bonus.ability == ability)
                                || agenda
                                    .controlled_characters_ability_bonus
                                    .as_ref()
                                    .is_some_and(|bonus| bonus.ability == ability)
                                || agenda
                                    .ambassador_ability_bonus
                                    .as_ref()
                                    .is_some_and(|bonus| bonus.ability == ability)
                        })
                }
            };
            if keep {
                sources.push(source);
            }
        }
        Ok(sources)
    }

    // ts: attachedAbilityAmount (stats.ts)
    fn attached_ability_amount(
        &self,
        card: &'a CardInstance,
        source_id: &str,
        ability: StatAbility,
        amount: f64,
    ) -> EngineResult<f64> {
        if ability != AbilityName::Psi
            || amount <= 0.0
            || !active(card)
            || self.card_text_blanked(card)?
        {
            return Ok(amount);
        }
        let doubles = self
            .card_behavior(card)?
            .and_then(|behavior| behavior.character.as_deref()?.double_attached_psi_bonuses)
            .unwrap_or(false);
        if !doubles {
            return Ok(amount);
        }
        let Some(source) = self.state.instances.get(source_id) else {
            return Ok(amount);
        };
        let attached_kind = match source.converted_card_type {
            Some(converted) => matches!(
                converted,
                EnhancementOrContingencyOrAftermath::Enhancement
                    | EnhancementOrContingencyOrAftermath::Aftermath
            ),
            None => self
                .effective_catalog_definition(source)?
                .is_some_and(|definition| {
                    matches!(
                        definition.primary_type,
                        CardType::Enhancement | CardType::Aftermath
                    )
                }),
        };
        Ok(
            if source.attached_to.as_deref() == Some(card.id.as_str())
                && active(source)
                && attached_kind
            {
                2.0 * amount
            } else {
                amount
            },
        )
    }

    // ts: theoActionNeutralizationAllowed (action-lifetime.ts)
    pub(super) fn theo_action_neutralization_allowed(
        &self,
        source: &CardInstance,
        action_id: Option<&str>,
    ) -> bool {
        let Some(action_id) = action_id.filter(|id| !id.is_empty()) else {
            return false;
        };
        let Some(action) = self
            .state
            .source_actions
            .iter()
            .flatten()
            .find(|entry| entry.id == action_id)
        else {
            return false;
        };
        let Some(permission) = action.theo_neutralized_action.as_ref() else {
            return false;
        };
        action.source_id == source.id
            && action.generation == source.entry_generation
            && permission.turn == self.state.turn
            && permission.neutralization_sequence == source.neutralized_at_sequence
    }

    // ts: ongoingActionActive (action-lifetime.ts)
    /// Completed results and permanent changes are outside this lifetime.
    pub(super) fn ongoing_action_active(
        &self,
        source_id: &str,
        card_action_id: Option<&str>,
        until: ContinuousModUntil,
    ) -> bool {
        let state = self.state;
        let Some(action_id) = card_action_id.filter(|id| !id.is_empty()) else {
            return true;
        };
        if until == ContinuousModUntil::Permanent {
            return true;
        }
        let Some(action) = state
            .source_actions
            .iter()
            .flatten()
            .find(|entry| entry.id == action_id)
        else {
            return false;
        };
        if action.source_id != source_id
            || action.canceled
            || action.stopped.unwrap_or(false)
        {
            return false;
        }
        if until == ContinuousModUntil::EndOfTurn {
            return true;
        }
        let Some(source) = state.instances.get(&action.source_id) else {
            return false;
        };
        let survives = action
            .boost
            .as_ref()
            .is_some_and(|boost| boost.spec.works_while_neutralized.unwrap_or(false));
        if source.entry_generation != action.generation
            || (source.neutralized
                && !survives
                && !self.theo_action_neutralization_allowed(source, Some(&action.id)))
        {
            return false;
        }
        if until == ContinuousModUntil::WhileSourceInPlay {
            return card_in_play(source);
        }
        active(source)
            && (action.preserved
                || (source.rotated && source.rotation_sequence == action.rotation_sequence))
    }

    // ts: continuousActive (stats.ts)
    fn continuous_active(&self, modifier: &ContinuousMod) -> EngineResult<bool> {
        let state = self.state;
        let source = state.instances.get(&modifier.source_id);
        if let (Some(recipient), Some(effect_source)) = (self.recipient, source)
            && modifier
                .source_generation
                .is_none_or(|generation| generation == effect_source.entry_generation)
            && !self.unblanked_effect_applies(effect_source, recipient)?
        {
            return Ok(false);
        }
        if !self.ongoing_action_active(
            &modifier.source_id,
            modifier.card_action_id.as_deref(),
            modifier.until,
        ) {
            return Ok(false);
        }
        if matches!(
            modifier.until,
            ContinuousModUntil::EndOfTurn | ContinuousModUntil::Permanent
        ) {
            return Ok(true);
        }
        let family = modifier.family.as_deref();
        if family == Some("oblivion")
            && let Some(source) = source
            && self.card_text_blanked(source)?
        {
            return Ok(false);
        }
        let Some(source) = source else {
            return Ok(false);
        };
        let survives = state.source_actions.iter().flatten().any(|action| {
            Some(action.id.as_str()) == modifier.card_action_id.as_deref()
                && action
                    .boost
                    .as_ref()
                    .is_some_and(|boost| boost.spec.works_while_neutralized.unwrap_or(false))
        });
        if (source.neutralized
            && !survives
            && !self.theo_action_neutralization_allowed(source, modifier.card_action_id.as_deref()))
            || modifier
                .source_generation
                .is_some_and(|generation| source.entry_generation != generation || !active(source))
        {
            return Ok(false);
        }
        if modifier.until == ContinuousModUntil::WhileSourceRotated {
            let text = matches!(family, Some("assistant" | "assistant-printed-bonus"))
                || !self.card_text_blanked(source)?;
            return Ok(
                text && (js::truthy_str(modifier.card_action_id.as_deref()) || source.rotated)
            );
        }
        if modifier.until == ContinuousModUntil::WhileSourceInPlay {
            return Ok(card_in_play(source));
        }
        Ok(true)
    }

    /// `mod.amount + (mod.perMark && mod.perMarkAmount ? (card.marks[mod.perMark] ?? 0) * mod.perMarkAmount : 0)`.
    fn scaled_amount(card: &CardInstance, modifier: &ContinuousMod) -> f64 {
        let scaled = match (modifier.per_mark, modifier.per_mark_amount) {
            (Some(mark), Some(per)) if per != 0 => {
                card.marks.get(mark).unwrap_or(0) as f64 * per as f64
            }
            _ => 0.0,
        };
        modifier.amount as f64 + scaled
    }

    // ts: baseAbility (stats.ts)
    pub(crate) fn base_ability(
        &self,
        card: &'a CardInstance,
        definition: &CardDefinition,
        ability: impl Into<StatAbility>,
    ) -> EngineResult<f64> {
        let ability = ability.into();
        let definition = self.effective_instance_definition(card, definition)?;
        if card.zeroed {
            return Ok(0.0);
        }
        let mut cyborg = 0.0;
        for source in self.effect_attachments(Some(&card.id))? {
            if source.attached_to.as_deref() == Some(card.id.as_str())
                && active(source)
                && !self.card_text_blanked(source)?
            {
                cyborg += ability_of(source.cyborg_reconstruction.as_deref(), ability);
            }
        }
        let printed = js::max(
            0.0,
            self.effective_printed_ability(card, definition, ability)? + cyborg,
        );
        let mut continuous = 0.0;
        for modifier in &card.continuous {
            if modifier.ability == ability
                && !modifier.after_modifiers.unwrap_or(false)
                && self.continuous_active(modifier)?
            {
                continuous += self.attached_ability_amount(
                    card,
                    &modifier.source_id,
                    ability,
                    Self::scaled_amount(card, modifier),
                )?;
            }
        }
        if ability == AbilityName::Psi && printed <= 0.0 {
            let mut allowed = 0.0;
            for modifier in &card.continuous {
                if modifier.ability == AbilityName::Psi
                    && !modifier.after_modifiers.unwrap_or(false)
                    && modifier.creates_psi
                    && self.continuous_active(modifier)?
                {
                    allowed += self.attached_ability_amount(
                        card,
                        &modifier.source_id,
                        ability,
                        Self::scaled_amount(card, modifier),
                    )?;
                }
            }
            return Ok(js::max(0.0, printed + allowed));
        }
        Ok(js::max(0.0, printed + continuous))
    }

    // ts: agendaRoundSpecies (stats.ts)
    fn agenda_round_species(
        &self,
        card: &'a CardInstance,
        definition: &CardDefinition,
        species: &str,
    ) -> EngineResult<bool> {
        let definition = self.effective_instance_definition(card, definition)?;
        if !self.card_loyal_to(card, definition, Some("Non-Aligned"))? {
            return Ok(false);
        }
        let wanted = species.to_lowercase();
        if definition
            .species
            .iter()
            .any(|entry| entry.to_lowercase() == wanted)
        {
            return Ok(true);
        }
        let traits: Vec<&str> = definition
            .bold_traits
            .iter()
            .chain(definition.normalized_traits.iter().flatten())
            .map(String::as_str)
            .collect();
        Ok(format!("{} {}", definition.name, traits.join(" "))
            .to_lowercase()
            .contains(&wanted))
    }

    // ts: effectivePrintedAbility (stats.ts)
    /// The printed layer includes reviewed agenda changes, before ordinary bonuses.
    pub(crate) fn effective_printed_ability(
        &self,
        card: &'a CardInstance,
        definition: &CardDefinition,
        ability: impl Into<StatAbility>,
    ) -> EngineResult<f64> {
        let ability = ability.into();
        let state = self.state;
        let abandoned = state
            .abandoned_sources
            .as_ref()
            .is_some_and(|sources| !sources.is_empty());
        if abandoned && !self.is_recipient(card) {
            return self.recipient_stat_read(card, |reader| {
                reader.effective_printed_ability(card, definition, ability)
            });
        }
        if unstuck_placeholder(Some(card)) {
            return Ok(0.0);
        }
        let definition = self.effective_instance_definition(card, definition)?;
        if inactive_character_body(card) {
            return Ok(0.0);
        }
        let mut chosen = false;
        if (current_type_is(card, definition, CardType::Character)
            || current_type_is(card, definition, CardType::Location))
            && active(card)
        {
            for source in state.instances.values() {
                if source.controller_seat != card.controller_seat
                    || source.zone != ZoneName::Agenda
                    || source.face_down
                    || source.neutralized
                    || self.card_text_blanked(source)?
                {
                    continue;
                }
                let policy = self
                    .card_behavior(source)?
                    .and_then(|behavior| behavior.agenda.as_deref()?.agenda_round_policy);
                if policy != Some(AgendaBehaviorAgendaRoundPolicy::Chosen) {
                    continue;
                }
                let Some(species) = source
                    .agenda_round_data
                    .as_ref()
                    .and_then(|data| data.species.as_deref())
                    .filter(|species| !species.is_empty())
                else {
                    continue;
                };
                if self.agenda_round_species(card, definition, species)? {
                    chosen = true;
                    break;
                }
            }
        }
        let mut ignored = 0.0;
        if abandoned {
            for operation in &state.operations {
                if operation.kind != OperationKind::PrintedAbility
                    || operation.reversed
                    || operation.target_instance_id.as_deref() != Some(card.id.as_str())
                    || operation.target_entry_generation != Some(card.entry_generation)
                    || operation.ability.is_none_or(|entry| entry != ability)
                {
                    continue;
                }
                let Some(source) = operation
                    .source_instance_id
                    .as_deref()
                    .filter(|id| !id.is_empty())
                    .and_then(|id| state.instances.get(id))
                else {
                    continue;
                };
                if Some(source.entry_generation) != operation.source_generation {
                    continue;
                }
                if !self.unblanked_effect_applies(source, card)? {
                    ignored += operation.amount as f64;
                }
            }
        }
        let printed = ability_of(Some(&definition.printed_abilities), ability)
            * if chosen { 2.0 } else { 1.0 };
        let mut value = js::max(
            0.0,
            printed + ability_of(Some(&card.printed_delta), ability) - ignored,
        );
        if ability == AbilityName::Leadership
            && definition.primary_type == CardType::Character
            && active(card)
            && self.has_character_trait(Some(card), definition, "Ranger")?
        {
            for policy in self.active_agenda_policies(&card.controller_seat)? {
                value = js::max(
                    value,
                    policy
                        .ranger_printed_leadership
                        .map_or(0.0, |amount| amount.0),
                );
            }
        }
        Ok(value)
    }

    // ts: opposingImplantsPsiWard (stats.ts)
    pub(crate) fn opposing_implants_psi_ward(&self, fleet: &'a CardInstance) -> EngineResult<bool> {
        let state = self.state;
        let Some(attack) = state.attack_context.as_ref() else {
            return Ok(false);
        };
        if attack.attacker_id != fleet.id && attack.target_id != fleet.id {
            return Ok(false);
        }
        let other_id = if attack.attacker_id == fleet.id {
            &attack.target_id
        } else {
            &attack.attacker_id
        };
        match state.instances.get(other_id) {
            Some(other) => self.implants_psi_protected(other),
            None => Ok(false),
        }
    }

    // ts: implantsPsiProtected (stats.ts)
    /// Live leader, attachment, Psi and Shadow-fleet checks; faction race never changes.
    pub(crate) fn implants_psi_protected(&self, fleet: &'a CardInstance) -> EngineResult<bool> {
        let Some(definition) = self.effective_catalog_definition(fleet)? else {
            return Ok(false);
        };
        if definition.primary_type != CardType::Fleet
            || !self.card_loyal_to(fleet, definition, Some("Shadow"))?
            || !active(fleet)
        {
            return Ok(false);
        }
        for leader in leaders_for_fleet(self.state, &fleet.id) {
            if leader.neutralized {
                continue;
            }
            let leader_definition = self.definition_of(leader)?;
            if self.current_ability(leader, leader_definition, AbilityName::Psi)? <= 0.0 {
                continue;
            }
            for source in self.effect_attachments(Some(&leader.id))? {
                if active(source)
                    && !source.neutralized
                    && !self.card_text_blanked(source)?
                    && self
                        .card_behavior(source)?
                        .and_then(|behavior| behavior.enhancement.as_deref()?.host_implants_psi_ward)
                        .unwrap_or(false)
                {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    // ts: fleetLeadershipBonus (stats.ts)
    fn fleet_leadership_bonus(&self, leader: &'a CardInstance) -> EngineResult<f64> {
        let state = self.state;
        let fleets = led_fleet_ids(state, leader);
        if fleets.is_empty() {
            return Ok(0.0);
        }
        for source in state.instances.values() {
            if source.attached_to.as_deref() == Some(leader.id.as_str())
                && !source.neutralized
                && active(source)
                && !self.card_text_blanked(source)?
                && self
                    .card_behavior(source)?
                    .and_then(|behavior| {
                        behavior
                            .aftermath
                            .as_ref()?
                            .host_cannot_increase_abilities_except_healing
                    })
                    .unwrap_or(false)
            {
                return Ok(0.0);
            }
        }
        let mut sum = 0.0;
        for id in fleets {
            let fleet = state.instances.get(id);
            let definition = match fleet {
                Some(fleet) => self.effective_catalog_definition(fleet)?,
                None => None,
            };
            let warded = match fleet {
                Some(fleet) => self.opposing_implants_psi_ward(fleet)?,
                // opposingImplantsPsiWard reads `fleet.id` only under an attack: a TypeError there.
                None if state.attack_context.is_none() => false,
                None => {
                    return Err(EngineError::Invariant(
                        "fleetLeadershipBonus: a led fleet that is missing during an attack",
                    ));
                }
            };
            let mut teep = 0.0;
            if !warded {
                let leader_definition = self.definition_of(leader)?;
                if self.pre_damage_ability(leader, leader_definition, AbilityName::Psi, &[])? > 0.0
                {
                    let mut half_psi = false;
                    for (source, effect) in self.table_enhancements()? {
                        if source.attached_to.as_deref() == Some(id)
                            && effect.host_leader_half_psi_bonus.unwrap_or(false)
                        {
                            half_psi = true;
                            break;
                        }
                    }
                    if half_psi {
                        teep = js::ceil(
                            self.current_ability(leader, leader_definition, AbilityName::Psi)?
                                / 2.0,
                        );
                    }
                }
            }
            let mut sponsor = 0.0;
            if let (Some(fleet), Some(definition)) = (fleet, definition.as_ref())
                && fleet.fleet_mode == Some(CardInstanceFleetMode::Leadership)
                && active(fleet)
                && !self.card_text_blanked(fleet)?
                && self
                    .definition_behavior(definition)?
                    .and_then(|behavior| behavior.fleet.as_deref()?.sponsor_mode_choice)
                    .unwrap_or(false)
            {
                sponsor = 2.0;
            }
            sum = sum + teep + sponsor;
        }
        Ok(sum)
    }

    // ts: markedSupporterOppositionBonus (stats.ts)
    pub(crate) fn marked_supporter_opposition_bonus(
        &self,
        card: &'a CardInstance,
        ability: StatAbility,
    ) -> EngineResult<f64> {
        let state = self.state;
        let definition = self.definition_of(card)?;
        if definition.primary_type != CardType::Character {
            return Ok(0.0);
        }
        let mut total = 0.0;
        for source in self.active_stat_sources() {
            if !active(source) {
                continue;
            }
            let effect = self.card_behavior(source)?.and_then(|behavior| {
                behavior
                    .group
                    .as_ref()?
                    .opposing_character_bonus_against_marked_supporter
                    .clone()
            });
            let Some(effect) = effect else {
                continue;
            };
            if self.card_text_blanked(source)?
                || !self.card_loyal_to(card, definition, Some(&effect.race))?
            {
                continue;
            }
            let mut applies = false;
            for conflict in &state.conflicts {
                if !live_conflict(conflict)
                    || !conflict.commitments.iter().any(|entry| {
                        entry.instance_id == card.id
                            && entry.role == CommitmentRole::Oppose
                            && entry.as_ability == ability
                            && same_entry(entry.entry_generation, card)
                    })
                {
                    continue;
                }
                for entry in &conflict.commitments {
                    let Some(supporter) = state.instances.get(&entry.instance_id) else {
                        continue;
                    };
                    if entry.role != CommitmentRole::Support
                        || !active(supporter)
                        || !same_entry(entry.entry_generation, supporter)
                    {
                        continue;
                    }
                    let character = self
                        .effective_catalog_definition(supporter)?
                        .is_some_and(|definition| definition.primary_type == CardType::Character);
                    if character && self.character_mark_count(supporter, effect.mark)? > 0.0 {
                        applies = true;
                        break;
                    }
                }
                if applies {
                    break;
                }
            }
            if applies {
                total += effect.amount.0;
            }
        }
        Ok(total)
    }

    // ts: higherCallingDestiny (stats.ts)
    fn higher_calling_destiny(
        &self,
        conflict: &'a ConflictState,
        seat_id: &str,
    ) -> EngineResult<bool> {
        let state = self.state;
        if state.conflict_policies.iter().flatten().any(|policy| {
            policy.kind == ConflictPolicyKind::StakesMarks
                && policy.conflict_id.as_deref() == Some(conflict.id.as_str())
                && policy.start_turn <= state.turn
                && policy.end_turn >= state.turn
        }) {
            return Ok(true);
        }
        if conflict.initiator_seat != seat_id
            || conflict.declaration_blanked_at_reveal.unwrap_or(false)
        {
            return Ok(false);
        }
        let behavior = get_behavior(Some(&conflict.behavior_id))?;
        let rule = behavior
            .as_ref()
            .and_then(|behavior| behavior.conflict.as_deref());
        if rule.is_some_and(|rule| rule.settlement == Some(ConflictBehaviorSettlement::Destiny)) {
            return Ok(true);
        }
        if let Some(rule) = rule {
            let ops: Vec<Value> = rule
                .on_win
                .iter()
                .flatten()
                .chain(rule.on_lose.iter().flatten())
                .chain(
                    rule.win_margin_ops
                        .iter()
                        .flat_map(|margin| margin.ops.iter()),
                )
                .map(|op| {
                    serde_json::to_value(op)
                        .map_err(|error| EngineError::InvalidContent(format!("effect op: {error}")))
                })
                .collect::<EngineResult<_>>()?;
            if grants_ambassador_destiny(&ops) {
                return Ok(true);
            }
        }
        let card = conflict
            .card_instance_id
            .as_deref()
            .filter(|id| !id.is_empty())
            .and_then(|id| state.instances.get(id));
        let b4 = match card {
            Some(card) => self
                .effective_catalog_definition(card)?
                .is_some_and(|definition| {
                    definition
                        .subtypes
                        .iter()
                        .any(|subtype| names_babylon4(subtype))
                }),
            None => false,
        };
        if !b4 {
            return Ok(false);
        }
        let mut destined = false;
        for source in controlled(&state.instances, seat_id) {
            if active(source)
                && !self.card_text_blanked(source)?
                && self
                    .card_behavior(source)?
                    .and_then(|behavior| behavior.character.as_deref()?.destiny_on_babylon4_win)
                    .unwrap_or(false)
            {
                destined = true;
                break;
            }
        }
        if !destined {
            return Ok(false);
        }
        for entry in &conflict.commitments {
            let Some(member) = state.instances.get(&entry.instance_id) else {
                continue;
            };
            if member.controller_seat == seat_id
                && member.zone == ZoneName::InnerCircle
                && same_entry(entry.entry_generation, member)
                && self.character_mark_count(member, MarkName::Destiny)? == 0.0
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// An ability survey of `card` (`keys.map(key => ({ key, value: preDamageAbility(â€¦, check) }))`).
    fn survey(
        &self,
        card: &'a CardInstance,
        definition: &CardDefinition,
        keys: &[AbilityName],
        check: &[String],
    ) -> EngineResult<Survey> {
        let mut values = Vec::with_capacity(keys.len());
        for key in keys {
            values.push((
                *key,
                self.pre_damage_ability(card, definition, *key, check)?,
            ));
        }
        Ok(values)
    }

    /// `values.filter(v => v.value === Math.max(...values.map(v => v.value)))`.
    fn survey_leaders(values: &Survey) -> Vec<AbilityName> {
        let best = js::max_of(values.iter().map(|(_, value)| *value));
        values
            .iter()
            .filter(|(_, value)| *value == best)
            .map(|(key, _)| *key)
            .collect()
    }

    // ts: uncachedPreDamageAbility (stats.ts)
    fn uncached_pre_damage_ability(
        &self,
        card: &'a CardInstance,
        definition: &CardDefinition,
        ability: StatAbility,
        checking: &[String],
    ) -> EngineResult<f64> {
        let state = self.state;
        let definition = self.effective_instance_definition(card, definition)?;
        let definition: &CardDefinition = definition;
        if inactive_character_body(card) {
            return Ok(0.0);
        }
        if card
            .ability_zero_until_turn
            .as_ref()
            .zip(ability.0)
            .and_then(|(turns, ability)| turns.get(ability))
            .is_some_and(|turn| turn == state.turn)
        {
            return Ok(0.0);
        }
        let is_character = definition.primary_type == CardType::Character;
        let is_fleet = definition.primary_type == CardType::Fleet;
        let is_location = definition.primary_type == CardType::Location;
        // R2 Nowhere But Down, 12 August 1999: positive card bonuses have no effect while targeted.
        let blocks = self.host_cannot_increase(card)?;
        let mut total = self.base_ability(card, definition, ability)?;
        let character_sources = current_type_is(card, definition, CardType::Character);
        if !blocks && character_sources {
            for source in state.instances.values() {
                if !super::blanking::hive_character_enhancement(source) {
                    continue;
                }
                let Some(hive) = source.leaders_world_hive.as_ref() else {
                    continue;
                };
                if hive.host_generation == card.entry_generation
                    && self.host_effect_applies(source, card)?
                    && !self.card_text_blanked(source)?
                {
                    total += ability_of(Some(&hive.abilities), ability);
                }
            }
        }
        if character_sources {
            for source in state.instances.values() {
                if !super::blanking::rumor_enhancement(source) {
                    continue;
                }
                let Some(rumor) = source.entry_promotion_rumor.as_ref() else {
                    continue;
                };
                if rumor.version != definition.name {
                    continue;
                }
                let group = state
                    .instances
                    .get(source.attached_to.as_deref().unwrap_or(""));
                let Some(group) = group else {
                    continue;
                };
                if group.entry_generation == rumor.group_generation
                    && active(group)
                    && !self.card_text_blanked(group)?
                    && self
                        .card_behavior(group)?
                        .and_then(|behavior| behavior.group.as_deref()?.entry_promotion_rumors)
                        .unwrap_or(false)
                {
                    total -= 1.0;
                }
            }
        }
        if ability == AbilityName::Psi
            && !blocks
            && is_character
            && active(card)
            && self.card_loyal_to(card, definition, Some("Neutral"))?
            && !checking_has(checking, "@colony")
            && self
                .active_agenda_policies(&card.controller_seat)?
                .iter()
                .any(|policy| policy.continuity_policy == Some(ContinuityCardPolicy::Colony))
        {
            let guard = with_guard(checking, "@colony".to_owned());
            let mut copy = card.clone();
            copy.neutralized = false;
            copy.normal_damage = 0;
            let reader = self.shorten();
            if reader.uncached_pre_damage_ability(&copy, definition, AbilityName::Psi.into(), &guard)?
                > 0.0
            {
                let mut count = 0usize;
                for other in controlled(&state.instances, &card.controller_seat) {
                    let Some(other_definition) = self.effective_catalog_definition(other)? else {
                        continue;
                    };
                    if !active(other)
                        || other_definition.primary_type != CardType::Character
                        || !self.card_loyal_to(other, other_definition, Some("Neutral"))?
                    {
                        continue;
                    }
                    let mut other_copy = other.clone();
                    other_copy.neutralized = false;
                    other_copy.normal_damage = 0;
                    if reader.uncached_pre_damage_ability(
                        &other_copy,
                        other_definition,
                        AbilityName::Psi.into(),
                        &guard,
                    )? > 0.0
                    {
                        count += 1;
                    }
                }
                total += length(count);
            }
        }
        if ability == AbilityName::Military
            && is_location
            && self
                .definition_behavior(definition)?
                .and_then(|behavior| behavior.location.as_deref()?.continuity_policy)
                == Some(ContinuityCardPolicy::Syria)
        {
            for leader in leaders_for_fleet(state, &card.id) {
                if leader.neutralized {
                    continue;
                }
                let action = self.last_lead_action(leader, card, false);
                let lead = action
                    .and_then(|action| action.lead_ability)
                    .map(lead_ability);
                let leader_definition = self.definition_of(leader)?;
                total += self.current_ability(
                    leader,
                    leader_definition,
                    lead.unwrap_or(AbilityName::Leadership),
                )?;
            }
        }
        if !blocks
            && is_character
            && state
                .factions
                .iter()
                .find(|seat| seat.seat_id == card.controller_seat)
                .is_some_and(|seat| {
                    seat.ambassador_instance_id.as_deref() == Some(card.id.as_str())
                })
            && self
                .active_agenda_policies(&card.controller_seat)?
                .iter()
                .any(|policy| policy.continuity_policy == Some(ContinuityCardPolicy::HigherCalling))
        {
            let mut destined = false;
            for conflict in &state.conflicts {
                if live_conflict(conflict)
                    && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == card.id && same_entry(entry.entry_generation, card)
                    })
                    && self.higher_calling_destiny(conflict, &card.controller_seat)?
                {
                    destined = true;
                    break;
                }
            }
            if destined {
                total += 4.0;
            }
        }
        if !blocks
            && card.zone == ZoneName::InnerCircle
            && is_character
            && ability == AbilityName::Diplomacy
        {
            let mut count = 0usize;
            for source in state.instances.values() {
                if source.controller_seat == card.controller_seat
                    && active(source)
                    && !self.card_text_blanked(source)?
                    && self
                        .card_behavior(source)?
                        .and_then(|behavior| behavior.character.as_deref()?.character_policy)
                        == Some(CharacterBehaviorCharacterPolicy::Sprach)
                {
                    count += 1;
                }
            }
            total += length(count);
        }
        if state.isa.exists && state.isa.members.contains(&card.controller_seat) {
            let mut count = 0usize;
            for conflict in &state.conflicts {
                if !live_conflict(conflict)
                    || conflict.declaration_blanked_at_reveal.unwrap_or(false)
                {
                    continue;
                }
                let arrogant = get_behavior(Some(&conflict.behavior_id))?
                    .and_then(|behavior| behavior.conflict.as_deref()?.cosmic_outcome)
                    == Some(ConflictBehaviorCosmicOutcome::Arrogant);
                if arrogant
                    && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == card.id
                            && same_entry(entry.entry_generation, card)
                            && action_active(state, entry.card_action_id.as_deref())
                    })
                {
                    count += 1;
                }
            }
            total -= 2.0 * length(count);
        }
        if is_character
            && state
                .factions
                .iter()
                .any(|seat| seat.ambassador_instance_id.as_deref() == Some(card.id.as_str()))
        {
            for (source, effect) in self.table_enhancements()? {
                if effect.team_player.unwrap_or(false)
                    && source.controller_seat == card.controller_seat
                    && state
                        .instances
                        .get(source.attached_to.as_deref().unwrap_or(""))
                        .is_some_and(|host| host.zone == ZoneName::Agenda)
                {
                    total -= faction(state, &card.controller_seat)?.unrest as f64;
                }
            }
        }
        if !blocks
            && ability == AbilityName::Diplomacy
            && self.presidential_clark(card, definition)?
        {
            total += 5.0;
        }
        let mut floor_value = 0.0;
        if !blocks && active(card) {
            let mut values = vec![0.0];
            for (source, effect) in self.table_enhancements()? {
                if source.attached_to.as_deref() == Some(card.id.as_str())
                    && let Some(floor) = effect
                        .host_ability_floor
                        .as_ref()
                        .filter(|floor| floor.ability == ability)
                {
                    values.push(floor.value.0);
                }
            }
            floor_value = js::max_of(values);
        }
        if js::truthy_number(floor_value) && !card.zeroed {
            let mut stripped = card.clone();
            stripped.continuous = Vec::new();
            let printed = self
                .shorten()
                .base_ability(&stripped, definition, ability)?;
            let mut modifiers = 0.0;
            for modifier in &card.continuous {
                if modifier.ability == ability
                    && !modifier.creates_psi
                    && !modifier.after_modifiers.unwrap_or(false)
                    && self.continuous_active(modifier)?
                {
                    modifiers += Self::scaled_amount(card, modifier);
                }
            }
            total = js::max(printed, floor_value) + modifiers;
        }
        if is_character {
            let mut penalty = 0.0;
            for entry in state.character_penalties.iter().flatten() {
                if entry.turn == state.turn && entry.seat_id == card.controller_seat {
                    penalty += entry.amount.0;
                }
            }
            total -= penalty;
        }
        if ability == AbilityName::Military
            && !blocks
            && !card.uncontrolled_global.unwrap_or(false)
            && !card.neutralized
            && !card.face_down
            && active(card)
            && (is_fleet || is_location)
        {
            for (source, effect) in self.table_enhancements()? {
                let Some(aura) = effect.faction_military_aura.as_ref() else {
                    continue;
                };
                let recipients = match aura.recipients {
                    EnhancementBehaviorFactionMilitaryAuraRecipients::Fleet => CardType::Fleet,
                    EnhancementBehaviorFactionMilitaryAuraRecipients::Location => {
                        CardType::Location
                    }
                };
                if source.converted_card_type
                    != Some(EnhancementOrContingencyOrAftermath::Enhancement)
                    || recipients != definition.primary_type
                    || !self
                        .stat_faction_seats(source, Identity::OrDefinitionId)?
                        .contains(&card.controller_seat.as_str())
                {
                    continue;
                }
                let extra = match aura.extra_while_military_target {
                    Some(extra)
                        if js::truthy_number(extra.0)
                            && state.conflicts.iter().any(|conflict| {
                                conflict.r#type == "military"
                                    && conflict.status == ConflictStateStatus::Initiated
                                    && (conflict_targets_seat(
                                        state,
                                        conflict,
                                        &card.controller_seat,
                                    ) || pair_targets_include(conflict, &card.controller_seat))
                            }) =>
                    {
                        extra.0
                    }
                    _ => 0.0,
                };
                let base = if aura.half_vorlon_influence.unwrap_or(false) {
                    js::ceil(state.vorlon_influence as f64 / 2.0)
                } else {
                    aura.amount.map_or(0.0, |amount| amount.0)
                };
                total += base + extra;
            }
        }
        if !blocks && is_character && active(card) {
            for (_, effect) in self.table_enhancements()? {
                if let Some(aura) = effect.character_trait_aura.as_ref()
                    && aura.abilities.iter().any(|entry| *entry == ability)
                    && self.has_character_trait(Some(card), definition, &aura.r#trait)?
                {
                    total += aura.amount.0;
                }
            }
        }
        for modifier in &card.continuous {
            let source = state.instances.get(&modifier.source_id);
            if let Some(extra) = modifier.assistant_printed_extra.filter(|extra| *extra != 0)
                && modifier.ability == ability
                && self.continuous_active(modifier)?
                && let Some(source) = source
                && self.card_text_blanked(source)?
            {
                total -= extra as f64;
            }
            let legacy = if modifier.family.as_deref() == Some("assistant") {
                let unrecorded = state
                    .source_actions
                    .iter()
                    .flatten()
                    .find(|action| Some(action.id.as_str()) == modifier.card_action_id.as_deref())
                    .and_then(|action| action.boost.as_ref())
                    .and_then(|boost| boost.spec.assistant_printed_bonus)
                    .is_none();
                match source {
                    Some(source) if unrecorded => self
                        .card_behavior(source)?
                        .and_then(|behavior| behavior.character.as_deref()?.assistant_diplomacy_bonus)
                        .is_some_and(|bonus| js::truthy_number(bonus.0)),
                    _ => false,
                }
            } else {
                false
            };
            if (modifier.family.as_deref() == Some("assistant-printed-bonus") || legacy)
                && modifier.ability == ability
                && modifier.amount > 1
                && self.continuous_active(modifier)?
                && let Some(source) = source
                && self.card_text_blanked(source)?
            {
                total -= modifier.amount as f64 - 1.0;
            }
        }
        let behavior = self.definition_behavior_or_first(definition)?;
        let character = behavior
            .as_ref()
            .and_then(|behavior| behavior.character.as_deref());
        let fleet = behavior
            .as_ref()
            .and_then(|behavior| behavior.fleet.as_deref());
        if !blocks && ability == AbilityName::Military && is_fleet {
            for (source, effect) in self.table_enhancements()? {
                if !self.host_effect_applies(source, card)? {
                    continue;
                }
                if effect.fleet_policy == Some(EnhancementBehaviorFleetPolicy::ShadowTech) {
                    total +=
                        self.effective_printed_ability(card, definition, AbilityName::Military)?;
                }
                if effect.fleet_policy == Some(EnhancementBehaviorFleetPolicy::MassDrivers) {
                    let attacking_location = match state.attack_context.as_ref() {
                        Some(attack) if attack.attacker_id == card.id => match state
                            .instances
                            .get(&attack.target_id)
                        {
                            Some(target) => self.effective_catalog_definition(target)?.is_some_and(
                                |definition| definition.primary_type == CardType::Location,
                            ),
                            None => false,
                        },
                        _ => false,
                    };
                    let supporting = state.conflicts.iter().any(|conflict| {
                        live_conflict(conflict)
                            && js::truthy_str(conflict.target_location_id.as_deref())
                            && conflict.commitments.iter().any(|entry| {
                                entry.instance_id == card.id
                                    && entry.role == CommitmentRole::Support
                                    && same_entry(entry.entry_generation, card)
                                    && action_active(state, entry.card_action_id.as_deref())
                            })
                    });
                    if attacking_location || supporting {
                        total += 10.0;
                    }
                }
            }
        }
        if !blocks
            && ability == AbilityName::Military
            && is_fleet
            && let Some(attack) = state
                .attack_context
                .as_ref()
                .filter(|attack| attack.attacker_id == card.id)
            && let Some(target) = state.instances.get(&attack.target_id)
            && let Some(target_definition) = self.effective_catalog_definition(target)?
            && target_definition.primary_type == CardType::Fleet
        {
            for source in controlled(&state.instances, &card.controller_seat)
                .filter(|source| source.zone == ZoneName::Agenda)
            {
                let effect = if !source.face_down
                    && !source.neutralized
                    && !self.card_text_blanked(source)?
                {
                    self.card_behavior(source)?.and_then(|behavior| {
                        behavior
                            .agenda
                            .as_ref()?
                            .fleet_military_when_attacking_race
                            .clone()
                    })
                } else {
                    None
                };
                if let Some(effect) = effect
                    && self.card_loyal_to(target, target_definition, Some(&effect.race))?
                {
                    total += effect.amount.0;
                }
            }
        }
        if !blocks && ability == AbilityName::Military && is_fleet && active(card) {
            for source in controlled(&state.instances, &card.controller_seat)
                .filter(|source| source.zone == ZoneName::Agenda)
            {
                if !source.face_down && !source.neutralized && !self.card_text_blanked(source)? {
                    total += self
                        .card_behavior(source)?
                        .and_then(|behavior| behavior.agenda.as_deref()?.controlled_fleet_military)
                        .map_or(0.0, |amount| amount.0);
                }
            }
        }
        if ability == AbilityName::Leadership {
            total += self.fleet_leadership_bonus(card)?;
        }
        if let Some(target_bonus) =
            character.and_then(|character| character.bonus_while_targeting_non_corps_teep.as_ref())
            && target_bonus.abilities.iter().any(|entry| *entry == ability)
            && active(card)
            && !blocks
            && !self.card_text_blanked(card)?
            && !checking_has(checking, &card.id)
        {
            let next = with_guard(checking, card.id.clone());
            let mut applies = false;
            for conflict in &state.conflicts {
                if !live_conflict(conflict) {
                    continue;
                }
                if !conflict.commitments.iter().any(|entry| {
                    entry.instance_id == card.id
                        && action_active(state, entry.card_action_id.as_deref())
                        && same_entry(entry.entry_generation, card)
                }) {
                    continue;
                }
                let target = conflict
                    .target_card_id
                    .as_deref()
                    .filter(|id| !id.is_empty())
                    .and_then(|id| state.instances.get(id));
                let Some(target) = target else {
                    continue;
                };
                let Some(target_definition) = self.effective_catalog_definition(target)? else {
                    continue;
                };
                if target_definition.primary_type == CardType::Character
                    && active(target)
                    && same_entry(conflict.target_card_generation, target)
                    && !self.has_character_trait(Some(target), target_definition, "Psi Corps")?
                    && self.pre_damage_ability(
                        target,
                        target_definition,
                        AbilityName::Psi,
                        &next,
                    )? > 0.0
                {
                    applies = true;
                    break;
                }
            }
            if applies {
                total += target_bonus.amount.0;
            }
        }
        if ability == AbilityName::Leadership
            && !self.card_text_blanked(card)?
            && character.and_then(|character| character.ongoing_policy)
                == Some(OngoingCardPolicy::Lochley)
        {
            let mut squadron = false;
            'fleets: for id in led_fleet_ids(state, card) {
                for attached in self.attached_cards(id) {
                    if active(attached)
                        && !self.card_text_blanked(attached)?
                        && self
                            .card_behavior(attached)?
                            .and_then(|behavior| behavior.enhancement.as_deref()?.squadron)
                            .unwrap_or(false)
                    {
                        squadron = true;
                        break 'fleets;
                    }
                }
            }
            if squadron {
                total += 3.0;
            }
        }
        let reborn = character
            .is_some_and(|character| character.entry_promotion_president.unwrap_or(false))
            && card
                .entry_promotion_president
                .as_ref()
                .is_some_and(|president| {
                    president.generation == card.entry_generation
                        && president.profile == CardInstanceEntryPromotionPresidentProfile::Reborn
                });
        if (character
            .is_some_and(|character| character.destiny_to_diplomacy_leadership.unwrap_or(false))
            || reborn)
            && !self.card_text_blanked(card)?
            && (ability == AbilityName::Diplomacy || ability == AbilityName::Leadership)
        {
            total += self.character_mark_count(card, MarkName::Destiny)?;
        }
        if active(card) && !self.card_text_blanked(card)? {
            if ability == AbilityName::Psi
                && character
                    .and_then(|character| character.ready_psi_growth)
                    .is_some_and(|growth| js::truthy_number(growth.0))
            {
                total += counter(card, "readyPsi");
            }
            if let Some(own) =
                character.and_then(|character| character.ability_per_own_mark.as_ref())
                && own.ability == ability
                && !blocks
            {
                total += self.character_mark_count(card, own.mark)? * own.amount.0;
            }
            if !blocks {
                let ambassador_id = state
                    .factions
                    .iter()
                    .find(|seat| seat.seat_id == card.controller_seat)
                    .and_then(|seat| seat.ambassador_instance_id.as_deref())
                    .unwrap_or("");
                let ambassador = state.instances.get(ambassador_id);
                for bonus in character
                    .and_then(|character| character.ambassador_trait_bonuses.as_ref())
                    .into_iter()
                    .flatten()
                {
                    if bonus.ability != ability {
                        continue;
                    }
                    let Some(ambassador) = ambassador.filter(|ambassador| active(ambassador))
                    else {
                        continue;
                    };
                    let ambassador_definition = self.definition_of(ambassador)?;
                    if self.has_character_trait(
                        Some(ambassador),
                        ambassador_definition,
                        &bonus.r#trait,
                    )? {
                        total += bonus.amount.0;
                    }
                }
                if ability == AbilityName::Psi
                    && let Some(emperor) = character
                        .and_then(|character| character.psi_while_foreign_emperor_targeted)
                        .filter(|bonus| js::truthy_number(bonus.0))
                {
                    let mut targeted = false;
                    for conflict in &state.conflicts {
                        let Some(target) = state
                            .instances
                            .get(conflict.target_card_id.as_deref().unwrap_or(""))
                        else {
                            continue;
                        };
                        let Some(target_definition) = self.effective_catalog_definition(target)?
                        else {
                            continue;
                        };
                        if live_conflict(conflict)
                            && conflict.initiator_seat != card.controller_seat
                            && target_definition.primary_type == CardType::Character
                            && active(target)
                            && self.card_loyal_to(target, target_definition, Some("Centauri"))?
                            && self.has_character_trait(
                                Some(target),
                                target_definition,
                                "Emperor",
                            )?
                        {
                            targeted = true;
                            break;
                        }
                    }
                    if targeted {
                        total += emperor.0;
                    }
                }
            }
            for spec in character
                .and_then(|character| character.self_counted_bonuses.as_ref())
                .into_iter()
                .flatten()
            {
                if spec.ability != ability || (blocks && spec.amount.0 > 0.0) {
                    continue;
                }
                let mut count = 0usize;
                for member in state.instances.values() {
                    let Some(member_definition) = self.effective_catalog_definition(member)? else {
                        continue;
                    };
                    if !(spec.all_factions.unwrap_or(false)
                        || member.controller_seat == card.controller_seat)
                        || spec
                            .neutralized
                            .is_some_and(|neutralized| member.neutralized != neutralized)
                        || !active(member)
                        || !current_type_is(member, member_definition, CardType::Character)
                        || (spec.inner_circle.unwrap_or(false)
                            && member.zone != ZoneName::InnerCircle)
                    {
                        continue;
                    }
                    if let Some(race) = spec.race.as_deref().filter(|race| !race.is_empty())
                        && !self.card_loyal_to(member, member_definition, Some(race))?
                    {
                        continue;
                    }
                    if let Some(race) = spec.not_race.as_deref().filter(|race| !race.is_empty())
                        && self.card_loyal_to(member, member_definition, Some(race))?
                    {
                        continue;
                    }
                    if let Some(r#trait) = spec
                        .r#trait
                        .as_deref()
                        .filter(|r#trait| !r#trait.is_empty())
                        && !self.has_character_trait(Some(member), member_definition, r#trait)?
                    {
                        continue;
                    }
                    count += 1;
                }
                total += length(count) * spec.amount.0;
            }
        }
        if !blocks && is_character {
            for effect in self.active_agenda_policies(&card.controller_seat)? {
                let Some(member) = effect.home_council.as_ref().map(|council| &council.member)
                else {
                    continue;
                };
                if member.ability != ability
                    || (member.inner_circle_only.unwrap_or(false)
                        && card.zone != ZoneName::InnerCircle)
                {
                    continue;
                }
                if let Some(race) = member.race.as_deref().filter(|race| !race.is_empty())
                    && !self.card_loyal_to(card, definition, Some(race))?
                {
                    continue;
                }
                if let Some(traits) = member.traits.as_ref() {
                    let mut any = false;
                    for r#trait in traits {
                        if self.has_character_trait(Some(card), definition, r#trait)? {
                            any = true;
                            break;
                        }
                    }
                    if !any {
                        continue;
                    }
                }
                total += member.amount.0;
            }
            let mut council = 0.0;
            for rule in self.council_ambassador_policies(card)? {
                council += if rule.ability.is_some_and(|entry| entry == ability) {
                    rule.amount.map_or(0.0, |amount| amount.0)
                } else {
                    0.0
                };
            }
            total += council;
        }
        if !blocks && is_location && ability == AbilityName::Military {
            let mut bonus = 0.0;
            for effect in self.active_agenda_policies(&card.controller_seat)? {
                bonus += effect
                    .controlled_location_military
                    .map_or(0.0, |amount| amount.0);
            }
            total += bonus;
        }
        let own_trait_bonuses: Vec<&crate::model::TraitAbilityAmount> = character
            .map(|character| {
                character
                    .self_trait_ability_bonuses
                    .iter()
                    .flatten()
                    .chain(character.self_trait_ability_bonus.iter())
                    .collect()
            })
            .unwrap_or_default();
        for bonus in own_trait_bonuses {
            if bonus.ability == ability
                && !self.card_text_blanked(card)?
                && self.has_character_trait(Some(card), definition, &bonus.r#trait)?
                && !(blocks && bonus.amount.0 > 0.0)
            {
                total += bonus.amount.0;
            }
        }
        if let Some(bonus) = character.and_then(|character| character.ability_while.as_ref())
            && !self.card_text_blanked(card)?
            && !(blocks && bonus.amount.0 > 0.0)
        {
            total += self.ability_while_bonus(card, bonus, ability)?;
        }
        if !self.card_text_blanked(card)? {
            if let Some(inner) = character
                .and_then(|character| character.ability_per_inner_circle.as_ref())
                .filter(|inner| inner.ability == ability)
            {
                let mut count = 0usize;
                for member in state.instances.values() {
                    if member.zone != ZoneName::InnerCircle
                        || member.controller_seat != card.controller_seat
                    {
                        continue;
                    }
                    let Some(member_definition) = self.effective_catalog_definition(member)? else {
                        continue;
                    };
                    if member_definition.primary_type != CardType::Character {
                        continue;
                    }
                    if let Some(race) = inner.race.as_deref().filter(|race| !race.is_empty())
                        && !self.card_loyal_to(member, member_definition, Some(race))?
                    {
                        continue;
                    }
                    if let Some(r#trait) = inner
                        .r#trait
                        .as_deref()
                        .filter(|r#trait| !r#trait.is_empty())
                        && !self.has_character_trait(Some(member), member_definition, r#trait)?
                    {
                        continue;
                    }
                    count += 1;
                }
                total += length(count);
            }
            for modifier in character
                .and_then(|character| character.counted_ability_modifiers.as_ref())
                .into_iter()
                .flatten()
            {
                if modifier.ability != ability || (modifier.amount.0 > 0.0 && blocks) {
                    continue;
                }
                let mut count = 0usize;
                for member in state.instances.values() {
                    let member_definition = self.effective_catalog_definition(member)?;
                    let same_side = if modifier.other_faction.unwrap_or(false) {
                        member.controller_seat != card.controller_seat
                    } else {
                        member.controller_seat == card.controller_seat
                    };
                    if !same_side
                        || !active(member)
                        || (modifier.zone.is_some() && member.zone != ZoneName::InnerCircle)
                    {
                        continue;
                    }
                    let Some(member_definition) = member_definition
                        .filter(|definition| definition.primary_type == CardType::Character)
                    else {
                        continue;
                    };
                    if let Some(race) = modifier.race.as_deref().filter(|race| !race.is_empty())
                        && !self.card_loyal_to(member, member_definition, Some(race))?
                    {
                        continue;
                    }
                    if let Some(race) = modifier.not_race.as_deref().filter(|race| !race.is_empty())
                        && self.card_loyal_to(member, member_definition, Some(race))?
                    {
                        continue;
                    }
                    if let Some(r#trait) = modifier
                        .r#trait
                        .as_deref()
                        .filter(|r#trait| !r#trait.is_empty())
                        && !self.has_character_trait(Some(member), member_definition, r#trait)?
                    {
                        continue;
                    }
                    count += 1;
                }
                total += length(count) * modifier.amount.0;
            }
            if !blocks
                && ability == AbilityName::Leadership
                && character
                    .is_some_and(|character| character.babylon_fleet_leadership.unwrap_or(false))
            {
                let mut babylon = false;
                for id in led_fleet_ids(state, card) {
                    if let Some(fleet) = state.instances.get(id)
                        && babylon5_fleet(self.definition_of(fleet)?)
                    {
                        babylon = true;
                        break;
                    }
                }
                if babylon {
                    total += self.effective_babylon_influence()?.0;
                }
            }
            if !blocks {
                for spec in character
                    .and_then(|character| character.abilities_per_babylon_influence.as_ref())
                    .into_iter()
                    .flatten()
                {
                    if spec.ability == ability {
                        total += js::floor(self.effective_babylon_influence()?.0 / spec.per.0);
                    }
                }
            }
            if !blocks
                && let Some(babylon) = character
                    .and_then(|character| character.ability_per_babylon_influence.as_ref())
                    .filter(|babylon| babylon.ability == ability)
            {
                total += js::floor(self.effective_babylon_influence()?.0 / babylon.per.0);
            }
            if let Some(marks) = character
                .and_then(|character| character.ability_per_marks_in_play.as_ref())
                .filter(|marks| marks.ability == ability)
            {
                let mut count = 0.0;
                for seat in &state.factions {
                    count += self.faction_mark_count(seat, marks.mark)?;
                }
                total += js::floor(count / marks.per.0);
            }
        }
        for source in self.ability_modifier_sources(ability, SourceKind::Ready)? {
            if source.rotated || source.neutralized || !active(source) {
                continue;
            }
            let Some(source_definition) = self.effective_catalog_definition(source)? else {
                continue;
            };
            let aura = self
                .definition_behavior(source_definition)?
                .and_then(|behavior| {
                    behavior
                        .character
                        .as_ref()?
                        .ready_character_ability_aura
                        .clone()
                });
            if let Some(aura) = aura.filter(|aura| aura.ability == ability)
                && !self.card_text_blanked(source)?
                && is_character
                && self.card_loyal_to(card, definition, Some(&aura.printed_race))?
                && card.zone
                    == match aura.zone {
                        crate::model::CharacterBehaviorReadyCharacterAbilityAuraZone::Support => {
                            ZoneName::Support
                        }
                    }
            {
                total += aura.amount.0;
            }
        }
        // Passive text survives neutralization (C20); only live Inner Circle membership and text matter.
        if is_character && card.zone == ZoneName::InnerCircle {
            for source in self.ability_modifier_sources(ability, SourceKind::Inner)? {
                if source.zone != ZoneName::InnerCircle
                    || source.controller_seat != card.controller_seat
                {
                    continue;
                }
                let Some(source_definition) = self.effective_catalog_definition(source)? else {
                    continue;
                };
                let aura = self
                    .definition_behavior(source_definition)?
                    .and_then(|behavior| {
                        behavior
                            .character
                            .as_ref()?
                            .inner_circle_ability_aura
                            .clone()
                    });
                if let Some(aura) = aura.filter(|aura| aura.ability == ability)
                    && !self.card_text_blanked(source)?
                    && !self.has_character_trait(Some(card), definition, &aura.exclude_trait)?
                {
                    total += aura.amount.0;
                }
            }
        }
        // Attached permanent aftermaths (United Front), group ability auras, and agenda ambassador bonuses.
        let mut attached_psi_bonus = 0.0;
        for other in self.ability_modifier_sources(ability, SourceKind::Shared)? {
            if other.neutralized || !card_in_play(other) {
                continue;
            }
            let Some(other_definition) = self.effective_catalog_definition(other)? else {
                continue;
            };
            let other_behavior = self.definition_behavior_or_first(other_definition)?;
            let aftermath = other_behavior
                .as_ref()
                .and_then(|behavior| behavior.aftermath.as_deref());
            let enhancement = other_behavior
                .as_ref()
                .and_then(|behavior| behavior.enhancement.as_deref());
            let group = other_behavior
                .as_ref()
                .and_then(|behavior| behavior.group.as_deref());
            let agenda = other_behavior
                .as_ref()
                .and_then(|behavior| behavior.agenda.as_deref());
            let attached_here = other.attached_to.as_deref() == Some(card.id.as_str());
            if active(other)
                && let Some(aftermath) = aftermath
                && let Some(bonus) = aftermath.host_ability_while.as_ref()
                && (self.host_effect_applies(other, card)?
                    || aftermath.faction_aftermath.unwrap_or(false)
                        && self.is_controller_ambassador(card)
                        && self
                            .strict_faction_enhancement_seats(other)?
                            .contains(&card.controller_seat.as_str()))
                && !self.card_text_blanked(other)?
            {
                let amount = self.ability_while_bonus(card, bonus, ability)?;
                total += self.attached_ability_amount(card, &other.id, ability, amount)?;
            }
            if attached_here
                && other.converted_card_type == Some(EnhancementOrContingencyOrAftermath::Aftermath)
                && let Some(per) = aftermath
                    .and_then(|aftermath| aftermath.host_ability_penalty_per_margin)
                    .filter(|per| js::truthy_number(per.0))
                && !self.card_text_blanked(other)?
            {
                total -= js::floor(other.conversion_margin.unwrap_or(0) as f64 / per.0);
            }
            if self.host_effect_applies(other, card)?
                && let Some(bonus) = aftermath
                    .and_then(|aftermath| aftermath.host_ability_bonus.as_ref())
                    .filter(|bonus| bonus.ability == ability)
                && !blocks
                && !self.card_text_blanked(other)?
            {
                let amount =
                    self.attached_ability_amount(card, &other.id, ability, bonus.amount as f64)?;
                if ability == AbilityName::Psi && amount > 0.0 {
                    attached_psi_bonus += amount;
                } else {
                    total += amount;
                }
            }
            if attached_here && !blocks && !self.card_text_blanked(other)? {
                let amount = ability_of(
                    aftermath.and_then(|aftermath| aftermath.host_ability_bonuses.as_ref()),
                    ability,
                );
                total += self.attached_ability_amount(card, &other.id, ability, amount)?;
            }
            if self.host_effect_applies(other, card)?
                && aftermath.is_some_and(|aftermath| {
                    aftermath
                        .choose_ability_per_supporting_faction
                        .unwrap_or(false)
                })
                && let Some(development) = other.aftermath_development.as_ref()
                && development.host_generation == card.entry_generation
                && development.ability.is_some_and(|entry| entry == ability)
                && !blocks
                && !self.card_text_blanked(other)?
            {
                let amount = development.amount.map_or(0.0, |amount| amount.0);
                total += self.attached_ability_amount(card, &other.id, ability, amount)?;
            }
            if card_in_play(other) && !self.card_text_blanked(other)? {
                if is_character && active(card) {
                    if let Some(bonus) = enhancement
                        .and_then(|effect| effect.ambassador_all_abilities)
                        .filter(|bonus| js::truthy_number(bonus.0))
                        && (ability != AbilityName::Psi || total > 0.0)
                        && !blocks
                        && !other.neutralized
                        && self.is_controller_ambassador(card)
                        && self
                            .strict_faction_enhancement_seats(other)?
                            .contains(&card.controller_seat.as_str())
                    {
                        total += bonus.0;
                    }
                    if let Some(bonus) = enhancement
                        .and_then(|effect| effect.faction_character_ability.as_ref())
                        .filter(|bonus| bonus.ability == ability)
                        && (!blocks || bonus.amount < 0)
                        && !other.neutralized
                        && self
                            .strict_faction_enhancement_seats(other)?
                            .contains(&card.controller_seat.as_str())
                    {
                        total += bonus.amount as f64;
                    }
                    for aura in group
                        .and_then(|group| group.character_ability_auras.as_ref())
                        .into_iter()
                        .flatten()
                    {
                        if (blocks && aura.amount.0 > 0.0)
                            || (aura.scope.is_none()
                                && other.controller_seat != card.controller_seat)
                            || !aura.abilities.iter().any(|entry| *entry == ability)
                        {
                            continue;
                        }
                        if let Some(race) =
                            aura.printed_race.as_deref().filter(|race| !race.is_empty())
                            && !self.card_loyal_to(card, definition, Some(race))?
                        {
                            continue;
                        }
                        if let Some(needs) = aura.traits_any.as_ref() {
                            let mut any = false;
                            for need in needs {
                                if self.has_character_trait(Some(card), definition, need)? {
                                    any = true;
                                    break;
                                }
                            }
                            if !any {
                                continue;
                            }
                        }
                        if aura.while_controller_target_of_war.unwrap_or(false)
                            && !state.conflicts.iter().any(|conflict| {
                                conflict.war
                                    && live_conflict(conflict)
                                    && (conflict.target_faction_seat.as_deref()
                                        == Some(card.controller_seat.as_str())
                                        || conflict
                                            .target_location_id
                                            .as_deref()
                                            .filter(|id| !id.is_empty())
                                            .and_then(|id| state.instances.get(id))
                                            .is_some_and(|location| {
                                                location.controller_seat == card.controller_seat
                                            })
                                        || conflict
                                            .target_card_id
                                            .as_deref()
                                            .filter(|id| !id.is_empty())
                                            .and_then(|id| state.instances.get(id))
                                            .is_some_and(|target| {
                                                target.controller_seat == card.controller_seat
                                            }))
                            })
                        {
                            continue;
                        }
                        total += aura.amount.0;
                    }
                }
                if is_character && active(card) {
                    if group.is_some_and(|group| group.family_zathras.unwrap_or(false))
                        && !other.neutralized
                        && !blocks
                        && is_current_zathras_character(card, Some(definition))
                        && self.suppressed_state_ability(card, definition, ability, |behavior| {
                            behavior
                                .group
                                .as_ref()
                                .is_some_and(|group| group.family_zathras.unwrap_or(false))
                        })? > 0.0
                    {
                        let mut count = 0usize;
                        for member in state.instances.values() {
                            if member.id != card.id
                                && active(member)
                                && is_current_zathras_character(
                                    member,
                                    self.effective_catalog_definition(member)?,
                                )
                            {
                                count += 1;
                            }
                        }
                        total += length(count);
                    }
                    if let Some(psi_aura) = group.and_then(|group| group.psi_per_mark_aura.as_ref())
                        && ability == AbilityName::Psi
                        && !blocks
                    {
                        let marks = if self.card_loyal_to(card, definition, Some(&psi_aura.race))? {
                            self.character_mark_count(card, psi_aura.mark)?
                        } else {
                            0.0
                        };
                        let ambassador = if self.has_character_trait(
                            Some(card),
                            definition,
                            &psi_aura.ambassador_trait,
                        )? {
                            psi_aura.ambassador_bonus.0
                        } else {
                            0.0
                        };
                        total += marks + ambassador;
                    }
                    for aura in group
                        .and_then(|group| group.counted_character_auras.as_ref())
                        .into_iter()
                        .flatten()
                    {
                        if let Some(r#trait) = aura
                            .recipient_trait
                            .as_deref()
                            .filter(|r#trait| !r#trait.is_empty())
                            && !self.has_character_trait(Some(card), definition, r#trait)?
                        {
                            continue;
                        }
                        if aura
                            .recipient_names
                            .as_ref()
                            .is_some_and(|names| !names.contains(&definition.name))
                            || (blocks && aura.amount.0 > 0.0)
                            || ability == AbilityName::Military
                        {
                            continue;
                        }
                        let mut count = 0usize;
                        for member in state.instances.values() {
                            if !active(member) {
                                continue;
                            }
                            let member_definition = self.definition_of(member)?;
                            if self.has_character_trait(
                                Some(member),
                                member_definition,
                                &aura.count_trait,
                            )? {
                                count += 1;
                            }
                        }
                        if aura.nonzero_only.unwrap_or(false)
                            && self.suppressed_state_ability(
                                card,
                                definition,
                                ability,
                                |behavior| {
                                    behavior.group.as_deref().is_some_and(|group| {
                                        group.counted_character_auras.is_some()
                                    })
                                },
                            )? <= 0.0
                        {
                            continue;
                        }
                        total += length(count) * aura.amount.0;
                    }
                }
                if let Some(inner) = agenda
                    .and_then(|agenda| agenda.inner_circle_ability_bonus.as_ref())
                    .filter(|inner| inner.ability == ability)
                    && other.zone == ZoneName::Agenda
                    && !other.face_down
                    && other.controller_seat == card.controller_seat
                    && is_character
                    && card.zone == ZoneName::InnerCircle
                    && !(blocks && inner.amount > 0)
                {
                    total += inner.amount as f64;
                }
                if let Some(bonus) = agenda
                    .and_then(|agenda| agenda.controlled_characters_ability_bonus.as_ref())
                    .filter(|bonus| bonus.ability == ability)
                    && other.zone == ZoneName::Agenda
                    && !other.face_down
                    && other.controller_seat == card.controller_seat
                    && is_character
                    && active(card)
                    && !(blocks && bonus.amount > 0)
                {
                    total += bonus.amount as f64;
                }
                if let Some(aura) = group.and_then(|group| group.ability_aura.as_ref())
                    && aura.ability == ability
                    && other.controller_seat == card.controller_seat
                    && is_character
                {
                    if let Some(race) = aura.printed_race.as_deref().filter(|race| !race.is_empty())
                        && !self.card_loyal_to(card, definition, Some(race))?
                    {
                        continue;
                    }
                    if let Some(minimum) = aura.min_printed_ability
                        && ability_of(Some(&definition.printed_abilities), ability) < minimum.0
                    {
                        continue;
                    }
                    total += aura.amount.0;
                }
            }
            let group_bonus = group.and_then(|group| group.ambassador_ability_bonus.as_ref());
            if (other.zone == ZoneName::Agenda
                || (group_bonus.is_some() && active(other) && !other.neutralized))
                && other.controller_seat == card.controller_seat
                && !other.suppressed
                && !self.host_blanked_by_attachment(other)?
            {
                let bonus = match agenda.and_then(|agenda| agenda.ambassador_ability_bonus.as_ref())
                {
                    Some(bonus) => Some(bonus),
                    None if !blocks && !self.card_text_blanked(other)? => group_bonus,
                    None => None,
                };
                if let Some(bonus) = bonus
                    && bonus.ability == ability
                    && is_character
                    && state.factions.iter().any(|seat| {
                        seat.ambassador_instance_id.as_deref() == Some(card.id.as_str())
                            && seat.seat_id == card.controller_seat
                    })
                {
                    total += bonus.amount as f64;
                }
            }
        }
        if ability == AbilityName::Military && is_fleet {
            total = self.fleet_military(card, definition, fleet, blocks, total)?;
        }
        let mut council_reduction = 0.0;
        let mut council_minimum = 0.0;
        for attached in self.effect_attachments(Some(&card.id))? {
            if !self.host_effect_applies(attached, card)?
                || attached.neutralized
                || !active(attached)
            {
                continue;
            }
            let Some(attached_definition) = self.effective_catalog_definition(attached)? else {
                continue;
            };
            let behavior = if attached.face_down || self.card_text_blanked(attached)? {
                None
            } else {
                self.definition_behavior_or_first(attached_definition)?
            };
            let Some(enhancement) = behavior
                .as_ref()
                .and_then(|behavior| behavior.enhancement.as_deref())
            else {
                continue;
            };
            if !blocks
                && enhancement.response_policy == Some(ResponseCardPolicy::WhyHere)
                && (!(ability == AbilityName::Psi || ability == AbilityName::Military) || total > 0.0)
            {
                total += self.attached_ability_amount(card, &attached.id, ability, 5.0)?;
            }
            if !blocks
                && let Some(per_mark) = enhancement.host_all_abilities_per_mark.as_ref()
                && (ability != AbilityName::Psi || total > 0.0)
            {
                let amount =
                    self.character_mark_count(card, per_mark.mark)? * per_mark.amount as f64;
                total += self.attached_ability_amount(card, &attached.id, ability, amount)?;
            }
            let selected = attached
                .host_ability_selection
                .as_ref()
                .is_some_and(|selection| {
                    selection.ability == ability
                        && selection.host_generation == card.entry_generation
                });
            if !blocks
                && let Some(bonus) = enhancement
                    .host_chosen_nonzero_ability_bonus
                    .filter(|bonus| js::truthy_number(bonus.0))
                && selected
            {
                total += self.attached_ability_amount(card, &attached.id, ability, bonus.0)?;
            }
            if !blocks
                && let Some(bonus) = enhancement
                    .host_highest_ability_bonus
                    .filter(|bonus| js::truthy_number(bonus.0))
                && selected
            {
                total += self.attached_ability_amount(card, &attached.id, ability, bonus.0)?;
            }
            if !blocks
                && enhancement
                    .initiative_ability_snapshot
                    .as_ref()
                    .is_some_and(|snapshot| snapshot.ability == ability)
                && let Some(snapshot) = attached
                    .host_ability_snapshot
                    .as_ref()
                    .filter(|snapshot| snapshot.host_generation == card.entry_generation)
            {
                total += self.attached_ability_amount(
                    card,
                    &attached.id,
                    ability,
                    snapshot.amount as f64,
                )?;
            }
            if ability == AbilityName::Diplomacy
                && enhancement.host_diplomacy_per_council_no.unwrap_or(false)
            {
                total -= counter(attached, "councilNo");
            }
            if !blocks
                && attached.converted_card_type
                    == Some(EnhancementOrContingencyOrAftermath::Enhancement)
                && let Some(ready) = enhancement
                    .ready_host_counter
                    .as_ref()
                    .filter(|ready| ready.ability == ability)
            {
                let amount = js::min(ready.maximum.0, counter(card, &ready.name));
                total += self.attached_ability_amount(card, &attached.id, ability, amount)?;
            }
            if !blocks
                && let Some(shadow) = enhancement
                    .host_bonus_when_shadow_targeted
                    .as_ref()
                    .filter(|shadow| shadow.ability == ability)
            {
                let mut targeted = false;
                for conflict in &state.conflicts {
                    if !live_conflict(conflict)
                        || !(conflict.target_location_id.as_deref() == Some(card.id.as_str())
                            || conflict.target_card_id.as_deref() == Some(card.id.as_str()))
                        || !same_entry(conflict.target_card_generation, card)
                    {
                        continue;
                    }
                    let marks = get_behavior(Some(&conflict.behavior_id))?.and_then(|behavior| {
                        behavior.conflict.as_deref()?.require_faction_marks.clone()
                    });
                    if marks.is_some_and(|marks| marks.mark == MarkName::Shadow && marks.amount > 0)
                    {
                        targeted = true;
                        break;
                    }
                }
                if targeted {
                    total += self.attached_ability_amount(
                        card,
                        &attached.id,
                        ability,
                        shadow.amount as f64,
                    )?;
                }
            }
            if !blocks
                && let Some(targeted) = enhancement
                    .host_ability_when_faction_targeted
                    .as_ref()
                    .filter(|targeted| targeted.ability == ability)
            {
                let seat = if targeted.faction
                    == EnhancementBehaviorHostAbilityWhenFactionTargetedFaction::Source
                {
                    &attached.controller_seat
                } else {
                    &card.controller_seat
                };
                if state.conflicts.iter().any(|conflict| {
                    live_conflict(conflict)
                        && conflict.r#type == targeted.conflict_type
                        && conflict_targets_controller(state, conflict, seat)
                }) {
                    total += self.attached_ability_amount(
                        card,
                        &attached.id,
                        ability,
                        targeted.amount.0,
                    )?;
                }
            }
            if attached.council_penalty_active.unwrap_or(false)
                && let Some(penalty) = enhancement
                    .council_host_penalty
                    .as_ref()
                    .filter(|penalty| penalty.ability == ability)
            {
                council_reduction +=
                    js::ceil(self.effective_babylon_influence()?.0 / penalty.per.0);
                council_minimum = js::max(council_minimum, penalty.minimum.0);
            }
            if let Some(scaled) = enhancement
                .host_ability_per_babylon_influence
                .as_ref()
                .filter(|scaled| scaled.ability == ability)
            {
                let amount =
                    scaled.base.0 + js::floor(self.effective_babylon_influence()?.0 / scaled.per.0);
                total += self.attached_ability_amount(card, &attached.id, ability, amount)?;
            }
            let host_abilities: Vec<&crate::model::AbilityAmount> =
                match enhancement.host_abilities.as_ref() {
                    Some(list) if !list.is_empty() => list.iter().collect(),
                    _ => enhancement.host_ability.iter().collect(),
                };
            let require_psi = enhancement.host_ability_require_printed_psi;
            for host_ability in host_abilities {
                let floor_skip = js::truthy_number(floor_value)
                    && ability == AbilityName::Psi
                    && require_psi.is_some_and(|required| required.0 == 0.0);
                let ready_ok = !enhancement
                    .host_ability_requires_ready_source
                    .unwrap_or(false)
                    || !attached.rotated;
                let printed_ok = require_psi.is_none_or(|required| {
                    ability_of(Some(&definition.printed_abilities), AbilityName::Psi)
                        + ability_of(Some(&card.printed_delta), AbilityName::Psi)
                        == required.0
                });
                if !floor_skip && ready_ok && host_ability.ability == ability && printed_ok {
                    total += self.attached_ability_amount(
                        card,
                        &attached.id,
                        ability,
                        host_ability.amount as f64,
                    )?;
                }
            }
        }
        if !blocks && is_character && active(card) {
            let printed: Vec<AbilityName> = [
                AbilityName::Diplomacy,
                AbilityName::Intrigue,
                AbilityName::Military,
                AbilityName::Psi,
                AbilityName::Leadership,
            ]
            .into_iter()
            .filter(|key| {
                definition
                    .printed_abilities
                    .get(*key)
                    .is_some_and(|value| value > 0)
            })
            .collect();
            if printed.len() == 1 && printed.first().is_some_and(|only| *only == ability) {
                let mut best = 0.0;
                for (source, effect) in self.table_enhancements()? {
                    let Some(roles) = effect.racial_single_ability_roles.as_ref() else {
                        continue;
                    };
                    let Some(host) = state
                        .instances
                        .get(source.attached_to.as_deref().unwrap_or(""))
                    else {
                        continue;
                    };
                    let Some(host_definition) = self.effective_catalog_definition(host)? else {
                        continue;
                    };
                    if host_definition.primary_type != CardType::Location || !active(host) {
                        continue;
                    }
                    let race = self.effective_race(card, definition)?;
                    if !self.card_loyal_to(host, host_definition, race.as_deref())? {
                        continue;
                    }
                    let mut named = false;
                    for role in &roles.roles {
                        if word_in(&definition.name, role)? {
                            named = true;
                            break;
                        }
                    }
                    if named {
                        best = js::max(best, roles.amount.0);
                    }
                }
                total += best;
            }
        }
        if !blocks
            && ability == AbilityName::Diplomacy
            && is_character
            && state.phase == PhaseName::Resolution
        {
            let mut found = None;
            for conflict in &state.conflicts {
                if Some(conflict.id.as_str()) == state.resolving_conflict_id.as_deref()
                    && !conflict.complete_support_finished.unwrap_or(false)
                    && !conflict.declaration_blanked_at_reveal.unwrap_or(false)
                    && conflict.status != ConflictStateStatus::Canceled
                    && get_behavior(Some(&conflict.behavior_id))?
                        .and_then(|behavior| behavior.conflict.as_deref()?.resolution_package)
                        == Some(ConflictBehaviorResolutionPackage::CompleteSupport)
                {
                    found = Some(conflict);
                    break;
                }
            }
            if let Some(conflict) = found
                && active(card)
            {
                let race = state
                    .factions
                    .iter()
                    .find(|seat| seat.seat_id == conflict.initiator_seat)
                    .map(|seat| seat.race.as_str());
                if self.loyal_to_race(card, definition, race)? {
                    total += 1.0;
                }
            }
        }
        if !blocks
            && ability == AbilityName::Diplomacy
            && is_character
            && state.phase == PhaseName::Resolution
            && self
                .effective_loyalties(card, definition)?
                .iter()
                .any(|race| matches!(race.as_deref(), Some("Narn" | "Centauri")))
        {
            let mut found = None;
            for conflict in &state.conflicts {
                if Some(conflict.id.as_str()) == state.resolving_conflict_id.as_deref()
                    && conflict.status != ConflictStateStatus::Canceled
                    && !conflict.declaration_blanked_at_reveal.unwrap_or(false)
                    && get_behavior(Some(&conflict.behavior_id))?
                        .and_then(|behavior| behavior.conflict.as_deref()?.civic_outcome)
                        == Some(ConflictBehaviorCivicOutcome::Euphrates)
                {
                    found = Some(conflict);
                    break;
                }
            }
            if found.is_some_and(|conflict| {
                conflict.commitments.iter().any(|entry| {
                    entry.instance_id == card.id
                        && same_entry(entry.entry_generation, card)
                        && action_active(state, entry.card_action_id.as_deref())
                })
            }) {
                total += 2.0;
            }
        }
        // R2:p12:e12: tied highest abilities receive no Abyss bonus.
        let abyss_guard = format!("abyss:{}", card.id);
        let abyss = |policy: &&crate::model::ParticipationPolicies| {
            policy.kind == ParticipationPolicyKind::Abyss
                && policy.turn == state.turn
                && policy.actor_seat == card.controller_seat
                && action_active(state, policy.card_action_id.as_deref())
        };
        if !blocks
            && state
                .participation_policies
                .iter()
                .flatten()
                .any(|policy| abyss(&policy))
            && is_character
            && !checking_has(checking, &abyss_guard)
            && (self.has_character_trait(Some(card), definition, "Nightwatch")?
                || self.has_character_trait(Some(card), definition, "Psi Corps")?)
            && state.conflicts.iter().any(|conflict| {
                live_conflict(conflict)
                    && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == card.id
                            && same_entry(entry.entry_generation, card)
                            && action_active(state, entry.card_action_id.as_deref())
                            && (entry.role != CommitmentRole::Leader
                                || led_fleet_ids(state, card).iter().any(|id| {
                                    conflict
                                        .commitments
                                        .iter()
                                        .any(|other| other.instance_id == *id)
                                }))
                    })
            })
        {
            let copies = state
                .participation_policies
                .iter()
                .flatten()
                .filter(abyss)
                .count();
            if copies > 0 {
                let check = with_guard(checking, abyss_guard.clone());
                let values = self.survey(card, definition, &ABILITIES, &check)?;
                let leaders = Self::survey_leaders(&values);
                if leaders.len() == 1 && leaders.first().is_some_and(|only| *only == ability) {
                    let mut count = 0usize;
                    for member in state.instances.values() {
                        if member.zone != ZoneName::InnerCircle
                            || member.controller_seat != card.controller_seat
                        {
                            continue;
                        }
                        let member_definition = self.definition_of(member)?;
                        if self.has_character_trait(
                            Some(member),
                            member_definition,
                            "Nightwatch",
                        )? {
                            count += 1;
                        }
                    }
                    total += length(copies) * length(count);
                }
            }
        }
        if !blocks && active(card) && ability == AbilityName::Military && is_fleet {
            for source in self
                .active_stat_sources()
                .filter(|source| card_in_play(source))
            {
                if source.rotated
                    || source.neutralized
                    || !active(source)
                    || self.card_text_blanked(source)?
                {
                    continue;
                }
                let aura = self
                    .card_behavior(source)?
                    .and_then(|behavior| behavior.fleet.as_deref()?.ready_fleet_aura.clone());
                if let Some(aura) = aura
                    && self.card_loyal_to(card, definition, Some(&aura.race))?
                {
                    total += aura.amount.0;
                }
            }
            for source in self
                .active_stat_sources()
                .filter(|source| card_in_play(source))
            {
                if self
                    .same_side_fleet_peers(source)?
                    .iter()
                    .any(|peer| peer.id == card.id)
                {
                    let amount = self
                        .card_behavior(source)?
                        .and_then(|behavior| {
                            behavior
                                .fleet
                                .as_ref()?
                                .same_side_fleet_aura
                                .as_ref()
                                .map(|aura| aura.amount)
                        })
                        .ok_or(EngineError::Invariant(
                            "sameSideFleetAura: a peer source without the aura",
                        ))?;
                    total += amount.0;
                }
            }
        }
        if !blocks && total > 0.0 && is_character && state.phase == PhaseName::Resolution {
            let conflict = state.conflicts.iter().find(|conflict| {
                Some(conflict.id.as_str()) == state.resolving_conflict_id.as_deref()
                    && live_conflict(conflict)
            });
            if let Some(conflict) = conflict
                && conflict.initiator_seat == card.controller_seat
                && conflict.commitments.iter().any(|entry| {
                    entry.instance_id == card.id
                        && same_entry(entry.entry_generation, card)
                        && action_active(state, entry.card_action_id.as_deref())
                })
            {
                for (source, effect) in self.table_enhancements()? {
                    if let Some(bonus) = effect.resolution_participant_nonzero_bonus.as_ref()
                        && self
                            .strict_faction_enhancement_seats(source)?
                            .contains(&card.controller_seat.as_str())
                        && self.has_character_trait(Some(card), definition, &bonus.r#trait)?
                    {
                        total +=
                            bonus.amount.0 + self.character_mark_count(card, bonus.per_mark)?;
                    }
                }
            }
        }
        let printed_psi = ability_of(Some(&definition.printed_abilities), AbilityName::Psi)
            + ability_of(Some(&card.printed_delta), AbilityName::Psi);
        if !js::truthy_number(floor_value)
            && ability == AbilityName::Psi
            && printed_psi <= 0.0
            && total > 0.0
        {
            let mut existing = 0.0;
            for modifier in &card.continuous {
                if modifier.ability == AbilityName::Psi
                    && modifier.requires_existing_psi.unwrap_or(false)
                    && !modifier.after_modifiers.unwrap_or(false)
                    && self.continuous_active(modifier)?
                {
                    existing += modifier.amount as f64;
                }
            }
            total += existing;
        }
        if attached_psi_bonus > 0.0 && total > 0.0 && !card.zeroed {
            total += attached_psi_bonus;
        }
        if !blocks
            && ability == AbilityName::Psi
            && total > 0.0
            && state.conflicts.iter().any(|conflict| {
                live_conflict(conflict)
                    && state
                        .factions
                        .iter()
                        .find(|seat| seat.seat_id == conflict.initiator_seat)
                        .is_some_and(|seat| seat.psi_corps)
                    && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == card.id
                            && entry.role == CommitmentRole::Oppose
                            && same_entry(entry.entry_generation, card)
                            && action_active(state, entry.card_action_id.as_deref())
                    })
            })
        {
            for (source, effect) in self.table_enhancements()? {
                if source.attached_to.as_deref() == Some(card.id.as_str())
                    && let Some(bonus) = effect
                        .host_psi_opposing_corps_faction
                        .filter(|bonus| js::truthy_number(bonus.0))
                {
                    total += self.attached_ability_amount(card, &source.id, ability, bonus.0)?;
                }
            }
        }
        if !blocks && ability == AbilityName::Diplomacy {
            for (source, effect) in self.table_enhancements()? {
                if source.attached_to.as_deref() == Some(card.id.as_str())
                    && effect.host_diplomacy_per_council_yes.unwrap_or(false)
                {
                    total += 1.0 + counter(source, "councilYes");
                }
            }
        }
        if !blocks && total > 0.0 {
            for (source, effect) in self.table_enhancements()? {
                if source.attached_to.as_deref() == Some(card.id.as_str())
                    && source.converted_card_type
                        == Some(EnhancementOrContingencyOrAftermath::Enhancement)
                    && let Some(bonus) = effect
                        .nonzero_ability_bonus
                        .filter(|bonus| js::truthy_number(bonus.0))
                {
                    total += self.attached_ability_amount(card, &source.id, ability, bonus.0)?;
                }
            }
        }
        if !blocks && total > 0.0 && is_character && active(card) {
            for policy in self.active_agenda_policies(&card.controller_seat)? {
                if let Some(bonus) = policy.character_trait_nonzero_bonus.as_ref()
                    && self.has_character_trait(Some(card), definition, &bonus.r#trait)?
                {
                    total += bonus.amount.0;
                }
            }
        }
        if !blocks
            && (ability != AbilityName::Psi || total > 0.0)
            && (ability != AbilityName::Military
                || is_fleet
                || definition.printed_abilities.military.is_some())
        {
            for conflict in &state.conflicts {
                let feint = conflict.feint_first.as_ref().is_some_and(|first| {
                    first.id == card.id && first.generation == card.entry_generation
                });
                if live_conflict(conflict)
                    && feint
                    && state.feint_duties.iter().flatten().any(|duty| {
                        Some(duty.id.as_str()) == conflict.feint_duty_id.as_deref()
                            && !duty.canceled.unwrap_or(false)
                    })
                    && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == card.id
                            && entry.role == CommitmentRole::Support
                            && same_entry(entry.entry_generation, card)
                            && action_active(state, entry.card_action_id.as_deref())
                    })
                {
                    total += 5.0;
                }
            }
        }
        if let Some(all) =
            character.and_then(|character| character.all_abilities_while_conflict_trait.as_ref())
            && !blocks
            && ability != AbilityName::Military
            && (ability != AbilityName::Psi || total > 0.0)
            && !self.card_text_blanked(card)?
        {
            let bonus = WhileBonus {
                conflict_bold_trait: Some(all.r#trait.as_str())
                    .filter(|r#trait| !r#trait.is_empty()),
                any_participation_role: true,
                ..WhileBonus::default()
            };
            if self.while_bonus_applies(card, &bonus)? {
                total += all.amount.0;
            }
        }
        if !blocks {
            for policy in state.participation_policies.iter().flatten() {
                if policy.turn != state.turn || policy.actor_seat != card.controller_seat {
                    continue;
                }
                let conflict = state.conflicts.iter().find(|conflict| {
                    Some(conflict.id.as_str()) == policy.conflict_id.as_deref()
                        && conflict.status != ConflictStateStatus::Canceled
                });
                let members: Vec<&crate::model::Commitment> = conflict
                    .map(|conflict| {
                        conflict
                            .commitments
                            .iter()
                            .filter(|entry| {
                                state
                                    .instances
                                    .get(&entry.instance_id)
                                    .is_some_and(|target| {
                                        active(target)
                                            && same_entry(entry.entry_generation, target)
                                            && action_active(state, entry.card_action_id.as_deref())
                                            && (entry.role != CommitmentRole::Leader
                                                || match entry
                                                    .leading_fleet_id
                                                    .as_deref()
                                                    .filter(|id| !id.is_empty())
                                                {
                                                    None => true,
                                                    Some(id) => {
                                                        led_fleet_ids(state, target).contains(&id)
                                                    }
                                                })
                                    })
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                if !members.iter().any(|entry| entry.instance_id == card.id) {
                    continue;
                }
                if policy.kind == ParticipationPolicyKind::LeadershipRisk
                    && is_character
                    && ability == AbilityName::Leadership
                {
                    total += 2.0;
                }
                if policy.kind == ParticipationPolicyKind::RacialFleetBonus
                    && is_fleet
                    && ability == AbilityName::Military
                {
                    let mut races: Vec<String> = Vec::new();
                    for entry in &members {
                        let Some(member) = state.instances.get(&entry.instance_id) else {
                            continue;
                        };
                        let is_member_fleet = self
                            .effective_catalog_definition(member)?
                            .is_some_and(|definition| definition.primary_type == CardType::Fleet);
                        if !is_member_fleet {
                            continue;
                        }
                        let member_definition = self.definition_of(member)?;
                        if let Some(race) = self.effective_race(member, member_definition)?
                            && !race.is_empty()
                            && race != "Neutral"
                            && race != "None"
                            && !races.contains(&race)
                        {
                            races.push(race);
                        }
                    }
                    if races.len() < 3 {
                        total += 2.0;
                    }
                }
            }
        }
        if !blocks {
            total += self.marked_supporter_opposition_bonus(card, ability)?;
        }
        total -= js::min(council_reduction, js::max(0.0, total - council_minimum));
        let mut after = 0.0;
        for modifier in &card.continuous {
            if modifier.after_modifiers.unwrap_or(false)
                && modifier.ability == ability
                && self.continuous_active(modifier)?
            {
                after += self.attached_ability_amount(
                    card,
                    &modifier.source_id,
                    ability,
                    modifier.amount as f64,
                )?;
            }
        }
        total += after;
        for source in self.attached_cards(&card.id) {
            if source.converted_card_type != Some(EnhancementOrContingencyOrAftermath::Aftermath) {
                continue;
            }
            let Some(selection) = source.host_ability_selection.as_ref() else {
                continue;
            };
            let Some(snapshot) = source.host_ability_snapshot.as_ref() else {
                continue;
            };
            if selection.ability == ability
                && selection.host_generation == card.entry_generation
                && snapshot.host_generation == card.entry_generation
                && self
                    .card_behavior(source)?
                    .and_then(|behavior| behavior.conflict.as_deref()?.target_conversion)
                    == Some(ConflictBehaviorTargetConversion::Hole)
                && !self.card_text_blanked(source)?
            {
                total += self.attached_ability_amount(
                    card,
                    &source.id,
                    ability,
                    snapshot.amount as f64,
                )?;
            }
        }
        for rule in state.turn_rules.iter().flatten() {
            if rule.kind != TurnRuleKind::HalveSponsoredAbilities
                || rule.start_turn > state.turn
                || rule.end_turn < state.turn
                || !action_active(state, rule.card_action_id.as_deref())
            {
                continue;
            }
            let receipt = rule
                .sponsored_ability_reductions
                .iter()
                .flatten()
                .find(|entry| entry.id == card.id && entry.generation == card.entry_generation);
            total += ability_of(receipt.map(|receipt| &receipt.amounts), ability);
        }
        if is_character && active(card) {
            for effect in state.mark_ability_effects.iter().flatten() {
                if effect.canceled.unwrap_or(false)
                    || effect.turn != state.turn
                    || effect.target_id != card.id
                    || effect.target_generation != card.entry_generation
                    || (effect.amount > 0
                        && (blocks || (ability == AbilityName::Psi && total <= 0.0)))
                {
                    continue;
                }
                total += self.character_mark_count(card, effect.mark)? * effect.amount as f64;
            }
        }
        if !state.isa.exists || !state.isa.members.contains(&card.controller_seat) {
            for conflict in &state.conflicts {
                if !live_conflict(conflict)
                    || conflict.declaration_blanked_at_reveal.unwrap_or(false)
                {
                    continue;
                }
                let allies = get_behavior(Some(&conflict.behavior_id))?
                    .and_then(|behavior| behavior.conflict.as_deref()?.council_policy)
                    == Some(EffectOpObject70Kind::Allies);
                if allies
                    && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == card.id
                            && same_entry(entry.entry_generation, card)
                            && action_active(state, entry.card_action_id.as_deref())
                    })
                {
                    total = js::ceil(total / 2.0);
                }
            }
        }
        // This is an ongoing ability multiplier, not a resolution-only contribution bonus.
        if !blocks
            && character.is_some_and(|character| {
                character
                    .double_abilities_when_target_participant
                    .unwrap_or(false)
            })
            && !self.card_text_blanked(card)?
            && state.conflicts.iter().any(|conflict| {
                live_conflict(conflict)
                    && conflict.target_card_id.as_deref() == Some(card.id.as_str())
                    && same_entry(conflict.target_card_generation, card)
                    && conflict.commitments.iter().any(|entry| {
                        entry.instance_id == card.id
                            && same_entry(entry.entry_generation, card)
                            && action_active(state, entry.card_action_id.as_deref())
                    })
            })
        {
            total *= 2.0;
        }
        if !blocks
            && is_character
            && active(card)
            && self.has_character_trait(Some(card), definition, "Ranger")?
        {
            let mut eyes = false;
            for seat in &state.factions {
                if self
                    .active_agenda_policies(&seat.seat_id)?
                    .iter()
                    .any(|policy| {
                        policy.condition_agenda == Some(AgendaBehaviorConditionAgenda::Eyes)
                    })
                {
                    eyes = true;
                    break;
                }
            }
            let guard = format!("eyes-highest:{}", card.id);
            if eyes && !checking_has(checking, &guard) {
                let check = with_guard(checking, guard);
                let keys = [
                    AbilityName::Diplomacy,
                    AbilityName::Intrigue,
                    AbilityName::Psi,
                    AbilityName::Leadership,
                    AbilityName::Military,
                ];
                let values = self.survey(card, definition, &keys, &check)?;
                let best = js::max_of(values.iter().map(|(_, value)| *value));
                if values
                    .iter()
                    .any(|(key, value)| *key == ability && *value == best)
                    && (ability != AbilityName::Psi
                        || self.base_ability(card, definition, AbilityName::Psi)? > 0.0)
                {
                    total += 2.0;
                }
            }
        }
        if total > 0.0
            && !blocks
            && (current_type_is(card, definition, CardType::Character)
                || current_type_is(card, definition, CardType::Fleet))
        {
            for source in state.instances.values() {
                if source.controller_seat == card.controller_seat
                    && source.converted_card_type
                        == Some(EnhancementOrContingencyOrAftermath::Aftermath)
                    && active(source)
                    && !source.face_down
                    && !self.card_text_blanked(source)?
                    && self
                        .card_behavior(source)?
                        .and_then(|behavior| behavior.conflict.as_deref()?.late_conflict_kind)
                        == Some(ConflictBehaviorLateConflictKind::Tyranny)
                {
                    total += 1.0;
                }
            }
        }
        if !blocks && is_character && active(card) {
            let seat = state
                .factions
                .iter()
                .find(|seat| seat.seat_id == card.controller_seat);
            let agenda = self.active_agenda_policies(&card.controller_seat)?;
            let ambassador = seat.is_some_and(|seat| {
                seat.ambassador_instance_id.as_deref() == Some(card.id.as_str())
            });
            if ambassador && total > 0.0 {
                let count = agenda
                    .iter()
                    .filter(|policy| policy.ongoing_policy == Some(OngoingCardPolicy::MasterAll))
                    .count();
                total += 2.0 * length(count);
            }
            if ambassador
                && ability == AbilityName::Diplomacy
                && state.conflicts.iter().any(|conflict| {
                    live_conflict(conflict)
                        && conflict_targets_seat(state, conflict, &card.controller_seat)
                        && conflict.commitments.iter().any(|entry| {
                            entry.instance_id == card.id
                                && entry.role == CommitmentRole::Oppose
                                && same_entry(entry.entry_generation, card)
                                && action_active(state, entry.card_action_id.as_deref())
                        })
                })
            {
                let mut bonus = 0.0;
                for policy in &agenda {
                    bonus += policy
                        .ambassador_opposition_diplomacy
                        .map_or(0.0, |amount| amount.0);
                }
                total += bonus;
            }
            if ambassador
                && ability == AbilityName::Leadership
                && controller_at_war(state, &card.controller_seat)
            {
                let count = agenda
                    .iter()
                    .filter(|policy| policy.total_war.unwrap_or(false))
                    .count();
                total += 2.0 * length(count);
            }
            let mut bonus = 0.0;
            for policy in &agenda {
                bonus += policy
                    .neutral_unique_highest_ability
                    .map_or(0.0, |amount| amount.0);
            }
            let guard = format!("neutral-highest:{}", card.id);
            if js::truthy_number(bonus)
                && self.card_loyal_to(card, definition, Some("Neutral"))?
                && !checking_has(checking, &guard)
            {
                let check = with_guard(checking, guard);
                let keys = [
                    AbilityName::Diplomacy,
                    AbilityName::Intrigue,
                    AbilityName::Psi,
                    AbilityName::Leadership,
                    AbilityName::Military,
                ];
                let values = self.survey(card, definition, &keys, &check)?;
                let leaders = Self::survey_leaders(&values);
                if leaders.len() == 1 && leaders.first().is_some_and(|only| *only == ability) {
                    total += bonus;
                }
            }
        }
        if !blocks && active(card) && ability == AbilityName::Military && is_fleet {
            for owner in &state.factions {
                if owner.seat_id == card.controller_seat
                    || !self
                        .active_agenda_policies(&owner.seat_id)?
                        .iter()
                        .any(|policy| policy.total_war.unwrap_or(false))
                {
                    continue;
                }
                let opposing = state.conflicts.iter().any(|conflict| {
                    live_conflict(conflict)
                        && conflict.initiator_seat == owner.seat_id
                        && conflict.commitments.iter().any(|entry| {
                            entry.instance_id == card.id
                                && entry.role == CommitmentRole::Oppose
                                && same_entry(entry.entry_generation, card)
                                && action_active(state, entry.card_action_id.as_deref())
                        })
                });
                let attacking = match state.attack_context.as_ref() {
                    Some(attack) if attack.attacker_id == card.id => match state
                        .instances
                        .get(&attack.target_id)
                    {
                        Some(target) if target.controller_seat == owner.seat_id => self
                            .effective_catalog_definition(target)?
                            .is_some_and(|definition| definition.primary_type == CardType::Fleet),
                        _ => false,
                    },
                    _ => false,
                };
                if opposing || attacking {
                    total += 1.0;
                }
            }
        }
        Ok(total)
    }

    /// Whether an attachment on `other` blanks its host (the agenda ambassador-bonus exception).
    fn host_blanked_by_attachment(&self, other: &'a CardInstance) -> EngineResult<bool> {
        for attached in self.effect_attachments(Some(&other.id))? {
            if attached.attached_to.as_deref() != Some(other.id.as_str())
                || attached.neutralized
                || !active(attached)
            {
                continue;
            }
            let definition = self.effective_catalog_definition(attached)?;
            let enhancement_blank = match definition {
                Some(definition) => self
                    .definition_behavior_or_first(definition)?
                    .and_then(|behavior| behavior.enhancement.as_deref()?.blank_host_while_attached)
                    .unwrap_or(false),
                None => false,
            };
            let aftermath_blank = enhancement_blank
                || self
                    .card_behavior(attached)?
                    .and_then(|behavior| behavior.aftermath.as_deref()?.blank_host_while_attached)
                    .unwrap_or(false);
            if aftermath_blank {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// The fleet military block of `uncachedPreDamageAbility` (`ability === "military"` on a fleet).
    fn fleet_military(
        &self,
        card: &'a CardInstance,
        definition: &CardDefinition,
        fleet: Option<&crate::model::FleetBehavior>,
        blocks: bool,
        mut total: f64,
    ) -> EngineResult<f64> {
        let state = self.state;
        let ability = StatAbility::from(AbilityName::Military);
        let counted_trait = if self.card_text_blanked(card)? {
            None
        } else {
            fleet.and_then(|fleet| fleet.military_per_controlled_character_trait.as_deref())
        };
        if let Some(counted_trait) = counted_trait.filter(|r#trait| !r#trait.is_empty())
            && !blocks
        {
            let mut count = 0usize;
            for member in state.instances.values() {
                if member.controller_seat != card.controller_seat || !active(member) {
                    continue;
                }
                let character = match member.converted_card_type {
                    Some(_) => false,
                    None => self
                        .effective_catalog_definition(member)?
                        .is_some_and(|definition| definition.primary_type == CardType::Character),
                };
                if !character {
                    continue;
                }
                let member_definition = self.definition_of(member)?;
                if self.has_character_trait(Some(member), member_definition, counted_trait)? {
                    count += 1;
                }
            }
            total += length(count);
        }
        for source in self.ability_modifier_sources(ability, SourceKind::FleetDefense)? {
            if !active(source)
                || source.controller_seat != card.controller_seat
                || self.card_text_blanked(source)?
            {
                continue;
            }
            let Some(source_definition) = self.effective_catalog_definition(source)? else {
                continue;
            };
            let aura = self
                .definition_behavior(source_definition)?
                .and_then(|behavior| {
                    behavior
                        .location
                        .as_ref()?
                        .controlled_fleet_military_on_defense
                        .clone()
                });
            let Some(aura) = aura else {
                continue;
            };
            if !self.card_loyal_to(card, definition, Some(&aura.printed_race))? {
                continue;
            }
            let targeted = state.conflicts.iter().any(|conflict| {
                live_conflict(conflict)
                    && conflict_targets_controller(state, conflict, &card.controller_seat)
                    && conflict
                        .commitments
                        .iter()
                        .any(|commitment| commitment.instance_id == card.id)
            });
            if state
                .attack_context
                .as_ref()
                .is_some_and(|attack| attack.target_id == card.id)
                || targeted
            {
                total += aura.amount.0;
            }
        }
        for source in controlled(&state.instances, &card.controller_seat)
            .filter(|source| source.zone == ZoneName::Agenda)
        {
            let aura = self.card_behavior(source)?.and_then(|behavior| {
                behavior
                    .agenda
                    .as_ref()?
                    .fleet_military_when_controller_targeted
                    .clone()
            });
            if let Some(aura) = aura
                && !source.face_down
                && !self.card_text_blanked(source)?
                && state.conflicts.iter().any(|conflict| {
                    live_conflict(conflict)
                        && conflict.r#type == aura.conflict_type
                        && conflict_targets_controller(state, conflict, &card.controller_seat)
                })
            {
                total += aura.amount.0;
            }
        }
        let leaders = leaders_for_fleet(state, &card.id);
        let ignores_leaders = card.combat_restrictions.iter().flatten().any(|effect| {
            effect.kind == CombatRestriction::IgnoreLeaderMilitary
                && effect.generation == card.entry_generation
                && effect.until_turn >= state.turn
        });
        if !ignores_leaders {
            for leader in &leaders {
                if leader.neutralized {
                    continue;
                }
                let Some(leader_definition) = self.effective_catalog_definition(leader)? else {
                    continue;
                };
                let diplomacy_lead = !self.card_text_blanked(card)?
                    && fleet.and_then(|fleet| fleet.united_fleet)
                        == Some(FleetBehaviorUnitedFleet::AmbassadorDiplomacyLead)
                    && state.factions.iter().any(|seat| {
                        seat.ambassador_instance_id.as_deref() == Some(leader.id.as_str())
                            && seat.seat_id == card.controller_seat
                    });
                let resisting = state.source_actions.iter().flatten().any(|action| {
                    action.source_id == leader.id
                        && action.generation == leader.entry_generation
                        && action.leading_fleet_id.as_deref() == Some(card.id.as_str())
                        && action.leading_fleet_generation == Some(card.entry_generation)
                        && action.lead_for_resistance.unwrap_or(false)
                        && !action.stopped.unwrap_or(false)
                        && action_active(state, Some(&action.id))
                });
                let defensive = resisting && {
                    let mut found = false;
                    for (source, effect) in self.table_enhancements()? {
                        if source.attached_to.as_deref() == Some(leader.id.as_str())
                            && effect.defensive_leadership.unwrap_or(false)
                        {
                            found = true;
                            break;
                        }
                    }
                    found
                };
                if defensive {
                    continue;
                }
                let selected = self
                    .last_lead_action(leader, card, true)
                    .and_then(|action| action.lead_ability)
                    .map(lead_ability);
                if selected == Some(AbilityName::Psi) && self.opposing_implants_psi_ward(card)? {
                    continue;
                }
                let lead = selected.unwrap_or(if diplomacy_lead {
                    AbilityName::Diplomacy
                } else {
                    AbilityName::Leadership
                });
                let value = self.current_ability(leader, leader_definition, lead)?;
                let half = state.source_actions.iter().flatten().any(|action| {
                    action.source_id == leader.id
                        && action.generation == leader.entry_generation
                        && action.leading_fleet_id.as_deref() == Some(card.id.as_str())
                        && action.leading_fleet_generation == Some(card.entry_generation)
                        && action.half_leadership.unwrap_or(false)
                        && !action.stopped.unwrap_or(false)
                        && action_active(state, Some(&action.id))
                });
                total += if half { js::ceil(value / 2.0) } else { value };
            }
        }
        let mut gear = 0.0;
        for (source, effect) in self.table_enhancements()? {
            if effect.ongoing_policy == Some(OngoingCardPolicy::Gear)
                && self
                    .strict_faction_enhancement_seats(source)?
                    .contains(&card.controller_seat.as_str())
            {
                gear += js::floor(counter(source, "mobilization") / 2.0);
            }
        }
        total += gear;
        if !self.card_text_blanked(card)?
            && let Some(per) = fleet
                .and_then(|fleet| fleet.military_per_isa_member)
                .filter(|per| js::truthy_number(per.0))
            && state.isa.exists
        {
            let members = state
                .factions
                .iter()
                .filter(|seat| !seat.eliminated && state.isa.members.contains(&seat.seat_id))
                .count();
            total += per.0 * length(members);
        }
        let outcome_bonus = if self.card_text_blanked(card)? {
            None
        } else {
            fleet.and_then(|fleet| fleet.military_for_babylon_outcome)
        };
        if let Some(outcome_bonus) = outcome_bonus
            .map(|bonus| bonus.0)
            .filter(|bonus| js::truthy_number(*bonus))
        {
            let mut changes = false;
            'conflicts: for conflict in &state.conflicts {
                if !live_conflict(conflict) {
                    continue;
                }
                for entry in &conflict.commitments {
                    if entry.instance_id != card.id
                        || !same_entry(entry.entry_generation, card)
                        || !action_active(state, entry.card_action_id.as_deref())
                    {
                        continue;
                    }
                    let helps = (entry.role == CommitmentRole::Support
                        && conflict_can_change_babylon(conflict, true)?)
                        || (entry.role == CommitmentRole::Oppose
                            && conflict_can_change_babylon(conflict, false)?);
                    if helps {
                        changes = true;
                        break 'conflicts;
                    }
                }
            }
            if changes {
                total += outcome_bonus;
            }
        }
        let marked_leader = if self.card_text_blanked(card)? {
            None
        } else {
            fleet.and_then(|fleet| fleet.military_while_led_by_mark.as_ref())
        };
        if let Some(marked_leader) = marked_leader {
            let mut led = false;
            for leader in &leaders {
                if !leader.neutralized
                    && self.character_mark_count(leader, marked_leader.mark)? > 0.0
                {
                    led = true;
                    break;
                }
            }
            if led {
                total += marked_leader.amount as f64;
            }
        }
        let named = if self.card_text_blanked(card)? {
            None
        } else {
            fleet.and_then(|fleet| fleet.military_if_named_in_play.as_ref())
        };
        if let Some(named) = named {
            let mut present = false;
            for source in state.instances.values() {
                if active(source)
                    && self
                        .effective_catalog_definition(source)?
                        .is_some_and(|definition| definition.name == named.name)
                {
                    present = true;
                    break;
                }
            }
            if present {
                total += named.amount.0;
            }
        }
        let military_while = if self.card_text_blanked(card)? {
            None
        } else {
            fleet.and_then(|fleet| fleet.military_while.as_ref())
        };
        if let Some(bonus) = military_while {
            total += self.military_while_bonus(card, bonus)?;
        }
        for other in self.ability_modifier_sources(ability, SourceKind::FleetGrant)? {
            if other.neutralized || !active(other) {
                continue;
            }
            let Some(other_definition) = self.effective_catalog_definition(other)? else {
                continue;
            };
            let behavior = self.definition_behavior_or_first(other_definition)?;
            let Some(grant) = behavior.as_ref().and_then(|behavior| {
                behavior
                    .enhancement
                    .as_ref()?
                    .controlled_fleets_military_while
                    .as_ref()
            }) else {
                continue;
            };
            if self.card_text_blanked(other)? {
                continue;
            }
            let text_active = |entry: &'a CardInstance| -> EngineResult<bool> {
                Ok(!self.card_text_blanked(entry)?)
            };
            let default_target = |entry: &'a CardInstance| -> EngineResult<Option<&'a str>> {
                let grants = self.card_behavior(entry)?.is_some_and(|behavior| {
                    behavior
                        .enhancement
                        .as_ref()
                        .is_some_and(|effect| effect.controlled_fleets_military_while.is_some())
                });
                Ok(grants.then_some(entry.controller_seat.as_str()))
            };
            if self
                .faction_enhancement_seats_with(
                    other,
                    Some(&text_active),
                    Identity::OrDefinitionId,
                    Some(&default_target),
                )?
                .contains(&card.controller_seat.as_str())
            {
                total += self.military_while_bonus(card, grant)?;
            }
        }
        Ok(total)
    }

    // ts: effectiveInfluenceRating (stats.ts)
    /// Effective influence rating: the stored rating plus bonuses the next reconciliation has not folded in yet.
    pub(crate) fn effective_influence_rating(&self, entry: &'a FactionState) -> EngineResult<f64> {
        let nexus = self
            .continuity_cards(ContinuityCardPolicy::Nexus)?
            .into_iter()
            .filter(|card| card.zone == ZoneName::Agenda && card.controller_seat == entry.seat_id)
            .count();
        let mut bonus = length(nexus)
            * js::floor(self.faction_mark_count(entry, MarkName::Destiny)? / 3.0)
            - entry.reaction_nexus_rating.map_or(0.0, |rating| rating.0);
        bonus += self.diplomatic_rating_bonus_for(entry)?
            - entry.diplomatic_rating_bonus.unwrap_or(0) as f64;
        Ok(entry.influence_rating as f64 + bonus)
    }

    // ts: ongoingRatingBonusFor (stats.ts)
    /// ISA membership and its Free Trade aftermaths, and locations paying their controller while in Free Trade.
    fn ongoing_rating_bonus_for(&self, entry: &'a FactionState) -> EngineResult<f64> {
        let state = self.state;
        let isa_member = state.isa.exists && state.isa.members.contains(&entry.seat_id);
        let mut bonus = if isa_member {
            2.0 * length(
                self.active_isa_aftermaths(crate::model::BehaviorIsaAftermathPolicy::FreeTrade)?
                    .len(),
            )
        } else {
            0.0
        };
        if isa_member && js::truthy_str(state.isa.source_id.as_deref()) {
            let endpoint = |seat: &'a FactionState| -> &'a str {
                if state.civil_war_races.contains(&seat.race) {
                    &seat.faction_id
                } else {
                    &seat.race
                }
            };
            let own = endpoint(entry);
            let others = unique_strings(
                state
                    .factions
                    .iter()
                    .filter(|seat| {
                        !seat.eliminated
                            && state.isa.members.contains(&seat.seat_id)
                            && endpoint(seat) != own
                    })
                    .map(endpoint),
            );
            bonus += length(others.len());
        }
        let mut free_trade = false;
        for relation in &state.relations {
            if self.active_free_trade(relation)? && relation.parties.contains(&entry.seat_id) {
                free_trade = true;
                break;
            }
        }
        if free_trade {
            for card in state.instances.values() {
                if card.controller_seat != entry.seat_id || !active(card) {
                    continue;
                }
                let Some(definition) = self.effective_catalog_definition(card)? else {
                    continue;
                };
                if definition.primary_type != CardType::Location || self.card_text_blanked(card)? {
                    continue;
                }
                bonus += self
                    .definition_behavior_or_first(definition)?
                    .and_then(|behavior| {
                        behavior
                            .location
                            .as_ref()?
                            .controller_influence_while_free_trade
                    })
                    .map_or(0.0, |amount| amount.0);
            }
        }
        Ok(bonus)
    }

    // ts: diplomaticStateActive (stats.ts)
    /// R1 Civil War: agreements survive reunification and are suppressed outside their signing phase.
    pub(crate) fn diplomatic_state_active(&self, relation: &crate::model::Relations) -> bool {
        let state = self.state;
        if relation.kind == "war" {
            return true;
        }
        let races = unique_strings(relation.parties.iter().filter_map(|id| {
            state
                .factions
                .iter()
                .find(|seat| seat.seat_id == *id)
                .map(|seat| seat.race.as_str())
                .filter(|race| !race.is_empty())
        }));
        if let Some(at_creation) = relation.civil_war_races_at_creation.as_ref() {
            return races.iter().all(|race| {
                state.civil_war_races.iter().any(|entry| entry == race)
                    == at_creation.iter().any(|entry| entry == race)
            });
        }
        relation.during_civil_war.unwrap_or(false)
            == races
                .iter()
                .any(|race| state.civil_war_races.iter().any(|entry| entry == race))
    }

    // ts: activeFreeTrade (stats.ts)
    pub(crate) fn active_free_trade(&self, relation: &crate::model::Relations) -> EngineResult<bool> {
        let state = self.state;
        if !self.diplomatic_state_active(relation) {
            return Ok(false);
        }
        if state
            .state_negations
            .iter()
            .flatten()
            .any(|negation| negation.relation_id == relation.id && negation.turn == state.turn)
        {
            return Ok(false);
        }
        if relation.kind != "free-trade" || relation.parties.len() != 2 {
            return Ok(false);
        }
        if state.isa.exists
            && relation
                .parties
                .iter()
                .any(|seat| state.isa.members.contains(seat))
            && !self
                .active_isa_aftermaths(crate::model::BehaviorIsaAftermathPolicy::FreeTrade)?
                .is_empty()
        {
            return Ok(false);
        }
        let enhancements = self.table_enhancements()?;
        if enhancements
            .iter()
            .any(|(_, effect)| effect.suspend_all_free_trade.unwrap_or(false))
        {
            return Ok(false);
        }
        let policies: Vec<f64> = enhancements
            .iter()
            .filter_map(|(_, effect)| {
                effect
                    .suspend_free_trade_at_tension
                    .map(|tension| tension.0)
            })
            .collect();
        if policies.is_empty() {
            return Ok(true);
        }
        let seats: Vec<Option<&FactionState>> = relation
            .parties
            .iter()
            .map(|id| state.factions.iter().find(|seat| seat.seat_id == *id))
            .collect();
        if seats
            .iter()
            .any(|seat| seat.is_none_or(|seat| seat.eliminated))
        {
            return Ok(false);
        }
        let (Some(Some(a)), Some(Some(b))) = (seats.first(), seats.get(1)) else {
            return Ok(false);
        };
        let tension = |from: &str, to: &str| -> f64 {
            state
                .tensions
                .get(&format!("{from}->{to}"))
                .copied()
                .unwrap_or(2) as f64
        };
        let mut tensions = vec![tension(&a.race, &b.race), tension(&b.race, &a.race)];
        if a.race == b.race {
            tensions.push(tension(&a.faction_id, &b.faction_id));
            tensions.push(tension(&b.faction_id, &a.faction_id));
        }
        Ok(!policies
            .iter()
            .any(|threshold| tensions.iter().any(|value| *value >= *threshold)))
    }

    // ts: diplomaticRatingBonusFor (stats.ts)
    /// Distinct active diplomatic states, independent of the reconciled application ledger.
    /// Also the ongoing bonuses of `ongoing_rating_bonus_for`: the engine folds all of them into the stored rating
    /// (R1 p. 8), so spending, building and initiative see them (R1 pp. 11, 20).
    pub(crate) fn diplomatic_rating_bonus_for(&self, entry: &'a FactionState) -> EngineResult<f64> {
        let state = self.state;
        let bonus_of =
            |relation: &crate::model::Relations| relation.rating_bonus.filter(|bonus| *bonus != 0);
        if entry.eliminated {
            return Ok(0.0);
        }
        let ongoing = self.ongoing_rating_bonus_for(entry)?;
        if !state.relations.iter().any(|relation| {
            bonus_of(relation).is_some() && relation.parties.contains(&entry.seat_id)
        }) {
            return Ok(ongoing);
        }
        let mut groups: Vec<(String, f64)> = Vec::new();
        for relation in &state.relations {
            let Some(rating) = bonus_of(relation) else {
                continue;
            };
            if !relation.parties.contains(&entry.seat_id) {
                continue;
            }
            let live = if relation.kind == "free-trade" {
                self.active_free_trade(relation)?
            } else {
                self.diplomatic_state_active(relation)
            };
            if !live {
                continue;
            }
            let key = relation
                .treaty
                .as_ref()
                .map_or_else(|| relation.id.clone(), |treaty| treaty.id.clone());
            let rating = rating as f64;
            match groups.iter_mut().find(|(existing, _)| *existing == key) {
                Some((_, value)) => *value = js::max(*value, rating),
                None => groups.push((key, js::max(0.0, rating))),
            }
        }
        Ok(groups.iter().fold(ongoing, |total, (_, value)| total + *value))
    }
}

/// A leadership action's chosen ability as an ability name.
fn lead_ability(lead: crate::model::CardActionRecordLeadAbility) -> AbilityName {
    match lead {
        crate::model::CardActionRecordLeadAbility::Diplomacy => AbilityName::Diplomacy,
        crate::model::CardActionRecordLeadAbility::Psi => AbilityName::Psi,
        crate::model::CardActionRecordLeadAbility::Leadership => AbilityName::Leadership,
    }
}

impl Engine {
    // ts: Engine.ambassadorAbility
    pub(crate) fn ambassador_ability(
        &self,
        seat: &FactionState,
        ability: AbilityName,
    ) -> EngineResult<f64> {
        let card = seat
            .ambassador_instance_id
            .as_deref()
            .filter(|id| !id.is_empty())
            .and_then(|id| self.state.instances.get(id));
        let Some(card) = card.filter(|card| !card.neutralized) else {
            return Ok(0.0);
        };
        let definition = self.def(card)?;
        self.reader().current_ability(card, &definition, ability)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zathras_names_follow_the_canonical_form() {
        assert_eq!(
            canonical_name("  Zathras\u{2019}  Who \t Was "),
            "zathras' who was"
        );
        assert!(names_babylon4("Babylon 4"));
        assert!(names_babylon4("BABYLON4"));
        assert!(!names_babylon4("Babylon 5"));
    }

    #[test]
    fn destiny_grants_are_found_in_nested_ops() {
        let ops = vec![
            serde_json::json!({ "op": "choice", "ops": [{ "op": "addMark", "mark": "destiny", "toActorAmbassador": true }] }),
        ];
        assert!(grants_ambassador_destiny(&ops));
        let none = vec![serde_json::json!({ "op": "addMark", "mark": "destiny" })];
        assert!(!grants_ambassador_destiny(&none));
    }
}
