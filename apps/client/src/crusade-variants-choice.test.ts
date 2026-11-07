import { describe, expect, it } from "vitest";
import { MatchSession } from "./match-session";
import { HUMAN, NARN, must } from "../../../packages/rules-fixtures/src/helpers";
import { crusadeTable, finishOpponent, openCrusade } from "../../../packages/rules-fixtures/src/crusade-variants-fixtures";

function sessionFor(engine: ReturnType<typeof crusadeTable>["engine"], viewer = HUMAN) {
  const session = new MatchSession();
  session.lobby = { matchId: engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
  session.observation = engine.project(viewer);
  session["send"] = (message) => {
    if (message.type !== "submitCommand") throw new Error("Expected a semantic command.");
    must(engine.apply(viewer, message.command));
    session.observation = engine.project(viewer);
  };
  return session;
}

describe("Crusade subset client choice", () => {
  it("submits a private 20-card subset and then the rotate-to-draw action", async () => {
    const table = crusadeTable("owner:8");
    must(openCrusade(table));
    const session = sessionFor(table.engine);
    const opponent = table.engine.project(NARN);
    expect(opponent.pending?.decision).toBeNull();
    expect(JSON.stringify(opponent)).not.toContain(table.assetId);
    const toggles = session.choiceObservation()!.pending!.decision!.options.filter((option) => option.id.startsWith("local:selection:toggle:")).slice(0, 20);
    expect(toggles).toHaveLength(20);
    for (const option of toggles) await session.chooseLegalAction(option.id);
    await session.chooseLegalAction("local:selection:confirm");
    expect(table.engine.state.crusadeOrder[HUMAN]).toHaveLength(20);
    expect(table.engine.project(NARN).factions.find((seat) => seat.seatId === HUMAN)?.crusadePile).toBe(20);
    finishOpponent(table.engine);
    session.observation = table.engine.project(HUMAN);
    const draw = session.observation.legalActions.find((action) => action.id.startsWith("crusade-draw:"));
    expect(draw?.id).toContain(table.engine.state.crusadeHostId[HUMAN]!);
    await session.chooseLegalAction(draw!.id);
    expect(table.engine.state.instances[table.engine.state.crusadeHostId[HUMAN]!].rotated).toBe(true);
    expect(table.engine.state.crusadeOrder[HUMAN]).toHaveLength(19);
  });
});
