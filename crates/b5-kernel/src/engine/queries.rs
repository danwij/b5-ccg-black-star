//! Read-only engine methods with few dependencies: the first translated leaves.

use super::{
    Engine,
    blanking::Reader,
    content::get_behavior,
    error::EngineResult,
    helpers::{action_active, active_factions, card_in_play},
    traits::names_drakh_ambassador,
};
use crate::model::{
    CardInstance, CardType, CharacterSearchRequest, CharacterSearchRequestFilter,
    ConflictEntryPolicies, ConflictEntryPoliciesKind, FactionState, JsNumber, ParticipationPolicies,
    ShadowOrVorlon, ZoneName, js,
};

impl Engine {
    // ts: Engine.name
    /// A seat's display name, or the seat ID when no seat has it.
    pub(crate) fn name(&self, seat_id: &str) -> String {
        self.state
            .factions
            .iter()
            .find(|seat| seat.seat_id == seat_id)
            .map_or_else(|| seat_id.to_owned(), |seat| seat.display_name.clone())
    }

    // ts: Engine.inPlay
    pub(crate) fn in_play(&self, card: &CardInstance) -> bool {
        card_in_play(card)
    }

    // ts: Engine.duplicateDrakhSearchLegal
    pub(crate) fn duplicate_drakh_search_legal(
        &self,
        actor: &str,
        source: &CardInstance,
    ) -> EngineResult<bool> {
        if self.zone_seat(source) != actor
            || source.zone != ZoneName::Hand
            || !self.behavior(source)?.is_some_and(|behavior| {
                behavior.character.as_ref().is_some_and(|character| {
                    character.duplicate_drakh_hand_search == Some(true)
                })
            })
        {
            return Ok(false);
        }
        let name = &self.def(source)?.name;
        for other in self.state.instances.values() {
            if other.controller_seat != actor
                && self.in_play(other)
                && self.def(other)?.name == *name
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.characterSearchMatches
    pub(crate) fn character_search_matches<'a>(
        &'a self,
        request: &CharacterSearchRequest,
    ) -> EngineResult<Vec<&'a CardInstance>> {
        use CharacterSearchRequestFilter::*;

        let pool: Vec<_> = if request.from_crusade.unwrap_or(false) {
            self.state
                .instances
                .values()
                .filter(|card| card.owner_seat == request.actor && card.zone == ZoneName::Crusade)
                .collect()
        } else {
            self.deck(&request.actor)
                .iter()
                .map(|id| self.instance(id))
                .collect::<EngineResult<_>>()?
        };
        let mut matches = Vec::new();
        for card in pool {
            let definition = self.def(card)?;
            let eligible = match request.filter {
                Ceo => {
                    definition.name == "Lise Hampton"
                        || definition.primary_type == CardType::Character
                            && self.loyal_to(card, Some("Human"))?
                            && self.behavior(card)?.is_some_and(|behavior| {
                                behavior.character.as_ref().is_some_and(|character| {
                                    character
                                        .can_replace_named
                                        .as_ref()
                                        .is_some_and(|names| !names.is_empty())
                                })
                            })
                }
                Isabelle => matches!(definition.name.as_str(), "Galen" | "Galen’s Ship" | "Galen's Ship"),
                AftermathCopies => {
                    definition.primary_type == CardType::Aftermath
                        && request
                            .names
                            .as_ref()
                            .is_some_and(|names| names.contains(&definition.name))
                }
                filter @ Group | filter @ Any | filter @ NonAmbassador | filter @ DifferentAmbassador => {
                    let drakh = definition.printed_race.as_deref() == Some("Drakh")
                        || definition.subtypes.iter().any(|subtype| subtype == "Drakh");
                    let ambassador = definition.primary_type == CardType::Character
                        && definition
                            .bold_traits
                            .iter()
                            .any(|title| names_drakh_ambassador(title));
                    drakh
                        && (filter == Any
                            || filter == Group && definition.primary_type == CardType::Group
                            || filter == NonAmbassador && !ambassador
                            || filter == DifferentAmbassador
                                && ambassador
                                && Some(definition.name.as_str()) != request.exclude_name.as_deref())
                }
            };
            if eligible {
                matches.push(card);
            }
        }
        Ok(matches)
    }

    // ts: Engine.bluffRevealBanned
    pub(crate) fn bluff_reveal_banned(&self, card: &CardInstance) -> bool {
        card.bluff_reveal_ban.as_ref().is_some_and(|ban| {
            ban.turn == self.state.turn && ban.generation == card.entry_generation
        })
    }

    // ts: Engine.politicalRace
    /// A seat in a civil war acts politically as its faction, otherwise as its race.
    pub(crate) fn political_race(&self, seat: &FactionState) -> String {
        if self.state.civil_war_races.contains(&seat.race) {
            seat.faction_id.clone()
        } else {
            seat.race.clone()
        }
    }

    // ts: Engine.activeIsaMembers
    pub(crate) fn active_isa_members(&self) -> Vec<String> {
        if !self.state.isa.exists {
            return Vec::new();
        }
        active_factions(&self.state)
            .filter(|seat| self.state.isa.members.contains(&seat.seat_id))
            .map(|seat| seat.seat_id.clone())
            .collect()
    }

    // ts: Engine.isaMembershipBlocked
    pub(crate) fn isa_membership_blocked(&self, actor: &str) -> EngineResult<bool> {
        for source in self.state.instances.values() {
            if self.in_play(source)
                && !self.host_text_blanked(source)?
                && self.behavior(source)?.is_some_and(|behavior| {
                    behavior
                        .aftermath
                        .as_ref()
                        .and_then(|aftermath| aftermath.blocks_isa_membership)
                        .unwrap_or(false)
                })
                && self
                    .state
                    .instances
                    .get(source.attached_to.as_deref().unwrap_or(""))
                    .is_some_and(|host| host.controller_seat == actor)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    // ts: Engine.entryPolicies
    /// This turn's uncanceled conflict-entry policies of one kind, in insertion order.
    pub(crate) fn entry_policies(
        &self,
        kind: ConflictEntryPoliciesKind,
    ) -> Vec<&ConflictEntryPolicies> {
        self.state
            .conflict_entry_policies
            .iter()
            .flatten()
            .filter(|policy| {
                policy.kind == kind
                    && policy.turn == self.state.turn
                    && !policy.canceled.unwrap_or(false)
            })
            .collect()
    }

    // ts: Engine.permanentElder
    /// An elder's influence less this turn's temporary grants, never below zero.
    pub(crate) fn permanent_elder(&self, king: ShadowOrVorlon) -> i64 {
        let total = match king {
            ShadowOrVorlon::Shadow => self.state.shadow_influence,
            ShadowOrVorlon::Vorlon => self.state.vorlon_influence,
        };
        let temporary: i64 = self
            .state
            .temporary_elder_influence
            .iter()
            .flatten()
            .filter(|grant| grant.elder == king)
            .map(|grant| grant.amount)
            .sum();
        (total - temporary).max(0)
    }

    // ts: Engine.activeParticipantPolicies
    /// This turn's participation policies whose granting action is still active.
    pub(crate) fn active_participant_policies(&self) -> Vec<&ParticipationPolicies> {
        self.state
            .participation_policies
            .iter()
            .flatten()
            .filter(|policy| {
                policy.turn == self.state.turn
                    && action_active(&self.state, policy.card_action_id.as_deref())
            })
            .collect()
    }

    // ts: Engine.effectiveBabylonInfluence
    /// Stored Babylon 5 influence plus continuous enhancement bonuses still in play.
    pub(crate) fn effective_babylon_influence(&self) -> EngineResult<JsNumber> {
        self.reader().effective_babylon_influence()
    }
}

impl Reader<'_> {
    // ts: effectiveBabylonInfluence (stats.ts)
    /// A neutralized enhancement stops adding influence; a character's bonus keeps counting.
    pub(crate) fn effective_babylon_influence(&self) -> EngineResult<JsNumber> {
        // A safe integer converts to f64 exactly.
        let mut total = self.state.babylon5_influence as f64;
        for source in self.state.instances.values() {
            if !matches!(
                source.zone,
                ZoneName::Support | ZoneName::InnerCircle | ZoneName::Agenda
            ) {
                continue;
            }
            let Some(definition) = self.effective_catalog_definition(source)? else {
                continue;
            };
            let reference = definition
                .behavior_refs_by_ruleset
                .get(&self.state.manifest.ruleset_id)
                .map(String::as_str);
            let behavior = get_behavior(reference)?;
            let enhancement = behavior.as_ref().and_then(|behavior| {
                behavior
                    .enhancement
                    .as_ref()?
                    .babylon_influence_while_in_play
            });
            let character = behavior
                .as_ref()
                .and_then(|behavior| behavior.character.as_ref()?.babylon_influence_while_in_play);
            let truthy =
                |amount: Option<JsNumber>| amount.is_some_and(|amount| js::truthy_number(amount.0));
            if (!truthy(enhancement) && !truthy(character)) || self.card_text_blanked(source)? {
                continue;
            }
            if !source.neutralized {
                total += enhancement.map_or(0.0, |amount| amount.0);
            }
            total += character.map_or(0.0, |amount| amount.0);
        }
        Ok(JsNumber(total))
    }
}
