import { describe, expect, it } from "vitest";
import type { ConflictRoundView, SeatObservation } from "@b5/rules-api";
import { conflictRoundPanel } from "./conflict-initiation-view";

function observation(recipient: string, round: ConflictRoundView | undefined): SeatObservation {
  return {
    recipient, turn: 3, phase: "conflict",
    factions: [
      { seatId: "seat-1", displayName: "Human" },
      { seatId: "seat-2", displayName: "Narn" },
      { seatId: "seat-3", displayName: "Minbari" },
    ],
    conflicts: [],
    conflictRound: round,
  } as unknown as SeatObservation;
}

const entry = (conflictId: string, initiatorSeat: string, status: ConflictRoundView["entries"][number]["status"],
  name: string | null, type: string | null, targetLabel: string | null = null) =>
  ({ conflictId, initiatorSeat, origin: "card", name, type, targetLabel, status });

// Bug 12 / R1 p. 12 steps 1-2: the panel mirrors the seat's own projection, in initiation order.
describe("Conflict Round panel", () => {
  it("is absent outside the Conflict Round", () => {
    expect(conflictRoundPanel(observation("seat-1", undefined))).toBeUndefined();
  });

  it("shows declarations face down to other seats and whose turn it is", () => {
    const panel = conflictRoundPanel(observation("seat-2", {
      step: "declare", currentIndex: null, chooserSeat: "seat-3", pendingSeats: [],
      entries: [entry("c1", "seat-1", "declared", null, null), entry("c2", "seat-2", "declared", "Raid Shipping", "military")],
    }))!;
    expect(panel.header).toBe("Declaring conflicts — 2 declared · Minbari's turn");
    expect(panel.rows.map(row => `${row.order}. ${row.initiator} · ${row.source} · ${row.target}`)).toEqual([
      "1. Human · Face-down conflict · Target named at initiation",
      "2. You · Raid Shipping · military · Target named at initiation",
    ]);
    expect(panel.waiting).toBe("");
  });

  it("highlights the conflict naming its target and lists the seats still to choose", () => {
    const round: ConflictRoundView = {
      step: "initiate", currentIndex: 1, chooserSeat: "seat-2", pendingSeats: ["seat-2", "seat-3"],
      entries: [
        entry("c1", "seat-1", "named", "Diplomacy", "diplomacy", "Narn Regime"),
        entry("c2", "seat-2", "choosing", "Raid Shipping", "military"),
        entry("c3", "seat-3", "revealed", "Intrigue", "intrigue"),
      ],
    };
    const other = conflictRoundPanel(observation("seat-1", round))!;
    expect(other.header).toBe("Initiating 2 of 3 — Narn is choosing a target");
    expect(other.rows.map(row => [row.target, row.highlighted])).toEqual([
      ["Target: Narn Regime", false], ["Narn is choosing a target", true], ["Target named at initiation", false],
    ]);
    expect(other.waiting).toBe("Still to name a target: Narn, Minbari");
    const chooser = conflictRoundPanel(observation("seat-2", round))!;
    expect(chooser.header).toBe("Initiating 2 of 3 — You are choosing a target");
    expect(chooser.rows[1].target).toBe("You are choosing a target");
    expect(chooser.description).toContain("2. You: Raid Shipping · military. You are choosing a target.");
  });

  it("keeps a named conflict without a target distinct from a pending one", () => {
    const panel = conflictRoundPanel(observation("seat-3", {
      step: "initiate", currentIndex: 1, chooserSeat: "seat-3", pendingSeats: ["seat-3"],
      entries: [entry("c1", "seat-1", "named", "Diplomacy", "diplomacy"), entry("c2", "seat-3", "choosing", "Intrigue", "intrigue")],
    }))!;
    expect(panel.rows[0].target).toBe("No target");
    expect(panel.key).toBe("conflict-round:3");
  });
});

describe("Action Round single-conflict panel", () => {
  const actionObservation = (recipient: string, kind: string) => ({
    ...observation(recipient, undefined), phase: "action",
    pending: { decisionId: "d1", chooserSeat: "seat-2", youAreChooser: recipient === "seat-2", publicPrompt: "Narn is choosing a conflict target.",
      decision: { kind, chooserSeat: "seat-2", prompt: "Choose a target.", options: [], sourceCard: { name: "Defuse the Situation" } } },
  }) as unknown as SeatObservation;

  it("shows the initiator choosing the target of a conflict initiated at once", () => {
    const other = conflictRoundPanel(actionObservation("seat-1", "faction-conflict-target"))!;
    expect(other.header).toBe("Action Round — Narn initiates Defuse the Situation");
    expect(other.rows).toEqual([expect.objectContaining({ initiator: "Narn", target: "Narn is choosing a target", highlighted: true })]);
    expect(conflictRoundPanel(actionObservation("seat-2", "war-target"))!.header).toBe("Action Round — you initiate Defuse the Situation");
  });

  it("stays closed for other choices", () => {
    expect(conflictRoundPanel(actionObservation("seat-1", "target"))).toBeUndefined();
  });
});
