//! The structural port of the TypeScript `Engine` (Rust port plan, phase 1 step 6).
//!
//! Each method is translated from its method packet (`node tools/kernel-parity/method-packets.mjs`),
//! keeps the TypeScript name in snake_case, and carries a `// ts: Engine.<name>` locator. The
//! conventions are in the crate README under "Structural engine conventions". Translated read-only
//! methods are checked against TypeScript by the shadow harness's query probes (see [`probe`]).

mod race_stats;
mod late_conflict;
mod agenda_verdict;
mod surrender;
mod psi_bid;
mod ranked_resolution;
mod resolution_contingency;
mod control_transfer;
mod control_bids;
mod targeted_ops;
mod targeted_resolution;
mod civic_outcome;
mod discard_responses;
mod abilities;
mod ability_actions;
mod action_end;
mod condition_events;
mod main_gun;
mod action_options;
mod action_previews;
mod conflict_previews;
mod conflict_requested;
mod action_resolve;
mod action_round;
mod activation_answers;
mod activation_command;
mod activation_options;
mod activation_ops;
mod aftermath;
mod aftermath_previews;
mod aftermath_play;
mod arms_race;
mod aftermath_targets;
mod agenda;
mod agenda_rounds;
mod anytime;
mod anytime_actions;
mod discovery;
mod assist;
mod attachment_legality;
mod attack;
mod attack_marks;
mod attack_choices;
mod attack_command;
mod at_any_cost;
mod attack_damage;
mod attack_effects;
mod attack_reactions;
mod behavior;
pub mod repeat_probe;
mod blanking;
mod bookkeeping;
mod card_payment;
mod character_retrieval;
mod card_target_ops;
mod casualty_aftermath;
mod settlement;
mod casualty_probes;
mod command;
mod command_damage;
pub mod content;
mod continuity;
mod consumed_by_shadows;
mod conflict_rewards;
mod council_outcome;
mod council_vote;
mod conflict_scoring;
mod conscription;
mod combat_events;
mod conflict_initiation;
mod continuity_reconcile;
mod continuity_overwhelmed;
mod continuity_search;
mod declare_admission;
mod declare_card;
mod declare_choices;
mod declaration_choices;
mod declaration_sources;
mod corporation_refusal;
mod declarations;
mod definitions;
mod discard_order;
mod draw;
mod discard_recovery;
mod drakh_pawn;
mod drone_entry;
mod generated_rewards;
mod agenda_victory_rewards;
mod control_outcome;
mod multilateral;
mod cosmic_conflict;
mod character_reaction;
mod drakh_exchange;
mod reprogram;
mod policy_action;
mod weapon_suppression;
mod effect_scope;
mod enhancement_attach;
mod entry;
pub mod error;
mod event_costs;
mod event_copy;
mod event_previews;
mod event_selection;
mod supplied_participation;
mod fleet_recovery;
mod search_sponsorship;
mod what_if;
mod fresh_state;
mod deck_priority;
mod asset_previews;
mod events;
mod faction_event;
mod father_search;
mod control_previews;
mod immediate_declarations;
mod initiation_targets;
mod extra_conflict;
mod neutralization;
mod not_alone;
mod paid_cycle;
mod racial_choice;
mod drakh_activations;
mod paid_inspection;
mod changeling_net;
mod chaos_reigns;
mod character_search;
mod council_outcomes;
mod deck_order_inspection;
mod blind_discard;
mod conflict_benefits;
mod ability_payment;
mod coordinated_fire;
mod copy_conflict;
mod coordinated_previews;
mod final_temporal;
mod inspected_hand_entry;
mod revealed_prefix;
mod fixed_support;
mod fleet_options;
mod fleet_withdrawal;
mod foreign_actions;
mod host_tools;
mod helpers;
mod marked_plays;
pub mod lab_install;
mod mark_routes;
mod marks;
mod match_start;
mod minor_action_probes;
mod minor_actions;
pub mod monitored_contracts;
mod monitored_deals;
mod monitored_warnings;
mod ongoing_cards;
mod reward_rules;
mod borrow_discard;
mod discard_event;
mod open_search;
mod state_treatment;
mod lead_command;
mod opportunity;
mod protection_previews;
mod outside_attack;
mod participation;
mod participation_command;
mod participation_grant;
mod participation_reactions;
mod participation_mechanisms;
mod payments;
mod assembly;
mod peace_tension;
mod play_answers;
mod play_command;
mod play_legality;
mod play_fees;
mod play_negation;
mod play_rotation;
mod tactical_events;
mod post_attack;
mod post_dispatch;
mod promotion;
mod projection;
pub use projection::num;
mod proj_briefing;
mod proj_conflicts;
mod proj_decision;
mod proj_deck_knowledge;
mod public_type_reveal;
mod proj_monitored;
mod proj_preview_guards;
mod proj_protection;
mod proj_token_card;
mod public_healing;
mod public_reconstruction;
mod public_world;
mod sampled_continuation;
mod seat_world;
pub use seat_world::SeatStart;
pub mod planning;
pub mod probe;
mod special_attack;
mod pump;
mod queries;
mod raid_search;
mod recovery_services;
mod anti_psi;
mod racial_command;
mod consultants;
mod entry_prompts;
mod leaders_world;
mod random;
mod hidden_refs;
mod ratings;
mod ready;
mod recovery_event;
mod recurring;
mod reconstruction_contract;
mod removal;
mod recovery_quotes;
mod repair;
mod replacement;
mod replacement_previews;
mod resolution_offers;
mod resolution_settlements;
mod response_characters;
mod response_draw;
mod response_participation;
mod response_reveals;
mod response_window;
mod reversal;
mod reward_conversion;
mod reward_ops;
mod reward_simple_ops;
mod setup;
mod shadow_war;
mod sponsor_acolyte;
mod sponsor_command;
mod sponsor_timing;
mod sponsor_costs;
mod sponsor_discounts;
mod sponsor_events;
mod sponsor_legality;
mod corps_income;
mod source_allowances;
mod sponsor_marks;
mod sponsor_permission;
mod sponsor_sources;
mod stat_reads;
mod strength;
mod time_jump;
mod traits;
mod telepathic_scan;
mod turn_end;
mod victory;
pub mod visual_placement;
mod whole_queries;
mod zones;

use crate::model::MatchState;
use content::Content;
use std::{
    cell::{Cell, RefCell},
    collections::{BTreeMap, BTreeSet, HashMap},
    sync::Arc,
};

/// The engine: the typed match state, the shared read-only content and the command context. A
/// what-if engine is a clone; the content is shared.
#[derive(Debug, Clone)]
pub struct Engine {
    /// Boxed: a match state is about 22 KB, and what-if reads nest many engines on the stack.
    pub state: Box<MatchState>,
    pub content: Arc<Content>,
    pub context: CommandContext,
    /// The performer records `actionOptions` keeps beside the state.
    pub offers: NativeOffers,
    /// Card behaviors already worked out in the `&self` read in progress, if any.
    pub(crate) behavior_scope: behavior::BehaviorScope,
    /// Table reads kept by the `&self` read in progress, if any.
    pub(crate) read_cache: blanking::ReadCache,
    /// Self-play discovery only (`discovery.rs`); empty otherwise.
    pub(crate) discovery: discovery::Discovery,
    #[cfg(feature = "repeat-probe")]
    pub(crate) probe: repeat_probe::EngineProbe,
}

/// ts: the value of `Engine.nativeCharacterOfferStates` for the current state. TypeScript keys it
/// by the state object, so it survives commands that change the state in place and is empty again
/// when the state object is replaced (a rolled-back or restored command).
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NativeOffers {
    /// `nativeCharacterOffers`: `actor|option` to the performer.
    pub offers: BTreeMap<String, NativeOffer>,
    /// `nativeNonCharacterOffers`: `actor|option` of the options with no performer.
    pub non_character_offers: BTreeSet<String>,
    /// `nativeCharacterOfferActors`: the seats whose options were recorded.
    pub actors: BTreeSet<String>,
    /// `ongoingPromotionSources`: the ids `reconcileOngoingPromotions` walks, in set order; built on its
    /// first run for this state and appended to by each new grant.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ongoing_promotion_sources: Option<Vec<String>>,
}

/// ts: NativeCharacterActor, as `characterActionOffer` records it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NativeOffer {
    pub actor: String,
    pub id: String,
    pub generation: i64,
    pub kind: crate::model::NativeCharacterActionKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub conflict_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payment_key: Option<String>,
}

/// ts: the `effectApplication` scope of `applyOps`.
#[derive(Debug, Clone)]
pub(crate) struct EffectApplication {
    pub(crate) actor: String,
    pub(crate) source_id: String,
    pub(crate) faction_targets: Vec<String>,
}

/// Engine fields TypeScript sets only while a command step runs. They are not part of the match
/// state, so a snapshot never carries them, and they are empty between commands. Each field keeps
/// its TypeScript name in snake case and gains a translation with the first method that sets it.
#[derive(Debug, Clone, Default)]
pub struct CommandContext {
    /// ts: Engine.spatialPreview, with the thrown SpatialPreviewTarget: `Some(None)` is armed,
    /// `Some(Some(target))` has stopped a play at its target.
    pub(crate) spatial_preview: Option<Option<Option<String>>>,
    /// ts: Engine.shadowWarSponsorProbe: (actor, card id, generation) admitted while They're Killing Us
    /// asks canSponsor.
    pub(crate) shadow_war_sponsor_probe: Option<(String, String, i64)>,
    /// ts: Engine.timeJumpForecastStop: a Time Jump forecast stops before the next declaration.
    pub(crate) time_jump_forecast_stop: bool,
    /// ts: Engine.timeJumpForecastPath: the conflicts whose forecasts led to this one.
    pub(crate) time_jump_forecast_path: BTreeSet<String>,
    /// ts: Engine.agendaRoundImmediateQuote: a declaration is priced as an immediate one.
    pub(crate) agenda_round_immediate_quote: bool,
    /// ts: Engine.replacementPlanningActor: the seat whose what-if world this engine is.
    pub planning_actor: Option<String>,
    /// ts: Engine.publicConscriptionDeck: the seat whose deck a Conscription preview may read.
    pub(crate) public_conscription_deck: Option<String>,
    /// ts: Engine.planningReadyBoundary: a next-turn plan's Ready round stops before conflicts and
    /// reads no hand.
    pub(crate) planning_ready_boundary: bool,
    /// ts: Engine.opportunityDeclarationBoundary: a declaration preview stops after this seat declares.
    pub(crate) opportunity_declaration_boundary: Option<String>,
    /// ts: Engine.priorityTransferBoundary: a priority walk stops before flagship transfers.
    pub(crate) priority_transfer_boundary: bool,
    /// ts: Engine.priorityDraws: a priority walk counts draws instead of making them.
    pub(crate) priority_draws: Option<what_if::PriorityDraws>,
    /// The turn planner's simulation limits (TypeScript patches its forked engine instead).
    pub sandbox: Option<planning::Sandbox>,
    /// A planning command read a draw pile: TypeScript's `deck` throws there. `deck` cannot
    /// fail here, so the planner checks this after each command.
    pub crossed_deck: Cell<bool>,
    /// A conflict forecast (`forecast_outcome`) stops before the aftermath window and the next conflict.
    pub(crate) outcome_boundary: bool,
    /// ts: Engine.filteringPlanning: one scratch activation's deferred draw bundle.
    pub(crate) imperial_filtering_source: Option<String>,
    pub(crate) imperial_filtering_amounts: Option<(f64, f64)>,
    /// ts: Engine.entryPromotionRumorEntering: the Rumor Mongers target while it enters play.
    pub(crate) entry_promotion_rumor_entering: Option<String>,
    /// ts: Engine.executingCommand: the command `apply` is running.
    pub(crate) executing_command: Option<ExecutingCommand>,
    /// ts: Engine.commandCheckpoint: the state before the command, for its rollback.
    /// Shared with `apply`'s own backup, so a command copies the state once.
    pub(crate) command_checkpoint: Option<std::rc::Rc<MatchState>>,
    /// A foreign sponsorship reached its native unrest policy within this command.
    pub(crate) foreign_sponsor_unrest_started: bool,
    /// ts: Engine.effectApplication: the effect whose recipients are being checked.
    pub(crate) effect_application: Option<EffectApplication>,
    /// ts: effectRecipient(state) (card-effect-applicability.ts) during an engine read.
    pub(crate) effect_recipient: RefCell<Option<String>>,
    /// ts: Engine.unstuckTransition: Unstuck in Time is moving its own placeholder.
    pub(crate) unstuck_transition: bool,
    /// ts: Engine.discardBatch: discards collected to settle together.
    pub(crate) discard_batch: Option<Vec<String>>,
    /// ts: Engine.discardOrigins: the discard-response facts of the cards in the current batch.
    pub(crate) discard_origins: Option<HashMap<String, crate::model::DiscardOrigin>>,
    /// ts: Engine.replayingCommand: the paused command being replayed with its answers.
    pub(crate) replaying_command: Option<Box<crate::model::DiscardCommandContinuation>>,
    /// ts: Engine.discardAnswerCursor: the replayed discard orders used so far.
    pub(crate) discard_answer_cursor: usize,
    pub(crate) guard_answer_cursor: usize,
    /// ts: Engine.damageAnswerCursor: the replayed damage protections used so far.
    pub(crate) damage_answer_cursor: usize,
    /// ts: Engine.damagePacketSerial: the protectable damage packets seen in this command.
    pub(crate) damage_packet_serial: i64,
    /// ts: Engine.damageSourceRefs: the cards that deal the current damage together.
    pub(crate) damage_source_refs: Option<Vec<crate::model::IdGeneration>>,
    /// ts: Engine.bypassDamageProtection: redirected damage offers no further protection.
    pub(crate) bypass_damage_protection: bool,
    /// ts: Engine.discardBatchSerial: the multi-card discard batches seen in this command.
    pub(crate) discard_batch_serial: i64,
    /// ts: Engine.eventPaymentSource: the event whose influence is being paid.
    pub(crate) event_payment_source: Option<EventPaymentSource>,
    /// ts: Engine.negationBypass: the declared card being resumed past its response window.
    pub(crate) negation_bypass: Option<crate::model::IdGeneration>,
    /// ts: Engine.copiedPaymentBypass: the payment is recorded by its caller.
    pub(crate) copied_payment_bypass: bool,
    /// ts: Engine.nativeCharacterActor: the native character action being paid for.
    pub(crate) native_character_actor: Option<NativeCharacterActor>,
    /// ts: Engine.characterPaymentContext: the character action whose chips may pay.
    pub(crate) character_payment_context: Option<CharacterPaymentContext>,
    /// ts: Engine.paymentReservations: influence held back per seat while a payment is planned.
    pub(crate) payment_reservations: Option<HashMap<String, f64>>,
    /// ts: Engine.eventCostApplicationOnly: an event cost quoted without its global surcharges.
    /// Set for the duration of one quote (`eventApplicationCost`), so a cell under `&self`.
    pub(crate) event_cost_application_only: Cell<bool>,
    /// ts: Engine.chrysalisReplacement: Chrysalis is bringing its replacement in.
    pub(crate) chrysalis_replacement: Cell<bool>,
    /// ts: finishReplace's `costDiscards`, while an answered replacement resumes.
    pub(crate) replacement_cost_discards: Option<Vec<(String, i64)>>,
    /// ts: finishActivate's `signedAmount`, while an answered signed-delta choice resumes.
    pub(crate) signed_amount: Option<i64>,
    /// ts: Engine.loyaltySponsorTarget: the card a loyalty sponsorship is replacing.
    pub(crate) loyalty_sponsor_target: RefCell<Option<IdGeneration>>,
    /// ts: Engine.entryPromotionHeartIdentity: the identity a Heart promotion is entering.
    pub(crate) entry_promotion_heart_identity: RefCell<Option<String>>,
    /// ts: Engine.aidQuotedFees: the aid entry fee last quoted per `actor:definition`. TypeScript
    /// keeps it for the engine's lifetime and writes it from quotes, so a cell under `&self`.
    pub(crate) aid_quoted_fees: RefCell<HashMap<String, f64>>,
    /// ts: Engine.nativeCharacterSelection: the one character a native action may use.
    pub(crate) native_character_selection: Option<IdGeneration>,
    /// ts: Engine.conflictRewardContextId: the conflict whose rewards are being applied.
    pub(crate) conflict_reward_context_id: Option<String>,
    /// ts: Engine.responseTerrorLoss: Terror Tactics' own transfer is being applied.
    pub(crate) response_terror_loss: bool,
    pub(super) recording_conflict_discard: bool,
    /// ts: the `expendableEntry` argument of `Engine.enterPlay`.
    pub(crate) expendable_entry: bool,
    /// ts: the `unstuckEntry` argument of `Engine.enterPlay`.
    pub(crate) unstuck_entry: bool,
    /// ts: Engine.masterStrict: Master Manipulation gives no permission that is not paid yet.
    pub(crate) master_strict: bool,
    /// ts: Engine.conditionalEffectActor: the actor of the ops being applied.
    pub(crate) conditional_effect_actor: Option<String>,
    /// ts: Engine.aftermathPlayContextId: the aftermath play whose ops are being applied.
    pub(crate) aftermath_play_context_id: Option<String>,
    /// ts: Engine.monitoredWarAttribution: who answers for the war being declared.
    pub(crate) monitored_war: Option<MonitoredWar>,
    /// ts: Engine.currentSourceActionId: the card action whose ops are being applied.
    pub(crate) current_source_action_id: Option<String>,
    /// ts: Engine.leadersWorldReplacingLocation: a replaced Homeworld leaves without feeding Burn.
    pub(crate) leaders_world_replacing_location: Option<String>,
    /// ts: Engine.continuityDiscardHeavy: a heavy card's own discard is allowed.
    pub(crate) continuity_discard_heavy: bool,
    /// ts: Engine.committedSearchEvent: the actor, source and entry of an event played in a round.
    pub(crate) committed_search_event: Option<(String, String, i64)>,
    /// ts: the `mercenary` argument of Engine.actionOptions.
    pub(crate) mercenary_options: bool,
    /// ts: the `mercenary` argument of Engine.resolveAction / resolveActionNative.
    pub(crate) mercenary_answer: bool,
    /// ts: Engine.unsungResponses: the Unsung Heroes whose own diversion is being applied.
    pub(crate) unsung_responses: Vec<String>,
    /// ts: Engine.lastNativeMarkRetained: what the last addMark op left on its host.
    pub(crate) last_native_mark_retained: Option<(String, crate::model::MarkName, i64)>,
    /// ts: Engine.recordingEventEffects: an event's effects are being recorded.
    pub(crate) recording_event_effects: bool,
    /// ts: Engine.participationGrant: another seat directs this participation.
    pub(crate) participation_grant: RefCell<Option<participation_grant::ParticipationGrant>>,
    /// ts: Engine.directedCompletion: the A Call for Help choice the replayed play applies.
    pub(crate) directed_completion: Option<crate::model::CardInstanceDirectedEventPlanChoice>,
    /// ts: `muddyQuote`, set on the preview that tests a Muddy the Waters replacement.
    pub(crate) muddy_quote: bool,
    /// ts: `preserveSponsorDiscounts`, set while a seductive character enters.
    pub(crate) preserve_sponsor_discounts: bool,
    /// ts: `withContinuityVictory`, set on the copy that reads victory candidates.
    pub(crate) continuity_victory: bool,
    /// Set while `actionOptions` is read only for its performer records (milestone 20): the
    /// option previews, which no record depends on, are then neither computed nor refused. No
    /// TypeScript field matches it.
    pub(crate) offers_only: bool,
    /// ts: Engine.agendaRoundForgingPricing: a Forging round price is being compared.
    pub(crate) agenda_round_forging_pricing: bool,
}

/// ts: the type of `Engine.eventPaymentSource`.
#[derive(Debug, Clone)]
pub(crate) struct EventPaymentSource {
    pub(crate) id: String,
    pub(crate) generation: i64,
    pub(crate) target_id: Option<String>,
}

/// ts: NativeCharacterActor (foreign-character-actions.ts), with the fields read so far.
#[derive(Debug, Clone)]
pub(crate) struct NativeCharacterActor {
    pub(crate) actor: String,
    pub(crate) id: String,
    pub(crate) generation: i64,
    pub(crate) kind: crate::model::NativeCharacterActionKind,
}

/// ts: Engine.monitoredWarAttribution.
#[derive(Debug, Clone)]
pub(crate) struct MonitoredWar {
    pub(crate) actor: String,
    pub(crate) origin: crate::model::VoluntaryOrMandatoryOrReversal,
    pub(crate) declaring_seat: String,
}

/// ts: CharacterPaymentContext (final-payments.ts).
#[derive(Debug, Clone)]
pub(crate) struct CharacterPaymentContext {
    pub(crate) actor: String,
    pub(crate) card_id: String,
    pub(crate) generation: i64,
    pub(crate) key: String,
}

/// ts: an `{ id, generation }` engine field.
#[derive(Debug, Clone)]
pub(crate) struct IdGeneration {
    pub(crate) id: String,
    pub(crate) generation: i64,
}

/// ts: the type of `Engine.executingCommand`.
#[derive(Debug, Clone)]
pub(crate) struct ExecutingCommand {
    pub(crate) actor: String,
    pub(crate) command: crate::model::MatchCommand,
}

impl Engine {
    pub fn new(state: impl Into<Box<MatchState>>, content: Arc<Content>) -> Self {
        Self {
            state: state.into(),
            content,
            context: CommandContext::default(),
            offers: NativeOffers::default(),
            behavior_scope: behavior::BehaviorScope::default(),
            read_cache: blanking::ReadCache::default(),
            discovery: discovery::Discovery::default(),
            #[cfg(feature = "repeat-probe")]
            probe: repeat_probe::EngineProbe::default(),
        }
    }

    #[cfg(feature = "repeat-probe")]
    pub(crate) fn probe_point(&self) -> repeat_probe::Point {
        repeat_probe::Point { version: self.probe.version(), scope: self.read_cache.probe_scope() }
    }
}

#[cfg(test)]
#[path = "private_reference_matcher_tests.rs"]
mod private_reference_matcher_tests;
