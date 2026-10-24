import { describe, expect, it } from "vitest";
import { MatchSession } from "./match-session";
import { actionSetup, addCharacter, HUMAN, must } from "../../../packages/rules-fixtures/src/sponsor-action-fixtures";

describe("Sponsor-action semantic choices", () => {
  it("Affirm Alliance offers a real sponsor-or-promote choice and resumes it", async () => {
    const s = actionSetup("owner:37");
    const target = addCharacter(s, "Human", "hand", 4);
    s.engine.state.cursor = s.engine.state.initiative.indexOf(HUMAN);
    s.engine["promptAction"](false);
    const session = new MatchSession();
    session.lobby = { matchId: s.engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
    session.observation = s.engine.project(HUMAN);
    session["send"] = message => {
      if (message.type !== "submitCommand") throw new Error("Expected a semantic choice.");
      must(s.engine.apply(HUMAN, message.command));
      session.observation = s.engine.project(HUMAN);
    };
    await session.chooseLegalAction(`play:${s.subject.id}`);
    expect(s.engine.state.pending?.options.some(option => option.id === `sponsor:${target.id}`)).toBe(true);
    await session.chooseLegalAction(`sponsor:${target.id}`);
    expect(target.zone).toBe("support");
    expect(s.sponsor.rotated).toBe(true);
    expect(s.subject.zone).toBe("discard");
  });
});
