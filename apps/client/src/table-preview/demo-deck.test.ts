import { describe, expect, it } from "vitest";
import library from "../../../../tools/default-decks/seed.json";
import { randomPreviewDecks, type DemoDeckFace } from "./demo-deck";
import { createDemoState, resetDemo } from "./demo-state";

const catalog: DemoDeckFace[] = [...new Map(library.decks.flatMap(deck => deck.cards.map(card => [card.printingId, {
  id: `owner:${card.printingId}`, printingId: card.printingId, name: card.name, imageFile: null,
}] as const))).values()];

describe("existing decks in the table preview", () => {
  it("can select every saved list and keeps all 60 copies from each selected deck", () => {
    const before = JSON.stringify(catalog);
    for (const [index, expected] of library.decks.entries()) {
      const selected = randomPreviewDecks(catalog, () => (index + .01) / library.decks.length);
      expect(selected[0].id).toBe(expected.id);
      expect(selected[0].id).not.toBe(selected[1].id);
      expect(library.decks.find(deck => deck.id === selected[1].id)!.race).not.toBe(expected.race);
      for (const deck of selected) {
        const source = library.decks.find(entry => entry.id === deck.id)!;
        expect(deck.faces).toHaveLength(60);
        expect(deck.ambassador).toBe(source.ambassador);
        for (const card of source.cards) expect(deck.faces.filter(face => face.printingId === card.printingId)).toHaveLength(card.count);
        expect(deck.faces.every(face => source.cards.some(card => card.printingId === face.printingId))).toBe(true);
      }
    }
    expect(JSON.stringify(catalog)).toBe(before);
  });

  it("keeps the selected pair, starting ambassadors and card counts through reset", () => {
    const [player, opponent] = randomPreviewDecks(catalog, () => 0);
    const faces = (deck: typeof player) => deck.faces.map(face => ({ id: face.id, name: face.name,
      primaryType: face.printingId === deck.ambassador ? "Character" : "Event", ambassador: face.printingId === deck.ambassador }));
    const state = createDemoState(faces(player), { presentField: true, opponentFaces: faces(opponent) });
    const reset = resetDemo(state).state;
    expect(reset.cards).toEqual(state.cards);
    expect(reset.cards).toHaveLength(120);
    for (const seat of ["player", "opponent"] as const) {
      expect(reset.cards.filter(card => card.seat === seat)).toHaveLength(60);
      expect(reset.cards.filter(card => card.seat === seat && card.ambassador && card.zone === "table")).toHaveLength(1);
    }
  });

  it("rejects an incomplete catalog instead of replacing missing cards with unrelated cards", () => {
    expect(() => randomPreviewDecks(catalog.slice(0, 1))).toThrow("two existing decks");
  });

  it("does not pair two different lists that start as the same faction", () => {
    const humanDecks = library.decks.filter(deck => deck.race === "Human");
    expect(humanDecks.length).toBeGreaterThan(1);
    expect(() => randomPreviewDecks(catalog, () => 0, humanDecks)).toThrow("different factions");
  });

  it("keeps spare copies of characters in the hand or deck rather than duplicating them in the sample field", () => {
    const faces = [
      { id: "ambassador", name: "Ambassador", primaryType: "Character", ambassador: true },
      ...Array.from({ length: 3 }, () => ({ id: "a", name: "A", primaryType: "Character" })),
      { id: "b", name: "B", primaryType: "Character" },
      { id: "c", name: "C", primaryType: "Character" },
      ...Array.from({ length: 5 }, (_, i) => ({ id: `event-${i}`, name: `Event ${i}`, primaryType: "Event" })),
    ];
    const state = createDemoState(faces, { presentField: true });
    const characters = state.cards.filter(card => card.zone === "table" && card.primaryType === "Character");
    expect(characters.map(card => card.definitionId)).toEqual(["ambassador", "a", "b", "c"]);
    expect(state.cards.filter(card => card.definitionId === "a")).toHaveLength(3);
  });
});
