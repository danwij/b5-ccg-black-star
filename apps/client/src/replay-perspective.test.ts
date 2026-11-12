import { expect, it } from "vitest";
import type { PublicCard, SeatObservation } from "@b5/rules-api";
import { replayPerspective } from "./replay-perspective";
import { matchPresentation } from "./table-preview/match-presentation";

function card(viewRef: string, seat: string, zone: PublicCard["zone"]): PublicCard {
  return { viewRef, ownerSeat: seat, controllerSeat: seat, zone, name: viewRef, primaryType: "character",
    hidden: false, marks: {}, rotated: false, neutralized: false, normalDamage: 0, severeDamage: 0 };
}

export function archiveObservation(): SeatObservation {
  const hand = card("a-hand", "a", "hand");
  return { recipient: "a", hand: [hand], cards: [hand, card("b-hand", "b", "hand"),
    card("a-board", "a", "support"), card("b-board", "b", "innerCircle"), card("c-board", "c", "support")],
    factions: ["a", "b", "c"].map((seatId, index) => ({ seatId, displayName: seatId, race: "Human",
      influenceRating: index + 5, availableInfluence: index + 2, power: index + 8, ambassadorViewRef: null })),
    opponentHandCounts: { a: 1, b: 1, c: 0 }, deckCounts: { a: 4, b: 5, c: 6 }, discardCounts: {}, conflicts: [],
    globals: { babylon5Influence: 5, shadowInfluence: 0, vorlonInfluence: 0 },
    legalActions: [{ id: "recorded-action" }], pending: { decisionId: "recorded-choice" },
  } as unknown as SeatObservation;
}

it("switches board, hand, influence and power using the archive without mutating it", () => {
  const source = archiveObservation(), before = structuredClone(source);
  const observation = replayPerspective(source, "b");
  const view = matchPresentation(observation, [], "c");
  expect(observation.hand.map(card => card.viewRef)).toEqual(["b-hand"]);
  expect(view.state.cards.find(card => card.instanceId === "b-board")?.seat).toBe("player");
  expect(view.state.cards.find(card => card.instanceId === "b-hand")).toMatchObject({ seat: "player", zone: "hand" });
  expect(view.state.cards.find(card => card.instanceId === "c-board")?.seat).toBe("opponent");
  expect(view.state.cards.some(card => card.instanceId === "a-hand")).toBe(false);
  expect(view.crystalInfluence.find(value => value.seat === "player")).toMatchObject({ seatId: "b", rating: 6, available: 3, power: 9 });
  expect(view.resourcePlayers?.find(value => value.seat === "player")?.seatId).toBe("b");
  expect(observation.legalActions).toEqual([]); expect(observation.pending).toBeNull();
  expect(observation.cards.map(card => card.viewRef)).toContain("a-hand");
  expect(source).toEqual(before);
  expect(replayPerspective(source, "c").hand).toEqual([]);
  expect(replayPerspective(source, "missing").recipient).toBe("a");
});
