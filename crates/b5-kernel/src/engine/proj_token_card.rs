//! Seat projection: the generated card of a conflict without a printed card.
use super::{
    Engine,
    content::get_behavior,
    error::{EngineError, EngineResult},
    participation::ability_named,
};
use crate::model::{
    AbilityName, CardInstance, CardType, ConflictState, ConflictStateGeneratedSource,
    ConflictStateGeneratedSourceEnhancedLocation, ConflictStateStatus, IdGeneration,
};
use serde_json::{Map, Value, json};

impl Engine {
    // ts: Engine.conflictSource
    pub(crate) fn conflict_source(&self, source: &CardInstance) -> EngineResult<ConflictStateGeneratedSource> {
        let host = self.state.instances.get(source.attached_to.as_deref().unwrap_or(""));
        let enhanced_location = match host {
            Some(host) if matches!(self.def(host)?.primary_type, CardType::Location) => {
                Some(ConflictStateGeneratedSourceEnhancedLocation {
                    definition_id: host.definition_id.clone(),
                    public: !host.face_down,
                })
            }
            _ => None,
        };
        Ok(ConflictStateGeneratedSource {
            definition_id: source.definition_id.clone(),
            public: !source.face_down,
            entry: Some(IdGeneration { id: source.id.clone(), generation: source.entry_generation }),
            enhanced_location,
        })
    }

    // ts: Engine.generatedConflictCard
    pub(crate) fn generated_conflict_card(&self, conflict: &ConflictState, you: Option<&str>, replay: bool) -> EngineResult<Option<Value>> {
        let initiator_is_you = you == Some(conflict.initiator_seat.as_str());
        if matches!(conflict.status, ConflictStateStatus::Resolved | ConflictStateStatus::Canceled)
            || (conflict.face_down && !initiator_is_you && !replay)
        {
            return Ok(None);
        }
        let physical = self.state.instances.get(conflict.card_instance_id.as_deref().unwrap_or(""));
        if let Some(card) = physical && matches!(self.def(card)?.primary_type, CardType::Conflict) {
            return Ok(None);
        }
        // Older snapshots did not retain provenance; never guess a source from hidden cards.
        let prior_source_id = conflict.pawn_source_id.as_deref()
            .or(conflict.printed_source.as_ref().map(|source| source.id.as_str()))
            .or(conflict.inspection_source_id.as_deref())
            .or(conflict.discard_source_on_win.as_ref().map(|source| source.id.as_str()))
            .or(conflict.recapture_source.as_ref().map(|source| source.id.as_str()));
        let prior_source = physical.or_else(|| self.state.instances.get(prior_source_id.unwrap_or("")));
        let provenance = match (&conflict.generated_source, prior_source) {
            (Some(source), _) => Some(source.clone()),
            (None, Some(source)) => Some(self.conflict_source(source)?),
            (None, None) => None,
        };
        let definition = match &provenance {
            Some(source) if source.public || replay => self.content.definition(&source.definition_id),
            _ => None,
        };
        let pawn = if conflict.declaration_blanked_at_reveal.unwrap_or(false) {
            false
        } else {
            get_behavior(Some(conflict.behavior_id.as_str()))?
                .and_then(|behavior| behavior.conflict.as_ref().and_then(|c| c.pawn_conflict))
                .unwrap_or(false)
        };
        let base: Vec<AbilityName> = ability_named(&conflict.r#type).into_iter().collect();
        let participation: Vec<AbilityName> = if pawn {
            vec![AbilityName::Intrigue, AbilityName::Psi]
        } else {
            let listed = conflict.chosen_participation_abilities.clone().unwrap_or_else(|| {
                base.iter().copied().chain(conflict.alternate_participation_abilities.iter().copied()).collect()
            });
            dedupe(listed)
        };
        let opposition = if pawn {
            self.opposition_abilities(conflict)?
        } else {
            let mut listed = participation.clone();
            listed.extend(self.opposition_abilities(conflict)?);
            dedupe(listed)
        };
        let target_seat = if replay {
            conflict.initiator_seat.as_str()
        } else {
            // A null seat compares unequal to every seat, which the Rust label cannot express.
            you.ok_or(EngineError::Unsupported("generatedConflictCard: publicConflictTargetLabel without a seat"))?
        };
        let target = self.public_conflict_target_label(conflict, target_seat)?.filter(|label| !label.is_empty());
        let source_text = definition.map(|definition| {
            definition
                .effective_text_by_ruleset
                .get(&self.state.manifest.ruleset_id)
                .map(String::as_str)
                .unwrap_or(definition.printed_text.as_str())
        });
        // Capture the enhanced location at initiation, rather than guessing from the
        // conflict target or following an enhancement that has since moved or left.
        let location_name = match provenance.as_ref().and_then(|source| source.enhanced_location.as_ref()) {
            Some(location) if location.public || replay => {
                self.content.definition(&location.definition_id).map(|definition| definition.name.as_str())
            }
            _ => None,
        };
        let configured_name = definition
            .and_then(|definition| definition.conflict_token_name.as_deref())
            .map(|template| template.replace("{location name}", location_name.unwrap_or("the enhanced location")));
        let lines = [
            match definition {
                Some(definition) => format!("Initiated by {}.", definition.name),
                None => "Generated conflict.".to_owned(),
            },
            target.map(|target| format!("Target: {target}.")).unwrap_or_default(),
            format!("Support: {}.", labels(&participation)),
            format!("Opposition: {}.", labels(&opposition)),
            match source_text {
                Some(text) => text.to_owned(),
                None if conflict.war => {
                    "Resolve this war conflict against its declared target using the normal war rules.".to_owned()
                }
                None => "Resolve using the initiating card's conflict rules.".to_owned(),
            },
            if conflict.automatic_opposition != 0 {
                format!("Automatic opposition: {}.", conflict.automatic_opposition)
            } else {
                String::new()
            },
            "This temporary token disappears when the conflict resolves or is canceled.".to_owned(),
        ];
        let text = lines.into_iter().filter(|line| !line.is_empty()).collect::<Vec<_>>().join("\n");
        let name = configured_name.unwrap_or_else(|| {
            if pawn {
                "The Secret Masters".to_owned()
            } else if let Some(definition) = definition {
                format!("{} Conflict", definition.name)
            } else {
                format!("{} Conflict", labels(&participation))
            }
        });
        let token_type = if pawn {
            "Intrigue and Psi".to_owned()
        } else {
            labels(&participation).replace(" or ", " and ")
        };
        let mut token = Map::new();
        token.insert("conflictId".to_owned(), json!(conflict.id));
        token.insert("type".to_owned(), json!(token_type));
        if let Some(definition) = definition {
            token.insert("sourceDefinitionId".to_owned(), json!(definition.id));
        }
        token.insert("participationAbilities".to_owned(), json!(ability_keys(&participation)));
        token.insert("oppositionAbilities".to_owned(), json!(ability_keys(&opposition)));
        Ok(Some(json!({
            "viewRef": format!("conflict-token:{}", conflict.id),
            "name": name,
            "primaryType": "conflict",
            "ownerSeat": conflict.initiator_seat,
            "controllerSeat": conflict.initiator_seat,
            "zone": "support",
            "rotated": false,
            "neutralized": false,
            "normalDamage": 0,
            "severeDamage": 0,
            "marks": {},
            "hidden": false,
            "text": text,
            "printedCost": null,
            "conflictToken": Value::Object(token),
        })))
    }
}

/// `[...new Set(list)]`: the first occurrence of each ability, in order.
fn dedupe(abilities: Vec<AbilityName>) -> Vec<AbilityName> {
    let mut unique: Vec<AbilityName> = Vec::new();
    for ability in abilities {
        if !unique.contains(&ability) {
            unique.push(ability);
        }
    }
    unique
}

/// The ability names as the card text spells them, in lowercase.
fn ability_key(ability: AbilityName) -> &'static str {
    match ability {
        AbilityName::Diplomacy => "diplomacy",
        AbilityName::Intrigue => "intrigue",
        AbilityName::Military => "military",
        AbilityName::Psi => "psi",
        AbilityName::Leadership => "leadership",
    }
}

fn ability_keys(abilities: &[AbilityName]) -> Vec<&'static str> {
    abilities.iter().map(|ability| ability_key(*ability)).collect()
}

/// Capitalized ability names joined with " or ", or the fallback when there are none.
fn labels(abilities: &[AbilityName]) -> String {
    let joined = abilities
        .iter()
        .map(|ability| {
            let key = ability_key(*ability);
            let mut letters = key.chars();
            letters.next().map_or_else(String::new, |first| first.to_uppercase().chain(letters).collect())
        })
        .collect::<Vec<_>>()
        .join(" or ");
    if joined.is_empty() { "As specified by the conflict rules".to_owned() } else { joined }
}
