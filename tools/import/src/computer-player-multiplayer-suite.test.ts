import {expect, it} from "vitest";
import {multiplayerTimeoutSeconds, classifyMultiplayerResult, suiteCases, superviseMultiplayerCase} from "./computer-player-multiplayer-suite";
const config = {seeds: [271,277], counts: [3,5], rotations: [0,1], variants: "both" as const, limit: 30, timeoutSeconds: 30};
it("selects distinct rotated variants and rejects invalid bounds", () => {
  expect(suiteCases(config)).toHaveLength(16);
  expect(suiteCases({...config, variants: "drakh"}).every(c => c.decks.includes("drakh-pawns"))).toBe(true);
  expect(() => suiteCases({...config, rotations: [3]})).toThrow();
  expect(() => suiteCases({...config, limit: 0})).toThrow();
});
it("never treats missing or rejected results as success", () => {
  expect(classifyMultiplayerResult(false, 0)).toBe("failed");
  expect(classifyMultiplayerResult(true, 0)).toBe("wall-timeout");
  expect(classifyMultiplayerResult(false, 0, {spec: suiteCases(config)[0],status: "failed", rejected: 1, error: "rejected"})).toBe("failed");
});
it("terminates its own worker at the wall deadline", async () => {
  const result = await superviseMultiplayerCase(suiteCases(config)[0], 1000, 0.001);
  expect(result.status).toBe("wall-timeout");
  expect(result.result).toBeUndefined();
}, 10000);
it("collects an isolated multiplayer result", async () => {
  const result = await superviseMultiplayerCase(suiteCases(config)[0], 10, 30);
  expect(result.status).toBe("decision-limit");
  expect(result.result?.rejected).toBe(0);
  expect(result.lastCheckpoint?.commands).toBe(0);
  expect(result.result?.commandHash).toHaveLength(64);
}, 40000);

it("scales time allowance by table size while preserving explicit overrides", () => {
  expect(multiplayerTimeoutSeconds(3)).toBe(360);
  expect(multiplayerTimeoutSeconds(5)).toBe(600);
  expect(multiplayerTimeoutSeconds(11)).toBe(1320);
  expect(multiplayerTimeoutSeconds(11, 120)).toBe(120);
  expect(() => multiplayerTimeoutSeconds(11, 0)).toThrow();
  expect(() => multiplayerTimeoutSeconds(11, 3601)).toThrow();
});
