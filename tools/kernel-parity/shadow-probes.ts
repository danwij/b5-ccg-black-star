// Query probes (Rust port plan, phase 1 step 6): call translated engine methods and helpers on
// both engines after a matched command, when their states are equal, and compare the
// results under the harness comparison rule. Each spec generates argument lists from the
// TypeScript engine; an argument is passed to TypeScript as `ts` and to Rust as `rust` (a card is
// the instance object in TypeScript and its ID in Rust). A spec with `run` probes a module helper
// (named `<module>.<function>`) instead of an engine method. The harness probes the methods both
// this list and the addon's `probe-methods` know; see crates/b5-kernel/src/engine/probe.rs.
import type { Engine } from "@b5/engine-kernel";
import type { CardDefinition } from "@b5/rules-api";
import type { CardInstance } from "../../packages/engine-kernel/src/model";
import {
  baseAbility, cardTextBlanked, characterMarkCount, currentAbility, declarationBlanks, effectiveInfluenceRating, effectiveLoyalties,
  effectivePrintedAbility, effectiveTraits, factionMarkCount, hostEffectSources, preDamageAbility, shadowWarThreshold, tableEnhancements,
} from "../../packages/engine-kernel/src/stats";
import type { AbilityName, MarkName } from "@b5/rules-api";

export type ProbeArgument = { ts: unknown; rust: unknown };
export type ProbeSpec = {
  method: string;
  calls: (engine: Engine) => ProbeArgument[][];
  /** For module helpers: how TypeScript computes the result from the engine and the `ts` arguments. */
  run?: (engine: Engine, ...args: never[]) => unknown;
  /** The method changes state: both sides run it on a copy and compare the result and the state. */
  mutates?: true;
};

const same = (value: unknown): ProbeArgument => ({ ts: value, rust: value });
const cards = (engine: Engine) => Object.values(engine.state.instances).map(card => [{ ts: card, rust: card.id }]);
const seatIds = (engine: Engine) => engine.state.factions.map(seat => [same(seat.seatId)]);
const seats = (engine: Engine) => engine.state.factions.map(seat => [{ ts: seat, rust: seat.seatId }]);
const each = (...values: unknown[]) => () => values.map(value => [same(value)]);
const catalog = (engine: Engine) => (engine as unknown as { deps: { catalog: Map<string, CardDefinition> } }).deps.catalog;

const ABILITY_NAMES: AbilityName[] = ["diplomacy", "intrigue", "psi", "military", "leadership"];
const MARK_NAMES: MarkName[] = ["conspiracy", "destiny", "doom", "strife", "shadow", "vorlon"];
/** Every card with each value (an ability or a mark). */
const cardsBy = (values: readonly string[]) => (engine: Engine) => cards(engine).flatMap(([card]) => values.map(value => [card, same(value)]));
const definitionOf = (engine: Engine, card: CardInstance) => catalog(engine).get(card.definitionId)!;

const AGENDA_ROUND_POLICIES = ["chosen", "forging", "mobilization", "seeds", "seizing"];

export const PROBES: readonly ProbeSpec[] = [
  { method: "activeAgenda", calls: seats },
  { method: "activeIsaMembers", calls: () => [[]] },
  { method: "activeParticipantPolicies", calls: () => [[]] },
  // Mutators: each runs on a copy of the engine in both languages.
  { method: "agendaRoundObserve", calls: () => [[]], mutates: true },
  { method: "agendaVictoryHomeAllowances", calls: () => [[]], mutates: true },
  { method: "assumeSinclairReplacement", calls: () => [[]], mutates: true },
  { method: "checkShadowWarThreshold", calls: () => [[]], mutates: true },
  { method: "forgetDeckOrder", calls: seatIds, mutates: true },
  {
    // A public and a chooser event, with and without a seat.
    method: "log", mutates: true,
    calls: engine => [["public", "Probe event.", undefined], ["chooser", "Probe choice.", engine.state.factions[0]?.seatId]]
      .map(([visibility, summary, seat]) => [same(visibility), same(summary), { ts: seat, rust: seat ?? null }]),
  },
  // Re-prompting the pending choice, the one well-formed choice a state carries.
  { method: "prompt", calls: engine => engine.state.pending ? [[same(engine.state.pending)]] : [], mutates: true },
  { method: "reconcileDiscardLedger", calls: () => [[]], mutates: true },
  // The reconciles every command runs around dispatch, and the pump that resolves what they queue.
  { method: "observeContextualMarkGains", calls: () => [[]], mutates: true },
  { method: "omenPrimeDirectProviders", calls: () => [[]], mutates: true },
  { method: "politicsReconcile", calls: () => [[]], mutates: true },
  { method: "pump", calls: () => [[]], mutates: true },
  { method: "reactionReconcile", calls: () => [[]], mutates: true },
  { method: "reconcileAttachedMarkPurges", calls: () => [[]], mutates: true },
  { method: "reconcileContinuityCards", calls: () => [[]], mutates: true },
  { method: "reconcileCultureUnrestFloors", calls: () => [[]], mutates: true },
  { method: "reconcileDamageFloors", calls: () => [[]], mutates: true },
  { method: "reconcileDirectRating", calls: () => [[]], mutates: true },
  { method: "reconcileIsaFormation", calls: () => [[]], mutates: true },
  { method: "reconcileMartialLaw", calls: () => [[]], mutates: true },
  { method: "reconcileProvidedHostMarks", calls: () => [[]], mutates: true },
  { method: "reconcileRecoveryConstraints", calls: () => [[]], mutates: true },
  { method: "reconcileRootControl", calls: () => [[]], mutates: true },
  { method: "reconcileServiceAttachments", calls: () => [[]], mutates: true },
  { method: "reconcileFiniteInfluence", calls: () => [[]], mutates: true },
  { method: "recordBabylonMilestone", calls: () => [[]], mutates: true },
  {
    // Each seat's deck order reversed, which also forgets what seats knew of it.
    method: "setDeckOrder", mutates: true,
    calls: engine => Object.entries(engine.state.deckOrder).map(([seat, order]) => [same(seat), same([...order].reverse())]),
  },
  {
    method: "agendaRoundControlAllowed",
    calls: engine => engine.state.factions.flatMap(seat => cards(engine).map(([card]) => [same(seat.seatId), card])),
  },
  {
    // Every policy, for each controller and for none; Rust answers with the cards' IDs.
    method: "agendaRoundSources",
    calls: engine => AGENDA_ROUND_POLICIES.flatMap(kind => [undefined, ...engine.state.factions.map(seat => seat.seatId)]
      .map(actor => [same(kind), { ts: actor, rust: actor ?? null }])),
    run: (engine, kind: string, actor: string | undefined) => (engine as unknown as {
      agendaRoundSources(kind: string, actor?: string): CardInstance[];
    }).agendaRoundSources(kind, actor).map(card => card.id),
  },
  { method: "ambassadorAbility", calls: engine => seats(engine).flatMap(([seat]) => ABILITY_NAMES.map(ability => [seat, same(ability)])) },
  { method: "behavior", calls: cards },
  { method: "bluffRevealBanned", calls: cards },
  { method: "chrysalisWaiver", calls: seatIds },
  { method: "continuityKind", calls: cards },
  {
    method: "continuitySources",
    // The kinds cards on the board have, and one kind (Shambah) for the empty answer.
    calls: engine => [...new Set([...Object.values(engine.state.instances).map(card => (engine as unknown as {
      continuityKind(card: CardInstance): string | undefined;
    }).continuityKind(card)), "shambah"])].filter(kind => kind !== undefined)
      .flatMap(kind => [false, true].map(includeBlanked => [same(kind), same(includeBlanked)])),
    run: (engine, kind: string, includeBlanked: boolean) => (engine as unknown as {
      continuitySources(kind: string, includeBlanked: boolean): CardInstance[];
    }).continuitySources(kind, includeBlanked).map(card => card.id),
  },
  { method: "def", calls: cards },
  { method: "effectiveBabylonInfluence", calls: () => [[]] },
  { method: "entryPolicies", calls: each("gravity", "retaliation", "intervention", "sortie") },
  { method: "hasActivePreeminence", calls: cards },
  { method: "hostTextBlanked", calls: cards },
  { method: "inPlay", calls: cards },
  { method: "leadersWorldTheoAllowed", calls: cards },
  {
    // The races an agenda round names, a race no card has, and null (which matches a null loyalty).
    method: "loyalTo",
    calls: engine => cards(engine).flatMap(([card]) => ["Centauri", "Human", "Minbari", "Narn", "Shadow", null].map(race => [card, same(race)])),
  },
  { method: "name", calls: engine => [...seatIds(engine), [same("no-such-seat")]] },
  {
    method: "omenDirectValues",
    calls: engine => [undefined, ...engine.state.factions.map(seat => seat.seatId)].map(controller => [{ ts: controller, rust: controller ?? null }]),
    run: (engine, controller: string | undefined) => (engine as unknown as {
      omenDirectValues(controller?: string): Array<{ source: CardInstance; seat: { seatId: string }; raw: number }>;
    }).omenDirectValues(controller).map(({ source, seat, raw }) => ({ source: source.id, seat: seat.seatId, raw })),
  },
  { method: "ongoingKind", calls: cards },
  { method: "permanentElder", calls: each("shadow", "vorlon") },
  { method: "politicalRace", calls: seats },
  { method: "politicsMaximumUnrest", calls: seats },
  {
    // Each seat judging each card as if it controlled it in play.
    method: "roundControlAllowed",
    calls: engine => engine.state.factions.flatMap(seat => cards(engine).map(([card]) => [same(seat.seatId), card])),
  },
  { method: "takeOverBlocks", calls: cards },
  { method: "stats.shadowWarThreshold", calls: () => [[]], run: engine => shadowWarThreshold(engine.state, catalog(engine)) },
  {
    method: "stats.tableEnhancements", calls: () => [[]],
    run: engine => tableEnhancements(engine.state, catalog(engine)).map(({ source, effect }) => ({ source: source.id, effect })),
  },
  {
    method: "stats.cardTextBlanked", calls: cards,
    run: (engine, card: CardInstance) => cardTextBlanked(engine.state, card, catalog(engine)),
  },
  {
    method: "stats.declarationBlanks", calls: cards,
    run: (engine, card: CardInstance) => declarationBlanks(engine.state, card, catalog(engine)),
  },
  {
    method: "stats.effectiveLoyalties", calls: cards,
    run: (engine, card: CardInstance) => effectiveLoyalties(card, catalog(engine).get(card.definitionId)!, engine.state, catalog(engine)),
  },
  {
    method: "stats.effectiveTraits", calls: cards,
    run: (engine, card: CardInstance) => effectiveTraits(engine.state, card, catalog(engine).get(card.definitionId)!, catalog(engine)),
  },
  // The ability engine: every card with each ability, every card and seat with each mark.
  {
    method: "stats.currentAbility", calls: cardsBy(ABILITY_NAMES),
    run: (engine, card: CardInstance, ability: AbilityName) => currentAbility(engine.state, card, definitionOf(engine, card), ability, catalog(engine)),
  },
  {
    method: "stats.preDamageAbility", calls: cardsBy(ABILITY_NAMES),
    run: (engine, card: CardInstance, ability: AbilityName) => preDamageAbility(engine.state, card, definitionOf(engine, card), ability, catalog(engine)),
  },
  {
    method: "stats.baseAbility", calls: cardsBy(ABILITY_NAMES),
    run: (engine, card: CardInstance, ability: AbilityName) => baseAbility(card, definitionOf(engine, card), ability, engine.state, catalog(engine)),
  },
  {
    method: "stats.effectivePrintedAbility", calls: cardsBy(ABILITY_NAMES),
    run: (engine, card: CardInstance, ability: AbilityName) => effectivePrintedAbility(card, definitionOf(engine, card), ability, engine.state, catalog(engine)),
  },
  {
    method: "stats.characterMarkCount", calls: cardsBy(MARK_NAMES),
    run: (engine, card: CardInstance, mark: MarkName) => characterMarkCount(engine.state, card, mark, catalog(engine)),
  },
  {
    method: "stats.factionMarkCount",
    calls: engine => seats(engine).flatMap(([seat]) => MARK_NAMES.map(mark => [seat, same(mark)])),
    run: (engine, seat: Engine["state"]["factions"][number], mark: MarkName) => factionMarkCount(engine.state, seat, mark, catalog(engine)),
  },
  {
    method: "stats.effectiveInfluenceRating", calls: seats,
    run: (engine, seat: Engine["state"]["factions"][number]) => effectiveInfluenceRating(engine.state, seat, catalog(engine)),
  },
  {
    method: "stats.hostEffectSources", calls: cards,
    run: (engine, card: CardInstance) => hostEffectSources(engine.state, card, catalog(engine)).map(source => source.id),
  },
];
