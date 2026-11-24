// Query probes (Rust port plan, phase 1 step 6): call translated read-only engine methods on both
// engines after a matched command, when their states are equal, and compare the results under the
// harness comparison rule. Each spec generates argument lists from the TypeScript engine; an
// argument is passed to TypeScript as `ts` and to Rust as `rust` (a card is the instance object in
// TypeScript and its ID in Rust). The harness probes the methods both this list and the addon's
// `probe-methods` know; see crates/b5-kernel/src/engine/probe.rs.
import type { Engine } from "@b5/engine-kernel";

export type ProbeArgument = { ts: unknown; rust: unknown };
export type ProbeSpec = { method: string; calls: (engine: Engine) => ProbeArgument[][] };

const same = (value: unknown): ProbeArgument => ({ ts: value, rust: value });
const cards = (engine: Engine) => Object.values(engine.state.instances).map(card => [{ ts: card, rust: card.id }]);
const seatIds = (engine: Engine) => engine.state.factions.map(seat => [same(seat.seatId)]);
const seats = (engine: Engine) => engine.state.factions.map(seat => [{ ts: seat, rust: seat.seatId }]);
const each = (...values: unknown[]) => () => values.map(value => [same(value)]);

export const PROBES: readonly ProbeSpec[] = [
  { method: "activeIsaMembers", calls: () => [[]] },
  { method: "bluffRevealBanned", calls: cards },
  { method: "def", calls: cards },
  { method: "entryPolicies", calls: each("gravity", "retaliation", "intervention", "sortie") },
  { method: "inPlay", calls: cards },
  { method: "name", calls: engine => [...seatIds(engine), [same("no-such-seat")]] },
  { method: "permanentElder", calls: each("shadow", "vorlon") },
  { method: "politicalRace", calls: seats },
];
