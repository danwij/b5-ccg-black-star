import { describe, expect, it } from "vitest";
import { MatchSession } from "./match-session";
import { HUMAN, must } from "../../../packages/rules-fixtures/src/helpers";
import { cosmicConflict, cosmicTable, markedSupport, useAgendaChoice } from "../../../packages/rules-fixtures/src/cosmic-power-agendas-fixtures";

describe("cosmic agenda conflict cancellation choice", () => {
  it("submits the conflict and the influence contribution from the match session", async () => {
    const table = cosmicTable("owner:1044");
    markedSupport(table.engine, HUMAN, "vorlon", 1);
    table.engine.state.vorlonInfluence = 1;
    const war = cosmicConflict(table.engine, { id: "session-war", war: true, origin: "war" });
    cosmicConflict(table.engine, { id: "session-card", cardInstanceId: table.card.id });
    useAgendaChoice(table.engine, table.card, "cancel");
    const session = new MatchSession();
    session.lobby = { matchId: table.engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
    session.observation = table.engine.project(HUMAN);
    session["send"] = (message) => {
      if (message.type !== "submitCommand") throw new Error("Expected a semantic command.");
      const seat = table.engine.state.pending?.chooserSeat ?? HUMAN;
      must(table.engine.apply(seat, message.command));
      session.observation = table.engine.project(table.engine.state.pending?.chooserSeat ?? seat);
    };
    expect(session.observation?.pending?.decision?.options.some(option => option.id === war.id)).toBe(true);
    await session.chooseLegalAction(war.id);
    const contribution = session.observation?.pending?.decision?.options.find(option => option.id === "pay:1");
    expect(contribution).toBeTruthy();
    await session.chooseLegalAction(contribution!.id);
    expect(war.status).toBe("initiated");
    expect(war.won).toBe(null);
  });
});