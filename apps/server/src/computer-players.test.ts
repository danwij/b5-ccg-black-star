import { expect, it } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_PLAYER_ID, BASELINE_PLAYER_ID, BUILTIN_COMPUTER_PLAYERS } from "@b5/engine-kernel";
import { ComputerPlayerRegistry } from "./computer-players";
import { GameGateway } from "./gateway";
import { MemoryMatchStore } from "./store";
it("rejects unknown IDs, duplicate versions and changed artifacts", () => {
  const dir = mkdtempSync(join(process.cwd(), ".b5-player-registry-test-"));
  try {
    const registry = new ComputerPlayerRegistry(dir), original = registry.get(BASELINE_PLAYER_ID);
    expect(registry.list().length).toBeGreaterThanOrEqual(2);
    expect(() => registry.get("../../secrets")).toThrow("installed");
    expect(() => registry.get(BASELINE_PLAYER_ID, "wrong-hash")).toThrow("changed");
    writeFileSync(join(dir, "duplicate.player.json"), JSON.stringify(BUILTIN_COMPUTER_PLAYERS[0]));
    expect(() => new ComputerPlayerRegistry(dir)).toThrow("Duplicate");
    original.definition.title = "mutated"; expect(registry.get(BASELINE_PLAYER_ID).definition.title).not.toBe("mutated");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
it("persists the selected version and fingerprint across a gateway restart", async () => {
  let recordingSeats: Array<{ computerPlayerId?: string; computerPlayerHash?: string }> = [];
  const store = new MemoryMatchStore(), gateway = new GameGateway(store, (_engine, seats) => { recordingSeats = seats; }), { token } = gateway.openSession("Player");
  const result = await gateway.handle(token, { type: "createPractice", displayName: "Player", playerDeckId: "human-diplomacy", computerDeckId: "narn-war", computerPlayerId: "relaxed-0.65.0" });
  expect(result.direct.filter(m => m.type === "error")).toEqual([]);
  const saved = [...store.matches.values()][0], seat = saved.seats!.find(s => s.controller === "computer")!;
  expect(seat.computerPlayerId).toBe("relaxed-0.65.0"); expect(seat.computerPlayerHash).toHaveLength(64);
  expect(recordingSeats).toContainEqual(expect.objectContaining({ computerPlayerId: "relaxed-0.65.0", computerPlayerHash: seat.computerPlayerHash }));
  const resumed = new GameGateway(store); expect(await resumed.resume(saved.matchId)).toBe(true);
  const auth = await resumed.handle(token, { type: "authenticate", token });
  expect(auth.direct.find(m => m.type === "lobby")).toMatchObject({ lobby: { seats: expect.arrayContaining([expect.objectContaining({ computerPlayerId: "relaxed-0.65.0" })]) } });
  seat.computerPlayerHash = "changed";
  await expect(new GameGateway(store).resume(saved.matchId)).rejects.toThrow("changed");
});
it("rejects an unknown opponent before allocating a practice match", async () => {
  const store = new MemoryMatchStore(), gateway = new GameGateway(store), { token } = gateway.openSession("Player");
  const result = await gateway.handle(token, { type: "createPractice", displayName: "Player", playerDeckId: "human-diplomacy", computerDeckId: "narn-war", computerPlayerId: "missing" });
  expect(result.direct).toContainEqual(expect.objectContaining({ type: "error", code: "practice" })); expect(store.matches.size).toBe(0);
});

it("defaults new games to planned conflicts and persists that explicit version", async () => {
  const store = new MemoryMatchStore(), gateway = new GameGateway(store), { token } = gateway.openSession("Player");
  const result = await gateway.handle(token, { type: "createPractice", displayName: "Player", playerDeckId: "human-diplomacy", computerDeckId: "narn-war" });
  expect(result.direct.filter(m => m.type === "error")).toEqual([]);
  expect([...store.matches.values()][0].seats!.find(s => s.controller === "computer")!.computerPlayerId).toBe(DEFAULT_PLAYER_ID);
  expect(new ComputerPlayerRegistry().list()[0].id).toBe(DEFAULT_PLAYER_ID);
});

it.each([
  ["human-home-politics", DEFAULT_PLAYER_ID, true],
  ["human-home-politics", "turn-planning-0.68.2", false],
  ["human-diplomacy", DEFAULT_PLAYER_ID, false],
] as const)("configures conflict rewards for %s with %s", async (deck, player, prompt) => {
  const gateway = new GameGateway(new MemoryMatchStore()), { token } = gateway.openSession("Host");
  const created = await gateway.handle(token, { type: "createLobby", displayName: "Host", race: "Narn", humanDeckId: "narn-home-peace", capacity: 2 });
  const lobbyId = created.direct.find(message => message.type === "lobby")!.lobby.lobbyId;
  await gateway.handle(token, { type: "configureLobby", lobbyId, addComputerDeckId: deck, computerPlayerId: player });
  const started = await gateway.handle(token, { type: "startMatch", lobbyId });
  expect(started.direct.filter(message => message.type === "error")).toEqual([]);
  expect(gateway.engineForSeat(token)!.state.preferences["seat-2"]).toEqual({
    autoDeclineOptional: true, ...(prompt ? { promptConflictInfluence: true } : {}),
  });
});
