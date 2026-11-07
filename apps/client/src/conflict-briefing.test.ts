import { describe, expect, it } from "vitest";
import type { SeatObservation } from "@b5/rules-api";
import { conflictPlaques } from "./conflict-briefing";
import { decisionFocus } from "./table-preview/decision-focus";

function observation(): SeatObservation {
  return {
    recipient: "seat-1",
    factions: [
      { seatId: "seat-1", displayName: "Human" },
      { seatId: "seat-2", displayName: "Narn" },
    ],
    conflicts: [{
      id: "c1",
      initiatorSeat: "seat-1",
      type: "diplomacy",
      faceDown: false,
      name: "Diplomacy",
      status: "initiated",
      cardViewRef: "war-card",
      briefing: {
        targetLabel: "Narn",
        standing: { concealed: false, support: 4, opposition: 1, requiredMargin: 1 },
        participants: [{ viewRef: "ambassador", name: "Ambassador", role: "support", sideSeat: "seat-1", amount: 4, kind: "commitment" }],
      },
    }],
    pending: {
      youAreChooser: true,
      decision: {
        chooserSeat: "seat-1",
        conflictId: "c1",
        prompt: "Choose which side Ambassador supports in Diplomacy, started by Human against Narn.",
        options: [{ id: "seat-2", label: "Support the Narn — that side is 0" }],
      },
    },
  } as unknown as SeatObservation;
}

describe("conflict side presentation", () => {
  it("prints support, opposition, and the committed card on each active conflict", () => {
    const [plaque] = conflictPlaques(observation());
    expect(plaque.text).toContain("Diplomacy");
    expect(plaque.text.split("\n")[0]).toBe("Diplomacy");
    expect(plaque.text).toContain("Started by Human against Narn");
    expect(plaque.text).toContain("Support 4 · Opposition 1 · needs 1");
    expect(plaque.text).toContain("Ambassador supports Human (4)");
    expect(plaque.highlighted).toBe(true);
    expect(plaque.cardViewRef).toBe("war-card");
  });

  it("says the standing is concealed without inventing a number", () => {
    const view = observation();
    view.conflicts[0].briefing = { standing: { concealed: true }, participants: [{ viewRef: "hidden", role: "support", sideSeat: "seat-1", kind: "commitment" }] };
    view.pending = null;
    const [plaque] = conflictPlaques(view);
    expect(plaque.text).toContain("Strength concealed");
    expect(plaque.text).toContain("A hidden card supports Human");
    expect(plaque.text).not.toMatch(/supports Human \(\d/);
    expect(plaque.highlighted).toBe(false);
  });

  it("explains a side choice even when the options are factions", () => {
    const focus = decisionFocus(observation());
    expect(focus?.prompt).toContain("Choose which side Ambassador supports");
    expect(focus?.prompt).toContain("Support 4 · Opposition 1");
    expect(focus?.refs.has("war-card")).toBe(true);
  });
});
