import { describe, expect, it } from "vitest";
import { MatchSession } from "./match-session";
import { HUMAN, must } from "../../../packages/rules-fixtures/src/helpers";
import { espionagePending } from "../../../packages/rules-fixtures/src/faction-aura-fixtures";

describe("Technological Espionage race choice", () => {
  it("submits the named race from the public list", async () => {
    const table = espionagePending();
    const session = new MatchSession();
    session.lobby = { matchId: table.engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
    session.observation = table.engine.project(HUMAN);
    session["send"] = (message) => {
      if (message.type !== "submitCommand") throw new Error("Expected a semantic command.");
      must(table.engine.apply(HUMAN, message.command));
      session.observation = table.engine.project(HUMAN);
    };
    expect(session.observation?.pending?.decision?.options.map(option => option.id)).toEqual(["Human", "Narn"]);
    await session.chooseLegalAction("Narn");
    expect(table.engine.state.instances[table.card.id].designatedRace).toBe("Narn");
    expect(table.engine.state.conflicts.some(conflict => conflict.cardInstanceId === table.card.id && conflict.targetRace === "Narn")).toBe(true);
  });
});
