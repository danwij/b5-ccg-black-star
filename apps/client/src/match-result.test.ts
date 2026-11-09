import { expect, it } from "vitest";
import type { SeatObservation } from "@b5/rules-api";
import { matchResult } from "./match-result";

function observation(winners: string[], status = "finished"): SeatObservation {
  return { status, recipient: "human", winners: winners.map(seatId => ({ seatId, method: "standard" })),
    factions: [{ seatId: "human", displayName: "Commander Sinclair" }, { seatId: "computer", displayName: "G'Kar" }] } as SeatObservation;
}

it("names the winner and identifies the winning player's own result", () => {
  expect(matchResult(observation(["human"]))?.title).toBe("You won!");
  expect(matchResult(observation(["human"]))?.detail).toContain("Commander Sinclair");
  expect(matchResult(observation(["computer"]))?.title).toBe("G'Kar wins!");
});
it("supports shared wins and matches that finish without a winner", () => {
  expect(matchResult(observation(["human", "computer"]))?.announcement).toContain("Commander Sinclair and G'Kar share the victory");
  expect(matchResult(observation([]))?.detail).toBe("This match ended without a winner.");
  expect(matchResult(observation(["human"], "playing"))).toBeNull();
});

it("reports a voluntary concession as a loss even without a sole remaining opponent", () => {
  const view = observation([]);
  view.factions[0].forfeitCause = "concession";
  expect(matchResult(view)?.title).toBe("You conceded");
  expect(matchResult(view)?.detail).toContain("counts as a loss");
});
