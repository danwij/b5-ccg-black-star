import type { Engine } from "@b5/engine-kernel";
import { afterAll, expect, it } from "vitest";
import { createPracticeEngine } from "./practice-decks";
import { loadRustMatchAuthority } from "./rust-match-authority";
import { loadRustProcessAuthority } from "./rust-process-authority";

const addon = process.env.B5_RUST_KERNEL_ADDON;
const service = process.env.B5_RUST_ENGINE_SERVICE;
const DECISIONS = Number(process.env.B5_PROCESS_PARITY_DECISIONS ?? 120);
const games: Array<[string, string, number]> = [
  ["minbari-fleets", "narn-war", 11], ["centauri-shadows", "non-aligned-coalition", 12], ["narn-war", "human-home-politics", 13],
];
const budget = { maxSteps: 192, deadlineMs: 1000, untimed: true };

const process$ = service ? loadRustProcessAuthority(service) : undefined;
afterAll(() => process$?.stop());

it.skipIf(!addon || !service).each(games)(
  "the engine-service process plays like the resident add-on (%s v %s, seed %i)", async (a, b, seed) => {
    const resident = loadRustMatchAuthority(addon!);
    const viaAddon = createPracticeEngine(a, b, "A", seed).engine as Engine;
    const viaProcess = createPracticeEngine(a, b, "A", seed).engine as Engine;
    // The same match: setup draws a fresh match ID.
    viaProcess.restore(viaAddon.snapshot());
    let decided = 0;
    for (; decided < DECISIONS && viaAddon.state.pending && viaAddon.state.status === "playing"; decided++) {
      const seat = viaAddon.state.pending.chooserSeat;
      expect(viaProcess.state.pending?.chooserSeat).toBe(seat);
      const [expected, actual] = await Promise.all([resident.decide(viaAddon, seat, budget), process$!.decide(viaProcess, seat, budget)]);
      expect(actual.command, `decision ${decided}`).toEqual(expected.command);
      const command = { ...expected.command, matchId: viaAddon.state.matchId, commandId: `parity-${decided}` } as never;
      const [applied, answered] = await Promise.all([resident.deferred(viaAddon, seat, command), process$!.deferred(viaProcess, seat, command)]);
      expect(answered, `decision ${decided}`).toEqual(applied);
      if (!applied.ok) break;
      // The process side's state and views are rebuilt from changes; they must equal the add-on's whole copies.
      expect(viaProcess.state, `decision ${decided}`).toEqual(viaAddon.state);
      for (const faction of viaAddon.state.factions) {
        expect(process$!.view(viaProcess, faction.seatId), `${faction.seatId} at ${decided}`).toEqual(resident.view(viaAddon, faction.seatId));
      }
      // Once per game the child stops; the next command starts a new one and reopens from the mirror.
      if (decided === 40) {
        process$!.stop();
        expect(process$!.isOpen(viaProcess)).toBe(false);
      }
    }
    expect(decided).toBeGreaterThan(40);
    expect(process$!.isOpen(viaProcess)).toBe(true);
    resident.release(viaAddon);
    process$!.release(viaProcess);
  }, 600_000);
