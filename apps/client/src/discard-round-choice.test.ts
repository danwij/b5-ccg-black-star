import {expect, it} from "vitest";
import {MatchSession} from "./match-session";
import {startAction, HUMAN, factionOf, must} from "../../../packages/rules-fixtures/src/helpers";

it("keeps client hand discards open until Done discarding, then draws one free card", async () => {
  const engine = startAction();
  engine.state.preferences[HUMAN].autoDeclineOptional = false;
  factionOf(engine, HUMAN).influenceRating = 10;
  engine.state.phase = "draw";
  engine.state.cursor = engine["turnOrder"]().indexOf(HUMAN);
  engine["promptDiscard"]();
  const session = new MatchSession();
  session.lobby = {matchId: engine.state.matchId} as NonNullable<MatchSession["lobby"]>;
  session.observation = engine.project(HUMAN);
  session["send"] = message => {
    if (message.type !== "submitCommand") throw new Error("Expected a semantic command");
    must(engine.apply(HUMAN, message.command)); session.observation = engine.project(HUMAN);
  };
  const initial = session.observation.hand, deck = engine.state.deckOrder[HUMAN].length;
  for (const card of initial.slice(0, 2)) {
    await session.chooseLegalAction(`discard:${card.viewRef}`);
    expect(engine.state.deckOrder[HUMAN]).toHaveLength(deck);
    expect(session.observation.pending?.decision?.kind).toBe("discard");
  }
  expect(session.observation.hand).toHaveLength(initial.length - 2);
  expect(session.observation.legalActions.find(a => a.id === "none")?.label).toBe("Done discarding");
  await session.chooseLegalAction("none");
  expect(session.observation.hand).toHaveLength(initial.length - 1);
  expect(engine.state.deckOrder[HUMAN]).toHaveLength(deck - 1);
});
