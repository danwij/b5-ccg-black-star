import { describe, expect, it } from "vitest";
import { MatchSession } from "./match-session";
import { HUMAN, factionOf, must } from "../../../packages/rules-fixtures/src/helpers";
import { cosmicTable, declineCosmicResponses, sponsorLocation } from "../../../packages/rules-fixtures/src/cosmic-locations-fixtures";

describe("cosmic location choice", () => {
  it("rotates Vorlon Space from the play prompt", async () => {
    const engine = cosmicTable();
    const ambassador = Object.values(engine.state.instances).find(card => card.id === factionOf(engine, HUMAN).ambassadorInstanceId)!;
    ambassador.marks = { ...ambassador.marks, vorlon: 3 };
    must(engine.apply(HUMAN, { matchId: engine.state.matchId, commandId: "pref-cosmic", expectedVersion: engine.state.version, kind: "setPreference", args: { autoDeclineOptional: false } }));
    const location = sponsorLocation(engine, HUMAN, "owner:1641");
    declineCosmicResponses(engine);
    const session = new MatchSession();
    session.lobby = { matchId: engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
    session.observation = engine.project(HUMAN);
    session["send"] = (message) => {
      if (message.type !== "submitCommand") throw new Error("Expected a semantic command.");
      const seat = engine.state.pending?.chooserSeat ?? HUMAN;
      must(engine.apply(seat, message.command));
      session.observation = engine.project(engine.state.pending?.chooserSeat ?? seat);
    };
    const option = `loc:${location.id}:vorlon`;
    expect(session.observation?.pending?.decision?.options.map(entry => entry.id)).toContain(option);
    const before = engine.state.vorlonInfluence;
    await session.chooseLegalAction(option);
    expect(engine.state.instances[location.id].rotated).toBe(true);
    expect(engine.state.vorlonInfluence).toBe(before + 1);
  });
});
