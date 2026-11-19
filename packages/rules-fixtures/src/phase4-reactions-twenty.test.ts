import {describe,expect,it,vi} from "vitest";
import {serviceSetup} from "./ongoing-twenty-fixtures";
import {reactionIds,runReaction} from "./reactions-twenty-fixtures";
describe("Twenty reaction cards / published-original-v1 / R1 and dated R2",()=>{for(const id of reactionIds)for(const restart of [false,true])it(`${id} native effect${restart?" after restarted choices":""}`,()=>{runReaction(serviceSetup(id),restart);});});

it("only counts Destiny for seats with active Subvert the Nexus and clears a stale rating bonus", () => {
  const { engine, seat, subject } = serviceSetup("owner:1420");
  const ambassador = engine.state.instances[seat.ambassadorInstanceId!];
  ambassador.marks.destiny = 6;
  const originalTotal = engine["factionMarkTotal"](seat, "destiny");
  expect(originalTotal).toBeGreaterThanOrEqual(6);
  const spy = vi.spyOn(engine as unknown as { factionMarkTotal: (...args: unknown[]) => number }, "factionMarkTotal");
  const rating = seat.influenceRating;
  subject.zone = "agenda";
  subject.faceDown = false;
  engine["reactionReconcile"]();
  expect(spy.mock.calls.filter(([, mark]) => mark === "destiny")).toEqual([[seat, "destiny"]]);
  expect(seat.influenceRating).toBe(rating + Math.floor(originalTotal / 3));
  expect(seat.reactionNexusRating).toBe(Math.floor(originalTotal / 3));
  for (const reason of ["blanked", "departed"] as const) {
    if (reason === "blanked") subject.suppressed = true;
    else { subject.suppressed = false; subject.zone = "discard"; }
    spy.mockClear();
    engine["reactionReconcile"]();
    expect(spy.mock.calls.filter(([, mark]) => mark === "destiny")).toEqual([]);
    expect(seat.influenceRating).toBe(rating);
    expect(seat.reactionNexusRating).toBe(0);
    expect(engine["factionMarkTotal"](seat, "destiny")).toBe(originalTotal);
    if (reason === "blanked") {
      subject.suppressed = false;
      engine["reactionReconcile"]();
      expect(seat.influenceRating).toBe(rating + Math.floor(originalTotal / 3));
    }
  }
});
