import { expect, it } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import type { Engine } from "@b5/engine-kernel";
import { tensionKey } from "../../engine-kernel/src/model";
import { createMultiplayerMatch } from "../../../tools/import/src/computer-player-multiplayer";
import { HUMAN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { utilitySetup } from "./utility-event-fixtures";

// R1 Requirements / Influence; printed Carpe Diem cost and Declaration of War
// tension gate. Seed 2001/rotation 0 and seed 2002/rotation 2 exposed these gaps.
function refresh(engine: Engine, actor: string) {
  engine.restore(engine.snapshot());
  engine.state.phase = "action"; engine.state.pending = null;
  engine.state.passMarks = [];
  engine.state.cursor = engine["turnOrder"]().indexOf(actor);
  engine["promptAction"](false);
  return engine.project(actor).pending!.decision!;
}

it("does not offer Carpe Diem with 3 remaining influence; accepts its exact cost", () => {
  const { engine, subject, target } = utilitySetup(OWNER_POOL.find(c => c.name === "Carpe Diem")!);
  factionOf(engine, HUMAN).influenceRating = 14;
  factionOf(engine, HUMAN).appliedInfluence = 11;
  expect(refresh(engine, HUMAN).options.some(o => o.id === `play:${subject.id}`)).toBe(false);
  const before = engine.snapshot();
  expect(play(engine, HUMAN, `play:${subject.id}`).ok).toBe(false);
  expect({ ...engine.snapshot(), receipts: {} }).toEqual({ ...before, receipts: {} });
  factionOf(engine, HUMAN).temporaryInfluence = 2;
  expect(refresh(engine, HUMAN).options.some(o => o.id === `play:${subject.id}`)).toBe(true);
  must(play(engine, HUMAN, `play:${subject.id}`));
  expect(engine.state.instances[target.id].zone).toBe("hand");
  expect(factionOf(engine, HUMAN).temporaryInfluence).toBe(0);
});

it("keeps discounted self-target events available and omits unaffordable targets", () => {
  const { engine } = utilitySetup(OWNER_POOL.find(c => c.name === "Carpe Diem")!);
  const sandra = injectCard(engine, HUMAN, catalogMap().get("owner:1275")!, "support");
  sandra.marks.destiny = 2;
  const event = injectCard(engine, HUMAN, catalogMap().get("owner:924")!, "hand");
  factionOf(engine, HUMAN).influenceRating = 14;
  factionOf(engine, HUMAN).appliedInfluence = 11;
  expect(refresh(engine, HUMAN).options.some(o => o.id === `play:${event.id}`)).toBe(true);
  must(play(engine, HUMAN, `play:${event.id}`));
  if (engine.state.pending?.kind === "target") {
    expect(engine.state.pending.options.map(o => o.id)).toEqual([sandra.id]);
    must(play(engine, HUMAN, sandra.id));
  }
  expect(engine.state.instances[event.id].zone).toBe("discard");
  expect(factionOf(engine, HUMAN).appliedInfluence).toBe(14);
});

it("Declaration of War offers only factions at tension 5, including after restore", () => {
  const engine = createMultiplayerMatch({ seed: 2002, decks: ["human-diplomacy", "minbari-fleets", "narn-war", "centauri-shadows"], rotation: 2 });
  const actor = "seat-3", seat = factionOf(engine, actor);
  const event = injectCard(engine, actor, OWNER_POOL.find(c => c.name === "Declaration of War")!, "hand");
  seat.influenceRating = 10; seat.appliedInfluence = 0;
  engine.state.tensions[tensionKey("Narn", "Human")] = 4;
  engine.state.tensions[tensionKey("Narn", "Minbari")] = 5;
  engine.state.tensions[tensionKey("Narn", "Centauri")] = 5;
  expect(refresh(engine, actor).options.some(o => o.id === `play:${event.id}`)).toBe(true);
  must(play(engine, actor, `play:${event.id}`));
  const targets = ["seat-2", "seat-4"].map(id => factionOf(engine, id).ambassadorInstanceId!).sort();
  expect(engine.state.pending!.options.map(o => o.id).sort()).toEqual(targets);
  const snapshot = engine.snapshot();
  const targetRace = factionOf(engine, engine.state.instances[targets[0]].controllerSeat).race;
  engine.state.tensions[tensionKey("Narn", targetRace)] = 4;
  const changed = engine.snapshot();
  expect(play(engine, actor, targets[0]).ok).toBe(false);
  expect({ ...engine.snapshot(), receipts: {} }).toEqual({ ...changed, receipts: {} });
  engine.restore(snapshot);
  must(play(engine, actor, targets[0]));
  const settled = engine.snapshot();
  engine.restore(snapshot);
  must(play(engine, actor, targets[0]));
  // Command identifiers differ; gameplay state remains identical.
  expect({ ...engine.snapshot(), receipts: {} }).toEqual({ ...settled, receipts: {} });
  expect(engine.state.instances[event.id].zone).toBe("discard");
});

it("Declaration of War is absent when no faction meets the tension gate", () => {
  const engine = createMultiplayerMatch({ seed: 2002, decks: ["human-diplomacy", "narn-war"], rotation: 0 });
  const event = injectCard(engine, "seat-2", OWNER_POOL.find(c => c.name === "Declaration of War")!, "hand");
  engine.state.tensions[tensionKey("Narn", "Human")] = 4;
  expect(refresh(engine, "seat-2").options.some(o => o.id === `play:${event.id}`)).toBe(false);
});
