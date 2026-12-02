//! Seat projection: the damage-protection readout of a card.
use super::{
    Engine,
    attack_damage::ResistanceTrace,
    blanking::{hive_dormant_attachment, inactive_character_body},
    content::get_behavior,
    error::EngineResult,
    helpers::{action_active, controlled},
    sponsor_costs::js_name,
};
use crate::model::{
    ActionGrantKind, Behavior, CardInstance, CardType, CommitmentRole, ConflictState,
    ConflictStateStatus, MarkName, ZoneName, js,
};
use serde_json::{Map, Value, json};

/// The `attackResistanceSources` candidate kind the readout reads. The fleet and character kinds
/// have no reader here yet, so they are not represented.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum ResistanceSourceKind {
    Conditional,
}

/// One `DamageProtectionSource` as the readout stores it; `kind` is the protocol string.
struct Entry {
    source_ref: Option<String>,
    source_name: String,
    kind: &'static str,
    amount: Option<f64>,
    active: bool,
    condition: Option<String>,
}

impl Entry {
    fn to_value(&self) -> Value {
        let mut map = Map::new();
        map.insert("sourceName".to_owned(), json!(self.source_name));
        if let Some(source_ref) = &self.source_ref {
            map.insert("sourceRef".to_owned(), json!(source_ref));
        }
        map.insert("kind".to_owned(), json!(self.kind));
        if let Some(amount) = self.amount {
            map.insert("amount".to_owned(), json!(amount));
        }
        map.insert("active".to_owned(), json!(self.active));
        if let Some(condition) = &self.condition {
            map.insert("condition".to_owned(), json!(condition));
        }
        Value::Object(map)
    }
}

/// `group?.controlledCharactersAttackDamageResist ?? enhancement?.controlledCharactersAttackDamageResist`
/// as (amount, required-no mark, during conflict type).
fn controlled_aura(behavior: &Behavior) -> Option<(f64, Option<MarkName>, Option<String>)> {
    if let Some(aura) = behavior
        .group
        .as_ref()
        .and_then(|g| g.controlled_characters_attack_damage_resist.as_ref())
    {
        return Some((
            aura.amount.0,
            Some(aura.require_no_mark),
            aura.during_conflict_type.as_ref().and_then(js_name),
        ));
    }
    behavior
        .enhancement
        .as_ref()
        .and_then(|e| e.controlled_characters_attack_damage_resist.as_ref())
        .map(|aura| {
            (
                aura.amount.0,
                aura.require_no_mark,
                aura.during_conflict_type.as_ref().and_then(js_name),
            )
        })
}

/// The protocol string of a trace kind; the trace only passes the four known kinds.
fn kind_static(kind: &str) -> &'static str {
    match kind {
        "half" => "half",
        "cap" => "cap",
        "immunity" => "immunity",
        _ => "resistance",
    }
}

impl Engine {
    // ts: attackResistanceSources (stats.ts)
    /// The in-play candidates of one kind, in instance order. This is the projection read scope's
    /// list: candidates outside support, Inner Circle and agenda, inactive bodies and dormant hive
    /// attachments are left out.
    pub(crate) fn attack_resistance_sources(
        &self,
        kind: ResistanceSourceKind,
    ) -> EngineResult<Vec<&CardInstance>> {
        let reader = self.reader();
        let mut sources = Vec::new();
        for source in self.state.instances.values() {
            if !matches!(
                source.zone,
                ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda
            ) || inactive_character_body(source)
                || hive_dormant_attachment(&self.state, source)
            {
                continue;
            }
            let Some(definition) = reader.effective_catalog_definition(source)? else {
                continue;
            };
            let effect = get_behavior(
                definition
                    .behavior_refs_by_ruleset
                    .get(&self.state.manifest.ruleset_id)
                    .map(String::as_str),
            )?;
            let aura = effect.as_deref().and_then(controlled_aura);
            let matched = match kind {
                ResistanceSourceKind::Conditional => {
                    effect
                        .as_ref()
                        .and_then(|e| e.agenda.as_ref())
                        .is_some_and(|a| a.safety_in_numbers.is_some())
                        || aura.is_some()
                }
            };
            if matched {
                sources.push(source);
            }
        }
        Ok(sources)
    }

    /// `privateInputs(source)`: whether the source's amount depends on hidden information.
    fn private_inputs(
        &self,
        card: &CardInstance,
        source: &CardInstance,
        known_source: &dyn Fn(&CardInstance) -> bool,
    ) -> EngineResult<bool> {
        let behavior = self.behavior(source)?;
        let inner = behavior.as_ref().is_some_and(|b| {
            b.agenda.as_ref().is_some_and(|a| a.safety_in_numbers.is_some())
                || b.enhancement.as_ref().is_some_and(|e| {
                    js::truthy_str(e.host_attack_resist_per_inner_circle_trait.as_deref())
                })
                || b.character.as_ref().is_some_and(|c| {
                    js::truthy_str(c.attacked_resistance_per_inner_circle_trait.as_deref())
                })
        });
        if inner
            && controlled(&self.state.instances, &card.controller_seat).any(|member| {
                member.zone == ZoneName::InnerCircle && !known_source(member)
            })
        {
            return Ok(true);
        }
        let resist_members = behavior.as_ref().is_some_and(|b| {
            b.enhancement
                .as_ref()
                .and_then(|e| e.character_trait_aura.as_ref())
                .and_then(|aura| aura.resist_members.as_ref())
                .is_some()
        });
        Ok(resist_members
            && self.state.instances.values().any(|member| {
                matches!(member.zone, ZoneName::Support | ZoneName::InnerCircle)
                    && !known_source(member)
            }))
    }

    /// `add(source, amount, condition, kind, active)` of the readout: unknown sources and
    /// non-positive active resistance are dropped, and an equal entry is merged.
    #[expect(clippy::too_many_arguments, reason = "the TypeScript add() closure's parameters")]
    fn record_protection(
        &self,
        entries: &mut Vec<Entry>,
        known_source: &dyn Fn(&CardInstance) -> bool,
        source: Option<&CardInstance>,
        amount: f64,
        condition: Option<&str>,
        kind: &'static str,
        active: bool,
    ) -> EngineResult<()> {
        if source.is_some_and(|source| !known_source(source))
            || (kind == "resistance" && amount <= 0.0 && active)
        {
            return Ok(());
        }
        let source_name = match source {
            Some(source) => self.def(source)?.name.clone(),
            None => "Temporary protection".to_owned(),
        };
        let source_ref = source.map(|source| source.id.clone());
        let stored_amount = if kind == "cap" || (kind == "resistance" && (active || amount > 0.0)) {
            Some(amount)
        } else {
            None
        };
        let stored_condition = condition.filter(|text| !text.is_empty()).map(str::to_owned);
        let previous = entries.iter_mut().find(|other| {
            other.source_ref == source_ref
                && other.source_name == source_name
                && other.kind == kind
                && other.amount == stored_amount
                && other.condition.as_deref() == condition
        });
        match previous {
            Some(previous) => previous.active |= active,
            None => entries.push(Entry {
                source_ref,
                source_name,
                kind,
                amount: stored_amount,
                active,
                condition: stored_condition,
            }),
        }
        Ok(())
    }

    // ts: Engine.damageProtectionReadout
    /// Explains the attack calculation for a character or fleet in play, from the recipient's view:
    /// `known_source` says which sources the recipient may see.
    pub(crate) fn damage_protection_readout(
        &self,
        card: &CardInstance,
        known_source: &dyn Fn(&CardInstance) -> bool,
    ) -> EngineResult<Option<Value>> {
        if !self.in_play(card)
            || !matches!(
                self.def(card)?.primary_type,
                CardType::Character | CardType::Fleet
            )
        {
            return Ok(None);
        }
        let mut entries: Vec<Entry> = Vec::new();
        let mut totals: Vec<f64> = Vec::new();
        let contexts: Vec<&ConflictState> = self
            .state
            .conflicts
            .iter()
            .filter(|conflict| {
                matches!(
                    conflict.status,
                    ConflictStateStatus::Initiated | ConflictStateStatus::Resolved
                ) && conflict.commitments.iter().any(|entry| {
                    entry.instance_id == card.id
                        && entry.role != CommitmentRole::Leader
                        && entry
                            .entry_generation
                            .is_none_or(|generation| generation == card.entry_generation)
                        && action_active(&self.state, entry.card_action_id.as_deref())
                })
            })
            .collect();
        let choices: Vec<Option<&ConflictState>> = if contexts.is_empty() {
            vec![None]
        } else {
            contexts.iter().map(|conflict| Some(*conflict)).collect()
        };
        for conflict in choices {
            let mut flat = 0.0;
            let ability = conflict
                .and_then(|conflict| {
                    conflict
                        .commitments
                        .iter()
                        .find(|entry| entry.instance_id == card.id)
                })
                .map(|entry| entry.as_ability);
            let conflict_id = conflict.map(|conflict| conflict.id.as_str());
            let mut trace = |source: Option<&CardInstance>,
                             amount: f64,
                             condition: Option<&str>,
                             kind: &str|
             -> EngineResult<()> {
                if source.is_some_and(|source| !known_source(source)) {
                    return Ok(());
                }
                if let Some(source) = source
                    && kind == "resistance"
                    && self.private_inputs(card, source, known_source)?
                {
                    self.record_protection(
                        &mut entries,
                        known_source,
                        Some(source),
                        0.0,
                        Some("Amount depends on information that is not public"),
                        "resistance",
                        false,
                    )?;
                    return Ok(());
                }
                if kind == "resistance" {
                    flat += amount;
                }
                if kind == "half" && source.is_none() {
                    let mut grant_sources: Vec<Option<&CardInstance>> = Vec::new();
                    for grant in self.state.action_grants.iter().flatten() {
                        let matches_grant = grant.turn == self.state.turn
                            && action_active(&self.state, Some(grant.action_id.as_str()))
                            && ((grant.kind == ActionGrantKind::ParticipantHalfDamage
                                && grant.seat_id.as_deref() == Some(card.controller_seat.as_str())
                                && contexts.iter().any(|c| c.id == grant.target_id))
                                || (grant.kind == ActionGrantKind::HalfDamage
                                    && grant.target_id == card.id
                                    && grant.generation == card.entry_generation));
                        if matches_grant {
                            let action = self
                                .state
                                .source_actions
                                .iter()
                                .flatten()
                                .find(|action| action.id == grant.action_id);
                            grant_sources.push(
                                action.and_then(|action| {
                                    self.state.instances.get(action.source_id.as_str())
                                }),
                            );
                        }
                    }
                    if !grant_sources.is_empty() {
                        for grant_source in grant_sources {
                            self.record_protection(
                                &mut entries,
                                known_source,
                                grant_source,
                                0.0,
                                Some("Attack damage is halved, rounded up"),
                                "half",
                                true,
                            )?;
                        }
                        return Ok(());
                    }
                }
                self.record_protection(
                    &mut entries,
                    known_source,
                    source,
                    amount,
                    condition,
                    kind_static(kind),
                    true,
                )
            };
            self.resist_traced(
                card,
                1_000_000.0,
                ability,
                false,
                None,
                true,
                conflict_id,
                Some(&mut trace as &mut ResistanceTrace<'_>),
            )?;
            totals.push(flat);
        }

        // Explain currently unmet conditions without pretending they are an active flat bonus.
        for source in self.attack_resistance_sources(ResistanceSourceKind::Conditional)? {
            if !self.in_play(source)
                || source.neutralized
                || self.host_text_blanked(source)?
                || !known_source(source)
            {
                continue;
            }
            let behavior = self.behavior(source)?;
            if source.controller_seat == card.controller_seat
                && source.zone == ZoneName::Agenda
                && !source.face_down
                && behavior.as_ref().is_some_and(|b| {
                    b.agenda.as_ref().is_some_and(|a| a.safety_in_numbers.is_some())
                })
                && self.def(card)?.primary_type == CardType::Character
                && contexts.is_empty()
            {
                let mut count: f64 = 0.0;
                for member in controlled(&self.state.instances, &card.controller_seat) {
                    if member.zone == ZoneName::InnerCircle
                        && self.def(member)?.primary_type == CardType::Character
                        && self.loyal_to(member, Some("Non-Aligned"))?
                    {
                        count += 1.0;
                    }
                }
                let amount = if self.private_inputs(card, source, known_source)? {
                    0.0
                } else {
                    (count / 2.0).ceil()
                };
                self.record_protection(
                    &mut entries,
                    known_source,
                    Some(source),
                    amount,
                    Some("When attacked while participating in a conflict"),
                    "resistance",
                    false,
                )?;
            }
            let aura = behavior.as_deref().and_then(controlled_aura);
            if let Some((aura_amount, require_no_mark, during)) = aura
                && matches!(source.zone, ZoneName::Support | ZoneName::InnerCircle)
                && source.controller_seat == card.controller_seat
                && self.def(card)?.primary_type == CardType::Character
            {
                let no_mark = match require_no_mark {
                    Some(mark) => self.mark_total(card, mark)? > 0.0,
                    None => false,
                };
                let during_unmet = during.as_ref().is_some_and(|during| {
                    !contexts
                        .iter()
                        .any(|c| js_name(&c.r#type).as_deref() == Some(during.as_str()))
                });
                if no_mark || during_unmet {
                    let condition = if no_mark {
                        let mark = require_no_mark.and_then(|mark| js_name(&mark));
                        format!("Only without {} marks", mark.unwrap_or_default())
                    } else {
                        format!(
                            "When attacked in {} conflicts",
                            during.unwrap_or_default()
                        )
                    };
                    self.record_protection(
                        &mut entries,
                        known_source,
                        Some(source),
                        aura_amount,
                        Some(condition.as_str()),
                        "resistance",
                        false,
                    )?;
                }
            }
        }

        if !self.host_text_blanked(card)? {
            let behavior = self.behavior(card)?;
            let character = behavior.as_ref().and_then(|b| b.character.as_ref());
            let fleet = behavior.as_ref().and_then(|b| b.fleet.as_ref());
            if let Some(modifier) = character.and_then(|c| c.attack_modifiers.as_ref())
                && js::truthy_number(modifier.resist.map_or(0.0, |r| r.0))
                && !entries.iter().any(|source| {
                    source.source_ref.as_deref() == Some(card.id.as_str())
                        && source.active
                        && source.condition.as_deref()
                            == Some("Against the specified attacker or ability")
                })
            {
                let mut parts: Vec<String> = Vec::new();
                if let Some(ability) = modifier.ability.as_ref().and_then(js_name) {
                    parts.push(format!("Using {ability}"));
                }
                if let Some(race) = modifier.opponent_race.as_deref() {
                    parts.push(format!("Against {race}"));
                }
                if let Some(kind) = modifier.opponent_type.as_ref().and_then(js_name) {
                    parts.push(format!("Against {kind} cards"));
                }
                if modifier.opponent_not_controller_race == Some(true) {
                    parts.push("Against another faction race".to_owned());
                }
                if modifier.attacker_only == Some(true) {
                    parts.push("While attacking".to_owned());
                }
                let condition = if parts.is_empty() {
                    "Only when its printed attack conditions are met".to_owned()
                } else {
                    parts.join("; ")
                };
                let amount = modifier.resist.map_or(0.0, |r| r.0);
                self.record_protection(
                    &mut entries,
                    known_source,
                    Some(card),
                    amount,
                    Some(condition.as_str()),
                    "resistance",
                    false,
                )?;
            }
            if let Some(spec) = fleet.and_then(|f| f.attack_resistance_against_fleet_races.as_ref())
            {
                let condition = format!("Against {} fleets", spec.races.join(" or "));
                self.record_protection(
                    &mut entries,
                    known_source,
                    Some(card),
                    spec.amount.0,
                    Some(condition.as_str()),
                    "resistance",
                    false,
                )?;
            }
            if let Some(per_mark) = character.and_then(|c| c.attack_resist_per_opponent_mark.as_ref())
            {
                let mark = js_name(&per_mark.mark).unwrap_or_default();
                let condition = format!("Resistance depends on the attacker's {mark} marks");
                self.record_protection(
                    &mut entries,
                    known_source,
                    Some(card),
                    0.0,
                    Some(condition.as_str()),
                    "resistance",
                    false,
                )?;
            }
            if let Some(rule) = character.and_then(|c| c.attacked_resistance_per_ability.as_ref())
                && let Some(attack_ability) = rule.attack_ability
                && !contexts.iter().any(|c| {
                    c.commitments.iter().any(|entry| {
                        entry.instance_id == card.id && entry.as_ability == attack_ability
                    })
                })
            {
                let definition = self.def(card)?;
                let current =
                    self.reader()
                        .current_ability(card, definition.as_ref(), rule.ability)?;
                let value = current / rule.per.0;
                let amount = if rule.round_up == Some(true) {
                    value.ceil()
                } else {
                    value.floor()
                };
                let condition = format!(
                    "When attacked using {}",
                    js_name(&attack_ability).unwrap_or_default()
                );
                self.record_protection(
                    &mut entries,
                    known_source,
                    Some(card),
                    amount,
                    Some(condition.as_str()),
                    "resistance",
                    false,
                )?;
            }
        }
        if entries.is_empty() {
            return Ok(None);
        }

        // `Math.min(...totals)` and `Math.max(0, ...)`, with NaN propagating.
        let least = totals.iter().fold(f64::INFINITY, |acc, total| {
            if acc.is_nan() || total.is_nan() {
                f64::NAN
            } else {
                acc.min(*total)
            }
        });
        let resistance = if least.is_nan() { f64::NAN } else { least.max(0.0) };
        let distinct = totals
            .iter()
            .any(|total| totals.first().is_some_and(|first| first != total));
        let conditional = entries.iter().any(|entry| !entry.active) || distinct;
        let mut map = Map::new();
        map.insert("resistance".to_owned(), json!(resistance));
        map.insert("conditional".to_owned(), json!(conditional));
        map.insert(
            "sources".to_owned(),
            Value::Array(entries.iter().map(Entry::to_value).collect()),
        );
        Ok(Some(Value::Object(map)))
    }
}
