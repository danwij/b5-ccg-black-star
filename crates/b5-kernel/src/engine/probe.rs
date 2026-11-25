//! Query probes: run a translated engine method on a state and return its result as JSON, so the
//! shadow harness can compare it with the TypeScript method on the same state. A method that
//! changes state runs on a copy of the engine and answers `{ result, state }` with the state it
//! leaves ([`mutate`]); the harness runs TypeScript's on a copy too and compares both.
//!
//! Arguments arrive as JSON: a card is its instance ID, a seat (`FactionState`) its seat ID, and an
//! enum its TypeScript string. [`METHODS`] lists the methods a probe can call; the harness probes
//! the methods both sides know.

use super::{Engine, error::EngineError};
use crate::model::{CardInstance, FactionState, JsNumber, SponsorOrPromote};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::Value;
use std::{error::Error, fmt};

/// The TypeScript names of the methods [`call`] can run.
pub const METHODS: &[&str] = &[
    "activeAgenda",
    "activeIsaMembers",
    "activeParticipantPolicies",
    "agendaRoundControlAllowed",
    "agendaRoundObserve",
    "agendaRoundSources",
    "agendaVictoryHomeAllowances",
    "alternatePricingPlans",
    "ancientSponsorshipAvailable",
    "appliedSponsorshipDiscount",
    "assumeSinclairReplacement",
    "behavior",
    "bluffRevealBanned",
    "calculateSponsorCost",
    "canSponsor",
    "canSponsorRequirements",
    "checkShadowWarThreshold",
    "chrysalisWaiver",
    "continuityKind",
    "continuitySources",
    "def",
    "effectiveBabylonInfluence",
    "enhancementSponsorLegal",
    "entryPolicies",
    "factionCostDelta",
    "factionMarkTotal",
    "factionMaySponsor",
    "forgetDeckOrder",
    "hasActivePreeminence",
    "hostTextBlanked",
    "inPlay",
    "leadersWorldTheoAllowed",
    "legalSponsors",
    "log",
    "loyalTo",
    "name",
    "observeContextualMarkGains",
    "omenDirectValues",
    "omenPrimeDirectProviders",
    "ongoingKind",
    "optionalSponsorSavings",
    "permanentElder",
    "politicalRace",
    "politicsMaximumUnrest",
    "politicsReconcile",
    "prompt",
    "pump",
    "reactionReconcile",
    "reconcileAttachedMarkPurges",
    "reconcileContinuityCards",
    "reconcileCultureUnrestFloors",
    "reconcileDamageFloors",
    "reconcileDirectRating",
    "reconcileDiscardLedger",
    "reconcileFiniteInfluence",
    "reconcileIsaFormation",
    "reconcileMartialLaw",
    "reconcileProvidedHostMarks",
    "reconcileRecoveryConstraints",
    "reconcileRootControl",
    "reconcileServiceAttachments",
    "recordBabylonMilestone",
    "roundControlAllowed",
    "setDeckOrder",
    "sponsorAffordable",
    "sponsorBaseCost",
    "sponsorCost",
    "sponsorInstanceCost",
    "sponsorPayable",
    "sponsorshipSponsors",
    "stats.cardTextBlanked",
    "stats.declarationBlanks",
    "stats.effectiveLoyalties",
    "stats.effectiveTraits",
    "stats.hostEffectSources",
    "stats.shadowWarThreshold",
    "stats.tableEnhancements",
    "takeOverBlocks",
    "vorlonDreamPotential",
];

#[derive(Debug)]
pub enum ProbeError {
    UnknownMethod(String),
    Argument {
        method: String,
        index: usize,
        reason: String,
    },
    Result(serde_json::Error),
    /// The method failed as the engine would: rejected, unsupported, or unreadable content.
    Engine(EngineError),
}

impl From<EngineError> for ProbeError {
    fn from(error: EngineError) -> Self {
        Self::Engine(error)
    }
}

impl ProbeError {
    /// The method reached a path the port has not translated; not a divergence.
    pub fn is_unsupported(&self) -> bool {
        matches!(self, Self::Engine(EngineError::Unsupported(_)))
    }

    /// The message of a rejection, which a TypeScript `throw` with the same message matches.
    pub fn rejection(&self) -> Option<&str> {
        match self {
            Self::Engine(EngineError::Rejected(message)) => Some(message),
            _ => None,
        }
    }
}

impl fmt::Display for ProbeError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnknownMethod(method) => write!(formatter, "no translated method {method}"),
            Self::Argument {
                method,
                index,
                reason,
            } => {
                write!(formatter, "{method} argument {index}: {reason}")
            }
            Self::Result(error) => write!(formatter, "result: {error}"),
            Self::Engine(error) => write!(formatter, "{error}"),
        }
    }
}

impl Error for ProbeError {}

struct Arguments<'a> {
    method: &'a str,
    values: &'a [Value],
    engine: &'a Engine,
}

impl<'a> Arguments<'a> {
    fn error(&self, index: usize, reason: impl Into<String>) -> ProbeError {
        ProbeError::Argument {
            method: self.method.to_owned(),
            index,
            reason: reason.into(),
        }
    }

    fn text(&self, index: usize) -> Result<&'a str, ProbeError> {
        self.values
            .get(index)
            .and_then(Value::as_str)
            .ok_or_else(|| self.error(index, "expected a string"))
    }

    fn card(&self, index: usize) -> Result<&'a CardInstance, ProbeError> {
        let id = self.text(index)?;
        self.engine
            .state
            .instances
            .get(id)
            .ok_or_else(|| self.error(index, format!("no instance {id}")))
    }

    fn seat(&self, index: usize) -> Result<&'a FactionState, ProbeError> {
        let id = self.text(index)?;
        self.engine
            .state
            .factions
            .iter()
            .find(|seat| seat.seat_id == id)
            .ok_or_else(|| self.error(index, format!("no seat {id}")))
    }

    fn parsed<T: DeserializeOwned>(&self, index: usize) -> Result<T, ProbeError> {
        let value = self
            .values
            .get(index)
            .ok_or_else(|| self.error(index, "missing"))?;
        serde_json::from_value(value.clone()).map_err(|error| self.error(index, error.to_string()))
    }
}

fn json<T: Serialize>(value: T) -> Result<Value, ProbeError> {
    serde_json::to_value(value).map_err(ProbeError::Result)
}

/// A mutator probe: run the method on a copy of the engine and answer with its result and the
/// state it leaves, which the harness compares with TypeScript's under the command state rule.
fn mutate<T: Serialize>(
    engine: &Engine,
    run: impl FnOnce(&mut Engine) -> Result<T, EngineError>,
) -> Result<Value, ProbeError> {
    let mut copy = engine.clone();
    let result = run(&mut copy)?;
    Ok(serde_json::json!({ "result": json(result)?, "state": json(&copy.state)? }))
}

/// Run `method` (its TypeScript name) with JSON `args` and return the result as JSON.
pub fn call(engine: &Engine, method: &str, args: &[Value]) -> Result<Value, ProbeError> {
    let arguments = Arguments {
        method,
        values: args,
        engine,
    };
    match method {
        "alternatePricingPlans" => json(engine.alternate_pricing_plans(arguments.text(0)?)?),
        "ancientSponsorshipAvailable" => {
            json(engine.ancient_sponsorship_available(arguments.seat(0)?, arguments.card(1)?)?)
        }
        "appliedSponsorshipDiscount" => {
            let definition = engine.def(arguments.card(1)?)?;
            json(JsNumber(engine.applied_sponsorship_discount(
                arguments.seat(0)?,
                &definition,
                None,
                None,
                false,
            )?))
        }
        "calculateSponsorCost" => {
            let definition = engine.def(arguments.card(1)?)?;
            json(engine.calculate_sponsor_cost(
                arguments.seat(0)?,
                &definition,
                None,
                None,
                0.0,
                false,
            )?)
        }
        "canSponsor" => {
            json(engine.can_sponsor(arguments.seat(0)?, arguments.card(1)?, false, false)?)
        }
        "canSponsorRequirements" => {
            json(engine.can_sponsor(arguments.seat(0)?, arguments.card(1)?, false, true)?)
        }
        "enhancementSponsorLegal" => {
            json(engine.enhancement_sponsor_legal(arguments.card(1)?, arguments.card(2)?)?)
        }
        "factionCostDelta" => {
            let definition = engine.def(arguments.card(1)?)?;
            json(JsNumber(engine.faction_cost_delta(
                arguments.seat(0)?,
                &definition,
                false,
                None,
                None,
            )?))
        }
        "optionalSponsorSavings" => json(JsNumber(engine.optional_sponsor_savings(
            arguments.seat(0)?,
            arguments.card(1)?,
            SponsorOrPromote::Sponsor,
        )?)),
        "sponsorAffordable" => json(engine.sponsor_affordable(
            arguments.seat(0)?,
            arguments.card(1)?,
            arguments.card(2)?,
            None,
        )?),
        "sponsorBaseCost" => {
            let definition = engine.def(arguments.card(1)?)?;
            json(engine.sponsor_base_cost(arguments.seat(0)?, &definition, None, None, false)?)
        }
        "sponsorCost" => {
            let definition = engine.def(arguments.card(1)?)?;
            json(engine.sponsor_cost(arguments.seat(0)?, &definition, None, None, 0.0)?)
        }
        "sponsorInstanceCost" => json(engine.sponsor_instance_cost(
            arguments.seat(0)?,
            arguments.card(1)?,
            None,
            None,
            0.0,
        )?),
        "sponsorPayable" => {
            let definition = engine.def(arguments.card(1)?)?;
            json(JsNumber(engine.sponsor_payable(
                arguments.seat(0)?,
                &definition,
                5.0,
            )?))
        }
        "sponsorshipSponsors" => {
            let sources = engine.sponsorship_sponsors(arguments.seat(0)?, arguments.card(1)?)?;
            json(sources.iter().map(|card| &card.id).collect::<Vec<_>>())
        }
        "vorlonDreamPotential" => json(JsNumber(engine.vorlon_dream_potential(
            arguments.seat(0)?,
            arguments.card(1)?,
            SponsorOrPromote::Sponsor,
        )?)),
        "activeIsaMembers" => json(engine.active_isa_members()),
        "activeAgenda" => json(engine.active_agenda(arguments.seat(0)?)?.as_deref()),
        "activeParticipantPolicies" => json(engine.active_participant_policies()),
        "agendaRoundControlAllowed" => {
            json(engine.agenda_round_control_allowed(arguments.text(0)?, arguments.card(1)?)?)
        }
        "agendaRoundSources" => {
            let actor: Option<String> = arguments.parsed(1)?;
            let sources = engine.agenda_round_sources(arguments.parsed(0)?, actor.as_deref())?;
            json(sources.iter().map(|card| &card.id).collect::<Vec<_>>())
        }
        "agendaRoundObserve" => mutate(engine, Engine::agenda_round_observe),
        "agendaVictoryHomeAllowances" => mutate(engine, Engine::agenda_victory_home_allowances),
        "assumeSinclairReplacement" => mutate(engine, |copy| {
            copy.assume_sinclair_replacement();
            Ok(())
        }),
        "checkShadowWarThreshold" => mutate(engine, Engine::check_shadow_war_threshold),
        "observeContextualMarkGains" => mutate(engine, Engine::observe_contextual_mark_gains),
        "omenPrimeDirectProviders" => mutate(engine, Engine::omen_prime_direct_providers),
        "politicsReconcile" => mutate(engine, Engine::politics_reconcile),
        "pump" => mutate(engine, Engine::pump),
        "reactionReconcile" => mutate(engine, Engine::reaction_reconcile),
        "reconcileAttachedMarkPurges" => mutate(engine, Engine::reconcile_attached_mark_purges),
        "reconcileContinuityCards" => mutate(engine, Engine::reconcile_continuity_cards),
        "reconcileCultureUnrestFloors" => mutate(engine, Engine::reconcile_culture_unrest_floors),
        "reconcileDamageFloors" => mutate(engine, Engine::reconcile_damage_floors),
        "reconcileDirectRating" => mutate(engine, Engine::reconcile_direct_rating),
        "reconcileIsaFormation" => mutate(engine, Engine::reconcile_isa_formation),
        "reconcileMartialLaw" => mutate(engine, Engine::reconcile_martial_law),
        "reconcileProvidedHostMarks" => mutate(engine, Engine::reconcile_provided_host_marks),
        "reconcileRecoveryConstraints" => mutate(engine, Engine::reconcile_recovery_constraints),
        "reconcileRootControl" => mutate(engine, Engine::reconcile_root_control),
        "reconcileServiceAttachments" => mutate(engine, Engine::reconcile_service_attachments),
        "politicsMaximumUnrest" => json(engine.politics_maximum_unrest(arguments.seat(0)?)?),
        "roundControlAllowed" => {
            json(engine.round_control_allowed(arguments.text(0)?, arguments.card(1)?)?)
        }
        "takeOverBlocks" => json(engine.take_over_blocks(arguments.text(0)?)?),
        "forgetDeckOrder" => {
            let seat = arguments.text(0)?;
            mutate(engine, |copy| {
                copy.forget_deck_order(seat);
                Ok(())
            })
        }
        "log" => {
            let (visibility, summary) = (arguments.text(0)?, arguments.text(1)?);
            let seat: Option<String> = arguments.parsed(2)?;
            mutate(engine, |copy| {
                copy.log(visibility, summary, seat.as_deref())
            })
        }
        "prompt" => {
            let choice = arguments.parsed(0)?;
            mutate(engine, |copy| {
                copy.prompt(choice);
                Ok(())
            })
        }
        "reconcileDiscardLedger" => mutate(engine, Engine::reconcile_discard_ledger),
        "reconcileFiniteInfluence" => mutate(engine, Engine::reconcile_finite_influence),
        "recordBabylonMilestone" => mutate(engine, Engine::record_babylon_milestone),
        "setDeckOrder" => {
            let (seat, order) = (arguments.text(0)?, arguments.parsed(1)?);
            mutate(engine, |copy| copy.set_deck_order(seat, order))
        }
        "stats.shadowWarThreshold" => json(engine.reader().shadow_war_threshold()?),
        "stats.tableEnhancements" => {
            let effects = engine.reader().table_enhancements()?;
            json(
                effects
                    .iter()
                    .map(|(source, effect)| serde_json::json!({ "source": source.id, "effect": effect }))
                    .collect::<Vec<_>>(),
            )
        }
        "behavior" => json(engine.behavior(arguments.card(0)?)?.as_deref()),
        "continuityKind" => json(engine.continuity_kind(arguments.card(0)?)?),
        "continuitySources" => {
            let sources = engine.continuity_sources(arguments.parsed(0)?, arguments.parsed(1)?)?;
            json(sources.iter().map(|card| &card.id).collect::<Vec<_>>())
        }
        "omenDirectValues" => {
            let controller: Option<String> = arguments.parsed(0)?;
            json(engine.omen_direct_values(controller.as_deref())?)
        }
        "ongoingKind" => json(engine.ongoing_kind(arguments.card(0)?)?),
        "effectiveBabylonInfluence" => json(engine.effective_babylon_influence()?),
        "loyalTo" => {
            let race: Option<String> = arguments.parsed(1)?;
            json(engine.loyal_to(arguments.card(0)?, race.as_deref())?)
        }
        "bluffRevealBanned" => json(engine.bluff_reveal_banned(arguments.card(0)?)),
        "chrysalisWaiver" => json(engine.chrysalis_waiver(arguments.text(0)?)?),
        "hasActivePreeminence" => json(engine.has_active_preeminence(arguments.card(0)?)?),
        "leadersWorldTheoAllowed" => json(engine.leaders_world_theo_allowed(arguments.card(0)?)?),
        "def" => json(engine.def(arguments.card(0)?)?.as_ref()),
        "entryPolicies" => json(engine.entry_policies(arguments.parsed(0)?)),
        "factionMarkTotal" => json(JsNumber(
            engine.faction_mark_total(arguments.seat(0)?, arguments.parsed(1)?)?,
        )),
        "factionMaySponsor" => {
            json(engine.faction_may_sponsor(arguments.seat(0)?, arguments.card(1)?)?)
        }
        "inPlay" => json(engine.in_play(arguments.card(0)?)),
        "legalSponsors" => {
            let action: Option<String> = arguments.parsed(1)?;
            let sources = engine.legal_sponsors(arguments.seat(0)?, action.as_deref())?;
            json(sources.iter().map(|card| &card.id).collect::<Vec<_>>())
        }
        "name" => json(engine.name(arguments.text(0)?)),
        "permanentElder" => json(engine.permanent_elder(arguments.parsed(0)?)),
        "politicalRace" => json(engine.political_race(arguments.seat(0)?)),
        "hostTextBlanked" => json(engine.host_text_blanked(arguments.card(0)?)?),
        "stats.cardTextBlanked" => json(engine.reader().card_text_blanked(arguments.card(0)?)?),
        "stats.declarationBlanks" => json(engine.reader().declaration_blanks(arguments.card(0)?)?),
        "stats.effectiveLoyalties" => {
            let card = arguments.card(0)?;
            let definition = engine
                .content
                .definition(&card.definition_id)
                .ok_or_else(|| {
                    arguments.error(0, format!("no definition {}", card.definition_id))
                })?;
            json(engine.reader().effective_loyalties(card, definition)?)
        }
        "stats.effectiveTraits" => {
            let card = arguments.card(0)?;
            let definition = engine
                .content
                .definition(&card.definition_id)
                .ok_or_else(|| {
                    arguments.error(0, format!("no definition {}", card.definition_id))
                })?;
            json(engine.reader().effective_traits(card, definition)?)
        }
        "stats.hostEffectSources" => {
            let sources = engine.reader().host_effect_sources(arguments.card(0)?)?;
            json(
                sources
                    .iter()
                    .map(|card| card.id.as_str())
                    .collect::<Vec<_>>(),
            )
        }
        other => Err(ProbeError::UnknownMethod(other.to_owned())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_listed_method_is_dispatched() {
        // A method listed but not dispatched would fail every probe of it as unknown.
        for method in METHODS {
            let source = include_str!("probe.rs");
            assert!(
                source.contains(&format!("\"{method}\" =>")),
                "{method} is listed but not dispatched"
            );
        }
        let mut sorted = METHODS.to_vec();
        sorted.sort_unstable();
        assert_eq!(sorted, METHODS, "keep METHODS sorted");
    }
}
