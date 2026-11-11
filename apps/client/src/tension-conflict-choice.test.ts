import { describe, expect, it } from "vitest";
import { MatchSession } from "./match-session";
import { HUMAN, must } from "../../../packages/rules-fixtures/src/helpers";
import { declareTension, placeLocation, setDirected, tensionTable } from "../../../packages/rules-fixtures/src/tension-conflicts-fixtures";

describe("tension conflict choice", () => {
  it("submits the selected non-homeworld location", async () => {
    const engine = tensionTable();
    setDirected(engine, HUMAN, "seat-narn", 3);
    setDirected(engine, "seat-narn", HUMAN, 3);
    for (const card of Object.values(engine.state.instances)) {
      if (engine["def"](card).primaryType === "location") card.zone = "discard";
    }
    const first = placeLocation(engine, "seat-narn", "First Outpost");
    const second = placeLocation(engine, "seat-narn", "Second Outpost");
    declareTension(engine, "owner:107");
    const session = new MatchSession();
    session.lobby = { matchId: engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
    session.observation = engine.project(HUMAN);
    session["send"] = (message) => {
      if (message.type !== "submitCommand") throw new Error("Expected a semantic command.");
      const seat = engine.state.pending?.chooserSeat ?? HUMAN;
      must(engine.apply(seat, message.command));
      session.observation = engine.project(engine.state.pending?.chooserSeat ?? seat);
    };
    const options = session.observation?.pending?.decision?.options.map(option => option.id) ?? [];
    expect(options).toEqual(expect.arrayContaining([`loc-target:${first.id}`, `loc-target:${second.id}`]));
    await session.chooseLegalAction(`loc-target:${second.id}`);
    expect(engine.state.conflicts.some(conflict => conflict.targetLocationId === second.id)).toBe(true);
    expect(engine.state.tensions[`${factionOfRace(engine, HUMAN)}->${factionOfRace(engine, "seat-narn")}`]).toBe(4);
  });
});

function factionOfRace(engine: { state: { factions: Array<{ seatId: string; race: string }> } }, seat: string): string {
  return engine.state.factions.find(entry => entry.seatId === seat)?.race ?? seat;
}
