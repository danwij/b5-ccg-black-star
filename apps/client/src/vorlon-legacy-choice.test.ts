import { describe, expect, it } from "vitest";
import { MatchSession } from "./match-session";
import { HUMAN, must } from "../../../packages/rules-fixtures/src/helpers";
import { chooseAction } from "../../../packages/rules-fixtures/src/passive-wave-fixtures";
import { vorlonLegacyTable } from "../../../packages/rules-fixtures/src/vorlon-legacy-fixtures";

describe("Vorlon legacy choice", () => {
  it("submits the faction-mark option from the public list", async () => {
    const s = vorlonLegacyTable();
    must(chooseAction(s.engine, HUMAN, `play:${s.warning.id}`));
    const session = new MatchSession();
    session.lobby = { matchId: s.engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
    session.observation = s.engine.project(HUMAN);
    session["send"] = (message) => {
      if (message.type !== "submitCommand") throw new Error("Expected a semantic command.");
      const seat = s.engine.state.pending?.chooserSeat ?? HUMAN;
      must(s.engine.apply(seat, message.command));
      session.observation = s.engine.project(s.engine.state.pending?.chooserSeat ?? seat);
    };
    expect(session.observation?.pending?.decision?.options.map(option => option.id)).toEqual(["global", "marks"]);
    await session.chooseLegalAction("marks");
    expect(s.conflict.strengthAdjustments?.[0].amount).toBe(8);
    expect(s.engine.state.vorlonInfluence).toBe(3);
    expect(s.engine.state.shadowInfluence).toBe(2);
    expect(s.engine.state.instances[s.warning.id].zone).toBe("discard");
    expect(s.engine.state.instances[s.warning.id].vorlonPlay).toBeUndefined();
  });
});
