import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { starterDeck } from "@b5/card-catalog";
import type { ServerMessage } from "@b5/protocol";
import { GameGateway } from "./gateway";
import { MemoryMatchStore } from "./store";

function projection(messages: ServerMessage[], seatId: string) {
  return messages.find((message) => message.type === "projection" && message.observation.recipient === seatId);
}

describe("websocket authority", () => {
  it("keeps opponent hands out of the other seat projection", async () => {
    const gateway = new GameGateway(new MemoryMatchStore());
    const human = gateway.openSession("Londo");
    const created = await gateway.handle(human.token, { type: "createLobby", displayName: "Londo", race: "Human" });
    const lobby = created.direct.find((message) => message.type === "lobby");
    if (lobby?.type !== "lobby") throw new Error("no lobby");
    const narn = gateway.openSession("G'Kar");
    const joined = await gateway.handle(narn.token, { type: "joinLobby", lobbyId: lobby.lobby.lobbyId, displayName: "G'Kar", race: "Narn" });
    const seated = joined.direct.find((message) => message.type === "lobby");
    if (seated?.type !== "lobby" || !seated.lobby.matchId) throw new Error("match did not open");
    const matchId = seated.lobby.matchId;
    for (const session of [human, narn]) {
      const ack = await gateway.handle(session.token, { type: "acknowledge", lobbyId: lobby.lobby.lobbyId });
      const submitted = await gateway.handle(session.token, { type: "submitDeck", lobbyId: lobby.lobby.lobbyId, deck: starterDeck(session === human ? "Human" : "Narn") });
      const failure = submitted.direct.find((message) => message.type === "commandResult" && !message.ok);
      if (failure && failure.type === "commandResult") throw new Error(failure.error ?? "deck failed");
      if (ack.direct.some((message) => message.type === "error")) throw new Error("ack failed");
    }
    const humanView = await gateway.handle(human.token, { type: "requestSnapshot", matchId });
    const humanProjection = humanView.projections.find((entry) => entry.token === human.token)?.message;
    if (humanProjection?.type !== "projection") throw new Error("missing projection");
    const opening = humanProjection.observation.hand;
    const ambassador = opening.find((card) => card.name?.includes("Ambassador"));
    const character = opening.find((card) => card.primaryType === "character" && card.viewRef !== ambassador?.viewRef);
    const fleet = opening.find((card) => card.primaryType === "fleet");
    const event = opening.find((card) => card.primaryType === "event");
    await gateway.handle(human.token, {
      type: "selectOpening",
      lobbyId: lobby.lobby.lobbyId,
      ambassadorId: ambassador!.viewRef,
      otherIds: [character!.viewRef, fleet!.viewRef, event!.viewRef],
    });
    const narnView = await gateway.handle(narn.token, { type: "requestSnapshot", matchId });
    const narnProjection = narnView.projections.find((entry) => entry.token === narn.token)?.message;
    if (narnProjection?.type !== "projection") throw new Error("missing narn");
    const narnOpening = narnProjection.observation.hand;
    const narnAmbassador = narnOpening.find((card) => card.name?.includes("Ambassador"));
    if (!narnAmbassador) throw new Error(`narn hand: ${JSON.stringify(narnOpening.map((card) => [card.name, card.zone]))}`);
    const narnCharacter = narnOpening.find((card) => card.primaryType === "character" && card.viewRef !== narnAmbassador?.viewRef);
    const narnFleet = narnOpening.find((card) => card.primaryType === "fleet");
    const narnEvent = narnOpening.find((card) => card.primaryType === "event");
    const started = await gateway.handle(narn.token, {
      type: "selectOpening",
      lobbyId: lobby.lobby.lobbyId,
      ambassadorId: narnAmbassador!.viewRef,
      otherIds: [narnCharacter!.viewRef, narnFleet!.viewRef, narnEvent!.viewRef],
    });
    const hidden = started.projections.find((entry) => entry.token === narn.token)?.message;
    if (hidden?.type !== "projection") throw new Error("no hidden view");
    expect(JSON.stringify(hidden.observation.hand)).not.toContain("Fixture Diplomat");
    expect(hidden.observation.opponentHandCounts["seat-1"]).toBeGreaterThan(0);
    const spectate = await gateway.handle(human.token, { type: "spectate", matchId });
    expect(JSON.stringify(spectate.direct)).not.toContain("Fixture Diplomat");
  });

  it("treats a repeated command id as a retry and rejects a stale version", async () => {
    const gateway = new GameGateway(new MemoryMatchStore());
    const human = gateway.openSession("Sheridan");
    const created = await gateway.handle(human.token, { type: "createLobby", displayName: "Sheridan", race: "Human", practice: true });
    const lobby = created.direct.find((message) => message.type === "lobby");
    if (lobby?.type !== "lobby") throw new Error("no lobby");
    await gateway.handle(human.token, { type: "acknowledge", lobbyId: lobby.lobby.lobbyId });
    await gateway.handle(human.token, { type: "setPreference", matchId: lobby.lobby.matchId!, autoDeclineOptional: true });
    await gateway.handle(human.token, { type: "submitDeck", lobbyId: lobby.lobby.lobbyId, deck: starterDeck("Human") });
    const view = await gateway.handle(human.token, { type: "requestSnapshot", matchId: lobby.lobby.matchId! });
    const projectionMessage = view.projections.find((entry) => entry.token === human.token)?.message;
    if (projectionMessage?.type !== "projection") throw new Error("no projection");
    const hand = projectionMessage.observation.hand;
    const ambassador = hand.find((card) => card.name?.includes("Ambassador"));
    const character = hand.find((card) => card.primaryType === "character" && card.viewRef !== ambassador?.viewRef);
    const fleet = hand.find((card) => card.primaryType === "fleet");
    const event = hand.find((card) => card.primaryType === "event");
    const started = await gateway.handle(human.token, {
      type: "selectOpening",
      lobbyId: lobby.lobby.lobbyId,
      ambassadorId: ambassador!.viewRef,
      otherIds: [character!.viewRef, fleet!.viewRef, event!.viewRef],
    });
    const live = started.projections.find((entry) => entry.token === human.token)?.message;
    if (live?.type !== "projection" || !live.observation.pending?.decision) throw new Error("expected a decision");
    const command = {
      matchId: live.observation.manifest.manifestHash,
      commandId: "same-command",
      expectedVersion: live.observation.version,
      kind: "submitChoice",
      args: { decisionId: live.observation.pending.decision.decisionId, optionIds: [live.observation.pending.decision.options[0].id], actorId: "seat-2" },
    };
    const first = await gateway.handle(human.token, { type: "submitCommand", command });
    const second = await gateway.handle(human.token, { type: "submitCommand", command });
    const firstResult = first.direct.find((message) => message.type === "commandResult");
    const secondResult = second.direct.find((message) => message.type === "commandResult");
    expect(firstResult).toMatchObject({ ok: true });
    expect(secondResult).toMatchObject({ ok: true, version: firstResult && "version" in firstResult ? firstResult.version : 0 });
    const stale = await gateway.handle(human.token, {
      type: "submitCommand",
      command: { ...command, commandId: "other-command", expectedVersion: 0 },
    });
    expect(stale.direct.find((message) => message.type === "commandResult")).toMatchObject({ ok: false });
  });
});

describe("sqlite match store", () => {
  it("persists and reloads a snapshot via node:sqlite (outside Vite)", () => {
    const dir = mkdtempSync(join(tmpdir(), "b5-match-"));
    const dbPath = join(dir, "matches.sqlite");
    const smoke = join(process.cwd(), "apps/server/src/sqlite-match-store.smoke.ts");
    const result = spawnSync(process.execPath, ["--import", "tsx", smoke, dbPath], {
      cwd: process.cwd(),
      encoding: "utf8",
    });
    rmSync(dir, { recursive: true, force: true });
    expect(result.status, result.stderr || result.stdout).toBe(0);
  });

  it("reloads a committed match through the gateway store API", async () => {
    const store = new MemoryMatchStore();
    const gateway = new GameGateway(store);
    const human = gateway.openSession("Ivanova");
    const created = await gateway.handle(human.token, { type: "createLobby", displayName: "Ivanova", race: "Human", practice: true });
    const lobby = created.direct.find((message) => message.type === "lobby");
    if (lobby?.type !== "lobby" || !lobby.lobby.matchId) throw new Error("no match");
    await gateway.handle(human.token, { type: "acknowledge", lobbyId: lobby.lobby.lobbyId });
    const restored = await gateway.resume(lobby.lobby.matchId);
    expect(restored).toBe(true);
    const loaded = await store.load(lobby.lobby.matchId);
    expect(loaded?.version).toBeGreaterThan(0);
  });
});
