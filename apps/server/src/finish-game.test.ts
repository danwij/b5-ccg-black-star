import { expect, it } from "vitest";
import { GameGateway } from "./gateway";
import { MemoryMatchStore } from "./store";

it("concedes a solo tutorial at a pending choice, persists the loss and recovers it", async () => {
  const store = new MemoryMatchStore(), gateway = new GameGateway(store), player = gateway.openSession("Player");
  await gateway.handle(player.token, { type: "createTutorial", displayName: "Player" });
  const engine = gateway.engineForSeat(player.token)!, before = engine.snapshot();
  expect(before.pending).not.toBeNull();
  const command = { matchId: engine.state.matchId, commandId: "concede", expectedVersion: engine.state.version, kind: "finishGame", args: {} };
  const result = await gateway.handle(player.token, { type: "submitCommand", command });
  expect(result.direct).toContainEqual(expect.objectContaining({ type: "commandResult", ok: true }));
  expect(engine.state.status).toBe("finished");
  expect(engine.state.pending).toBeNull();
  expect(engine.state.factions[0].forfeitCause).toBe("concession");
  expect(engine.state.winners).toEqual([{ seatId: engine.state.factions[1].seatId, method: "concession" }]);
  expect(engine.state.instances).toEqual(before.instances);
  expect(result.projections.find(p => p.token === player.token)?.message).toMatchObject({ type: "projection", tutorial: undefined, observation: { status: "finished", legalActions: [] } });
  const version = engine.state.version;
  await gateway.handle(player.token, { type: "submitCommand", command });
  expect(engine.state.version).toBe(version);
  const recovered = new GameGateway(store);
  expect(await recovered.resume(engine.state.matchId)).toBe(true);
  expect(recovered.engineForSeat(player.token)?.state.status).toBe("finished");
  expect(recovered.engineForSeat(player.token)?.state.factions[0].forfeitCause).toBe("concession");
});

it("rejects mismatched matches, strangers, stale commands and ending a game with another human", async () => {
  const gateway = new GameGateway(new MemoryMatchStore()), player = gateway.openSession("Player"), stranger = gateway.openSession("Stranger");
  await gateway.handle(player.token, { type: "createTutorial", displayName: "Player" });
  const engine = gateway.engineForSeat(player.token)!;
  const command = { matchId: engine.state.matchId, commandId: "wrong", expectedVersion: engine.state.version, kind: "finishGame", args: { actorId: engine.state.factions[1].seatId } };
  await gateway.handle(stranger.token, { type: "submitCommand", command });
  await gateway.handle(player.token, { type: "submitCommand", command: { ...command, matchId: "another-match" } });
  await gateway.handle(player.token, { type: "submitCommand", command: { ...command, commandId: "stale", expectedVersion: -1 } });
  expect(engine.state.status).toBe("playing");
  const host = gateway.openSession("Host"), guest = gateway.openSession("Guest");
  const created = await gateway.handle(host.token, { type: "createLobby", displayName: "Host", race: "Human" });
  const lobby = created.direct.find(m => m.type === "lobby");
  if (lobby?.type !== "lobby") throw new Error("Missing lobby");
  await gateway.handle(guest.token, { type: "joinLobby", lobbyId: lobby.lobby.lobbyId, displayName: "Guest", race: "Narn" });
  const multiplayer = gateway.engineForSeat(host.token)!, before = multiplayer.snapshot();
  const rejected = await gateway.handle(host.token, { type: "submitCommand", command: { ...command, matchId: multiplayer.state.matchId, expectedVersion: multiplayer.state.version } });
  expect(rejected.direct).toContainEqual(expect.objectContaining({ type: "error", code: "match" }));
  expect(multiplayer.snapshot()).toEqual(before);
});
