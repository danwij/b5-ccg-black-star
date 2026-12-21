import { describe, expect, it } from "vitest";
import type { PublicCard, SeatObservation } from "@b5/rules-api";
import { conflictDetailsCard, conflictInspectionCard, conflictParticipationChoices, conflictPlaques } from "./conflict-briefing";
import { cardTargetOption } from "./card-actions";
import { decisionFocus } from "./table-preview/decision-focus";
import { TARGETS_BACK, turnActionPrompt } from "./turn-action-prompt";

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
  it("names each side of a multi-faction tally by a short name, not a dotted full name", () => {
    const view = observation();
    view.factions = [
      { seatId: "seat-1", race: "Minbari", displayName: "danwij · Minbari · Home" },
      { seatId: "seat-2", race: "Narn", displayName: "Computer · Narn · Home" },
      { seatId: "seat-3", race: "Human", displayName: "Computer · Human · Babylon 5" },
      { seatId: "seat-4", race: "Human", displayName: "Computer · Human · Earthforce" },
    ] as SeatObservation["factions"];
    view.conflicts[0]!.briefing!.standing = { concealed: false, sides: { "seat-1": 9, "seat-2": 5, "seat-3": 2 } } as never;
    expect(conflictPlaques(view)[0]!.tally).toBe("Strength: You: 9, Narn: 5, Computer · Human · Babylon 5: 2");
  });

  it("prints support, opposition, and the committed card on each active conflict", () => {
    const [plaque] = conflictPlaques(observation());
    expect(plaque.text).toContain("Diplomacy");
    expect(plaque.text.split("\n")[0]).toBe("Diplomacy");
    expect(plaque.text).toContain("You initiated\nTarget: Narn");
    expect(plaque.text).toContain("Support 4 · Opposition 1 · needs 1");
    expect(plaque.tally).toBe("Support 4 \u00b7 Opposition 1");
    expect(plaque.text).not.toContain("Current margin");
    expect(plaque.text).toContain("Ambassador supports Human (4)");
    expect(plaque.highlighted).toBe(true);
    expect(plaque.cardViewRef).toBe("war-card");
  });

  it("says so when the conflict targets you or a card of yours", () => {
    const view = observation();
    view.recipient = "seat-2";
    expect(conflictPlaques(view)[0]).toMatchObject({ target: "Target: you", text: expect.stringContaining("Started by Human\nTarget: you\n") });
    view.conflicts[0].briefing!.targetLabel = "G'Kar";
    view.conflicts[0].targetCharacterRef = "gkar";
    view.cards = [{ viewRef: "gkar", controllerSeat: "seat-2" } as PublicCard];
    expect(conflictPlaques(view)[0].target).toBe("Target: your G'Kar");
  });

  it("names the influence that counts toward support or opposition", () => {
    const view = observation();
    view.conflicts[0].briefing = { standing: { concealed: false, support: 4, opposition: 3 }, participants: [],
      influence: [{ pool: "shadow", role: "support", amount: 4 }, { pool: "babylon5", role: "oppose", amount: 3 }] };
    const [plaque] = conflictPlaques(view);
    expect(plaque.text).toContain("Support 4 \u00b7 Opposition 3");
    expect(plaque.text).toContain("Shadow influence supports (4)");
    expect(plaque.text).toContain("Babylon 5 influence opposes (3)");
    expect(plaque.text).not.toContain("No committed strength yet");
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

  it("puts your own side first and keeps each side's box to a name and its strength", () => {
    const view = observation();
    const title = "Diplomacy (diplomacy), started by Human";
    view.pending!.decision!.options = [
      { id: "seat-2", conflictId: "c1", label: `Support the Narn in ${title} — that side is 2` },
      { id: "seat-1", conflictId: "c1", label: `Support the Human in ${title} — standing concealed` },
    ] as never;
    view.legalActions = view.pending!.decision!.options.map(option => ({ ...option, explanation: "" }));
    expect(turnActionPrompt(view)!.actions).toEqual([
      { id: "seat-1", label: "Your side\nStanding concealed", own: true },
      { id: "seat-2", label: "Narn\nStrength 2" },
    ]);
    // The engine's take-back is the Back button, not one more side.
    view.legalActions.push({ id: "take-back", label: "Take back this action", explanation: "" });
    expect(turnActionPrompt(view)).toMatchObject({ commit: { id: "take-back", label: "‹ Back", disabled: false }, actions: [{ id: "seat-1", own: true }, { id: "seat-2", label: "Narn\nStrength 2" }] });
    view.legalActions.pop();
    // A choice among players that is not a side keeps the engine's own wording.
    view.legalActions[0]!.label = "Narn loses 1 influence";
    expect(turnActionPrompt(view)!.actions.map(action => action.label)).toContain("Narn loses 1 influence");
  });

  it.each(["support", "oppose"])("skips the target picker for a fully specified %s action", role => {
    const action = { id: `${role}:person:c1`, label: `${role} Diplomacy`, explanation: "" };
    expect(conflictParticipationChoices(observation(), "person", [action])).toEqual([]);
  });

  it("offers independent details when choosing between two conflicts", () => {
    const view = observation();
    view.cards = [];
    view.hand = [];
    view.conflicts.push({ ...view.conflicts[0], id: "c2", cardViewRef: "psi-card", name: "Psi", type: "psi" });
    const options = conflictParticipationChoices(view, "person", [
      { id: "support:person:c1", label: "Support Diplomacy", explanation: "" },
      { id: "support:person:c2", label: "Support Psi", explanation: "" },
    ]);
    const [support, details] = options;
    expect(support).toMatchObject({ id: "support:person:c1", targetRefs: ["war-card"] });
    expect(details).toEqual({ id: "local:conflict-details:c1", label: "Details · Diplomacy · You initiated" });
    expect(conflictDetailsCard(view, "c1")?.text).toContain("Support 4 · Opposition 1");
    view.pending!.decision!.kind = "target";
    view.pending!.decision!.options = options;
    view.legalActions = options.map(option => ({ ...option, explanation: "" }));
    expect(turnActionPrompt(view)).toMatchObject({ startCollapsed: false, actions: [
      { id: support.id }, { id: details.id },
      { id: "support:person:c2" }, { id: "local:conflict-details:c2" },
    ] });
    // With the conflict cards on the table the list folds away: each card is the answer, and the list keeps the details.
    view.cards = ["war-card", "psi-card"].map(viewRef => ({ viewRef, zone: "support", hidden: false }) as PublicCard);
    delete view.pending!.decision!.conflictId; // choosing which conflict to join is asked before any one conflict is in question
    expect(turnActionPrompt(view)).toMatchObject({ startCollapsed: true, actions: { length: 4 } });
    expect(cardTargetOption(view, "war-card")).toBe("support:person:c1");
    expect(cardTargetOption(view, "psi-card")).toBe("support:person:c2");
    expect(decisionFocus(view)?.refs).toEqual(new Set(["war-card", "psi-card"]));
    // The way back stays beside the folded list instead of at the end of it.
    view.legalActions.push({ id: TARGETS_BACK, label: "Back to actions", explanation: "" });
    const prompt = turnActionPrompt(view)!;
    expect(prompt.commit).toEqual({ id: TARGETS_BACK, label: "‹ Back", disabled: false });
    expect(prompt.actions.map(action => action.id)).not.toContain(TARGETS_BACK);
  });

  it("keeps ownership visible through face-down declaration and a focused aftermath", () => {
    const view = observation();
    view.cards = [];
    view.hand = [];
    const conflict = view.conflicts[0];
    conflict.status = "declared";
    conflict.faceDown = true;
    conflict.name = "Secret identity";
    expect(conflictPlaques(view)[0].text).toBe("Face-down conflict\nYou initiated\nAwaiting initiation");
    expect(conflictDetailsCard(view, "c1")?.text).not.toMatch(/Secret identity|Narn|Support 4/);
    conflict.status = "resolved";
    conflict.faceDown = false;
    conflict.won = true;
    expect(conflictPlaques(view)[0].text).toContain("You initiated\nTarget: Narn\nWon");
    view.pending!.decision!.conflictId = undefined;
    view.pending!.decision!.kind = "aftermath";
    view.cards = [{ viewRef: "war-card", primaryType: "conflict", zone: "support" } as PublicCard];
    expect(conflictPlaques(view)[0].text).toContain("You initiated\nTarget: Narn\nWon");
    view.cards[0].zone = "discard";
    expect(conflictPlaques(view)).toEqual([]);
  });

  it("shows failure at a tied margin, and never invents concealed strength in an inspector", () => {
    const view = observation();
    view.cards = [{ viewRef: "war-card", name: "Diplomacy", hidden: false, text: "Printed rules." }] as SeatObservation["cards"];
    view.hand = [];
    view.conflicts[0].briefing!.standing = { concealed: false, support: 4, opposition: 4, requiredMargin: 1 };
    expect(conflictInspectionCard(view, "war-card")?.text).toContain("Support 4 \u00b7 Opposition 4 \u00b7 needs 1");
    view.conflicts[0].briefing!.standing = { concealed: true };
    view.conflicts[0].briefing!.participants[0].amount = undefined;
    const text = conflictInspectionCard(view, "war-card")!.text!;
    expect(text).toContain("Strength concealed");
    expect(text).not.toContain("Current margin");
    expect(text).not.toContain("Support 4");
    expect(conflictInspectionCard({ ...view, cards: [{ ...view.cards[0], hidden: true }] }, "war-card")).toBeUndefined();
  });

  it("inspects the current conflict when a card is played again", () => {
    const view = observation();
    view.cards = [{ viewRef: "war-card", name: "Diplomacy", hidden: false, text: "Printed rules." }] as PublicCard[];
    view.hand = [];
    view.conflicts.unshift({ ...view.conflicts[0], id: "older", status: "resolved", won: false });
    const card = conflictInspectionCard(view, "war-card");
    expect(card?.text).toContain("Support 4 · Opposition 1");
    expect(card?.text).not.toContain("Lost");
  });
});
