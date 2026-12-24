import { describe, expect, it } from "vitest";
import type { SeatObservation } from "@b5/rules-api";
import { matchResult } from "./match-result";
import { byRace, markPartnerTargets, partnerOf, raceOf, raceTotal } from "./race-teams";

const seats = [["a", "Ann", "Human"], ["m1", "Delenn", "Minbari"], ["b", "Ben", "Human"], ["m2", "Neroon", "Minbari"]] as const;

function observation(extra: Partial<SeatObservation> = {}): SeatObservation {
  return {
    status: "playing", recipient: "a", winners: [], legalActions: [], pending: null,
    factions: seats.map(([seatId, displayName, race]) => ({ seatId, displayName, race })),
    cards: [{ viewRef: "c-ben", controllerSeat: "b" }, { viewRef: "c-delenn", controllerSeat: "m1" }],
    raceTeams: [
      { race: "Human", seatIds: ["a", "b"], power: 31, target: 36, lead: 15 },
      { race: "Minbari", seatIds: ["m1", "m2"], power: 12, target: 36, lead: 15 },
    ],
    ...extra,
  } as unknown as SeatObservation;
}

describe("race against race on the match screen", () => {
  it("finds the partner and shows the engine's race total", () => {
    const o = observation();
    expect(partnerOf(o)).toBe("b");
    expect(partnerOf(o, "m2")).toBe("m1");
    expect(raceTotal(raceOf(o, "b")!)).toBe("31 / 36");
    expect(partnerOf(observation({ raceTeams: undefined }))).toBeUndefined();
  });

  it("groups seats by race and keeps their order inside a race", () => {
    expect(byRace(observation(), observation().factions).map(seat => seat.seatId)).toEqual(["a", "b", "m1", "m2"]);
  });

  it("marks choices that target the partner or the partner's cards, and only those", () => {
    const options = [
      { id: "faction-target:b", label: "Ben" },
      { id: "faction-target:m1", label: "Delenn" },
      { id: "card", label: "Ben's aide", targetRefs: ["c-ben"] },
      { id: "card-2", label: "Delenn's aide", targetRefs: ["c-delenn"] },
    ];
    const o = observation({
      legalActions: options.map(({ id, label }) => ({ id, label, explanation: label })),
      pending: { youAreChooser: true, decision: { kind: "target", min: 1, max: 1, prompt: "Choose", options } } as unknown as SeatObservation["pending"],
    });
    const marked = markPartnerTargets(o);
    expect(marked.pending?.decision?.options.map(option => option.label)).toEqual(["Ben · your partner's", "Delenn", "Ben's aide · your partner's", "Delenn's aide"]);
    expect(marked.legalActions.map(action => action.label)).toEqual(["Ben · your partner's", "Delenn", "Ben's aide · your partner's", "Delenn's aide"]);
    expect(marked.legalActions[0]?.id).toBe("faction-target:b");
    expect(markPartnerTargets(observation({ raceTeams: undefined, legalActions: o.legalActions })).legalActions[0]?.label).toBe("Ben");
  });

  it("names both partners when their race wins", () => {
    const win = (recipient: string) => matchResult(observation({ status: "finished", recipient,
      winners: [{ seatId: "a", method: "standard" }, { seatId: "b", method: "race-partner" }] }));
    expect(win("b")?.title).toBe("Your race wins!");
    expect(win("b")?.detail).toBe("Ann and Ben win together.");
    expect(win("m1")?.title).toBe("Human wins!");
    const shared = matchResult(observation({ status: "finished", raceTeams: undefined, winners: [{ seatId: "a", method: "standard" }, { seatId: "b", method: "standard" }] }));
    expect(shared?.title).toBe("Shared victory!");
  });
});
