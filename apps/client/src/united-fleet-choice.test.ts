import { describe, expect, it } from "vitest";
import { MatchSession } from "./match-session";
import { HUMAN, must } from "../../../packages/rules-fixtures/src/helpers";
import { fleetPiece, refresh, offer, unitedTable } from "../../../packages/rules-fixtures/src/united-fleets-fixtures";

describe("United Fleet client choice", () => {
  it("submits the two discarded fleets from the action menu", async () => {
    const table = unitedTable("owner:1529");
    const human = fleetPiece(table.engine, HUMAN, "Human", 8);
    const narn = fleetPiece(table.engine, HUMAN, "Narn", 8);
    offer(table);
    const session = new MatchSession();
    session.lobby = { matchId: table.engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
    session.observation = table.engine.project(HUMAN);
    session["send"] = (message) => {
      if (message.type !== "submitCommand") throw new Error("Expected a semantic command.");
      must(table.engine.apply(HUMAN, message.command));
      session.observation = table.engine.project(HUMAN);
    };
    await session.chooseLegalAction(`united-fleet:${table.card.id}`);
    const toggles = session.choiceObservation()!.pending!.decision!.options.filter(option => option.id.startsWith("local:selection:toggle:") && [human.id, narn.id].some(id => option.id.endsWith(id)));
    expect(toggles).toHaveLength(2);
    for (const option of toggles) await session.chooseLegalAction(option.id);
    await session.chooseLegalAction("local:selection:confirm");
    expect(refresh(table).zone).toBe("support");
    expect(table.engine.state.instances[human.id].zone).toBe("discard");
    expect(table.engine.state.instances[narn.id].zone).toBe("discard");
  });
});
