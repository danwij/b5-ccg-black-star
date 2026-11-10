import { describe, expect, it } from "vitest";
import { MatchSession } from "./match-session";
import { HUMAN, must } from "../../../packages/rules-fixtures/src/helpers";
import { chooseAction } from "../../../packages/rules-fixtures/src/passive-wave-fixtures";
import { directedTable, fewestNarn, live, openedConflict } from "../../../packages/rules-fixtures/src/directed-participation-fixtures";
import { injectCard } from "../../../packages/rules-fixtures/src/card-matrix/inject";

describe("directed participation choice", () => {
  it("submits the Inner Circle rotation from the match session", async () => {
    const engine = directedTable();
    const narn = fewestNarn(engine);
    const conflict = openedConflict(engine, { id: "session-help", behaviorId: "conflict.rally-the-people" });
    const event = injectCard(engine, HUMAN, engine["deps"].catalog.get("owner:4")!, "hand");
    must(chooseAction(engine, HUMAN, `play:${event.id}`));
    const session = new MatchSession();
    session.lobby = { matchId: engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
    session.observation = engine.project(HUMAN);
    session["send"] = (message) => {
      if (message.type !== "submitCommand") throw new Error("Expected a semantic command.");
      const seat = engine.state.pending?.chooserSeat ?? HUMAN;
      must(engine.apply(seat, message.command));
      session.observation = engine.project(engine.state.pending?.chooserSeat ?? seat);
    };
    const rotation = session.observation?.pending?.decision?.options.find(option => option.id.includes(`:${conflict.id}:support`));
    const decline = session.observation?.pending?.decision?.options.find(option => option.id === "decline");
    expect(rotation).toBeTruthy();
    expect(decline).toBeTruthy();
    await session.chooseLegalAction(rotation!.id);
    expect(live(engine, narn.id).rotated).toBe(true);
    expect(conflict.commitments.find(entry => entry.instanceId === narn.id)?.seatId).toBe("seat-narn");
  });
});
