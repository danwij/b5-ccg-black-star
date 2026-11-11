import { describe, expect, it } from "vitest";
import { MatchSession } from "./match-session";
import { HUMAN, must } from "../../../packages/rules-fixtures/src/helpers";
import { doubleCrossPending } from "../../../packages/rules-fixtures/src/attack-reveal-fixtures";

describe("Double-cross mark choice", () => {
  it("submits one mark from the public list", async () => {
    const table = doubleCrossPending();
    const session = new MatchSession();
    session.lobby = { matchId: table.engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
    session.observation = table.engine.project(HUMAN);
    session["send"] = (message) => {
      if (message.type !== "submitCommand") throw new Error("Expected a semantic command.");
      const seat = table.engine.state.pending?.chooserSeat ?? HUMAN;
      must(table.engine.apply(seat, message.command));
      session.observation = table.engine.project(table.engine.state.pending?.chooserSeat ?? seat);
    };
    expect(session.observation?.pending?.decision?.options.map(option => option.id)).toEqual(["conspiracy", "strife", "destiny"]);
    await session.chooseLegalAction("destiny");
    for (let guard = 0; guard < 12 && table.engine.state.pending?.kind === "response"; guard++) {
      must(table.engine.apply(table.engine.state.pending.chooserSeat, {
        matchId: table.engine.state.matchId,
        commandId: `attack-reveal-client-${guard}`,
        expectedVersion: table.engine.state.version,
        kind: "submitChoice",
        args: { decisionId: table.engine.state.pending.decisionId, optionIds: ["decline"] },
      }));
    }
    expect(table.engine.state.instances[table.supporter.id].marks.destiny).toBe(1);
    expect(table.engine.state.instances[table.supporter.id].marks.strife ?? 0).toBe(0);
    expect(table.engine.state.instances[table.contingency.id].zone).toBe("discard");
  });
});
