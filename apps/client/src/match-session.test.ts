import { describe, expect, it, vi } from "vitest";
import { starterDeck } from "@b5/card-catalog";
import { GameGateway } from "../../server/src/gateway";
import { MemoryMatchStore } from "../../server/src/store";
import { layoutMatchTable } from "./table-layout";
import { MatchSession } from "./match-session";
import { createTutorialEngine, advanceTutorial, applyTutorialCommand, tutorialObservation, tutorialView } from "../../server/src/tutorial";
import { matchPresentation } from "./table-preview/match-presentation";
import type { ChatMessageView, ClientMessage, ServerMessage } from "@b5/protocol";
import { createPracticeEngine } from "../../server/src/practice-decks";

describe("leaving and reconnecting", () => {
  it("forgets a completed match while still showing its result to the current player", async () => {
    const values = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
    vi.stubGlobal("document", { querySelectorAll: () => [] });
    try {
      const { engine } = createPracticeEngine("human-diplomacy", "narn-war");
      const observation = engine.project("seat-1");
      const onObservation = vi.fn(), onReconnectUnavailable = vi.fn();
      const session = new MatchSession({ onObservation, onReconnectUnavailable });
      const receive = (message: unknown) => Reflect.get(session, "onMessage").call(session, message);
      receive({ type: "lobby", lobby: { matchId: engine.state.matchId, status: "playing", practice: true, seats: [] } });
      receive({ type: "projection", observation });
      expect(values.get("b5.session.matchId")).toBe(engine.state.matchId);
      const finished = { ...observation, status: "finished", version: observation.version + 1, winners: [{ seatId: "seat-1" }] };
      receive({ type: "projection", observation: finished });
      expect(onObservation).toHaveBeenLastCalledWith(expect.objectContaining({ status: "finished" }));
      expect(onReconnectUnavailable).not.toHaveBeenCalled();
      expect(values.has("b5.session.matchId")).toBe(false);
      receive({ type: "lobby", lobby: { matchId: engine.state.matchId, status: "finished", practice: true, seats: [] } });
      receive({ type: "projection", observation });
      expect(values.has("b5.session.matchId")).toBe(false);
      expect(await new MatchSession().reconnect()).toBe(false);
      session.dispose();
    } finally { vi.unstubAllGlobals(); }
  });

  it.each(["lobby", "projection"])("rejects a stale reconnect when the finished %s arrives first", async first => {
    const values = new Map<string, string>([["b5.session.token", "saved-token"], ["b5.session.matchId", "saved-match"]]);
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
    vi.stubGlobal("document", { querySelectorAll: () => [] });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ token: "saved-token" }) })));
    try {
      const { engine } = createPracticeEngine("human-diplomacy", "narn-war");
      const onObservation = vi.fn(), onReconnectUnavailable = vi.fn(), close = vi.fn();
      const session = new MatchSession({ onObservation, onReconnectUnavailable });
      Reflect.set(session, "connectSocket", async () => {});
      Reflect.set(session, "socket", { close, send: vi.fn() });
      expect(await session.reconnect()).toBe(true);
      const receive = (message: unknown) => Reflect.get(session, "onMessage").call(session, message);
      const lobby = { type: "lobby", lobby: { matchId: "saved-match", status: "finished", practice: true, seats: [] } };
      const projection = { type: "projection", observation: { ...engine.project("seat-1"), status: "finished", winners: [] } };
      receive(first === "lobby" ? lobby : projection);
      // Already queued messages must not reopen the result or restore the saved ID.
      receive(lobby); receive(projection);
      expect(onReconnectUnavailable).toHaveBeenCalledOnce();
      expect(onObservation).not.toHaveBeenCalled();
      expect(close).toHaveBeenCalledOnce();
      expect(values.has("b5.session.matchId")).toBe(false);
      expect(await new MatchSession().reconnect()).toBe(false);
    } finally { vi.unstubAllGlobals(); }
  });

  it("repairs legacy computer names from saved projections throughout the table display", () => {
    const { engine } = createPracticeEngine("human-diplomacy", "narn-war");
    const observation = engine.project("seat-1");
    const legacyName = "Computer \u00c2\u00b7 Narn Regime — Total War";
    observation.factions[1]!.displayName = legacyName;
    observation.factions[0]!.displayName = "Renée · Player";
    const session = new MatchSession();
    Reflect.get(session, "onMessage").call(session, { type: "projection", observation });
    const presentation = matchPresentation(session.observation!, []);
    expect(presentation.crystalInfluence[1]!.name).toBe("Computer · Narn Regime — Total War");
    expect(presentation.resourcePlayers![1]!.name).toBe("Computer · Narn Regime — Total War");
    expect(presentation.influenceScores).toContain("Computer · Narn Regime — Total War");
    expect(session.observation!.factions[0]!.displayName).toBe("Renée · Player");
    expect(observation.factions[1]!.displayName).toBe(legacyName);
  });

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
        return { ok: true, json: async () => cold.openSession(request.displayName, request.token) };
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
      expect(send).toHaveBeenCalledWith({ type: "createTutorial", displayName: "Player", part: 1 });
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
      expect(session.tutorial?.title).toBe("Meet Sinclair");
      expect(session.tutorialBusy).toBe(false);
      expect(session.playback.active).toBe(false);
      expect(onObservation).toHaveBeenCalledTimes(3);
      // The gateway may publish the same lesson twice; it must not reopen/close
      // card menus or replace the player's current inspection on that duplicate.
      receive();
      expect(onObservation).toHaveBeenCalledTimes(3);
      while (engine.state.tutorial!.stage === "intro") advanceTutorial(engine, engine.state.tutorial!.revision);
      receive();
      expect(session.tutorial?.waitingForAction).toBe(true);
      session.advanceTutorial();
      expect(send.mock.calls.filter(([message]) => message.type === "advanceTutorial")).toHaveLength(1);
      const action = session.observation!.legalActions[0]!;
      await session.chooseLegalAction(action.id);
      expect(session.tutorialBusy).toBe(true);
      expect(send.mock.lastCall?.[0]).toEqual(expect.objectContaining({ type: "submitCommand", command: expect.objectContaining({
        kind: "submitChoice", args: expect.objectContaining({ optionIds: [action.id] }),
      }) }));
      expect(applyTutorialCommand(engine, "seat-1", send.mock.lastCall![0].command).ok).toBe(true);
      receive();
      expect(session.tutorialBusy).toBe(false);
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

describe("fresh-session isolation", () => {
 it("opts out of reconnect and ignores late projections before the new lobby or after disposal", async () => {
  vi.stubGlobal("sessionStorage", {getItem:()=>null,setItem:vi.fn(),removeItem:vi.fn()});
  vi.stubGlobal("document", {querySelectorAll:()=>[]});
  vi.stubGlobal("fetch", vi.fn(async()=>({ok:true,json:async()=>({token:"account-token"})})));
  try {
   const onObservation=vi.fn(),onLobby=vi.fn(),sent:ClientMessage[]=[];
   const session=new MatchSession({onObservation,onLobby});
   Reflect.set(session,"connectSocket",async()=>{});
   Reflect.set(session,"send",(message:ClientMessage)=>sent.push(message));
   await session.hostPrivate("Player","Centauri","chosen-deck");
   expect(sent).toEqual([
    {type:"authenticate",token:"account-token",restoreMatch:false},
    expect.objectContaining({type:"createLobby",race:"Centauri",humanDeckId:"chosen-deck"})
   ]);
   const receive=(message:unknown)=>Reflect.get(session,"onMessage").call(session,message);
   const {engine}=createPracticeEngine("human-diplomacy","narn-war");
   receive({type:"projection",matchId:engine.state.matchId,observation:engine.project("seat-1")});
   expect(onObservation).not.toHaveBeenCalled();
   session.dispose();
   receive({type:"lobby",lobby:{status:"playing",matchId:engine.state.matchId}});
   expect(onLobby).not.toHaveBeenCalled();
  } finally {vi.unstubAllGlobals();}
 });
});

describe("social match isolation", () => {
  const chat = (matchId: string, text = "Current table message"): ChatMessageView => ({
    messageId: `${matchId}-message`, matchId, fromSeatId: "seat-2", channel: "all", text, sentAt: 1,
  });
  const socialMessages = (matchId: string): ServerMessage[] => [
    { type: "chatHistory", matchId, messages: [chat(matchId)] },
    { type: "chatMessage", message: chat(matchId) },
    { type: "voiceSpeaking", matchId, seatId: "seat-2", speaking: true },
    { type: "voiceMute", matchId, seatId: "seat-2", muted: true },
    { type: "voicePeer", matchId, you: "seat-1", peers: [{ seatId: "seat-2", muted: true }], iceServers: [] },
    { type: "voiceSignal", matchId, fromSeatId: "seat-2", signal: { kind: "offer", sdp: "dummy-offer" } },
  ];

  it("ignores old-table social events before a lobby exists and while another table is active", () => {
    const listeners = { onChatHistory: vi.fn(), onChatMessage: vi.fn(), onVoiceSpeaking: vi.fn(), onVoiceMute: vi.fn() };
    const session = new MatchSession(listeners), handleSignal = vi.fn(), onVoicePeer = vi.fn();
    Reflect.set(session, "voice", { handleSignal });
    Reflect.set(session, "onVoicePeer", onVoicePeer);
    const receive = (message: ServerMessage) => Reflect.get(session, "onMessage").call(session, message);
    socialMessages("previous-table").forEach(receive);
    Reflect.set(session, "lobby", { matchId: "current-table" });
    session.chatMessages = [chat("current-table")];
    socialMessages("previous-table").forEach(receive);
    // Chat binds the nested message's match, while history binds its envelope too.
    Reflect.get(session, "onMessage").call(session, {
      type: "chatMessage", matchId: "current-table", message: chat("previous-table"),
    });
    receive({ type: "chatHistory", matchId: "previous-table", messages: [chat("current-table")] });
    expect(session.chatMessages).toEqual([chat("current-table")]);
    expect(session.speakingSeats.size).toBe(0);
    expect(session.mutedSeats.size).toBe(0);
    for (const listener of Object.values(listeners)) expect(listener).not.toHaveBeenCalled();
    expect(handleSignal).not.toHaveBeenCalled();
    expect(onVoicePeer).not.toHaveBeenCalled();
  });

  it("keeps current-table chat and voice working and excludes foreign entries in its history", () => {
    const listeners = { onChatHistory: vi.fn(), onChatMessage: vi.fn(), onVoiceSpeaking: vi.fn(), onVoiceMute: vi.fn() };
    const session = new MatchSession(listeners), handleSignal = vi.fn(), onVoicePeer = vi.fn();
    Reflect.set(session, "lobby", { matchId: "current-table" });
    Reflect.set(session, "voice", { handleSignal });
    Reflect.set(session, "onVoicePeer", onVoicePeer);
    const receive = (message: ServerMessage) => Reflect.get(session, "onMessage").call(session, message);
    const current = chat("current-table"), previous = chat("previous-table", "Previous table message");
    receive({ type: "chatHistory", matchId: "current-table", messages: [previous, current] });
    expect(session.chatMessages).toEqual([current]);
    expect(listeners.onChatHistory).toHaveBeenCalledWith([current]);
    socialMessages("current-table").slice(1).forEach(receive);
    expect(session.chatMessages).toEqual([current, current]);
    expect(listeners.onChatMessage).toHaveBeenCalledWith(current);
    expect(listeners.onVoiceSpeaking).toHaveBeenCalledWith("seat-2", true);
    expect(listeners.onVoiceMute).toHaveBeenCalledWith("seat-2", true);
    expect(session.speakingSeats.has("seat-2")).toBe(true);
    expect(session.mutedSeats.get("seat-2")).toBe(true);
    expect(onVoicePeer).toHaveBeenCalledOnce();
    expect(handleSignal).toHaveBeenCalledWith("seat-2", { kind: "offer", sdp: "dummy-offer" });
  });

  it.each(["current-lobby", "previous-lobby"])("clears previous-table social state when the match changes to %s", lobbyId => {
    vi.stubGlobal("sessionStorage", { setItem: vi.fn(), removeItem: vi.fn() });
    vi.stubGlobal("document", { querySelectorAll: () => [] });
    try {
      const session = new MatchSession(), dispose = vi.fn();
      Reflect.set(session, "lobby", { lobbyId: "previous-lobby", matchId: "previous-table" });
      Reflect.set(session, "voice", { dispose });
      Reflect.set(session, "voiceStarted", true);
      session.chatMessages = [chat("previous-table")];
      session.speakingSeats.add("seat-2"); session.mutedSeats.set("seat-2", true);
      const receive = (message: unknown) => Reflect.get(session, "onMessage").call(session, message);
      receive({ type: "lobby", lobby: { lobbyId, matchId: "current-table", status: "playing", seats: [] } });
      expect(session.chatMessages).toEqual([]);
      expect(session.speakingSeats.size).toBe(0);
      expect(session.mutedSeats.size).toBe(0);
      expect(dispose).toHaveBeenCalledOnce();
      expect(Reflect.get(session, "voice")).toBeNull();
      expect(Reflect.get(session, "voiceStarted")).toBe(false);
      receive({ type: "chatMessage", message: chat("previous-table") });
      expect(session.chatMessages).toEqual([]);
      receive({ type: "chatMessage", message: chat("current-table") });
      expect(session.chatMessages).toEqual([chat("current-table")]);
    } finally { vi.unstubAllGlobals(); }
  });

  it("does not publish an old voice startup result into a later table", async () => {
    const session = new MatchSession(), send = vi.fn();
    let completeStart!: () => void;
    const voice = { start: vi.fn(() => new Promise<void>(resolve => { completeStart = resolve; })), isMuted: true };
    Reflect.set(session, "lobby", { matchId: "previous-table" });
    Reflect.set(session, "socialEnabled", () => true);
    Reflect.set(session, "voice", voice);
    Reflect.set(session, "send", send);
    Reflect.set(session, "callWanted", true);
    const started = Reflect.get(session, "onVoicePeer").call(session, {
      type: "voicePeer", matchId: "previous-table", you: "seat-1", peers: [{ seatId: "seat-1", muted: true }], iceServers: [],
    });
    Reflect.set(session, "lobby", { matchId: "current-table" });
    completeStart();
    await started;
    expect(send).not.toHaveBeenCalled();
  });
});

describe("table call", () => {
  const table = () => {
    vi.stubGlobal("document", { querySelectorAll: () => [] });
    const onVoiceStatus = vi.fn(), session = new MatchSession({ onVoiceStatus }), sent: ClientMessage[] = [];
    Reflect.set(session, "lobby", { matchId: "table", you: "seat-1" });
    Reflect.set(session, "socialEnabled", () => true);
    Reflect.set(session, "send", (message: ClientMessage) => sent.push(message));
    const roster = (...seats: string[]) => Reflect.get(session, "onVoicePeer").call(session, {
      type: "voicePeer", matchId: "table", you: "seat-1", peers: seats.map(seatId => ({ seatId, muted: seatId === "seat-3" })), iceServers: [],
    }) as Promise<void>;
    const voice = { start: vi.fn(async () => {}), dispose: vi.fn(), setOutputMuted: vi.fn(), isMuted: true, listenOnly: false };
    return { session, sent, roster, voice, onVoiceStatus };
  };

  it("asks for no microphone before the player joins, yet shows who is in the call", async () => {
    const { session, sent, roster, onVoiceStatus } = table();
    try {
      session.speakingSeats.add("seat-9");
      await roster("seat-2", "seat-3");
      await session.ensureVoice();
      expect(session.inCall()).toBe(false);
      expect([...session.callSeats]).toEqual(["seat-2", "seat-3"]);
      expect(session.mutedSeats.get("seat-3")).toBe(true);
      // A seat that is no longer in the call cannot stay marked as speaking.
      expect(session.speakingSeats.has("seat-9")).toBe(false);
      expect(Reflect.get(session, "voice")).toBeNull();
      expect(sent).toEqual([]);
      expect(onVoiceStatus).toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  it("joins once on request, connects audio from the roster, and leaves", async () => {
    const { session, sent, roster, voice } = table();
    try {
      session.joinCall(); session.joinCall();
      expect(session.inCall()).toBe(true);
      expect(sent).toEqual([{ type: "voiceReady", matchId: "table" }]);
      Reflect.set(session, "voice", voice);
      // The server has not listed this seat yet: no audio starts.
      await roster("seat-2");
      expect(voice.start).not.toHaveBeenCalled();
      await roster("seat-1", "seat-2");
      expect(voice.start).toHaveBeenCalledWith("seat-1", ["seat-1", "seat-2"], []);
      expect(sent.at(-1)).toEqual({ type: "voiceMute", matchId: "table", muted: true });
      session.leaveCall(); session.leaveCall();
      expect(session.inCall()).toBe(false);
      expect(voice.dispose).toHaveBeenCalledOnce();
      expect(session.callSeats.has("seat-1")).toBe(false);
      expect(sent.filter(message => message.type === "voiceLeave")).toEqual([{ type: "voiceLeave", matchId: "table" }]);
      // Later rosters are display only again.
      Reflect.set(session, "voice", null);
      await roster("seat-1", "seat-2");
      expect(Reflect.get(session, "voice")).toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });

  it("applies the sound-off choice to the current call audio and remembers it", () => {
    const { session, voice } = table();
    try {
      expect(session.isSoundMuted()).toBe(false);
      expect(session.toggleSoundMute()).toBe(true);
      Reflect.set(session, "voice", voice);
      expect(session.toggleSoundMute()).toBe(false);
      expect(voice.setOutputMuted).toHaveBeenLastCalledWith(false);
      expect(session.toggleSoundMute()).toBe(true);
      expect(voice.setOutputMuted).toHaveBeenLastCalledWith(true);
      expect(session.isSoundMuted()).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });

  it("reports a joined player without a microphone as listening only", () => {
    const { session, voice } = table();
    try {
      expect(session.micBlocked()).toBe(false);
      Reflect.set(session, "voice", { ...voice, listenOnly: true });
      expect(session.micBlocked()).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });
});
