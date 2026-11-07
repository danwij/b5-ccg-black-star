import {describe, expect, it, vi} from "vitest";
import {catalogMap} from "@b5/card-catalog";
import {createMultiplayerMatch, multiplayerCases, runMultiplayerCase} from "./computer-player-multiplayer";

describe("separate multiplayer fixtures", () => {
  it("covers every count, both seeds, every rotation and conversion variants", () => {
    const cases = multiplayerCases();
    expect(cases).toHaveLength(260);
    for (let count = 2; count <= 11; count++) {
      const group = cases.filter(c => c.decks.length === count);
      expect(group).toHaveLength(count * 4);
      expect(new Set(group.map(c => c.rotation)).size).toBe(count);
    }
    expect(() => multiplayerCases([1], [12])).toThrow();
  });
  it.each([2,3,4,5,6,7,8,9,10,11])("sets up %i seats through normal commands", count => {
    const spec = multiplayerCases([271], [count])[0];
    const engine = createMultiplayerMatch(spec);
    expect(engine.state.factions).toHaveLength(count);
    expect(engine.state.status).not.toBe("setup");
    if (count === 10) expect(engine.state.factions.filter(f => f.race === "Non-Aligned")).toHaveLength(2);
  }, 30000);
  it("keeps an explicitly missing full-table printing visible as a setup blocker", async () => {
    const fixture=catalogMap();fixture.delete("owner:280");
    vi.resetModules();vi.doMock("@b5/card-catalog",async()=>({...await vi.importActual<typeof import("@b5/card-catalog")>("@b5/card-catalog"),catalogMap:()=>fixture}));
    try {const {runMultiplayerCase:runMissing}=await import("./computer-player-multiplayer");const result=await runMissing(multiplayerCases([271],[11])[0],1);expect(result.status).toBe("blocked-setup");expect(result.error).toContain("Unsupported smoke deck printing: owner:280");}
    finally {vi.doUnmock("@b5/card-catalog");vi.resetModules();}
  });
  it("repeats a rotated three-player trace exactly", async () => {
    const spec = multiplayerCases([277], [3])[1];
    const a = await runMultiplayerCase(spec, 30), b = await runMultiplayerCase(spec, 30);
    expect(a.status).toBe("decision-limit");
    expect(a.rejected).toBe(0);
    expect(a.commandHash).toBe(b.commandHash);
    expect(a.stateHash).toBe(b.stateHash);
    expect(a.seatOrder).toEqual(["seat-2", "seat-3", "seat-1"]);
  }, 30000);
  it("allows Drakh to convert through play at a larger table", async () => {
    const spec = multiplayerCases([271], [3])[3];
    const result = await runMultiplayerCase(spec, 120);
    expect(result.status).toBe("decision-limit");
    expect(result.rejected).toBe(0);
    expect(result.factions?.some(f => f.drakh)).toBe(true);
  }, 60000);
});
