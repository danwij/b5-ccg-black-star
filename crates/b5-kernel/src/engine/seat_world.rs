//! The match as one seat may see it, for the engine's own what-if reads: the state a public packet
//! rebuilds (`capture_public_state_from`, then `rebuild_public_state`), without writing the packet.
//! A part with nothing to hide is taken over as it is; any other goes through the packet's redaction.

use super::public_reconstruction::{
    Path, Redactor, Secrets, action_choice, blank_omitted_keys, check_view, ordinary_action, read_public, shapes, to_value,
    unread_world_keys, view_cards,
};
use super::{Engine, error::EngineError, error::EngineResult};
use crate::model::{self, CardInstance, ConflictState, FactionState, MatchState, ZoneName};
use serde::ser::{Impossible, Serialize, SerializeMap, SerializeSeq, SerializeStruct, SerializeTuple, Serializer};
use serde_json::{Value, json};
use std::cell::Cell;
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

/// A public shape descriptor (`public-state-shapes.json`), read once.
enum Shape {
    Scalar,
    /// Never public as it is: the redaction decides.
    Hidden,
    Named(usize),
    Union(Vec<Shape>),
    List(Box<Shape>),
    Map(Box<Shape>),
    Record(HashMap<String, Shape>),
    /// A field the packet leaves out.
    Omitted,
}

impl Shape {
    fn read(value: &Value, names: &HashMap<&str, usize>) -> Self {
        let read = |value: &Value| Self::read(value, names);
        if value == "scalar" {
            Self::Scalar
        } else if let Some(name) = value.get("ref").and_then(Value::as_str) {
            // A remembered card gets a new key when it is read back.
            names.get(name).filter(|_| name != "CardInstance").map_or(Self::Hidden, |index| Self::Named(*index))
        } else if let Some(options) = value.get("union").and_then(Value::as_array) {
            Self::Union(options.iter().map(read).collect())
        } else if let Some(item) = value.get("array") {
            Self::List(Box::new(read(item)))
        } else if let Some(item) = value.get("map") {
            Self::Map(Box::new(read(item)))
        } else if let Some(fields) = value.get("fields").and_then(Value::as_object) {
            let omitted = value.get("omitted").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str);
            let mut known: HashMap<String, Shape> = omitted.map(|key| (key.to_owned(), Self::Omitted)).collect();
            known.extend(fields.iter().map(|(key, shape)| (key.clone(), read(shape))));
            Self::Record(known)
        } else {
            Self::Hidden
        }
    }
}

struct Shapes {
    records: Vec<Shape>,
    card: usize,
    faction: usize,
    conflict: usize,
    state: HashMap<String, Shape>,
}

impl Shapes {
    fn get() -> EngineResult<&'static Self> {
        static KNOWN: OnceLock<Option<Shapes>> = OnceLock::new();
        KNOWN.get_or_init(Self::read).as_ref().ok_or(EngineError::Invariant("public-state-shapes.json lacks a schema"))
    }

    fn read() -> Option<Self> {
        let all = shapes().ok()?;
        let schemas = all.get("schemas")?.as_object()?;
        let names: HashMap<&str, usize> = schemas.keys().enumerate().map(|(index, name)| (name.as_str(), index)).collect();
        let Shape::Record(state) = Shape::read(schemas.get("MatchState")?, &names) else { return None };
        let boundary = |name: &str| {
            let fields = all.get("classification").and_then(|all| all.get(name)).and_then(Value::as_object);
            fields.into_iter().flatten().filter(|(_, kind)| *kind == "boundary").map(|(key, _)| key.clone())
        };
        let records = schemas.iter().map(|(name, schema)| {
            let mut shape = Shape::read(schema, &names);
            if let Shape::Record(fields) = &mut shape {
                for key in boundary(name) {
                    fields.entry(key).or_insert(Shape::Omitted);
                }
            }
            shape
        });
        Some(Self {
            records: records.collect(),
            card: *names.get("CardInstance")?,
            faction: *names.get("FactionState")?,
            conflict: *names.get("ConflictState")?,
            state,
        })
    }
}

/// Why a part is not taken over as it is.
#[derive(Debug)]
enum Stop {
    /// The redaction would change it, or might.
    Changes,
    /// It has another shape; the next one of a union may fit.
    Misfit,
}

impl std::fmt::Display for Stop {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("not public as it is")
    }
}

impl std::error::Error for Stop {}

impl serde::ser::Error for Stop {
    fn custom<T: std::fmt::Display>(_: T) -> Self {
        Self::Changes
    }
}

/// Walks a value as it would serialize, writing nothing. `Ok`: redacting it and reading it back gives the same value.
#[derive(Clone, Copy)]
struct Scan<'a> {
    shapes: &'static Shapes,
    secrets: &'a Secrets<'a>,
    shape: &'static Shape,
    /// A card of the table itself, whose key and stored cards are replaced either way.
    table_card: bool,
}

impl Scan<'_> {
    fn check<T: Serialize + ?Sized>(self, value: &T) -> Result<(), Stop> {
        match self.shape {
            Shape::Named(index) => {
                let shape = self.shapes.records.get(*index).ok_or(Stop::Changes)?;
                Self { shape, ..self }.check(value)
            }
            Shape::Union(options) => {
                for shape in options {
                    match (Self { shape, ..self }).check(value) {
                        Err(Stop::Misfit) => {}
                        fits => return fits,
                    }
                }
                Err(Stop::Misfit)
            }
            Shape::Scalar | Shape::Hidden | Shape::List(_) | Shape::Map(_) | Shape::Record(_) | Shape::Omitted => {
                value.serialize(self)
            }
        }
    }

    fn scalar(self) -> Result<(), Stop> {
        if matches!(self.shape, Shape::Scalar) { Ok(()) } else { self.other() }
    }

    fn other<T>(self) -> Result<T, Stop> {
        Err(if matches!(self.shape, Shape::Hidden) { Stop::Changes } else { Stop::Misfit })
    }
}

struct Items<'a>(Scan<'a>);

struct Fields<'a> {
    scan: Scan<'a>,
    key: Option<String>,
    /// How many of a remembered card's marks (`hydrate`) the record has.
    card_marks: u8,
}

impl<'a> Fields<'a> {
    fn open(scan: Scan<'a>) -> Result<Self, Stop> {
        if matches!(scan.shape, Shape::Map(_) | Shape::Record(_)) {
            Ok(Self { scan, key: None, card_marks: 0 })
        } else {
            scan.other()
        }
    }

    fn field<T: Serialize + ?Sized>(&mut self, key: &str, value: &T) -> Result<(), Stop> {
        let scan = self.scan;
        if scan.table_card && matches!(key, "secretKey" | "storedInstanceIds") {
            return Ok(());
        }
        let shape = match scan.shape {
            Shape::Map(shape) => shape,
            Shape::Record(fields) => fields.get(key).ok_or(Stop::Misfit)?,
            Shape::Scalar | Shape::Hidden | Shape::Named(_) | Shape::Union(_) | Shape::List(_) | Shape::Omitted => {
                return Err(Stop::Changes);
            }
        };
        if matches!(shape, Shape::Omitted) {
            return Err(Stop::Changes);
        }
        self.card_marks += u8::from(matches!(key, "definitionId" | "entryGeneration" | "zone"));
        if scan.secrets.match_text(key) || matches!(key, "__proto__" | "constructor" | "prototype") {
            return Err(Stop::Changes);
        }
        Scan { shape, table_card: false, ..scan }.check(value)
    }

    fn close(&self) -> Result<(), Stop> {
        if self.card_marks == 3 && !self.scan.table_card { Err(Stop::Changes) } else { Ok(()) }
    }
}

impl SerializeSeq for Items<'_> {
    type Ok = ();
    type Error = Stop;

    fn serialize_element<T: Serialize + ?Sized>(&mut self, value: &T) -> Result<(), Stop> {
        self.0.check(value)
    }

    fn end(self) -> Result<(), Stop> {
        Ok(())
    }
}

impl SerializeTuple for Items<'_> {
    type Ok = ();
    type Error = Stop;

    fn serialize_element<T: Serialize + ?Sized>(&mut self, value: &T) -> Result<(), Stop> {
        self.0.check(value)
    }

    fn end(self) -> Result<(), Stop> {
        Ok(())
    }
}

impl SerializeMap for Fields<'_> {
    type Ok = ();
    type Error = Stop;

    fn serialize_key<T: Serialize + ?Sized>(&mut self, key: &T) -> Result<(), Stop> {
        let key = serde_json::to_value(key).map_err(|_| Stop::Changes)?;
        self.key = Some(key.as_str().ok_or(Stop::Changes)?.to_owned());
        Ok(())
    }

    fn serialize_value<T: Serialize + ?Sized>(&mut self, value: &T) -> Result<(), Stop> {
        let key = self.key.take().ok_or(Stop::Changes)?;
        self.field(&key, value)
    }

    fn end(self) -> Result<(), Stop> {
        self.close()
    }
}

impl SerializeStruct for Fields<'_> {
    type Ok = ();
    type Error = Stop;

    fn serialize_field<T: Serialize + ?Sized>(&mut self, key: &'static str, value: &T) -> Result<(), Stop> {
        self.field(key, value)
    }

    fn end(self) -> Result<(), Stop> {
        self.close()
    }
}

macro_rules! scalars {
    ($($name:ident: $type:ty),*) => {
        $(fn $name(self, _: $type) -> Result<(), Stop> {
            self.scalar()
        })*
    };
}

impl<'a> Serializer for Scan<'a> {
    type Ok = ();
    type Error = Stop;
    type SerializeSeq = Items<'a>;
    type SerializeTuple = Items<'a>;
    type SerializeTupleStruct = Impossible<(), Stop>;
    type SerializeTupleVariant = Impossible<(), Stop>;
    type SerializeMap = Fields<'a>;
    type SerializeStruct = Fields<'a>;
    type SerializeStructVariant = Impossible<(), Stop>;

    scalars! {
        serialize_bool: bool, serialize_i8: i8, serialize_i16: i16, serialize_i32: i32, serialize_i64: i64,
        serialize_i128: i128, serialize_u8: u8, serialize_u16: u16, serialize_u32: u32, serialize_u64: u64,
        serialize_u128: u128, serialize_f32: f32, serialize_f64: f64
    }

    fn serialize_char(self, _: char) -> Result<(), Stop> {
        Err(Stop::Changes)
    }

    fn serialize_str(self, value: &str) -> Result<(), Stop> {
        self.scalar()?;
        if self.secrets.match_text(value) { Err(Stop::Changes) } else { Ok(()) }
    }

    fn serialize_bytes(self, _: &[u8]) -> Result<(), Stop> {
        Err(Stop::Changes)
    }

    // `null` is public in any shape.
    fn serialize_none(self) -> Result<(), Stop> {
        Ok(())
    }

    fn serialize_unit(self) -> Result<(), Stop> {
        Ok(())
    }

    fn serialize_unit_struct(self, _: &'static str) -> Result<(), Stop> {
        Ok(())
    }

    fn serialize_some<T: Serialize + ?Sized>(self, value: &T) -> Result<(), Stop> {
        value.serialize(self)
    }

    fn serialize_unit_variant(self, _: &'static str, _: u32, variant: &'static str) -> Result<(), Stop> {
        self.serialize_str(variant)
    }

    fn serialize_newtype_struct<T: Serialize + ?Sized>(self, _: &'static str, value: &T) -> Result<(), Stop> {
        value.serialize(self)
    }

    fn serialize_newtype_variant<T: Serialize + ?Sized>(
        self, _: &'static str, _: u32, _: &'static str, _: &T,
    ) -> Result<(), Stop> {
        Err(Stop::Changes)
    }

    fn serialize_seq(self, _: Option<usize>) -> Result<Items<'a>, Stop> {
        let Shape::List(shape) = self.shape else { return self.other() };
        Ok(Items(Scan { shape, table_card: false, ..self }))
    }

    fn serialize_tuple(self, _: usize) -> Result<Items<'a>, Stop> {
        self.serialize_seq(None)
    }

    fn serialize_tuple_struct(self, _: &'static str, _: usize) -> Result<Self::SerializeTupleStruct, Stop> {
        Err(Stop::Changes)
    }

    fn serialize_tuple_variant(
        self, _: &'static str, _: u32, _: &'static str, _: usize,
    ) -> Result<Self::SerializeTupleVariant, Stop> {
        Err(Stop::Changes)
    }

    fn serialize_map(self, _: Option<usize>) -> Result<Fields<'a>, Stop> {
        Fields::open(self)
    }

    fn serialize_struct(self, _: &'static str, _: usize) -> Result<Fields<'a>, Stop> {
        Fields::open(self)
    }

    fn serialize_struct_variant(
        self, _: &'static str, _: u32, _: &'static str, _: usize,
    ) -> Result<Self::SerializeStructVariant, Stop> {
        Err(Stop::Changes)
    }
}

/// The public fields of a match, by their JSON names, less those [`Engine::seat_world`] writes itself.
macro_rules! public_fields {
    (optional { $($optional:literal $o:ident),* $(,)? } required { $($required:literal $r:ident),* $(,)? }) => {
        #[cfg(test)]
        const PUBLIC_FIELDS: &[&str] = &[$($optional,)* $($required),*];

        fn take_public_fields(world: &mut MatchState, state: &MatchState, public: &Public<'_>) -> EngineResult<()> {
            $(if let Some(value) = &state.$o {
                world.$o = match public.redacted_field($optional, value)? {
                    None => state.$o.clone(),
                    Some(redacted) => read_public(redacted, model::read_redacted_optional)?,
                };
            })*
            $(world.$r = match public.redacted_field($required, &state.$r)? {
                None => state.$r.clone(),
                Some(redacted) => read_public(redacted, model::read_redacted)?,
            };)*
            Ok(())
        }
    };
}

public_fields! {
    optional {
        "prolongedTalks" prolonged_talks, "abandonedSources" abandoned_sources, "corporateDebts" corporate_debts,
        "loyaltyContests" loyalty_contests, "lateConflictCouncilUsedRaces" late_conflict_council_used_races,
        "lateConflictSanctions" late_conflict_sanctions, "timeJumpGrants" time_jump_grants,
        "recurringConflicts" recurring_conflicts, "entryPromotionInstallments" entry_promotion_installments,
        "roundFinalUsed" round_final_used, "roundFinalAction" round_final_action, "roundForcedEnd" round_forced_end,
        "racePsiConflictWards" race_psi_conflict_wards, "searchSignsUses" search_signs_uses,
        "searchMeddleTargets" search_meddle_targets, "reactionPresidentConflictSeat" reaction_president_conflict_seat,
        "reactionPredictions" reaction_predictions, "reactionDues" reaction_dues,
        "mobilizationResolutionTurn" mobilization_resolution_turn, "babylonDestroyedCount" babylon_destroyed_count,
        "continuityNotOne" continuity_not_one, "continuityStopsPlayed" continuity_stops_played,
        "continuityAgendaBans" continuity_agenda_bans, "responseParticipation" response_participation,
        "ongoingGalenOffers" ongoing_galen_offers, "ongoingFirstSponsorships" ongoing_first_sponsorships,
        "ongoingMarkOffers" ongoing_mark_offers, "ongoingConsents" ongoing_consents,
        "ongoingAdmissions" ongoing_admissions, "ongoingKosh" ongoing_kosh, "ongoingDuties" ongoing_duties,
        "ongoingSponsorBans" ongoing_sponsor_bans, "ongoingMajorVictories" ongoing_major_victories,
        "ongoingVictoryCheckpoint" ongoing_victory_checkpoint, "forceBackDormant" force_back_dormant,
        "trapAttacks" trap_attacks, "consumedChoices" consumed_choices, "kemmerAdmissions" kemmer_admissions,
        "agendaVictoryFeastWars" agenda_victory_feast_wars, "agendaVictoryLosses" agenda_victory_losses,
        "conditionRules" condition_rules, "conditionPayments" condition_payments,
        "abilityAdmissions" ability_admissions, "organelleHealing" organelle_healing, "plaguedSpecies" plagued_species,
        "leagueSupportSeat" league_support_seat, "startingTensions" starting_tensions,
        "sinclairAssumedReplaced" sinclair_assumed_replaced, "promotionExpiries" promotion_expiries,
        "markAbilityEffects" mark_ability_effects, "neutralizationHistory" neutralization_history,
        "visitorDiscounts" visitor_discounts, "airRestorationOffers" air_restoration_offers,
        "presidentialCoupPlayed" presidential_coup_played, "nextActionEventProtections" next_action_event_protections,
        "conflictIncomeRedirects" conflict_income_redirects, "pawnPermissions" pawn_permissions,
        "deckDeclarationUses" deck_declaration_uses, "unexpectedActivities" unexpected_activities,
        "feintDuties" feint_duties, "hiddenAgentSchedule" hidden_agent_schedule, "worldGoneMad" world_gone_mad,
        "fateIgnores" fate_ignores, "doomedReturns" doomed_returns, "apocalypsePurges" apocalypse_purges,
        "tacticsThree" tactics_three, "gestalts" gestalts, "globalShadowDiscounts" global_shadow_discounts,
        "sheridanSucceededSinclair" sheridan_succeeded_sinclair, "aftermathNegationBans" aftermath_negation_bans,
        "verdictRevealPending" verdict_reveal_pending,
        "buildingInfluence" building_influence, "resolutionDiscards" resolution_discards,
        "contingencyActionUses" contingency_action_uses, "deferredPoliticalRules" deferred_political_rules,
        "councilVoteControls" council_vote_controls, "endTurnEventReturns" end_turn_event_returns,
        "retainedAftermathHistory" retained_aftermath_history, "resolutionSearchTurn" resolution_search_turn,
        "readyResourcesOpen" ready_resources_open, "zathrasEntryTransfers" zathras_entry_transfers,
        "zathrasEffects" zathras_effects, "specialCardPlayHistory" special_card_play_history,
        "councilAbstentions" council_abstentions,
        "groupReadyQueue" group_ready_queue, "drawServiceUses" draw_service_uses,
        "drawRotationOffers" draw_rotation_offers, "declarationSourceUses" declaration_source_uses,
        "repeatConflictSeat" repeat_conflict_seat, "initiatingConflictId" initiating_conflict_id,
        "declarationBaseline" declaration_baseline, "conflictOrderEffects" conflict_order_effects,
        "zathrasReplacementReturns" zathras_replacement_returns, "entryMarkPurges" entry_mark_purges,
        "traitBenefits" trait_benefits, "actionFirstSeat" action_first_seat,
        "actionOpportunitySeat" action_opportunity_seat, "tensionDiscards" tension_discards,
        "grantedAbilityActions" granted_ability_actions, "influenceOnlyAgendaBindings" influence_only_agenda_bindings,
        "resolvingConflictId" resolving_conflict_id, "voteRound" vote_round,
        "leadersWorldConflictLosses" leaders_world_conflict_losses, "agendaWinMarkTriggers" agenda_win_mark_triggers,
        "borrowedDiscardCharacters" borrowed_discard_characters, "discardEventPlay" discard_event_play,
        "discardOrder" discard_order, "discardUnknown" discard_unknown, "participationPolicies" participation_policies,
        "participationEffects" participation_effects, "hostBoostUses" host_boost_uses,
        "delayedCharacterDamage" delayed_character_damage, "mercenaryServiceUses" mercenary_service_uses,
        "groupServiceTargets" group_service_targets, "shadowWarBans" shadow_war_bans,
        "favorObligations" favor_obligations, "rabbleBonuses" rabble_bonuses, "homunculusGains" homunculus_gains,
        "sourceActions" source_actions, "actionGrants" action_grants, "actionControls" action_controls,
        "participationHistory" participation_history, "actionBans" action_bans, "conflictPolicies" conflict_policies,
        "readyHealingQueue" ready_healing_queue, "turnRules" turn_rules, "conflictVictories" conflict_victories,
        "exposedDeadlines" exposed_deadlines, "warObservedTurn" war_observed_turn,
        "sponsorshipIdentityBans" sponsorship_identity_bans, "conflictEntryPolicies" conflict_entry_policies,
        "entryRetaliations" entry_retaliations, "temporaryElderInfluence" temporary_elder_influence,
        "shadowWarHasBegun" shadow_war_has_begun,
        "babylonReachedTwentyBeforeShadowWar" babylon_reached_twenty_before_shadow_war,
        "babylonTransferUsage" babylon_transfer_usage, "promotionReactions" promotion_reactions,
        "characterReactions" character_reactions, "delayedPowerBonuses" delayed_power_bonuses,
        "readyPayments" ready_payments, "drawObligations" draw_obligations, "characterPenalties" character_penalties,
        "freeDrawForfeits" free_draw_forfeits, "actionChances" action_chances,
        "pendingDiscardRetrieval" pending_discard_retrieval, "aftermathRecoveryQueue" aftermath_recovery_queue,
        "namedCharacterControllers" named_character_controllers, "corpsSponsorIncome" corps_sponsor_income,
        "fleetCopyAllowances" fleet_copy_allowances, "attackDamageBatch" attack_damage_batch,
        "attackHistory" attack_history, "pairConflictRules" pair_conflict_rules, "stateNegations" state_negations,
        "councilConflictPenalties" council_conflict_penalties, "councilVoteEffect" council_vote_effect,
    }
    required {
        "version" version, "status" status, "turn" turn, "phase" phase, "substep" substep, "initiative" initiative,
        "tensions" tensions, "civilWarRaces" civil_war_races, "relations" relations,
        "babylon5Influence" babylon5_influence, "shadowInfluence" shadow_influence, "vorlonInfluence" vorlon_influence,
        "shadowWar" shadow_war, "shadowVorlonInfluenceLocked" shadow_vorlon_influence_locked,
        "controlBidUsedTurn" control_bid_used_turn, "skipActionRoundUntilTurn" skip_action_round_until_turn,
        "forbidSustainUntilTurn" forbid_sustain_until_turn, "forbidEventsUntilTurn" forbid_events_until_turn,
        "forbidCharacterSponsorUntilTurn" forbid_character_sponsor_until_turn,
        "cannotAttackUntilTurn" cannot_attack_until_turn,
        "onlyInitiatorMayDeclareSeat" only_initiator_may_declare_seat,
        "onlyInitiatorMayDeclareUntilTurn" only_initiator_may_declare_until_turn, "isa" isa, "operations" operations,
        "eventPlays" event_plays, "bannedIdentityKeys" banned_identity_keys,
        "removedPersonalities" removed_personalities, "crusadeHostId" crusade_host_id, "resumeStack" resume_stack,
        "sequence" sequence, "readyRounds" ready_rounds, "activeSeat" active_seat, "passMarks" pass_marks,
        "cursor" cursor, "resolutionQueue" resolution_queue, "aftermathMarks" aftermath_marks,
        "grantLinks" grant_links, "winners" winners, "revealedThisTrigger" revealed_this_trigger,
        "lastChanceSequence" last_chance_sequence, "actionOrdinal" action_ordinal, "mercenaryTie" mercenary_tie,
        "attackContext" attack_context, "changeLog" change_log,
    }
}

/// What a planner starts a decision from: the public state a packet would rebuild, without the packet.
#[derive(Debug, Clone, PartialEq)]
pub struct SeatStart {
    /// The rebuilt state, with the seat's ordinary action choice when it continues one.
    pub state: MatchState,
    /// A packet's `binding`: recipient, version, manifest hash and decision.
    pub binding: Value,
    /// A packet's `world` and `factions`, for the rule fingerprint.
    pub rules: Value,
    /// The id and entry generation of each card the seat sees, in table order.
    pub generations: Vec<(String, f64)>,
    /// A packet's `cards`, for a declaration decision only.
    pub cards: Vec<Value>,
    /// A packet's `unknown.references`: a redaction met a reference the seat cannot resolve.
    pub unknown_references: bool,
}

/// What one seat may see, for taking parts of a match over.
struct Public<'a> {
    shapes: &'static Shapes,
    secrets: &'a Secrets<'a>,
    visible: &'a HashSet<&'a str>,
    /// Whether a redaction met a reference the seat cannot resolve (a packet's `unknown.references`).
    unknown: Cell<bool>,
}

impl Public<'_> {
    fn holds<T: Serialize>(&self, shape: &'static Shape, table_card: bool, value: &T) -> bool {
        Scan { shapes: self.shapes, secrets: self.secrets, shape, table_card }.check(value).is_ok()
    }

    fn redact<T>(&self, run: impl FnOnce(&mut Redactor<'_>) -> EngineResult<T>) -> EngineResult<T> {
        let mut redactor = Redactor { secrets: Some(self.secrets), visible: Some(self.visible), unknown: false };
        let result = run(&mut redactor);
        self.unknown.set(self.unknown.get() || redactor.unknown);
        result
    }

    /// The redacted JSON of a match field, or `None` when the field is public as it is.
    fn redacted_field<T: Serialize>(&self, key: &'static str, value: &T) -> EngineResult<Option<Value>> {
        let shape = self.shapes.state.get(key).ok_or(EngineError::Invariant("a public match field without a shape"))?;
        if self.holds(shape, false, value) { Ok(None) } else { self.redact_field(key, to_value(value)?).map(Some) }
    }

    fn redact_field(&self, key: &'static str, mut value: Value) -> EngineResult<Value> {
        let shape = shapes()?.pointer("/schemas/MatchState/fields").and_then(|fields| fields.get(key));
        let shape = shape.ok_or(EngineError::Invariant("a public match field without a shape"))?;
        self.redact(|redactor| redactor.project_or_null(&mut value, shape, &Path::Root(key)))?;
        blank_omitted_keys(key, &mut value);
        Ok(value)
    }

    /// One whole record: a faction, conflict or card.
    fn record<T: Serialize + serde::de::DeserializeOwned + Clone>(
        &self, value: &T, index: usize, root: &'static str,
    ) -> EngineResult<T> {
        let shape = self.shapes.records.get(index).ok_or(EngineError::Invariant("a record without a shape"))?;
        if self.holds(shape, root == "CardInstance", value) {
            return Ok(value.clone());
        }
        read_public(self.redact(|redactor| redactor.copy(to_value(value)?, root))?, model::read_redacted)
    }
}

impl Engine {
    /// A quiet match as `recipient` may see it, rebuilt for what-if reads.
    pub(super) fn seat_world(&self, recipient: &str) -> EngineResult<MatchState> {
        let visible = self.visible_cards(recipient)?;
        Ok(self.seat_world_from(recipient, &visible, None)?.0)
    }

    /// [`Self::seat_world`] of the cards in `visible`, on `base` (a fresh state of the same factions) when
    /// given, and whether it met a reference the seat cannot resolve.
    fn seat_world_from(
        &self, recipient: &str, visible: &HashSet<&str>, base: Option<&MatchState>,
    ) -> EngineResult<(MatchState, bool)> {
        let state = &self.state;
        let secrets = Secrets::of(state, visible);
        let public = Public { shapes: Shapes::get()?, secrets: &secrets, visible, unknown: Cell::new(false) };
        let shown = self.shown_definitions(visible);

        let mut factions: Vec<FactionState> = Vec::new();
        for seat in &state.factions {
            factions.push(public.record(seat, public.shapes.faction, "FactionState")?);
        }
        let seats: Vec<Value> = factions.iter().map(|seat| json!({
            "seatId": seat.seat_id, "factionId": seat.faction_id, "race": seat.race,
            "displayName": seat.display_name, "designations": seat.designations,
        })).collect();
        let mut world = match base {
            Some(base) => MatchState { match_id: "public-state-analysis".to_owned(), ..base.clone() },
            None => Self::fresh_match_state("public-state-analysis", &to_value(&state.manifest)?, &seats, 1.0)?,
        };
        world.factions = factions;
        take_public_fields(&mut world, state, &public)?;

        if let Some(history) = &state.sponsored_card_history {
            let mut concealed = Vec::new();
            for entry in history {
                concealed.push(self.definition_concealed(&shown, &entry.definition_id)?);
            }
            world.sponsored_card_history = if concealed.contains(&true) {
                let mut entries = to_value(history)?;
                for (entry, concealed) in entries.as_array_mut().into_iter().flatten().zip(concealed) {
                    if concealed && let Some(fields) = entry.as_object_mut() {
                        fields.insert("definitionId".into(), Value::Null);
                    }
                }
                read_public(public.redact_field("sponsoredCardHistory", entries)?, model::read_redacted_optional)?
            } else {
                match public.redacted_field("sponsoredCardHistory", history)? {
                    None => Some(history.clone()),
                    Some(redacted) => read_public(redacted, model::read_redacted_optional)?,
                }
            };
        }
        let behaviors = self.shown_behaviors(&shown);
        let uses: Vec<_> = state.conflict_game_uses.iter().flatten()
            .filter(|entry| behaviors.contains(entry.behavior_id.as_str())).cloned().collect();
        world.conflict_game_uses = match public.redacted_field("conflictGameUses", &uses)? {
            None => Some(uses),
            Some(redacted) => read_public(redacted, model::read_redacted_optional)?,
        };
        let mut plays = public.redact_field("aftermathPlays", to_value(&state.aftermath_plays)?)?;
        for (play, held) in plays.as_array_mut().into_iter().flatten().zip(&state.aftermath_plays) {
            let ops = public.redact(|redactor| redactor.aftermath_effects(held))?;
            if let Some(play) = play.as_object_mut() {
                play.insert("opsJson".into(), json!(Value::Array(ops).to_string()));
            }
        }
        world.aftermath_plays = read_public(plays, model::read_redacted)?;
        (world.used_unique, world.ever_entered_names) = self.public_history(&shown)?;

        for card in state.instances.values().filter(|card| visible.contains(card.id.as_str())) {
            let mut card: CardInstance = if public.holds(
                public.shapes.records.get(public.shapes.card).ok_or(EngineError::Invariant("a record without a shape"))?,
                true,
                card,
            ) {
                card.clone()
            } else {
                let mut redacted = public.redact(|redactor| redactor.copy(to_value(card)?, "CardInstance"))?;
                // The reader asks for both; they are replaced below.
                if let Some(fields) = redacted.as_object_mut() {
                    fields.insert("secretKey".into(), json!(""));
                    fields.insert("storedInstanceIds".into(), json!([]));
                }
                read_public(redacted, model::read_redacted)?
            };
            if self.content.definition(&card.definition_id).is_none() {
                return Err(EngineError::Rejected("Unknown reconstructed card definition.".to_owned()));
            }
            card.secret_key = format!("simulation-{}", card.id);
            card.stored_instance_ids = Vec::new();
            if card.zone == ZoneName::Hand && card.owner_seat != recipient {
                card.revealed_hand_key = Some(card.secret_key.clone());
            }
            world.instances.insert(card.id.clone(), card)?;
        }
        let shown_conflict = |conflict: &&ConflictState| !conflict.face_down || conflict.initiator_seat == recipient;
        for conflict in state.conflicts.iter().filter(shown_conflict) {
            world.conflicts.push(public.record(conflict, public.shapes.conflict, "ConflictState")?);
        }
        let mut sequences = Vec::new();
        if let Some(monitored) = self.public_monitored_snapshot()? {
            world.monitored_deals = Some(super::public_reconstruction::monitored_contracts(&monitored)?);
            sequences = super::public_reconstruction::commitment_sequences(&monitored);
        }
        let mut engine = Self::new(world, self.content.clone());
        engine.finish_seat_world(&sequences)?;
        Ok((*engine.state, public.unknown.get()))
    }

    /// What the planner starts from for `recipient`'s decision in `view` (this state's `project`), built
    /// straight from the state: the same as rebuilding `baseline` from `capture_public_state_from(view)`
    /// with `reconstruct_public_state`, the packet's binding, rule fields and card generations included.
    pub fn seat_start(&self, recipient: &str, view: &Value, baseline: &MatchState) -> EngineResult<SeatStart> {
        self.read_cache.enter(|| {
            let state = &self.state;
            check_view(state, recipient, view)?;
            let visible = view_cards(view);
            let (mut world, unknown) = self.seat_world_from(recipient, &visible, Some(baseline))?;
            let (rules, rules_unknown) = self.public_rules_of(&visible, unread_world_keys()?)?;
            if ordinary_action(state, recipient) {
                world.pending = action_choice(recipient, view.pointer("/pending/decision"))?;
            }
            // The planner tells identical held declarations apart by their packet entries.
            let mut cards = Vec::new();
            let mut cards_unknown = false;
            if view.pointer("/pending/decision/kind").and_then(Value::as_str) == Some("declare") {
                let secrets = Secrets::of(state, &visible);
                let mut redact = Redactor { secrets: Some(&secrets), visible: Some(&visible), unknown: false };
                for card in state.instances.values().filter(|card| visible.contains(card.id.as_str())) {
                    cards.push(redact.copy(to_value(card)?, "CardInstance")?);
                }
                cards_unknown = redact.unknown;
            }
            let generations = state.instances.values()
                .filter(|card| visible.contains(card.id.as_str()))
                .map(|card| (card.id.clone(), card.entry_generation as f64))
                .collect();
            Ok(SeatStart {
                state: world,
                binding: json!({
                    "recipient": recipient, "version": view.get("version").cloned().unwrap_or(Value::Null),
                    "manifestHash": state.manifest.manifest_hash,
                    "decisionId": state.pending.as_ref().map(|pending| pending.decision_id.clone()),
                }),
                rules,
                generations,
                cards,
                unknown_references: unknown || rules_unknown || cards_unknown,
            })
        })
    }
}

impl Engine {
    /// The check behind [`Self::seat_world`]: the packet's world, rebuilt from JSON, must be the same or fail too.
    pub(super) fn seat_world_matches_packet(&self, recipient: &str) -> EngineResult<bool> {
        let mut quiet = self.clone();
        quiet.state.pending = None;
        quiet.state.observed_marked_plays.get_or_insert_with(Vec::new);
        let packet = quiet.read_cache.enter(|| {
            let view = quiet.project_reconstruction_visibility(recipient)?;
            quiet.capture_public_state_from(recipient, &view)
        });
        let rebuilt = packet.and_then(|packet| {
            self.rebuild_public_state(&packet, packet.get("binding").unwrap_or(&Value::Null))
        });
        let direct = quiet.read_cache.enter(|| quiet.seat_world(recipient));
        Ok(match (rebuilt, direct) {
            (Ok(rebuilt), Ok(direct)) => rebuilt == direct,
            (Err(_), Err(_)) => true,
            (Ok(_), Err(_)) | (Err(_), Ok(_)) => false,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_public_match_field_is_taken_over() -> EngineResult<()> {
        let written_apart = ["matchId", "aftermathPlays", "sponsoredCardHistory", "conflictGameUses"];
        let mut missing: Vec<&str> = Shapes::get()?.state.iter()
            .filter(|(_, shape)| !matches!(shape, Shape::Omitted | Shape::Hidden))
            .map(|(key, _)| key.as_str())
            .filter(|key| !PUBLIC_FIELDS.contains(key) && !written_apart.contains(key))
            .collect();
        missing.sort_unstable();
        assert!(missing.is_empty(), "{missing:?}");
        Ok(())
    }
}
