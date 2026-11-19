import {describe,expect,it,vi} from "vitest";
import {put,serviceSetup} from "./ongoing-twenty-fixtures";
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

it("looks up Nexus agendas once per pass and reads Destiny for each controller", () => {
  const s = serviceSetup("owner:1420");
  const { engine, seat, other, subject } = s;
  engine["moveZone"](subject, "agenda");
  subject.faceDown = false;
  const second = put(s, other.seatId, s.definition, "agenda");
  second.faceDown = false;
  const ambassador = engine.state.instances[seat.ambassadorInstanceId!];
  const otherAmbassador = engine.state.instances[other.ambassadorInstanceId!];
  ambassador.marks.destiny = 3;
  otherAmbassador.marks.destiny = 6;

  const sources = vi.spyOn(engine as unknown as { continuitySources: (kind: string) => unknown[] }, "continuitySources");
  const totals = vi.spyOn(engine as unknown as { factionMarkTotal: (...args: unknown[]) => number }, "factionMarkTotal");
  try {
    const reconcile = () => {
      sources.mockClear();
      totals.mockClear();
      engine["reactionReconcile"]();
      expect(sources.mock.calls.filter(([kind]) => kind === "nexus")).toEqual([["nexus"]]);
      expect(totals.mock.calls.filter(([, mark]) => mark === "destiny")).toEqual([[seat, "destiny"], [other, "destiny"]]);
    };
    reconcile();
    const firstBonus = seat.reactionNexusRating ?? 0;
    const secondBonus = other.reactionNexusRating ?? 0;
    expect(firstBonus).toBeGreaterThanOrEqual(1);
    expect(secondBonus).toBeGreaterThanOrEqual(2);

    ambassador.marks.destiny += 3;
    otherAmbassador.marks.destiny -= 3;
    reconcile();
    expect(seat.reactionNexusRating).toBe(firstBonus + 1);
    expect(other.reactionNexusRating).toBe(secondBonus - 1);
  } finally {
    totals.mockRestore();
    sources.mockRestore();
  }
});
