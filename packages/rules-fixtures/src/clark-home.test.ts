import { catalogMap, starterDeck } from "@b5/card-catalog";
import { Engine } from "@b5/engine-kernel";
import { DEFAULT_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";
import { describe, expect, it } from "vitest";
import { createComputerSmokeMatch } from "../../../tools/import/src/computer-player-smoke";
import { probeClark } from "./clark-home-fixtures";

describe("Clark home ambassador — R1 Home Factions; R2:p139:e8", () => {
  it("sets initial unrest and applies the complete Inner Circle gate without enabling Coup", () => probeClark());
  it("sets up the unchanged 60-card decks in both seat orders", () => {
    for (const reverseSeats of [false, true]) {
      const engine = createComputerSmokeMatch(23, { opponentDeckId: "human-home-politics", reverseSeats });
      expect(engine.state.factions.map(faction => faction.seatId)).toEqual(reverseSeats ? ["narn", "human"] : ["human", "narn"]);
      expect(engine.state.factions.find(faction => faction.seatId === "narn")!.homeFaction).toBe(true);
      expect(Object.values(engine.state.instances).filter(card => card.ownerSeat === "narn")).toHaveLength(60);
      expect(engine.project("narn").hand.map(card => card.definitionId)).toEqual(expect.arrayContaining(["owner:741", "owner:1479", "published.not-meant-to-be"]));
      expect(engine.state.manifest.packages.some(pkg => pkg.id === "module-home-factions")).toBe(true);
    }
  });
  it("rejects Clark as a normal Babylon 5 faction's starting ambassador", () => {
    const engine = new Engine("clark-setup", resolvePackages(DEFAULT_SELECTION, PRODUCT_REGISTRY, { cardSemanticsHash: "test" }), [
      { seatId: "human", factionId: "h", race: "Human", designations: [], displayName: "Human" },
      { seatId: "narn", factionId: "n", race: "Narn", designations: [], displayName: "Narn" },
    ], 23, { catalog: catalogMap() });
    let serial = 0;
    const apply = (kind: string, args: Record<string, unknown> = {}) => engine.apply("human", { matchId: "clark-setup", commandId: `c-${++serial}`, expectedVersion: engine.state.version, kind, args });
    expect(apply("acknowledge").ok).toBe(true);
    const deck = starterDeck("Human");
    deck.cards = deck.cards.map(card => card.definitionId === "fixture.human.ambassador" ? { ...card, definitionId: "owner:1692" } : card);
    expect(apply("submitDeck", { deck }).ok).toBe(true);
    const hand = engine.project("human").hand;
    const find = (id: string) => hand.find(card => card.definitionId === id)!.viewRef;
    const before = engine.snapshot();
    const result = apply("selectOpening", { ambassadorId: find("owner:1692"), otherIds: [find("fixture.human.diplomat"), find("fixture.human.cruiser"), find("fixture.event.gain-one")] });
    expect(result.ok).toBe(false);
    expect(result.error?.message).toContain("Home Faction");
    expect(engine.state.factions[0].unrest).toBe(before.factions[0].unrest);
  });

  it("refuses an incomplete curated deck before starting play", () => {
    expect(() => createComputerSmokeMatch(23, { opponentDeckId: "narn-war" })).toThrow("Unsupported smoke deck printing");
  });
});
