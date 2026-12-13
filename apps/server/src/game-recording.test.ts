import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Engine } from "@b5/engine-kernel";
import { catalogMap, starterDeck } from "@b5/card-catalog";
import { PHASE3_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";
import { ReplayStore, recordGame, replayCardDetails } from "../../../tools/import/src/game-recording";
import { decodeReplayFrames } from "@b5/protocol";
import { replayResponse, serveReplay } from "./replay-api";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { GameGateway } from "./gateway";
import { MemoryMatchStore } from "./store";
import type { ReplayExport } from "@b5/protocol";
import { createTutorialEngine } from "./tutorial";

describe("game archive", () => {
  it("downloads JSON over HTTP and refuses unfinished human exports", async () => {
    const store = new ReplayStore(":memory:");
    const server = createServer((request, response) => serveReplay(store, new URL(request.url!, "http://local"), response));
    try {
      const { engine } = createTutorialEngine();
      const id = recordGame(engine, { source: "evaluation", store });
      await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/replays/${id}/export`;
      const response = await fetch(url);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-disposition")).toBe(`attachment; filename="b5-game-${id}.json"`);
      expect(response.headers.get("content-type")).toContain("application/json");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toMatchObject({ format: "b5-game-recording", frameCount: 1, frames: [{ sequence: 0 }] });
      const summary = store.summary(id)!;
      vi.spyOn(store, "summary").mockReturnValue({ ...summary, source: "match", hasHuman: true });
      const blocked = await fetch(url);
      expect(blocked.status).toBe(409);
      expect(blocked.headers.get("content-disposition")).toBeNull();
      expect(await blocked.json()).toEqual({ error: "This human match is still in progress." });
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
      store.close();
    }
  });
  it("streams a complete fixed-boundary partial archive in bounded batches", () => {
    const store = new ReplayStore(":memory:");
    try {
      const { engine } = createTutorialEngine();
      const id = recordGame(engine, { source: "evaluation", store });
      const first = store.frames(id)[0], initial = store.summary(id)!;
      for (let sequence = 1; sequence <= 36; sequence++) {
        store.write({ ...initial, lastSequence: sequence }, { ...first, sequence });
      }
      const result = replayResponse(store, new URL(`http://local/replays/${id}/export`));
      expect(result.status).toBe(200);
      expect(result.filename).toBe(`b5-game-${id}.json`);
      // A worker may keep recording while the download is in progress.
      store.write({ ...initial, lastSequence: 37 }, { ...first, sequence: 37 });
      const read = vi.spyOn(store, "frames");
      const exported = JSON.parse([...result.download!].join("")) as ReplayExport;
      expect(exported).toMatchObject({ format: "b5-game-recording", version: 2, partial: true,
        frameCount: 37, summary: { id, lastSequence: 36, manifest: initial.manifest } });
      expect(Number.isNaN(Date.parse(exported.exportedAt))).toBe(false);
      expect(exported.frames.map(frame => frame.sequence)).toEqual(Array.from({ length: 37 }, (_, i) => i));
      expect(decodeReplayFrames(exported.frames, exported.summary, replayCardDetails)[0]).toEqual(first);
      expect(read.mock.calls.map(call => call[2])).toEqual([16, 16, 5]);
      read.mockRestore();
      expect(replayResponse(store, new URL("http://local/replays/missing/export"))).toMatchObject({ status: 404 });
    } finally { store.close(); }
  });
  it("recovers an archived action across the gateway's two-store crash window", async () => {
    const dir = mkdtempSync(join(tmpdir(), "b5-replay-gateway-"));
    const archive = new ReplayStore(join(dir, "replays.sqlite"));
    try {
      const recovery = new MemoryMatchStore();
      const make = () => new GameGateway(recovery, (engine, seats) => recordGame(engine, {
        id: engine.state.matchId, source: "match", store: archive, seats,
      }));
      const gateway = make(), first = gateway.openSession("First"), second = gateway.openSession("Second");
      const created = await gateway.handle(first.token, { type: "createLobby", displayName: "First", race: "Human" });
      const lobby = created.direct.find(message => message.type === "lobby");
      if (lobby?.type !== "lobby") throw new Error("No lobby");
      await gateway.handle(second.token, { type: "joinLobby", lobbyId: lobby.lobby.lobbyId, displayName: "Second", race: "Narn" });
      const engine = gateway.engineForSeat(first.token)!;
      const oldVersion = engine.state.version;
      expect(engine.apply("seat-1", { matchId: engine.state.matchId, expectedVersion: oldVersion,
        commandId: "crash-window", kind: "setPreference", args: { autoDeclineOptional: true } }).ok).toBe(true);
      expect((await recovery.load(engine.state.matchId))?.version).toBe(oldVersion);
      const restarted = make();
      expect(await restarted.resume(engine.state.matchId)).toBe(true);
      expect(restarted.engineForSeat(first.token)?.state.version).toBe(oldVersion + 1);
      expect((await recovery.load(engine.state.matchId))?.version).toBe(oldVersion + 1);
      expect(archive.summary(engine.state.matchId)?.lastSequence).toBe(1);
    } finally { archive.close(); rmSync(dir, { recursive: true, force: true }); }
  });
  it("records a practice game with its private key and resumes it after a restart on the same random sequence", async () => {
    const dir = mkdtempSync(join(tmpdir(), "b5-replay-practice-"));
    const archive = new ReplayStore(join(dir, "replays.sqlite"));
    try {
      const recovery = new MemoryMatchStore();
      const make = () => new GameGateway(recovery, (engine, seats) => recordGame(engine, {
        id: engine.state.matchId, source: "match", store: archive, seats,
      }));
      const gateway = make(), player = gateway.openSession("Player");
      await gateway.handle(player.token, { type: "createPractice", displayName: "Player", playerDeckId: "human-diplomacy", computerDeckId: "narn-war" });
      const engine = gateway.engineForSeat(player.token)!, id = engine.state.matchId;
      expect(engine.state.privateRandom?.key).toMatch(/^[0-9a-f]{64}$/);
      // The archive shows every card face up by its real id, never an opaque reference.
      const frames = archive.frames(id, 0);
      expect(frames.length).toBeGreaterThan(0);
      expect(JSON.stringify(frames)).not.toContain("hid-");
      const version = engine.state.version;
      expect(engine.apply("seat-1", { matchId: id, expectedVersion: version,
        commandId: "practice-crash-window", kind: "setPreference", args: { autoDeclineOptional: true } }).ok).toBe(true);
      const restarted = make();
      expect(await restarted.resume(id)).toBe(true);
      const resumed = restarted.engineForSeat(player.token)!;
      expect(resumed.state.version).toBe(version + 1);
      // Same key and position in the sequence, so the next shuffle is the one the first server would have made.
      expect(resumed.state.privateRandom).toEqual(engine.state.privateRandom);
      expect(resumed.state.instances).toEqual(engine.state.instances);
      expect(resumed.project("seat-1")).toEqual(engine.project("seat-1"));
    } finally { archive.close(); rmSync(dir, { recursive: true, force: true }); }
  });
  it("persists every accepted action and full cards without altering live projections, then resumes recording after restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "b5-replays-")), path = join(dir, "archive.sqlite");
    let store = new ReplayStore(path);
    try {
      const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY, { cardSemanticsHash: "archive-test" });
      const engine = new Engine("recording-test", manifest, [
        { seatId: "first", race: "Human", factionId: "one", displayName: "Player one", designations: [] },
        { seatId: "second", race: "Narn", factionId: "two", displayName: "Bot", designations: [] },
      ], 71, { catalog: catalogMap() });
      const seats = [{ seatId: "first", controller: "human" as const, deckName: "Human starter" }, { seatId: "second", controller: "computer" as const, deckName: "Narn starter" }];
      expect(() => recordGame(engine, { source: "match", store, seats, id: "not-a-uuid" })).toThrow("must be a UUID");
      expect(store.list()).toEqual([]);
      const id = recordGame(engine, { source: "match", seed: 71, store, seats });
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(store.summary(id)?.id).toBe(id);
      let serial = 0;
      const apply = (seat: string, kind: string, args = {}) => engine.apply(seat, { matchId: engine.state.matchId,
        commandId: `cmd-${++serial}`, expectedVersion: engine.state.version, kind, args });
      for (const [seat, race] of [["first", "Human"], ["second", "Narn"]]) {
        expect(apply(seat, "acknowledge").ok).toBe(true);
        expect(apply(seat, "submitDeck", { deck: starterDeck(race) }).ok).toBe(true);
      }
      expect(store.summary(id)?.lastSequence).toBe(4);
      engine.apply("first", { matchId: engine.state.matchId, commandId: "cmd-1", expectedVersion: 0, kind: "acknowledge", args: {} });
      expect(store.summary(id)?.lastSequence).toBe(4);
      expect(apply("first", "not-a-command").ok).toBe(false);
      expect(store.summary(id)?.lastSequence).toBe(4);
      for (const seat of ["first", "second"]) {
        const hand = engine.project(seat).hand;
        const ambassador = hand.find(card => card.name?.includes("Ambassador"))!;
        const others = [hand.find(card => card.primaryType === "character" && card.viewRef !== ambassador.viewRef)!,
          hand.find(card => card.primaryType === "fleet")!, hand.find(card => card.primaryType === "event")!];
        expect(apply(seat, "selectOpening", { ambassadorId: ambassador.viewRef, otherIds: others.map(card => card.viewRef) }).ok).toBe(true);
      }
      const live = engine.project("first");
      expect(live.hand.length).toBeGreaterThan(0);
      expect(live.cards.filter(card => card.ownerSeat === "second" && card.zone === "hand")).toHaveLength(0);
      const frame = store.frames(id, 5)[0];
      expect(frame.observation.recipient).toBe("first");
      expect(frame.observation.cards.some(card => card.ownerSeat === "second" && card.zone === "hand" && !card.hidden)).toBe(true);
      expect(frame.observation.cards.some(card => card.zone === "deck" && !card.hidden)).toBe(true);
      expect(frame.observation.legalActions).toEqual([]); expect(frame.observation.pending).toBeNull();
      expect(engine.project("first")).toEqual(live);
      expect(store.summary(id)?.players[1].deck?.cards.length).toBeGreaterThan(0);
      expect(replayResponse(store, new URL(`http://local/replays/${id}/frames`)).status).toBe(409);
      const blockedExport = replayResponse(store, new URL(`http://local/replays/${id}/export`));
      expect(blockedExport).toMatchObject({ status: 409 });
      expect(blockedExport.download).toBeUndefined();
      expect(JSON.stringify(blockedExport)).not.toContain("definitionId");
      const listed = JSON.stringify(replayResponse(store, new URL("http://local/replays")).body);
      expect(listed).not.toContain("definitionId"); expect(listed).not.toContain('"seed"');
      const checkpoint = engine.snapshot(); store.close(); store = new ReplayStore(path);
      const restored = new Engine("recording-test", manifest, [], 71, { catalog: catalogMap() }, checkpoint);
      recordGame(restored, { id, source: "match", store, seats });
      expect(store.summary(id)?.id).toBe(id);
      expect(store.summary(id)?.lastSequence).toBe(6);
      restored.apply("first", { matchId: restored.state.matchId, commandId: "preference", expectedVersion: restored.state.version,
        kind: "setPreference", args: { autoDeclineOptional: true } });
      expect(store.summary(id)?.lastSequence).toBe(7);
      expect(store.summary(id)?.players[0].deckName).toBe("Human starter");
      const behind = new Engine("recording-test", manifest, [], 71, { catalog: catalogMap() }, checkpoint);
      recordGame(behind, { id, source: "match", store, seats });
      expect(behind.state.version).toBe(restored.state.version);
      expect(behind.project("first")).toEqual(restored.project("first"));
      expect(store.summary(id)?.lastSequence).toBe(7);
      restored.state.status = "finished";
      restored.apply("first", { matchId: restored.state.matchId, commandId: "after-finish", expectedVersion: restored.state.version,
        kind: "setPreference", args: { autoDeclineOptional: false } });
      expect(replayResponse(store, new URL(`http://local/replays/${id}/frames`)).status).toBe(200);
      expect(store.frames(id, -1, 100).map(frame => frame.sequence)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
      expect(replayResponse(store, new URL(`http://local/replays/${id}/frames`)).body).toHaveLength(1);
      expect(replayResponse(store, new URL(`http://local/replays/${id}/frames?limit=3`)).body).toHaveLength(3);
      expect(replayResponse(store, new URL(`http://local/replays/${id}/frames?limit=100`)).body).toHaveLength(9);
      const download = replayResponse(store, new URL(`http://local/replays/${id}/export`));
      const exported = JSON.parse([...download.download!].join("")) as ReplayExport;
      expect(exported.partial).toBe(false);
      expect(exported.frameCount).toBe(9);
      expect(exported.summary).toEqual(store.summary(id));
      expect(decodeReplayFrames(exported.frames, exported.summary, replayCardDetails)).toEqual(store.frames(id, -1, 100));
      const write = vi.spyOn(store, "write").mockImplementationOnce(() => { throw new Error("disk unavailable"); });
      const preference = { matchId: restored.state.matchId, expectedVersion: restored.state.version,
        commandId: "recording-failure", kind: "setPreference", args: { autoDeclineOptional: true } };
      expect(() => restored.apply("first", preference)).toThrow("disk unavailable");
      expect(() => restored.apply("first", { ...preference, commandId: "must-not-continue", expectedVersion: restored.state.version })).toThrow("Recording failed");
      expect(store.summary(id)?.lastSequence).toBe(8);
      write.mockRestore();
    } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
  });
});
