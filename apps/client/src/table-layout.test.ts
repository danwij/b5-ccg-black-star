import { describe, expect, it } from "vitest";
import type { SeatObservation } from "@b5/rules-api";
import { hitTable, layoutMatchTable } from "./table-layout";

function baseObservation(extraFactions: SeatObservation["factions"] = []): SeatObservation {
  return {
    recipient: "seat-1",
    status: "playing",
    phase: "action",
    turn: 1,
    activeSeat: "seat-1",
    hand: [
      {
        viewRef: "h1",
        name: "Diplomat",
        primaryType: "character",
        ownerSeat: "seat-1",
        controllerSeat: "seat-1",
        zone: "hand",
        rotated: false,
        neutralized: false,
        normalDamage: 0,
        severeDamage: 0,
        marks: {},
        hidden: false,
      },
    ],
    cards: [
      {
        viewRef: "b1",
        name: "Ambassador",
        primaryType: "character",
        ownerSeat: "seat-1",
        controllerSeat: "seat-1",
        zone: "innerCircle",
        rotated: false,
        neutralized: false,
        normalDamage: 0,
        severeDamage: 0,
        marks: {},
        hidden: false,
      },
      {
        viewRef: "o1",
        name: "Enemy Fleet",
        primaryType: "fleet",
        ownerSeat: "seat-2",
        controllerSeat: "seat-2",
        zone: "support",
        rotated: false,
        neutralized: false,
        normalDamage: 0,
        severeDamage: 0,
        marks: {},
        hidden: false,
      },
    ],
    factions: [
      {
        seatId: "seat-1",
        displayName: "You",
        race: "Human",
        factionId: "human-1",
        influenceRating: 10,
        appliedInfluence: 0,
        temporaryInfluence: 0,
        availableInfluence: 10,
        power: 0,
        unrest: 0,
        ambassadorViewRef: "b1",
        innerCircle: 1,
        eliminated: false,
        forfeitCause: null,
        designations: [],
      },
      {
        seatId: "seat-2",
        displayName: "Scripted",
        race: "Narn",
        factionId: "narn-2",
        influenceRating: 10,
        appliedInfluence: 0,
        temporaryInfluence: 0,
        availableInfluence: 10,
        power: 0,
        unrest: 0,
        ambassadorViewRef: null,
        innerCircle: 0,
        eliminated: false,
        forfeitCause: null,
        designations: [],
      },
      ...extraFactions,
    ],
    opponentHandCounts: { "seat-2": 3, "seat-3": 2, "seat-4": 4 },
    deckCounts: { "seat-1": 40, "seat-2": 40, "seat-3": 40, "seat-4": 40 },
    discardCounts: { "seat-1": 0, "seat-2": 0, "seat-3": 0, "seat-4": 0 },
    legalActions: [{ id: "pass", label: "Pass", explanation: "Pass" }],
    pending: null,
  } as unknown as SeatObservation;
}

describe("match table layout", () => {
  it("uses duel dual-band layout for one opponent", () => {
    const layout = layoutMatchTable(1200, 800, baseObservation());
    expect(layout.arrangement).toBe("duel");
    expect(layout.opponents).toHaveLength(1);
    expect(layout.opponents[0].role).toBe("facing");
    expect(layout.ownHand[0].y).toBeGreaterThan(layout.ownBoard[0].y);
    expect(layout.opponentBoard[0].y).toBeLessThan(layout.ownBoard[0].y);
    expect(layout.opponentHandBacks).toHaveLength(3);
    expect(layout.opponentHandBacks[0].y).toBeLessThan(layout.opponentBoard[0].y);
  });

  it("does not mirror duel bands for multiple opponents", () => {
    const layout = layoutMatchTable(
      1200,
      800,
      baseObservation([
        {
          seatId: "seat-3",
          displayName: "Centauri",
          race: "Centauri",
          factionId: "centauri-3",
          influenceRating: 10,
          appliedInfluence: 0,
          temporaryInfluence: 0,
          availableInfluence: 8,
          power: 0,
          unrest: 0,
          ambassadorViewRef: null,
          innerCircle: 0,
          eliminated: false,
          forfeitCause: null,
          designations: [],
        },
        {
          seatId: "seat-4",
          displayName: "Minbari",
          race: "Minbari",
          factionId: "minbari-4",
          influenceRating: 10,
          appliedInfluence: 0,
          temporaryInfluence: 0,
          availableInfluence: 9,
          power: 0,
          unrest: 0,
          ambassadorViewRef: null,
          innerCircle: 0,
          eliminated: false,
          forfeitCause: null,
          designations: [],
        },
      ]),
    );
    expect(layout.arrangement).toBe("multi-pending");
    expect(layout.opponents).toHaveLength(3);
    expect(layout.opponents.every((lane) => lane.board.length === 0)).toBe(true);
    expect(layout.prompt.text).toMatch(/Multi-seat/);
  });

  it("hits own hand cards for selection", () => {
    const layout = layoutMatchTable(1200, 800, baseObservation());
    const hand = layout.ownHand[0];
    expect(hitTable(layout.hits, hand.x + 8, hand.y + 8)?.id).toBe("card:h1");
  });

  it("lays out All/DM chat chrome when social is enabled", () => {
    const layout = layoutMatchTable(1200, 800, baseObservation(), {
      enabled: true,
      you: "seat-1",
      channel: "all",
      humans: [
        { seatId: "seat-1", displayName: "Host" },
        { seatId: "seat-2", displayName: "Guest" },
      ],
    });
    expect(layout.chat).not.toBeNull();
    expect(layout.chat?.tabs.some((tab) => tab.id === "all")).toBe(true);
    expect(layout.chat?.tabs.some((tab) => tab.id === "seat-2")).toBe(true);
    expect(hitTable(layout.hits, layout.chat!.mic.x + 2, layout.chat!.mic.y + 2)?.id).toBe("chat:mic");
  });
});


describe("private shown-hand geometry", () => {
  it.each([[1200, 800], [390, 844], [320, 700]])("%s by %s keeps every shown card inspectable", (width, height) => {
    const observation = baseObservation();
    observation.cards.push(...Array.from({ length: 3 }, (_, index) => ({ ...observation.hand[0], viewRef: "shown-" + index, ownerSeat: "seat-2", controllerSeat: "seat-2", zone: "hand" as const })));
    observation.pending = { decisionId: "review", chooserSeat: "seat-1", youAreChooser: true, publicPrompt: "Reviewing a hand", decision: { decisionId: "review", kind: "hand-inspection", optional: false, prompt: "Review shown cards", chooserSeat: "seat-1", min: 1, max: 1, options: [{ id: "done", label: "Finished reviewing" }] } };
    const layout = layoutMatchTable(width, height, observation);
    expect(layout.opponentHandBacks).toHaveLength(0);
    for (const index of [0, 1, 2]) {
      const card = layout.opponents[0].board.find(entry => entry.card.viewRef === "shown-" + index)!;
      expect(card).toBeDefined(); expect(card.x).toBeGreaterThanOrEqual(0); expect(card.x + card.w).toBeLessThanOrEqual(width);
      expect(hitTable(layout.hits, card.x + card.w / 2, card.y + card.h / 2)?.viewRef).toBe(card.card.viewRef);
    }
    expect(layout.ownHand.map(entry => entry.card.viewRef)).toEqual(["h1"]);
  });
});
