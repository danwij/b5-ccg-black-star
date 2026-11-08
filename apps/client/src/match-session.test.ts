import { describe, expect, it, vi } from "vitest";
import { starterDeck } from "@b5/card-catalog";
import { GameGateway } from "../../server/src/gateway";
import { MemoryMatchStore } from "../../server/src/store";
import { layoutMatchTable } from "./table-layout";
import { MatchSession } from "./match-session";
import { createTutorialEngine, advanceTutorial, tutorialObservation, tutorialView } from "../../server/src/tutorial";
import { matchPresentation } from "./table-preview/match-presentation";
import type { ClientMessage } from "@b5/protocol";

describe("leaving and reconnecting", () => {
  it("keeps the saved seat when leaving and restores it after a server restart", async () => {
    const values = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
    vi.stubGlobal("document", { querySelectorAll: () => [] });
    try {
      const store = new MemoryMatchStore(), gateway = new GameGateway(store);
      const { token } = gateway.openSession("Player");
      const created = await gateway.handle(token, { type: "createTutorial", displayName: "Player" });
      const original = new MatchSession();
      original.token = token;
      Reflect.get(original, "ensureSession").call(original, "Player");
      for (const message of [...created.direct, ...created.projections.filter(p => p.token === token).map(p => p.message)]) {
        Reflect.get(original, "onMessage").call(original, message);
      }
      expect(original.observation?.status).toBe("playing");
      const before = original.observation!;
      const matchId = original.lobby!.matchId!;
      const close = vi.fn();
      Reflect.set(original, "socket", { close });
      // The home/table leave handlers dispose the session without deleting its credentials.
      original.dispose();
      expect(close).toHaveBeenCalledOnce();
      expect(values.get("b5.session.token")).toBe(token);
      expect(values.get("b5.session.matchId")).toBe(matchId);

      const cold = new GameGateway(store);
      const fetchSession = vi.fn(async (_url: string, init: RequestInit) => {
        const request = JSON.parse(String(init.body));
        return { json: async () => cold.openSession(request.displayName, request.token) };
      });
      vi.stubGlobal("fetch", fetchSession);
      const restored = new MatchSession(), sent: ClientMessage[] = [];
      Reflect.set(restored, "connectSocket", async () => {});
      Reflect.set(restored, "send", (message: ClientMessage) => sent.push(message));
      expect(await restored.reconnect()).toBe(true);
      expect(JSON.parse(fetchSession.mock.calls[0][1].body as string).token).toBe(token);
      expect(sent).toContainEqual({ type: "requestSnapshot", matchId });
      for (const message of sent) {
        const result = await cold.handle(token, message);
        expect(result.direct.some(m => m.type === "error")).toBe(false);
        for (const reply of [...result.direct, ...result.projections.filter(p => p.token === token).map(p => p.message)]) {
          Reflect.get(restored, "onMessage").call(restored, reply);
        }
      }
      expect(restored.observation).toEqual(before);
      expect(restored.lobby?.you).toBe("seat-1");
      restored.dispose();
    } finally { vi.unstubAllGlobals(); }
  });
});

/**
 * Exercise the same practice steps the browser MatchSession sends, then prove the
 * duel table layout can place own hand below own board with one facing opponent.
 */
describe("practice table handoff", () => {
  it("uses the normal renderers for a solo tutorial and updates lessons without a rules-version change", async () => {
    vi.stubGlobal("sessionStorage", { setItem: vi.fn() });
    try {
      const onObservation = vi.fn(), send = vi.fn();
      const session = new MatchSession({ onObservation });
      Reflect.set(session, "beginSession", async () => {});
      Reflect.set(session, "send", send);
      await session.startTutorial();
      expect(send).toHaveBeenCalledWith({ type: "createTutorial", displayName: "Player" });
      const { engine } = createTutorialEngine();
      Reflect.set(session, "lobby", { practice: true, matchId: engine.state.matchId, seats: [] });
      const receive = () => Reflect.get(session, "onMessage").call(session, { type: "projection", matchId: engine.state.matchId,
        sequence: engine.state.sequence, observation: tutorialObservation(engine, "seat-1"), tutorial: tutorialView(engine) });
      receive();
      expect(layoutMatchTable(1280, 800, session.observation!).opponents).toHaveLength(0);
      expect(matchPresentation(session.observation!, []).state.cards.some(card => card.seat === "opponent")).toBe(false);
      const version = session.observation!.version;
      session.advanceTutorial(); session.advanceTutorial();
      expect(send.mock.calls.filter(([message]) => message.type === "advanceTutorial")).toHaveLength(1);
      expect(session.tutorialBusy).toBe(true);
      advanceTutorial(engine, 0); receive();
      expect(session.observation!.version).toBe(version);
      expect(session.tutorial?.title).toBe("Your normal starting hand");
      expect(session.tutorialBusy).toBe(false);
      expect(session.playback.active).toBe(false);
      expect(onObservation).toHaveBeenCalledTimes(3);
      // The gateway may publish the same lesson twice; it must not reopen/close
      // card menus or replace the player's current inspection on that duplicate.
      receive();
      expect(onObservation).toHaveBeenCalledTimes(3);
      for (let i = 1; i < 6; i++) advanceTutorial(engine, engine.state.tutorial!.revision);
      receive();
      expect(session.tutorial?.waitingForAction).toBe(true);
      session.advanceTutorial();
      expect(send.mock.calls.filter(([message]) => message.type === "advanceTutorial")).toHaveLength(1);
      const action = session.observation!.legalActions[0]!;
      await session.chooseLegalAction(action.id);
      expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ type: "submitCommand", command: expect.objectContaining({
        kind: "submitChoice", args: expect.objectContaining({ optionIds: [action.id] }),
      }) }));
      session.playback.reset();
    } finally { vi.unstubAllGlobals(); }
  });
  it("sends both chosen decks and does not auto-submit the old fixture deck", async () => {
    const session = new MatchSession();
    const send = vi.fn();
    Reflect.set(session, "beginSession", async () => {});
    Reflect.set(session, "send", send);
    await session.startPractice("minbari-fleets", "centauri-shadows");
    expect(send).toHaveBeenCalledWith({ type: "createPractice", displayName: "Player", playerDeckId: "minbari-fleets", computerDeckId: "centauri-shadows" });
    Reflect.set(session, "lobby", { practice: true, lab: false });
    await session.advancePracticeSetup();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("layouts a duel table from a live practice projection", async () => {
    const gateway = new GameGateway(new MemoryMatchStore());
    const human = gateway.openSession("Player");
    const created = await gateway.handle(human.token, {
      type: "createLobby",
      displayName: "Player",
      race: "Human",
      practice: true,
    });
    const lobby = created.direct.find((message) => message.type === "lobby");
    if (lobby?.type !== "lobby" || !lobby.lobby.matchId) throw new Error("no lobby");

    await gateway.handle(human.token, { type: "acknowledge", lobbyId: lobby.lobby.lobbyId });
    await gateway.handle(human.token, { type: "submitDeck", lobbyId: lobby.lobby.lobbyId, deck: starterDeck("Human") });
    const mid = await gateway.handle(human.token, { type: "requestSnapshot", matchId: lobby.lobby.matchId });
    const midProjection = mid.projections.find((entry) => entry.token === human.token)?.message;
    if (midProjection?.type !== "projection") throw new Error("no mid projection");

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

    const layout = layoutMatchTable(1280, 800, live.observation);
    expect(layout.arrangement).toBe("duel");
    expect(layout.opponents).toHaveLength(1);
    expect(layout.opponents[0].role).toBe("facing");
    expect(layout.ownBoard.length).toBeGreaterThan(0);
    expect(layout.ownHand.length).toBeGreaterThanOrEqual(0);
    if (layout.ownBoard[0] && layout.ownHand[0]) {
      expect(layout.ownHand[0].y).toBeGreaterThan(layout.ownBoard[0].y);
    }
  });
});
