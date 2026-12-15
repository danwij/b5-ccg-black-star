import type { Engine } from "@b5/engine-kernel";
import { afterAll, expect, it } from "vitest";
import { createPracticeEngine } from "../server-data/practice-decks";
import { loadRustProcessAuthority } from "./rust-process-authority";

const service = process.env.B5_RUST_ENGINE_SERVICE;
const DECISIONS = Number(process.env.B5_PROCESS_PARITY_DECISIONS ?? 120);
// Each game twice: as stored cases run it, and with a private random key (private card order, opaque hidden references).
const games = ([
  ["minbari-fleets", "narn-war", 11], ["centauri-shadows", "non-aligned-coalition", 12], ["narn-war", "human-home-politics", 13],
] as Array<[string, string, number]>).flatMap(game => [[...game, "open"], [...game, "keyed"]] as Array<[string, string, number, string]>);
const withKey = (engine: Engine) => { engine.state.privateRandom = { algorithm: "hmac-sha256-counter-v1", key: "5a".repeat(32), counter: 0 }; };
const budget = { maxSteps: 192, deadlineMs: 1000, untimed: true };

const process$ = service ? loadRustProcessAuthority(service) : undefined;
afterAll(() => process$?.stop());

it.skipIf(!service).each(games)(
  "the engine-service process plays like the TypeScript engine (%s v %s, seed %i, %s)", async (a, b, seed, table) => {
    const viaTypeScript = createPracticeEngine(a, b, "A", seed, table === "keyed" ? withKey : undefined).engine as Engine;
    const viaProcess = createPracticeEngine(a, b, "A", seed).engine as Engine;
    // The same match: setup draws a fresh match ID.
    viaProcess.restore(viaTypeScript.snapshot());
    let decided = 0;
    for (; decided < DECISIONS && viaTypeScript.state.pending && viaTypeScript.state.status === "playing"; decided++) {
      const seat = viaTypeScript.state.pending.chooserSeat;
      expect(viaProcess.state.pending?.chooserSeat).toBe(seat);
      // Both engines take the computer player's decision searched in Rust.
      const { command: decision } = await process$!.decide(viaProcess, seat, budget);
      const command = { ...decision, matchId: viaTypeScript.state.matchId, commandId: `parity-${decided}` } as never;
      const expected = viaTypeScript.apply(seat, command);
      const answered = await process$!.deferred(viaProcess, seat, command);
      expect(answered, `decision ${decided}`).toEqual(expected);
      if (!expected.ok) break;
      // The process side's state and views are rebuilt from changes; they must equal TypeScript's.
      expect(viaProcess.state, `decision ${decided}`).toEqual(viaTypeScript.state);
      for (const faction of viaTypeScript.state.factions) {
        expect(process$!.view(viaProcess, faction.seatId), `${faction.seatId} at ${decided}`).toEqual(viaTypeScript.project(faction.seatId));
      }
      // Once per game the child stops; the next command starts a new one and reopens from the mirror.
      if (decided === 40) {
        process$!.stop();
        expect(process$!.isOpen(viaProcess)).toBe(false);
      }
    }
    expect(decided).toBeGreaterThan(40);
    // A keyed table's views name the other seat's hand and deck cards only by opaque references.
    if (table === "keyed") for (const faction of viaTypeScript.state.factions) {
      const shown = JSON.stringify(viaTypeScript.project(faction.seatId));
      for (const card of Object.values(viaTypeScript.state.instances))
        if (card.ownerSeat !== faction.seatId && card.controllerSeat !== faction.seatId && (card.zone === "hand" || card.zone === "deck"))
          expect(shown.includes(`"${card.id}"`), `${faction.seatId} sees ${card.id}`).toBe(false);
    }
    expect(process$!.isOpen(viaProcess)).toBe(true);
    process$!.release(viaProcess);
  }, 600_000);
