import { describe, expect, it } from "vitest";
import { MatchSession } from "./match-session";
import { HUMAN, NARN, must } from "../../../packages/rules-fixtures/src/helpers";
import { declarePressure, markedCharacter, pressureTable } from "../../../packages/rules-fixtures/src/elder-mark-pressure-fixtures";

describe("elder mark conflict ability choice", () => {
  it("submits Leadership for Attack the Shadows from the match session", async () => {
    const table = pressureTable("owner:108");
    markedCharacter(table.engine, NARN, "shadow", 1);
    const conflict = declarePressure(table);
    table.engine["revealConflicts"]();
    const fighter = markedCharacter(table.engine, HUMAN, "shadow", 0, { diplomacy: 2, leadership: 4 });
    fighter.marks = {};
    table.engine.state.phase = "action";
    table.engine.state.pending = null;
    table.engine["promptAction"](false);
    const session = new MatchSession();
    session.lobby = { matchId: table.engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
    session.observation = table.engine.project(HUMAN);
    session["send"] = (message) => {
      if (message.type !== "submitCommand") throw new Error("Expected a semantic command.");
      const seat = table.engine.state.pending?.chooserSeat ?? HUMAN;
      must(table.engine.apply(seat, message.command));
      session.observation = table.engine.project(table.engine.state.pending?.chooserSeat ?? seat);
    };
    const supportId = `support:${fighter.id}:${conflict.id}`;
    expect(session.observation?.pending?.decision?.options.some(option => option.id === supportId)).toBe(true);
    await session.chooseLegalAction(supportId);
    const leadership = session.observation?.pending?.decision?.options.find(option => option.id.startsWith("leadership:"));
    expect(leadership).toBeTruthy();
    await session.chooseLegalAction(leadership!.id);
    expect(conflict.commitments.find(entry => entry.instanceId === fighter.id)?.sourceAbility).toBe("leadership");
  });
});
