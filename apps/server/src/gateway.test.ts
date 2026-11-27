import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { phase2DuelDeck, starterDeck } from "@b5/card-catalog";
import type { ServerMessage } from "@b5/protocol";
import { GameGateway } from "./gateway";
import { MemoryMatchStore } from "./store";
import { validClientMessage } from "./access-control";

function projection(messages: ServerMessage[], seatId: string) {
  return messages.find((message) => message.type === "projection" && message.observation.recipient === seatId);
}

describe("websocket authority", () => {
  it("rejects an occupied faction without taking the seat, allowing a different faction on retry", async () => {
    const store = new MemoryMatchStore(), gateway = new GameGateway(store);
    const host = gateway.openSession("Host"), guest = gateway.openSession("Guest");
    const created = await gateway.handle(host.token, { type: "createLobby", displayName: "Host", race: "Human" });
    const lobby = created.direct.find(message => message.type === "lobby");
    if (lobby?.type !== "lobby") throw new Error("no lobby");
    const rejected = await gateway.handle(guest.token, { type: "joinLobby", lobbyId: lobby.lobby.lobbyId, displayName: "Guest", race: "Human" });
    expect(rejected.direct).toContainEqual(expect.objectContaining({ type: "error", code: "lobby", message: expect.stringContaining("already taken") }));
    expect(rejected.projections).toEqual([]);
    expect(gateway.engineForSeat(host.token)).toBeNull();
    expect(gateway.engineForSeat(guest.token)).toBeNull();
    expect(store.matches.size).toBe(0);
    const joined = await gateway.handle(guest.token, { type: "joinLobby", lobbyId: lobby.lobby.lobbyId, displayName: "Guest", race: "Narn" });
    expect(joined.direct.some(message => message.type === "error")).toBe(false);
    expect(gateway.engineForSeat(guest.token)!.state.factions.map(faction => faction.race)).toEqual(["Human", "Narn"]);
  });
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

  it("practice lobby reaches a playing duel with board cards for the human seat", async () => {
    const published: import("./gateway").GatewayResult["projections"] = [];
    const gateway = new GameGateway(new MemoryMatchStore(), undefined, projections => published.push(...projections));
    const human = gateway.openSession("Sheridan");
    const created = await gateway.handle(human.token, { type: "createLobby", displayName: "Sheridan", race: "Human", practice: true });
    const lobby = created.direct.find((message) => message.type === "lobby");
    if (lobby?.type !== "lobby" || !lobby.lobby.matchId) throw new Error("no practice lobby");
    expect(lobby.lobby.seats).toHaveLength(2);
    expect(lobby.lobby.seats.filter((seat) => seat.controller === "computer")).toHaveLength(1);

    await gateway.handle(human.token, { type: "acknowledge", lobbyId: lobby.lobby.lobbyId });
    await gateway.handle(human.token, { type: "submitDeck", lobbyId: lobby.lobby.lobbyId, deck: starterDeck("Human") });
    const mid = await gateway.handle(human.token, { type: "requestSnapshot", matchId: lobby.lobby.matchId });
    const midProjection = mid.projections.find((entry) => entry.token === human.token)?.message;
    if (midProjection?.type !== "projection") throw new Error("no opening projection");
    expect(midProjection.observation.status).toBe("setup");
    expect(midProjection.observation.hand.length).toBeGreaterThan(0);

    const hand = midProjection.observation.hand;
    const ambassador = hand.find((card) => card.name?.toLowerCase().includes("ambassador"));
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
    if (live?.type !== "projection") throw new Error("no live projection");
    expect(live.observation.status).toBe("playing");
    expect(live.observation.factions).toHaveLength(2);
    const ownBoard = live.observation.cards.filter(
      (card) => card.controllerSeat === live.observation.recipient && (card.zone === "innerCircle" || card.zone === "support"),
    );
    expect(ownBoard.length).toBeGreaterThan(0);
    expect(live.observation.opponentHandCounts["seat-2"]).toBeGreaterThanOrEqual(0);
    const frames = published.filter(entry => entry.token === human.token && entry.message.type === "projection").map(entry => {
      if (entry.message.type !== "projection") throw new Error("not a projection");
      return entry.message.observation;
    });
    expect(frames.some(frame => frame.status === "playing")).toBe(true);
    expect(frames.every(frame => frame.recipient === "seat-1")).toBe(true);
    expect(frames.every(frame => frame.hand.every(card => card.controllerSeat === "seat-1"))).toBe(true);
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

async function openPrivateDuel(gateway: GameGateway) {
  const human = gateway.openSession("Host");
  const created = await gateway.handle(human.token, {
    type: "createLobby",
    displayName: "Host",
    race: "Human",
    privateRoom: true,
  });
  const lobbyMsg = created.direct.find((message) => message.type === "lobby");
  if (lobbyMsg?.type !== "lobby" || !lobbyMsg.lobby.privateCode) throw new Error("no private lobby");
  const guest = gateway.openSession("Guest");
  const joined = await gateway.handle(guest.token, {
    type: "joinLobby",
    privateCode: lobbyMsg.lobby.privateCode,
    displayName: "Guest",
    race: "Narn",
  });
  const seated = joined.direct.find((message) => message.type === "lobby");
  if (seated?.type !== "lobby" || !seated.lobby.matchId) throw new Error("guest could not join");
  return { human, guest, lobbyId: lobbyMsg.lobby.lobbyId, matchId: seated.lobby.matchId, privateCode: lobbyMsg.lobby.privateCode };
}

async function setupOpenings(gateway: GameGateway, humanToken: string, guestToken: string, lobbyId: string, matchId: string) {
  for (const [token, race] of [
    [humanToken, "Human"],
    [guestToken, "Narn"],
  ] as const) {
    await gateway.handle(token, { type: "acknowledge", lobbyId });
    await gateway.handle(token, { type: "submitDeck", lobbyId, deck: phase2DuelDeck(race) });
  }
  for (const token of [humanToken, guestToken]) {
    const snap = await gateway.handle(token, { type: "requestSnapshot", matchId });
    const projection = snap.projections.find((entry) => entry.token === token)?.message;
    if (projection?.type !== "projection") throw new Error("missing opening projection");
    const hand = projection.observation.hand;
    const ambassador = hand.find((card) => card.name?.toLowerCase().includes("ambassador"));
    const character = hand.find((card) => card.primaryType === "character" && card.viewRef !== ambassador?.viewRef);
    const fleet = hand.find((card) => card.primaryType === "fleet");
    const event = hand.find((card) => card.primaryType === "event");
    await gateway.handle(token, {
      type: "selectOpening",
      lobbyId,
      ambassadorId: ambassador!.viewRef,
      otherIds: [character!.viewRef, fleet!.viewRef, event!.viewRef],
    });
  }
}

describe("Phase-2 private rooms and finish", () => {
  it("lets a guest join a private table by code", async () => {
    const gateway = new GameGateway(new MemoryMatchStore());
    const { privateCode, matchId } = await openPrivateDuel(gateway);
    expect(privateCode).toMatch(/^[A-Z0-9]{6}$/);
    expect(matchId).toBeTruthy();
  });

  it("two humans finish a match through the authority with Phase-2 decks", async () => {
    const store = new MemoryMatchStore();
    const gateway = new GameGateway(store);
    const { human, guest, lobbyId, matchId } = await openPrivateDuel(gateway);
    await setupOpenings(gateway, human.token, guest.token, lobbyId, matchId);

    const engine = gateway.engineForSeat(human.token);
    if (!engine) throw new Error("no engine");
    // Accelerate prior builds (END01 path); remaining plays are legal commands only.
    const host = engine.state.factions.find((faction) => faction.seatId === "seat-1");
    const away = engine.state.factions.find((faction) => faction.seatId === "seat-2");
    if (!host || !away) throw new Error("missing factions");
    host.influenceRating = 20;
    away.influenceRating = 4;

    const live = await gateway.handle(human.token, { type: "requestSnapshot", matchId });
    const projection = live.projections.find((entry) => entry.token === human.token)?.message;
    if (projection?.type !== "projection" || !projection.observation.pending?.decision) {
      throw new Error("expected human decision");
    }
    const power = projection.observation.pending.decision.options.find((option) => option.label.toLowerCase().includes("surge") || option.id.startsWith("play:"));
    const playPower =
      projection.observation.pending.decision.options.find((option) => {
        const card = [...projection.observation.hand, ...projection.observation.cards].find((entry) => entry.viewRef === option.id.replace(/^play:/, ""));
        return card?.name?.toLowerCase().includes("surge") || card?.definitionId === "fixture.event.power";
      }) ?? power;
    if (!playPower) {
      // Pass until a surge appears is heavy; fall back to rating 21 + double pass (END06).
      host.influenceRating = 21;
    }
    const decision = projection.observation.pending.decision;
    const optionId = playPower?.id ?? "pass";
    await gateway.handle(human.token, {
      type: "submitCommand",
      command: {
        matchId,
        commandId: "finish-1",
        expectedVersion: projection.observation.version,
        kind: "submitChoice",
        args: { decisionId: decision.decisionId, optionIds: [optionId] },
      },
    });

    for (let guard = 0; guard < 40 && gateway.engineForSeat(human.token)?.state.status !== "finished"; guard += 1) {
      const engineNow = gateway.engineForSeat(human.token);
      if (!engineNow?.state.pending) break;
      const seat = engineNow.state.pending.chooserSeat;
      const token = seat === "seat-1" ? human.token : guest.token;
      const view = await gateway.handle(token, { type: "requestSnapshot", matchId });
      const msg = view.projections.find((entry) => entry.token === token)?.message;
      if (msg?.type !== "projection" || !msg.observation.pending?.decision) break;
      const pick =
        msg.observation.pending.decision.options.find((option) => ["pass", "decline", "none", "abstain"].includes(option.id)) ??
        msg.observation.pending.decision.options[0];
      await gateway.handle(token, {
        type: "submitCommand",
        command: {
          matchId,
          commandId: `finish-${guard + 2}`,
          expectedVersion: msg.observation.version,
          kind: "submitChoice",
          args: { decisionId: msg.observation.pending.decision.decisionId, optionIds: [pick.id] },
        },
      });
    }

    const end = gateway.engineForSeat(human.token);
    expect(end?.state.status).toBe("finished");
    expect(end?.state.winners.some((winner) => winner.seatId === "seat-1")).toBe(true);
    const persisted = await store.load(matchId);
    expect(persisted?.seats?.length).toBe(2);
    expect(persisted?.privateCode).toBeTruthy();
  });

  it("reconnects a seat after a cold gateway resume", async () => {
    const store = new MemoryMatchStore();
    const gateway = new GameGateway(store);
    const { human, guest, lobbyId, matchId } = await openPrivateDuel(gateway);
    await setupOpenings(gateway, human.token, guest.token, lobbyId, matchId);
    const before = await store.load(matchId);
    expect(before?.seats?.some((seat) => seat.token === human.token)).toBe(true);

    const cold = new GameGateway(store);
    const resumed = await cold.resume(matchId);
    expect(resumed).toBe(true);
    cold.openSession("Host", human.token);
    const snap = await cold.handle(human.token, { type: "authenticate", token: human.token });
    expect(snap.direct.some((message) => message.type === "session")).toBe(true);
    const view = await cold.handle(human.token, { type: "requestSnapshot", matchId });
    const projection = view.projections.find((entry) => entry.token === human.token)?.message;
    expect(projection?.type).toBe("projection");
    if (projection?.type === "projection") {
      expect(projection.observation.recipient).toBe("seat-1");
      expect(projection.observation.status).toBe("playing");
    }
  });
});

describe("in-match chat and voice signaling", () => {
  it("delivers All chat to both humans and keeps DMs private", async () => {
    const gateway = new GameGateway(new MemoryMatchStore());
    const { human, guest, lobbyId, matchId } = await openPrivateDuel(gateway);
    await setupOpenings(gateway, human.token, guest.token, lobbyId, matchId);

    const all = await gateway.handle(human.token, {
      type: "sendChat",
      matchId,
      channel: "all",
      text: "Hello table",
      clientMsgId: "c1",
    });
    expect(all.direct).toHaveLength(0);
    expect(all.projections).toHaveLength(2);
    expect(all.projections.every((entry) => entry.message.type === "chatMessage")).toBe(true);

    const dm = await gateway.handle(human.token, {
      type: "sendChat",
      matchId,
      channel: { dm: "seat-2" },
      text: "Private note",
      clientMsgId: "c2",
    });
    expect(dm.projections.map((entry) => entry.token).sort()).toEqual([guest.token, human.token].sort());
    expect(dm.projections.every((entry) => entry.message.type === "chatMessage")).toBe(true);

    // A third token must not receive DM fan-out (only seated humans).
    const outsider = gateway.openSession("Spy");
    const spyAttempt = await gateway.handle(outsider.token, {
      type: "sendChat",
      matchId,
      channel: "all",
      text: "intrude",
      clientMsgId: "c3",
    });
    expect(spyAttempt.direct.some((message) => message.type === "chatError")).toBe(true);
  });

  it("rejects practice-table chat and spoofed self-DM", async () => {
    const gateway = new GameGateway(new MemoryMatchStore());
    const human = gateway.openSession("Sheridan");
    const created = await gateway.handle(human.token, { type: "createLobby", displayName: "Sheridan", race: "Human", practice: true });
    const lobby = created.direct.find((message) => message.type === "lobby");
    if (lobby?.type !== "lobby" || !lobby.lobby.matchId) throw new Error("no practice");
    await gateway.handle(human.token, { type: "acknowledge", lobbyId: lobby.lobby.lobbyId });
    await gateway.handle(human.token, { type: "submitDeck", lobbyId: lobby.lobby.lobbyId, deck: starterDeck("Human") });
    const mid = await gateway.handle(human.token, { type: "requestSnapshot", matchId: lobby.lobby.matchId });
    const midProjection = mid.projections.find((entry) => entry.token === human.token)?.message;
    if (midProjection?.type !== "projection") throw new Error("no opening");
    const hand = midProjection.observation.hand;
    const ambassador = hand.find((card) => card.name?.toLowerCase().includes("ambassador"));
    const character = hand.find((card) => card.primaryType === "character" && card.viewRef !== ambassador?.viewRef);
    const fleet = hand.find((card) => card.primaryType === "fleet");
    const event = hand.find((card) => card.primaryType === "event");
    await gateway.handle(human.token, {
      type: "selectOpening",
      lobbyId: lobby.lobby.lobbyId,
      ambassadorId: ambassador!.viewRef,
      otherIds: [character!.viewRef, fleet!.viewRef, event!.viewRef],
    });

    const practiceChat = await gateway.handle(human.token, {
      type: "sendChat",
      matchId: lobby.lobby.matchId,
      channel: "all",
      text: "alone",
      clientMsgId: "p1",
    });
    expect(practiceChat.direct.some((message) => message.type === "chatError")).toBe(true);

    const { human: host, guest, lobbyId, matchId } = await openPrivateDuel(gateway);
    await setupOpenings(gateway, host.token, guest.token, lobbyId, matchId);
    const selfDm = await gateway.handle(host.token, {
      type: "sendChat",
      matchId,
      channel: { dm: "seat-1" },
      text: "to myself",
      clientMsgId: "s1",
    });
    expect(selfDm.direct.some((message) => message.type === "chatError")).toBe(true);
  });

  it("forwards voice signaling and speaking between human seats", async () => {
    const gateway = new GameGateway(new MemoryMatchStore());
    const { human, guest, lobbyId, matchId } = await openPrivateDuel(gateway);
    await setupOpenings(gateway, human.token, guest.token, lobbyId, matchId);

    const ready = await gateway.handle(human.token, { type: "voiceReady", matchId });
    expect(ready.direct.some((message) => message.type === "voicePeer")).toBe(true);
    expect(ready.projections.some((entry) => entry.token === guest.token && entry.message.type === "voicePeer")).toBe(true);

    const signal = await gateway.handle(human.token, {
      type: "voiceSignal",
      matchId,
      toSeatId: "seat-2",
      signal: { kind: "offer", sdp: "v=0" },
    });
    expect(signal.projections).toHaveLength(1);
    expect(signal.projections[0]?.token).toBe(guest.token);
    expect(signal.projections[0]?.message).toMatchObject({ type: "voiceSignal", fromSeatId: "seat-1" });

    const speaking = await gateway.handle(human.token, { type: "voiceSpeaking", matchId, speaking: true });
    expect(speaking.projections).toHaveLength(2);
    expect(speaking.projections.every((entry) => entry.message.type === "voiceSpeaking")).toBe(true);
  });

  it("puts only joined seats in the table call and shows its roster to the whole table", async () => {
    const gateway = new GameGateway(new MemoryMatchStore());
    const { human, guest, lobbyId, matchId } = await openPrivateDuel(gateway);
    await setupOpenings(gateway, human.token, guest.token, lobbyId, matchId);
    type Result = Awaited<ReturnType<GameGateway["handle"]>>;
    /** The table-call roster one seat received, or undefined when it received none. */
    const roster = (result: Result, token: string, sender?: string) => {
      const received = [...(token === sender ? result.direct : []), ...result.projections.filter((entry) => entry.token === token).map((entry) => entry.message)];
      const peer = received.find((message) => message.type === "voicePeer");
      return peer?.type === "voicePeer" ? peer.peers.map((entry) => entry.seatId) : undefined;
    };

    // Nobody is in the call until someone joins.
    const before = await gateway.handle(guest.token, { type: "requestSnapshot", matchId });
    expect(roster(before, guest.token, guest.token)).toEqual([]);

    const first = await gateway.handle(human.token, { type: "voiceReady", matchId });
    expect(roster(first, human.token, human.token)).toEqual(["seat-1"]);
    expect(roster(first, guest.token, human.token)).toEqual(["seat-1"]);

    // A seat that has not joined still learns who is in the call when it resyncs.
    const resync = await gateway.handle(guest.token, { type: "requestSnapshot", matchId });
    expect(roster(resync, guest.token, guest.token)).toEqual(["seat-1"]);

    const second = await gateway.handle(guest.token, { type: "voiceReady", matchId });
    expect(roster(second, human.token, guest.token)).toEqual(["seat-1", "seat-2"]);
    expect(roster(second, guest.token, guest.token)).toEqual(["seat-1", "seat-2"]);

    const left = await gateway.handle(human.token, { type: "voiceLeave", matchId });
    expect(roster(left, human.token, human.token)).toEqual(["seat-2"]);
    expect(roster(left, guest.token, human.token)).toEqual(["seat-2"]);
    expect(await gateway.handle(human.token, { type: "voiceLeave", matchId })).toEqual({ direct: [], projections: [] });

    // Losing the last socket leaves the call.
    const dropped = gateway.disconnectSocial(guest.token);
    expect(roster(dropped, human.token)).toEqual([]);
    expect(gateway.disconnectSocial(guest.token)).toEqual({ direct: [], projections: [] });

    expect(validClientMessage({ type: "voiceLeave", matchId })).toBe(true);
    expect(validClientMessage({ type: "voiceLeave" })).toBe(false);
  });
});

describe("Phase 3 race and designation gates", () => {
  it("accepts ordinary races with politics designations and freezes Phase-3 modules", async () => {
    const gateway = new GameGateway(new MemoryMatchStore());
    const host = gateway.openSession("Delenn");
    const created = await gateway.handle(host.token, {
      type: "createLobby",
      displayName: "Delenn",
      race: "Minbari",
      designations: ["home-faction"],
      practice: true,
    });
    const lobby = created.direct.find((message) => message.type === "lobby");
    if (lobby?.type !== "lobby") throw new Error("no lobby");
    expect(lobby.lobby.rulesTitle).toMatch(/Phase 3/);
    expect(lobby.lobby.seats[0]?.race).toBe("Minbari");
    expect(lobby.lobby.seats[0]?.designations).toEqual(["home-faction"]);
    const engine = gateway.engineForSeat(host.token);
    expect(engine?.state.manifest.packages.some((pkg) => pkg.id === "module-home-factions")).toBe(true);
    expect(engine?.state.factions.find((faction) => faction.seatId === "seat-1")?.homeFaction).toBe(true);
  });

  it("rejects non-ordinary races at lobby create", async () => {
    const gateway = new GameGateway(new MemoryMatchStore());
    const host = gateway.openSession("Shadow");
    const created = await gateway.handle(host.token, {
      type: "createLobby",
      displayName: "Shadow",
      race: "Shadow",
      practice: true,
    });
    expect(created.direct.some((message) => message.type === "error")).toBe(true);
  });

  it("projects either lab seat from one token and refuses lab install on practice", async () => {
    const gateway = new GameGateway(new MemoryMatchStore());
    const player = gateway.openSession("Sheridan");
    const practice = await gateway.handle(player.token, {
      type: "createLobby",
      displayName: "Sheridan",
      race: "Human",
      practice: true,
    });
    expect(practice.direct.some((message) => message.type === "error")).toBe(false);
    const practiceEngine = gateway.engineForSeat(player.token);
    expect(() => practiceEngine?.installLab({ extraInfluence: 0, note: "", placements: [] })).toThrow(/mechanic lab/i);
    const switched = await gateway.handle(player.token, { type: "setLabSeat", seatId: "seat-2" });
    expect(switched.direct.some((message) => message.type === "error" && message.message.match(/lab/i))).toBe(true);

    const labPlayer = gateway.openSession("Lab");
    const opened = await gateway.handle(labPlayer.token, {
      type: "createLab",
      displayName: "Lab",
      races: ["Human", "Narn"],
      extraInfluence: 30,
      subjectId: "owner:422",
      placements: [
        { key: "dust", definitionId: "owner:422", seatId: "seat-1", zone: "hand" },
        { key: "hidden", definitionId: "published.dust", seatId: "seat-2", zone: "hand" },
      ],
    });
    const lobby = opened.direct.find((message) => message.type === "lobby");
    if (lobby?.type !== "lobby") throw new Error(opened.direct.map((entry) => JSON.stringify(entry)).join(" "));
    expect(lobby.lobby.lab).toBe(true);
    expect(gateway.standardAccountCanAccess(labPlayer.token)).toBe(false);
    expect(lobby.lobby.practice).toBeFalsy();
    expect(lobby.lobby.you).toBe("seat-1");
    expect(lobby.lobby.labNote).toMatch(/event\.dust/);
    const first = opened.projections.find((entry) => entry.token === labPlayer.token)?.message;
    if (first?.type !== "projection") throw new Error("missing lab projection");
    expect(first.observation.recipient).toBe("seat-1");
    expect(first.observation.hand.some((card) => card.name === "Dust")).toBe(true);
    expect(first.observation.factions.find((seat) => seat.seatId === "seat-1")?.temporaryInfluence).toBe(30);
    expect(first.observation.phase).toBe("action");

    const viewed = await gateway.handle(labPlayer.token, { type: "setLabSeat", seatId: "seat-2" });
    const second = viewed.projections.find((entry) => entry.token === labPlayer.token)?.message;
    if (second?.type !== "projection") throw new Error("missing switched projection");
    expect(second.observation.recipient).toBe("seat-2");
    expect(second.observation.hand).toHaveLength(1);
    expect(second.observation.hand[0]?.name).toBe("Dust");
    const back = await gateway.handle(labPlayer.token, { type: "setLabSeat", seatId: "seat-1" });
    const third = back.projections.find((entry) => entry.token === labPlayer.token)?.message;
    if (third?.type !== "projection") throw new Error("missing return projection");
    expect(third.observation.recipient).toBe("seat-1");
    expect(third.observation.hand).toHaveLength(1);

    const unreviewedId = "fixture.unreviewed-lab-card";
    const denied = await gateway.handle(gateway.openSession("Blocked").token, {
      type: "createLab",
      displayName: "Blocked",
      races: ["Human", "Narn"],
      extraInfluence: 0,
      subjectId: unreviewedId,
      placements: [{ key: "nope", definitionId: unreviewedId, seatId: "seat-1", zone: "hand" }],
    });
    expect(denied.direct.some((message) => message.type === "error")).toBe(true);
    expect(denied.projections).toHaveLength(0);
  });
});

it("allows new sessions and private human tables for standard accounts", async () => {
  const gateway = new GameGateway(new MemoryMatchStore()), player = gateway.openSession("Player");
  expect(gateway.standardAccountCanAccess(player.token)).toBe(true);
  await gateway.handle(player.token, { type: "createLobby", displayName: "Player", race: "Human", privateRoom: true });
  expect(gateway.standardAccountCanAccess(player.token)).toBe(true);
});

it("rejects outsiders before exposing private lobby codes or changing their current table", async () => {
  const store = new MemoryMatchStore(), gateway = new GameGateway(store);
  const owner = gateway.openSession("Owner"), opponent = gateway.openSession("Opponent"), outsider = gateway.openSession("Outsider");
  const created = await gateway.handle(owner.token, { type: "createLobby", displayName: "Owner", race: "Human", privateRoom: true });
  const room = created.direct.find(message => message.type === "lobby")!;
  if (room.type !== "lobby") throw new Error("Missing lobby");
  await gateway.handle(opponent.token, { type: "joinLobby", displayName: "Opponent", race: "Narn", privateCode: room.lobby.privateCode! });
  const matchId = gateway.engineForSeat(owner.token)!.state.matchId;
  for (const target of [gateway, new GameGateway(store)]) {
    target.ensureSession(outsider.token, "Outsider");
    const rejected = await target.handle(outsider.token, { type: "requestSnapshot", matchId }, "user");
    expect(rejected.direct).toEqual([{ type: "error", code: "auth", message: "You are not seated at this match." }]);
    expect(rejected.projections).toEqual([]); expect(target.engineForSeat(outsider.token)).toBeNull();
    await expect(target.handle(outsider.token, { type: "acknowledge", lobbyId: room.lobby.lobbyId })).rejects.toThrow("not seated");
  }
});
it("rejects lab recovery after an account loses admin permission", async () => {
  const store = new MemoryMatchStore(), gateway = new GameGateway(store), owner = gateway.openSession("Owner");
  await gateway.handle(owner.token, { type: "createLab", displayName: "Lab", races: ["Human", "Narn"], extraInfluence: 30, subjectId: "owner:422", placements: [] });
  const matchId = gateway.engineForSeat(owner.token)!.state.matchId;
  const cold = new GameGateway(store); cold.ensureSession(owner.token, "Owner");
  const result = await cold.handle(owner.token, { type: "requestSnapshot", matchId }, "user");
  expect(result.direct).toEqual([{ type: "error", code: "forbidden", message: "Admin access required." }]);
  expect(result.projections).toEqual([]);
});

it("rejects preference requests naming another match without mutating the seated game", async () => {
  const gateway = new GameGateway(new MemoryMatchStore()), player = gateway.openSession("Player");
  await gateway.handle(player.token, { type: "createTutorial", displayName: "Player" });
  const before = gateway.engineForSeat(player.token)!.state.version;
  const result = await gateway.handle(player.token, { type: "setPreference", matchId: "another-match", autoDeclineOptional: true });
  expect(result.direct).toEqual([{ type: "error", code: "match", message: "Match mismatch." }]);
  expect(gateway.engineForSeat(player.token)!.state.version).toBe(before);
});
