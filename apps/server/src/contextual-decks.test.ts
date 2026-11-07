import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { contextualDeckNotes, resolveContextualDeck } from "@b5/protocol";
import library from "../../../tools/default-decks/seed.json";
import { createPracticeEngine, practiceDeckSummaries, practicePrinting } from "./practice-decks";
import { createMultiplayerMatch } from "../../../tools/import/src/computer-player-multiplayer";

const fixture = vi.hoisted(() => ({ enabled: false }));
vi.mock("node:fs", async importOriginal => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return { ...fs, readFileSync: (...args: Parameters<typeof fs.readFileSync>) => {
    const content = fs.readFileSync(...args);
    if (fixture.enabled && String(args[0]).endsWith("/default-decks/seed.json")) {
      const seed = JSON.parse(String(content));
      seed.decks.find((deck: { id: string }) => deck.id === "centauri-home-intrigue").contextualCards = rules;
      return JSON.stringify(seed);
    }
    return content;
  } };
});

const refa = library.decks.find(deck => deck.id === "centauri-home-intrigue")!;
it("retains Refa's Security Fleet without a second Centauri because Courtly Intrigue grants permission", () => {
  expect(practiceDeckSummaries().find(deck => deck.id === refa.id)!.contextualCards).toBeUndefined();
  const { engine } = createPracticeEngine(refa.id, "human-diplomacy");
  expect(Object.values(engine.state.instances).some(card => card.ownerSeat === "seat-1" && card.definitionId === practicePrinting(1303))).toBe(true);
});

const rules = [{ printingId: 1303, name: "Security Fleet", opponentRace: "Centauri", fallbackPrintingId: 1071, fallbackName: "Patrol Fleet" }];
describe("synthetic contextual curated deck slots", () => {
  beforeEach(() => { fixture.enabled = true; Reflect.set(refa, "contextualCards", rules); });
  afterEach(() => { fixture.enabled = false; Reflect.deleteProperty(refa, "contextualCards"); });
  it.each(["human-diplomacy", "centauri-shadows", "drakh-pawns", "centauri-home-intrigue"])("resolves Refa against %s in either seat", opponent => {
    const race = library.decks.find(deck => deck.id === opponent)!.race;
    const expected = race === "Centauri" ? 1303 : 1071;
    const excluded = race === "Centauri" ? 1071 : 1303;
    if (race === refa.race) {
      expect(() => createPracticeEngine(refa.id, opponent)).toThrow("different factions");
      expect(resolveContextualDeck(refa, [race]).cards.some(card => card.printingId === expected)).toBe(true);
      return;
    }
    for (const ids of [[refa.id, opponent], [opponent, refa.id]]) {
      const seat = `seat-${ids.indexOf(refa.id) + 1}`;
      const { engine } = createPracticeEngine(ids[0]!, ids[1]!);
      const cards = Object.values(engine.state.instances).filter(card => card.ownerSeat === seat);
      expect(cards).toHaveLength(60);
      expect(cards.filter(card => card.definitionId === practicePrinting(expected))).toHaveLength(1);
      expect(cards.some(card => card.definitionId === practicePrinting(excluded))).toBe(false);
      for (const id of refa.opening) expect(engine.project(seat).hand.some(card => card.definitionId === practicePrinting(id))).toBe(true);
    }
  });
  it("uses every other seat, excluding self, before table rotation", () => {
    for (const opponent of ["narn-war", "centauri-shadows"]) {
      const engine = createMultiplayerMatch({ seed: 11, decks: [refa.id, "human-diplomacy", opponent], rotation: 2 });
      const expected = opponent === "centauri-shadows" ? 1303 : 1071;
      expect(Object.values(engine.state.instances).some(card => card.ownerSeat === "seat-1" && card.definitionId === practicePrinting(expected))).toBe(true);
    }
  });
  it("publishes the same policy used by setup, without changing the template", () => {
    const before = JSON.stringify(refa);
    const summary = { ...refa, contextualCards: rules };
    const fallback = resolveContextualDeck(summary, ["Human"]);
    expect(fallback.cards.some(card => card.printingId === 1071)).toBe(true);
    expect(contextualDeckNotes(summary, ["Human"])).toContain("Using Patrol Fleet instead");
    expect(contextualDeckNotes(summary, ["Centauri"])).toContain("Using Security Fleet.");
    expect(JSON.stringify(refa)).toBe(before);
  });
});
