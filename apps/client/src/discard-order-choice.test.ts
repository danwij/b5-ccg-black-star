import { describe, expect, it } from "vitest";
import { MatchSession } from "./match-session";
import { discardEventSetup, HUMAN, NARN, must } from "../../../packages/rules-fixtures/src/discard-integration-fixtures";

describe("Discard ordering through the public MatchSession", () => {
  it("submits successive top positions, keeps the unfinished suffix paused and hides authority checkpoints", async () => {
    const s = discardEventSetup(), session = new MatchSession();
    session.lobby = { matchId: s.engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
    session.observation = s.engine.project(HUMAN);
    session["send"] = message => {
      if (message.type !== "submitCommand") throw new Error("Expected semantic command");
      must(s.engine.apply(HUMAN, message.command)); session.observation = s.engine.project(HUMAN);
    };
    expect(s.engine.project(NARN).legalActions).toEqual([]);
    expect(JSON.stringify(session.observation)).not.toContain("checkpoint");
    expect(session.observation.pending!.decision!.options.map(option => option.id)).toEqual(s.top);
    await session.chooseLegalAction(s.top[2]);
    expect(s.engine.state.shadowWar).toBe(true);
    expect(session.observation!.pending!.decision!.options.map(option => option.id)).not.toContain(s.top[2]);
    await session.chooseLegalAction(s.top[0]);
    expect(s.engine.state.shadowWar).toBe(false);
    expect(session.observation!.discardPiles![HUMAN]).toEqual({ topToBottom: [s.event.id, s.top[2], s.top[0], s.top[1]], complete: true });
  });
});
