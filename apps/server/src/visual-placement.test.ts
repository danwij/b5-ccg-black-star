import { describe, expect, it } from "vitest";
import { visualPlacement } from "./visual-placement";
import type { VisualPlacementRequest } from "@b5/rules-api";

function request(definitionId: string): VisualPlacementRequest {
  return { sourceId: "source", cards: [
    { id: "source", definitionId, seat: "player", zone: "hand" },
    { id: "own", definitionId: "fixture.human.diplomat", seat: "player", zone: "table" },
    { id: "fleet", definitionId: "fixture.human.cruiser", seat: "player", zone: "table" },
    { id: "enemy", definitionId: "fixture.narn.diplomat", seat: "opponent", zone: "table" },
  ] };
}

describe("visual table destinations", () => {
  it("uses the event's controlled-character predicate rather than all cards", () => {
    const input = request("published.dust"), before = structuredClone(input);
    expect(visualPlacement(input).targets.map(target => target.id)).toEqual(["own"]);
    expect(input).toEqual(before);
  });

  it("keeps the same predicate when multiple eligible targets require a choice", () => {
    const input = request("published.dust");
    input.cards.push({ ...input.cards[1]!, id: "own2" });
    expect(visualPlacement(input).targets.map(target => target.id)).toEqual(["own", "own2"]);
  });

  it("filters enhancement hosts by type and control and refuses an empty host set", () => {
    const input = request("fixture.enhancement.alexander-combat");
    input.cards.push({ ...input.cards[2]!, id: "enemy-fleet", seat: "opponent" });
    expect(visualPlacement(input).targets.map(target => target.id)).toEqual(["fleet"]);
    input.cards = input.cards.filter(card => card.id !== "fleet");
    expect(visualPlacement(input).targets).toEqual([]);
  });

  it("gives a new character a supporting area and never reuses another query's targets", () => {
    visualPlacement(request("published.dust"));
    expect(visualPlacement(request("fixture.human.diplomat")).targets).toEqual([
      { id: "support", kind: "area", label: "Supporting area", seat: "player" },
    ]);
  });

  it("does not reveal destinations for an opponent's hand or malformed requests", () => {
    const input = request("published.dust"); input.cards[0]!.seat = "opponent";
    expect(visualPlacement(input).targets).toEqual([]);
    expect(() => visualPlacement({ sourceId: "x", cards: Array(65).fill({}) })).toThrow();
    expect(() => visualPlacement({ sourceId: "x", cards: [{ id: "x", definitionId: "x", seat: "stranger", zone: "hand" }] })).toThrow();
  });

  it("rejects unsupported printings instead of guessing from text", () => {
    expect(visualPlacement(request("missing-card")).targets).toEqual([]);
  });
});
