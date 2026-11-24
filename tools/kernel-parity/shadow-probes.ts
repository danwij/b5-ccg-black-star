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
import { cardTextBlanked, declarationBlanks, effectiveLoyalties, hostEffectSources } from "../../packages/engine-kernel/src/stats";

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

const AGENDA_ROUND_POLICIES = ["chosen", "forging", "mobilization", "seeds", "seizing"];

export const PROBES: readonly ProbeSpec[] = [
  { method: "activeAgenda", calls: seats },
  { method: "activeIsaMembers", calls: () => [[]] },
  { method: "activeParticipantPolicies", calls: () => [[]] },
  // Mutators: each runs on a copy of the engine in both languages.
  { method: "agendaRoundObserve", calls: () => [[]], mutates: true },
  { method: "agendaVictoryHomeAllowances", calls: () => [[]], mutates: true },
  { method: "assumeSinclairReplacement", calls: () => [[]], mutates: true },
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
    method: "stats.hostEffectSources", calls: cards,
    run: (engine, card: CardInstance) => hostEffectSources(engine.state, card, catalog(engine)).map(source => source.id),
  },
];
