import { describe, expect, it } from "vitest";
import { MatchSession } from "./match-session";
import { HUMAN, must } from "../../../packages/rules-fixtures/src/helpers";
import { chooseAction } from "../../../packages/rules-fixtures/src/passive-wave-fixtures";
import { injectCard } from "../../../packages/rules-fixtures/src/card-matrix/inject";
import { isolate, live, openedConflict, oppositionTable, person } from "../../../packages/rules-fixtures/src/applied-opposition-fixtures";

describe("applied opposition choice", () => {
  it("submits Solo Flight's ability and the optional return to hand", async () => {
    const engine = oppositionTable();
    const rotator = person(engine, HUMAN, "Human", { diplomacy: 4, intrigue: 2, psi: 5 }, "support");
    isolate(engine, rotator);
    const conflict = openedConflict(engine, { id: "session-solo" });
    const spare = person(engine, HUMAN, "Human", { diplomacy: 1 }, "hand");
    const event = injectCard(engine, HUMAN, engine["deps"].catalog.get("owner:1375")!, "hand");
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
    expect(session.observation?.pending?.decision?.options.map(option => option.id)).toEqual(["diplomacy", "intrigue", "leadership", "half-psi"]);
    await session.chooseLegalAction("diplomacy");
    expect(session.observation?.pending?.decision?.options.some(option => option.id === spare.id)).toBe(true);
    expect(session.observation?.pending?.decision?.options.some(option => option.id === "decline")).toBe(true);
    await session.chooseLegalAction("decline");
    expect(live(engine, rotator.id).rotated).toBe(true);
    expect(live(engine, event.id).zone).toBe("discard");
    expect(engine["conflictStrength"](engine.state.conflicts.find(entry => entry.id === conflict.id)!).opposition).toBe(4);
    expect(engine.state.conflicts.find(entry => entry.id === conflict.id)!.commitments).toEqual([]);
  });
});
