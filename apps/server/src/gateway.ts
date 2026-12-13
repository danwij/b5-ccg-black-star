import { MAX_MULTIPLAYER_PLAYERS } from "@b5/protocol";
import {PrivateVoiceCalls,type PrivateVoiceCall} from "./private-voice";
import {assertFactionSeat,deckFactionClaim,seatFactionClaim} from "./faction-seating";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import {
  assertPlayableRace,
  catalogMap,
  normalizeDesignations,
  phase2DuelDeck,
  starterDeck,
} from "@b5/card-catalog";
import { summarizeMechanic } from "@b5/card-catalog/mechanic";
import { Engine, DEFAULT_PLAYER_ID, LegalPassAgent, monitoredNegotiationReply, type LabPlacement } from "@b5/engine-kernel";
import type { DecisionAgent } from "@b5/rules-api";
import { ComputerPlayerRegistry } from "./computer-players";
import { recordComputerDiagnostics } from "./computer-diagnostics";
import type { ClientMessage, LobbyView, ServerMessage } from "@b5/protocol";
import type { DeckList, FactionSetup, MatchCommand, CommandResult } from "@b5/rules-api";
import { ALTERNATE_FACTION_POWER, CRUSADE_EXPANSION, ENGINE_EDITION, TOURNAMENT_FORMAT } from "@b5/rules-variants";
import { PHASE3_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";
import { ChatRoom, parseIceServers } from "./chat-room";
import type { MatchStore, PersistedLobbySeat } from "./store";
import { bundledDecks, loadDeck, practiceDeckSummaries, createPracticeEngine, savedOpening, type DeckSource } from "./practice-decks";
import { advanceTutorial, applyTutorialCommand, createTutorialEngine, tutorialObservation, tutorialView } from "./tutorial";
import type { MatchAuthority } from "./rust-process-authority";

// Measurement only (tools/measure): B5_MEASURE_UNTIMED=1 lets the Rust search ignore its deadline, so
// runs that differ only in a memory toggle make identical decisions. Off in every normal start.
const MEASURE_UNTIMED = process.env.B5_MEASURE_UNTIMED === "1";

interface SeatRecord {
  humanDeckId?: string;
  openingRecipe?: {ambassadorDefinitionId:string;otherDefinitionIds:string[];secondaryDefinitionId?:string};
  computerDeckId?: string;
  token: string;
  seatId: string;
  displayName: string;
  race: string;
  designations: string[];
  controller: "human" | "computer";
  computerPolicy?: "heuristic";
  computerPlayerId?: string;
  computerPlayerHash?: string;
  deckName?: string;
  deckSelectionId?: string;
  acknowledged: boolean;
  deck: DeckList | null;
}

interface LobbyRecord {
  capacity?: number;
  manualStart?: boolean;
  rosterLocked?: boolean;
  id: string;
  seats: SeatRecord[];
  engine: Engine | null;
  matchId: string | null;
  /** Short code for private 2-player rooms; null for practice. */
  privateCode: string | null;
  practice: boolean;
  /** Mechanic lab. One token plays both seats. Not joinable and not a scripted practice table. */
  lab: boolean;
  /** Ephemeral in-match chat; not persisted with engine events. */
  chat: ChatRoom;
  /** Mic mute flags for human seats (voice presence). */
  voiceMuted: Map<string, boolean>;
}

export interface GatewayResult {
  direct: ServerMessage[];
  projections: Array<{ token: string; message: ServerMessage }>;
}

function shortCode(): string {
  return randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase();
}

export class GameGateway {
  private readonly privateVoiceRooms=new WeakMap<LobbyRecord,PrivateVoiceCalls>();
  /** Seats that joined the table call. Ephemeral, like the rest of voice. */
  private readonly tableCalls=new WeakMap<LobbyRecord,Set<string>>();
  private readonly computerRuns = new WeakMap<LobbyRecord, Promise<void>>();
  private readonly computerAgents = new WeakMap<SeatRecord, DecisionAgent>();
  private sessions = new Map<string, { token: string; displayName: string }>();
  private lobbies = new Map<string, LobbyRecord>();
  private tokenLobby = new Map<string, string>();
  private codeLobby = new Map<string, string>();
  private readonly iceServers = parseIceServers(process.env.B5_ICE_SERVERS);

  constructor(private readonly store: MatchStore,
    private readonly record?: (engine: Engine, seats: SeatRecord[]) => void,
    private readonly publish?: (projections: GatewayResult["projections"]) => void,
    private readonly computerPlayers = new ComputerPlayerRegistry(),
    private readonly matchAuthority?: MatchAuthority, private readonly decks: DeckSource = bundledDecks) {}

  refreshDeckChoices(): void {
    for (const lobby of this.lobbies.values()) {
      if (lobby.engine) continue;
      this.publish?.(lobby.seats.filter(seat => seat.controller === "human").map(seat => ({
        token: seat.token, message: { type: "lobby", lobby: this.lobbyView(lobby, seat.token) },
      })));
    }
  }

  /** Engines whose current `apply` call may answer later, off the event loop. */
  private readonly deferring = new WeakSet<Engine>();
  private readonly lastActive = new WeakMap<LobbyRecord, number>();

  private selectMatchAuthority(engine: Engine): void {
    const execute = this.matchAuthority;
    if (!execute) return;
    engine.apply = (actor, command) => this.deferring.has(engine)
      ? execute.deferred(engine, actor, command) as unknown as CommandResult : execute(engine, actor, command);
    const project = engine.project.bind(engine);
    engine.project = (recipient, includeDeckKnowledge) => {
      const view = includeDeckKnowledge === false ? undefined : execute.view(engine, recipient);
      return view ? structuredClone(view) : project(recipient, includeDeckKnowledge);
    };
  }

  /** A live command. With Rust authority it runs off the event loop; recording sees the same call. */
  private async command(engine: Engine, actor: string, command: MatchCommand): Promise<CommandResult> {
    if (!this.matchAuthority) return engine.apply(actor, command);
    this.deferring.add(engine);
    let answer: CommandResult | Promise<CommandResult>;
    try { answer = engine.apply(actor, command); } finally { this.deferring.delete(engine); }
    return await answer;
  }

  /** Persist and unload started matches that no connected human has used for `idleMs`. */
  async unloadIdle(connected: (token: string) => boolean, idleMs: number, now = Date.now()): Promise<string[]> {
    const unloaded: string[] = [];
    for (const lobby of [...this.lobbies.values()]) {
      const engine = lobby.engine;
      if (!engine || !lobby.matchId || lobby.lab || this.computerRuns.has(lobby)) continue;
      if (lobby.seats.some(seat => seat.controller === "human" && connected(seat.token))) {
        this.lastActive.set(lobby, now);
        continue;
      }
      const seen = this.lastActive.get(lobby);
      if (seen === undefined) { this.lastActive.set(lobby, now); continue; }
      if (now - seen < idleMs) continue;
      await this.persist(lobby);
      // A command may have arrived during the save.
      if (this.lastActive.get(lobby) !== seen || this.lobbies.get(lobby.id) !== lobby) continue;
      this.matchAuthority?.release(engine);
      this.lobbies.delete(lobby.id);
      for (const seat of lobby.seats) if (this.tokenLobby.get(seat.token) === lobby.id) this.tokenLobby.delete(seat.token);
      if (lobby.privateCode && this.codeLobby.get(lobby.privateCode) === lobby.id) this.codeLobby.delete(lobby.privateCode);
      unloaded.push(lobby.matchId);
    }
    return unloaded;
  }

  openSession(displayName: string, resumeToken?: string): { token: string } {
    const token = resumeToken && resumeToken.length > 0 ? resumeToken : randomUUID();
    this.sessions.set(token, { token, displayName });
    return { token };
  }

  /** Rebind a saved seat token after process restart (session row may be missing). */
  ensureSession(token: string, displayName: string): void {
    if (!this.sessions.has(token)) this.sessions.set(token, { token, displayName });
  }

  /** Account-level feature access, checked before exposing a restored table. */
  standardAccountCanAccess(token: string): boolean {
    const lobby = this.lobbyFor(token);
    return !lobby || !lobby.lab && (lobby.practice || lobby.privateCode !== null);
  }

  /** Test/acceptance hook: live engine for a seated token. */
  engineForSeat(token: string): Engine | null {
    return this.lobbyFor(token)?.engine ?? null;
  }

  async handle(token: string, message: ClientMessage, role: "admin" | "user" = "admin"): Promise<GatewayResult> {
    const direct: ServerMessage[] = [];
    if (message.type === "authenticate") {
      await this.rebindToken(message.token);
      if (!this.sessions.has(message.token)) {
        return { direct: [{ type: "error", code: "auth", message: "Unknown session." }], projections: [] };
      }
      const lobby = this.lobbyFor(message.token);
      const seatId = lobby?.seats.find((seat) => seat.token === message.token)?.seatId ?? message.token;
      const result: GatewayResult = { direct: [{ type: "session", token: message.token, seatId }], projections: [] };
      if (lobby && message.restoreMatch !== false) {
        result.direct.push({ type: "lobby", lobby: this.lobbyView(lobby, message.token) });
        if (lobby.matchId && lobby.engine) {
          result.projections = this.projections(lobby);
          const seat = lobby.seats.find((entry) => entry.token === message.token);
          if (seat && this.humanChatEligible(lobby)) {
            result.direct.push({ type: "chatHistory", matchId: lobby.matchId, messages: lobby.chat.historyFor(seat.seatId) }, ...this.tableCallRoster(lobby, seat));
          }
        }
      }
      return result;
    }
    const session = this.sessions.get(token);
    const used = this.lobbyFor(token);
    if (used) this.lastActive.set(used, Date.now());
    if (!session) {
      return { direct: [{ type: "error", code: "auth", message: "Authenticate before using the table." }], projections: [] };
    }
    if (message.type === "createTutorial") {
      try {
        const prepared = createTutorialEngine(message.displayName || session.displayName, Number(message.part) || 1);
        // The arranged opening is set up in TypeScript; play goes to the authority.
        this.selectMatchAuthority(prepared.engine);
        const seats: SeatRecord[] = prepared.setups.map((setup, index) => ({ ...setup,
          token: index === 0 ? session.token : `tutorial-${randomUUID()}`, controller: index === 0 ? "human" : "computer",
          acknowledged: true, deck: prepared.decks[index]!.deck }));
        const lobby: LobbyRecord = { id: randomUUID(), seats, engine: prepared.engine, matchId: prepared.engine.state.matchId,
          privateCode: null, practice: true, lab: false, chat: new ChatRoom(), voiceMuted: new Map() };
        this.lobbies.set(lobby.id, lobby);
        for (const seat of seats) this.tokenLobby.set(seat.token, lobby.id);
        await this.persist(lobby);
      } catch (error) {
        return { direct: [{ type: "error", code: "tutorial", message: error instanceof Error ? error.message : "Could not start tutorial." }], projections: [] };
      }
    } else if (message.type === "advanceTutorial") {
      const lobby = this.lobbyFor(session.token);
      if (!lobby?.engine?.state.tutorial || lobby.matchId !== message.matchId || this.actingSeat(lobby, session.token)?.seatId !== "seat-1")
        return { direct: [{ type: "error", code: "tutorial", message: "No tutorial at this seat." }], projections: [] };
      const checkpoint = lobby.engine.snapshot();
      try {
        advanceTutorial(lobby.engine, message.revision);
        await this.persist(lobby);
      } catch (error) {
        lobby.engine.restore(checkpoint);
        direct.push({ type: "error", code: "tutorial", message: error instanceof Error ? error.message : "Could not advance tutorial." });
      }
    } else if (message.type === "createPractice") {
      try {
        const player = this.computerPlayers.get(message.computerPlayerId ?? DEFAULT_PLAYER_ID);
        const prepared = createPracticeEngine(message.playerDeckId, message.computerDeckId, message.displayName || session.displayName, randomInt(0x7fffffff),
          (engine, decks) => {
            // As at a shared table: private entropy, so card ids and hidden references tell the player nothing.
            engine.state.privateRandom = { algorithm: "hmac-sha256-counter-v1", key: randomBytes(32).toString("hex"), counter: 0 };
            // Before the recorder, which wraps the authority's apply.
            this.selectMatchAuthority(engine);
            this.record?.(engine, engine.state.factions.map((faction, index) => ({
              ...faction, token: "", controller: index === 0 ? "human" : "computer", acknowledged: true,
              deck: decks[index].deck, deckName: decks[index].saved.title, deckSelectionId: decks[index].saved.id,
              computerPlayerId: index === 1 ? player.definition.id : undefined,
              computerPlayerHash: index === 1 ? player.hash : undefined,
            })));
          }, this.decks);
        const seats: SeatRecord[] = prepared.setups.map((setup, index) => ({ ...setup,
          token: index === 0 ? session.token : `computer-${randomUUID()}`, controller: index === 0 ? "human" : "computer",
          computerPolicy: index === 1 ? "heuristic" : undefined,
          computerPlayerId: index === 1 ? player.definition.id : undefined,
          computerPlayerHash: index === 1 ? player.hash : undefined,
          acknowledged: true, deck: prepared.decks[index]!.deck, deckName: prepared.decks[index]!.saved.title,
          deckSelectionId: prepared.decks[index]!.saved.id }));
        const lobby: LobbyRecord = { id: randomUUID(), seats, engine: prepared.engine, matchId: prepared.engine.state.matchId,
          privateCode: null, practice: true, lab: false, chat: new ChatRoom(), voiceMuted: new Map() };
        this.lobbies.set(lobby.id, lobby);
        for (const seat of seats) this.tokenLobby.set(seat.token, lobby.id);
        await this.persist(lobby);
      } catch (error) {
        return { direct: [{ type: "error", code: "practice", message: error instanceof Error ? error.message : "Could not start practice." }], projections: [] };
      }
    } else if (message.type === "createLab") {
      try {
        const lobby = await this.createLab(session.token, message);
        direct.push({ type: "lobby", lobby: this.lobbyView(lobby, session.token) });
      } catch (error) {
        return {
          direct: [{ type: "error", code: "lab", message: error instanceof Error ? error.message : "Could not open the mechanic lab." }],
          projections: [],
        };
      }
    } else if (message.type === "setLabSeat") {
      const lobby = this.lobbyFor(session.token);
      if (!lobby?.lab || !lobby.engine) {
        return { direct: [{ type: "error", code: "lab", message: "Mechanic lab seat switch is only available in a lab." }], projections: [] };
      }
      const seat = lobby.seats.find((entry) => entry.seatId === message.seatId && entry.token === session.token);
      if (!seat) {
        return { direct: [{ type: "error", code: "lab", message: "That seat is not in this lab." }], projections: [] };
      }
      lobby.engine.state.labViewSeat = seat.seatId;
      await this.persist(lobby);
    } else if (message.type === "createLobby") {
      try {
        const lobby = this.createLobby(
          session.token,
          session.displayName,
          message.humanDeckId ? loadDeck(message.humanDeckId, [], this.decks).deck.factionRace : message.race,
          message.designations,
          Boolean(message.practice),
          Boolean(message.privateRoom),
          message.capacity,
          message.humanDeckId,
        );
        direct.push({ type: "lobby", lobby: this.lobbyView(lobby, session.token) });
      } catch (error) {
        return {
          direct: [{ type: "error", code: "lobby", message: error instanceof Error ? error.message : "Could not create lobby." }],
          projections: [],
        };
      }
    } else if (message.type === "configureLobby") {
      const lobby = this.requireLobby(session.token, message.lobbyId);
      if (lobby.seats[0]?.token !== session.token && !message.humanDeckId || lobby.engine || lobby.practice || lobby.lab)
        return { direct: [{type:"error",code:"lobby",message:"Only the host may configure an unlocked lobby."}], projections: [] };
      try {
        if([message.capacity!==undefined,Boolean(message.addComputerRace||message.addComputerDeckId),Boolean(message.removeComputerSeat),Boolean(message.updateComputerSeat),Boolean(message.humanDeckId)].filter(Boolean).length!==1)
          throw new Error("Make one lobby configuration change at a time.");
        if(message.humanDeckId){
          const own=lobby.seats.find(s=>s.token===session.token && s.controller==='human');
          if(!own)throw new Error('Only your own human deck can be selected.');
          this.selectFactionDeck(lobby,own,message.humanDeckId);
        }
        if(message.updateComputerSeat) {
          const seat=lobby.seats.find(s=>s.seatId===message.updateComputerSeat && s.controller==="computer");
          if(!seat)throw new Error("Choose a computer seat.");
          const player=message.computerPlayerId?this.computerPlayers.get(message.computerPlayerId):undefined;
          if(message.computerDeckId)this.selectFactionDeck(lobby,seat,message.computerDeckId);
          if(player){seat.computerPlayerId=player.definition.id;seat.computerPlayerHash=player.hash;}
        }
        if (message.capacity !== undefined) {
          if (!Number.isInteger(message.capacity) || message.capacity < Math.max(2,lobby.seats.length) || message.capacity > MAX_MULTIPLAYER_PLAYERS) throw new Error(`Capacity must fit all seats and be between 2 and ${MAX_MULTIPLAYER_PLAYERS}.`);
          lobby.capacity = message.capacity;
        }
        if (message.removeComputerSeat) {
          const removed=lobby.seats.find(s=>s.seatId===message.removeComputerSeat && s.controller==="computer");
          if (!removed) throw new Error("Only computer seats may be removed.");
          lobby.seats=lobby.seats.filter(s=>s!==removed);this.tokenLobby.delete(removed.token);
        }
        if (message.addComputerRace || message.addComputerDeckId) {
          if(message.addComputerRace && message.addComputerDeckId)throw new Error("Choose one computer faction deck.");
          if(lobby.seats.length >= (lobby.capacity??2))throw new Error("This table is full.");
          const claim=message.addComputerDeckId?deckFactionClaim(message.addComputerDeckId,this.decks):undefined;
          const race=claim?.race??assertPlayableRace(message.addComputerRace!);
          const player=this.computerPlayers.get(message.computerPlayerId??DEFAULT_PLAYER_ID);
          const seat:SeatRecord={token:`computer-${randomUUID()}`,seatId:`seat-${Math.max(...lobby.seats.map(s=>Number(s.seatId.slice(5))))+1}`,displayName:`Computer · ${claim?.factionLabel??race}`,race,designations:claim?[...claim.designations]:[],controller:"computer",computerPolicy:"heuristic",computerPlayerId:player.definition.id,computerPlayerHash:player.hash,acknowledged:true,deck:message.addComputerDeckId?null:defaultDeck(race),computerDeckId:message.addComputerDeckId};
          assertFactionSeat(seat,lobby.seats,this.decks);
          seat.deckName = message.addComputerDeckId ? this.decks.get(message.addComputerDeckId)?.title : undefined;
          lobby.seats.push(seat);this.tokenLobby.set(seat.token,lobby.id);
        }
        lobby.manualStart=true;
      } catch(error) { return {direct:[{type:"error",code:"lobby",message:error instanceof Error?error.message:"Invalid lobby configuration."}],projections:[]}; }
    } else if (message.type === "joinLobby") {
      let lobby = message.lobbyId ? this.lobbies.get(message.lobbyId) : undefined;
      if (!lobby && message.privateCode) {
        await this.resumeByPrivateCode(message.privateCode);
        lobby = this.lobbies.get(this.codeLobby.get(message.privateCode.trim().toUpperCase()) ?? "") ?? this.findByCode(message.privateCode);
      }
      if (!lobby || (lobby.engine && lobby.engine.state.status !== "setup" && lobby.engine.state.status !== "playing")) {
        return { direct: [{ type: "error", code: "lobby", message: "That table is not open." }], projections: [] };
      }
      if (lobby.practice) {
        return { direct: [{ type: "error", code: "lobby", message: "Practice tables are not joinable." }], projections: [] };
      }
      if (lobby.lab) {
        return { direct: [{ type: "error", code: "lobby", message: "Mechanic labs are not joinable." }], projections: [] };
      }
      if (lobby.seats.some((seat) => seat.token === session.token)) {
        this.tokenLobby.set(session.token,lobby.id);
        return { direct: [{ type: "lobby", lobby: this.lobbyView(lobby, session.token) }], projections: this.projections(lobby) };
      }
      if (lobby.rosterLocked || lobby.engine && lobby.engine.state.status === "playing") {
        return { direct: [{ type: "error", code: "lobby", message: "That match has already started." }], projections: [] };
      }
      if (lobby.seats.length >= (lobby.capacity ?? 2)) {
        return { direct: [{ type: "error", code: "lobby", message: "This table is full." }], projections: [] };
      }
      try {
        const selected = message.humanDeckId ? loadDeck(message.humanDeckId, lobby.seats.map(s => s.race), this.decks) : undefined;
        const race = assertPlayableRace(selected?.deck.factionRace ?? message.race);
        const designations = normalizeDesignations(selected?.saved.designations??message.designations, PHASE3_SELECTION);
        assertFactionSeat({race,designations,humanDeckId:message.humanDeckId},lobby.seats,this.decks);
        lobby.seats.push({
          token: session.token,
          seatId: `seat-${Math.max(0, ...lobby.seats.map(s => Number(s.seatId.slice(5)) || 0)) + 1}`,
          displayName: session.displayName,
          race,
          designations,
          controller: "human",
          acknowledged: false,
          humanDeckId: message.humanDeckId,
          deckName: selected?.saved.title,
          deck: null,
        });
      } catch (error) {
        return {
          direct: [{ type: "error", code: "lobby", message: error instanceof Error ? error.message : "Could not join lobby." }],
          projections: [],
        };
      }
      this.tokenLobby.set(session.token, lobby.id);
      this.ensureEngine(lobby);
      await this.persist(lobby);
    } else if (message.type === "acknowledge" || message.type === "submitDeck" || message.type === "selectOpening") {
      const lobby = this.requireLobby(session.token, message.lobbyId);
      this.ensureEngine(lobby);
      const seat = lobby.seats.find((entry) => entry.token === session.token);
      if (!seat || !lobby.engine) {
        return { direct: [{ type: "error", code: "lobby", message: "Wait for another player before preparing a deck." }], projections: [] };
      }
      const previous = { acknowledged: seat.acknowledged, deck: seat.deck };
      if (message.type === "acknowledge") seat.acknowledged = true;
      if (message.type === "submitDeck") {
        if (!seat.humanDeckId && !message.deck) return {direct:[{type:"error",code:"lobby",message:"Choose a faction deck before preparing your seat."}],projections:[]};
        seat.deck = seat.humanDeckId ? seat.deck ?? loadDeck(seat.humanDeckId, lobby.seats.filter(s => s !== seat).map(s => s.race), this.decks, true).deck : message.deck!;
      }
      const command = this.lobbyCommand(lobby, message, seat.seatId);
      const result = await this.command(lobby.engine, seat.seatId, command);
      if (!result.ok) {
        if (this.matchAuthority) Object.assign(seat, previous);
        direct.push({ type: "commandResult", commandId: command.commandId, ok: false, error: result.error?.message, version: result.version });
      }
      await this.persist(lobby);
    } else if (message.type === "startMatch") {
      const lobby=this.requireLobby(session.token,message.lobbyId);
      if(lobby.manualStart) {
        if(lobby.seats[0]?.token!==session.token || lobby.seats.length!==(lobby.capacity??2)) return {direct:[{type:"error",code:"lobby",message:"The host can start when every seat is filled."}],projections:[]};
        try {lobby.rosterLocked=true;this.ensureEngine(lobby);await this.persist(lobby);} catch(error){lobby.rosterLocked=false;return {direct:[{type:"error",code:"lobby",message:error instanceof Error?error.message:"Could not start setup."}],projections:[]};}
      }
    } else if (message.type === "submitCommand") {
      const lobby = this.lobbyFor(session.token);
      if (!lobby?.engine) return { direct: [{ type: "error", code: "match", message: "No active match." }], projections: [] };
      const seat = this.actingSeat(lobby, session.token);
      if (!seat) return { direct: [{ type: "error", code: "auth", message: "You are not seated." }], projections: [] };
      const command = { ...message.command, args: { ...message.command.args } };
      delete command.args.actorId;
      if (command.kind === "finishGame" && (command.matchId !== lobby.matchId ||
          lobby.seats.filter(entry => entry.controller === "human").length !== 1)) {
        return { direct: [{ type: "error", code: "match", message: "You can only finish your own solo game early." }], projections: [] };
      }
      const result = command.kind !== "finishGame" && lobby.engine.state.tutorial && lobby.engine.state.tutorial.stage !== "complete"
        ? applyTutorialCommand(lobby.engine, seat.seatId, command) : await this.command(lobby.engine, seat.seatId, command);
      direct.push({
        type: "commandResult",
        commandId: command.commandId,
        ok: result.ok,
        error: result.error?.message,
        version: result.version,
      });
      await this.persist(lobby);
      // A durable command receipt must not wait for the subsequent computer batch.
      // Headless callers without a streaming publisher still receive it in direct.
      if (this.publish) {
        const receipt = direct.pop()!;
        this.publish([{ token: session.token, message: receipt }]);
      }
    } else if (message.type === "requestSnapshot" || message.type === "spectate") {
      let lobby = [...this.lobbies.values()].find((entry) => entry.matchId === message.matchId);
      if (!lobby) {
        await this.resume(message.matchId);
        lobby = [...this.lobbies.values()].find((entry) => entry.matchId === message.matchId);
      }
      if (!lobby?.engine || !lobby.matchId) {
        return { direct: [{ type: "error", code: "match", message: "Unknown match." }], projections: [] };
      }
      if (message.type === "spectate") {
        direct.push({
          type: "projection",
          matchId: lobby.matchId,
          sequence: lobby.engine.state.sequence,
          observation: lobby.engine.project("spectator"),
        });
        return { direct, projections: [] };
      }
      if (!lobby.seats.some(seat => seat.token === session.token && seat.controller === "human")) {
        return { direct: [{ type: "error", code: "auth", message: "You are not seated at this match." }], projections: [] };
      }
      if (role !== "admin" && lobby.lab) {
        return { direct: [{ type: "error", code: "forbidden", message: "Admin access required." }], projections: [] };
      }
      this.tokenLobby.set(session.token, lobby.id);
      if (lobby.matchId && this.humanChatEligible(lobby)) {
        const seat = lobby.seats.find((entry) => entry.token === session.token);
        if (seat) direct.push({ type: "chatHistory", matchId: lobby.matchId, messages: lobby.chat.historyFor(seat.seatId) }, ...this.tableCallRoster(lobby, seat));
      }
    } else if (message.type === "setPreference") {
      const lobby = this.lobbyFor(session.token);
      const seat = lobby ? this.actingSeat(lobby, session.token) : undefined;
      if (!lobby?.engine || !seat) return { direct: [{ type: "error", code: "match", message: "No active match." }], projections: [] };
      if (lobby.matchId !== message.matchId) return { direct: [{ type: "error", code: "match", message: "Match mismatch." }], projections: [] };
      const result = await this.command(lobby.engine, seat.seatId, this.makeCommand(lobby.engine, "setPreference", { autoDeclineOptional: message.autoDeclineOptional }));
      if (this.matchAuthority && !result.ok) direct.push({ type: "error", code: "match", message: result.error?.message ?? "Could not set preference." });
      await this.persist(lobby);
    } else if (
      message.type === "voiceCall" ||
      message.type === "sendChat" ||
      message.type === "voiceReady" ||
      message.type === "voiceLeave" ||
      message.type === "voiceSignal" ||
      message.type === "voiceSpeaking" ||
      message.type === "voiceMute"
    ) {
      return this.handleSocial(session.token, message);
    }
    const lobby = this.lobbyFor(session.token);
    if (lobby) {
      // Show the accepted human move before computers advance the table.
      this.publish?.(this.projections(lobby));
      try { await this.runComputers(lobby); }
      catch (error) { direct.push({ type: "error", code: "computer", message: error instanceof Error ? error.message : "Computer could not finish its decision. Reconnect to retry." }); }
    }
    if (lobby) direct.push({ type: "lobby", lobby: this.lobbyView(lobby, session.token) });
    // Existing seats need the updated room metadata too: setup automation waits
    // for both humans, and an observation alone does not update that seat list.
    const lobbyUpdates = lobby && ["joinLobby", "acknowledge", "submitDeck", "selectOpening"].includes(message.type)
      ? lobby.seats.filter(seat => seat.controller === "human" && seat.token !== session.token)
        .map(seat => ({ token: seat.token, message: { type: "lobby" as const, lobby: this.lobbyView(lobby, seat.token) } })) : [];
    return { direct, projections: lobby ? [...this.projections(lobby), ...lobbyUpdates] : [] };
  }

  private handleSocial(
    token: string,
    message: Extract<
      ClientMessage,
      | { type: "voiceCall" }
      | { type: "sendChat" }
      | { type: "voiceReady" }
      | { type: "voiceLeave" }
      | { type: "voiceSignal" }
      | { type: "voiceSpeaking" }
      | { type: "voiceMute" }
    >,
  ): GatewayResult {
    const lobby = this.lobbyFor(token);
    const seat = lobby?.seats.find((entry) => entry.token === token);
    if (!lobby?.matchId || !lobby.engine || !seat || seat.controller !== "human") {
      return {
        direct: [{ type: "chatError", code: "match", message: "No active human seat for chat/voice.", clientMsgId: message.type === "sendChat" ? message.clientMsgId : undefined }],
        projections: [],
      };
    }
    if (message.matchId !== lobby.matchId) {
      return {
        direct: [{ type: "chatError", code: "match", message: "Match mismatch.", clientMsgId: message.type === "sendChat" ? message.clientMsgId : undefined }],
        projections: [],
      };
    }
    if (message.type === "voiceLeave") {
      // Leaving is always allowed, also after the table stopped being chat eligible.
      return { direct: [], projections: this.tableCall(lobby).delete(seat.seatId) ? this.voicePeerProjections(lobby) : [] };
    }
    if (!this.humanChatEligible(lobby) && !(message.type === "voiceCall" && ["leave","decline"].includes(message.op))) {
      return {
        direct: [{ type: "chatError", code: "lobby", message: "Chat and voice need at least two human seats.", clientMsgId: message.type === "sendChat" ? message.clientMsgId : undefined }],
        projections: [],
      };
    }

    if (message.type === "sendChat") {
      const channel = message.channel;
      if (channel !== "all" && typeof channel === "object" && "dm" in channel) {
        const target = lobby.seats.find((entry) => entry.seatId === channel.dm);
        if (!target || target.controller !== "human") {
          return { direct: [{ type: "chatError", code: "target", message: "Cannot message that seat.", clientMsgId: message.clientMsgId }], projections: [] };
        }
        if (target.seatId === seat.seatId) {
          return { direct: [{ type: "chatError", code: "target", message: "Cannot DM yourself.", clientMsgId: message.clientMsgId }], projections: [] };
        }
      } else if (channel !== "all") {
        return { direct: [{ type: "chatError", code: "channel", message: "Unknown chat channel.", clientMsgId: message.clientMsgId }], projections: [] };
      }
      const pushed = lobby.chat.push(lobby.matchId, seat.seatId, channel, message.text, message.clientMsgId);
      if ("error" in pushed) {
        return { direct: [{ type: "chatError", code: "reject", message: pushed.error, clientMsgId: message.clientMsgId }], projections: [] };
      }
      const payload: ServerMessage = { type: "chatMessage", message: pushed };
      const recipients =
        channel === "all"
          ? lobby.seats.filter((entry) => entry.controller === "human")
          : lobby.seats.filter(
              (entry) => entry.controller === "human" && (entry.seatId === seat.seatId || entry.seatId === channel.dm),
            );
      return {
        direct: [],
        projections: recipients.map((entry) => ({ token: entry.token, message: payload })),
      };
    }

    const room=this.privateVoiceRoom(lobby);
    if(message.type==="voiceCall"){
      try{
        const prior=room.forSeat(seat.seatId);
        const call=room.update(seat.seatId,message.op,lobby.seats.filter(s=>s.controller==="human").map(s=>s.seatId),message.toSeatId,message.callId);
        // Repeating Leave for an older ended call must not interrupt a new
        // invitation/call, alter its mute state, or publish a stale End notice.
        if(call.status==="ended"&&prior?.callId!==call.callId)return {direct:[],projections:[]};
        if(prior?.callId!==call.callId||prior.status!==call.status){
          lobby.voiceMuted.set(call.fromSeatId,true);
          if(call.status!=="invited")lobby.voiceMuted.set(call.toSeatId,true);
        }
        return {direct:[],projections:[...this.privateCallNotices(lobby,call),...this.voicePeerProjections(lobby),...(call.status==="active"?this.voicePeerProjections(lobby,call.callId,call.fromSeatId):[])]};
      }catch(error){return {direct:[{type:"error",code:`voice-call-${message.op}`,message:error instanceof Error?error.message:"Private voice is unavailable."}],projections:[]};}
    }
    const scope=message.callId;
    // A new tab may reconnect while another socket for this seat keeps a call
    // alive. Restore only its own consented scope, never silently join table.
    const restoredCall=message.type==="voiceReady"&&!scope?room.forSeat(seat.seatId):undefined;
    const restoredNotice:ServerMessage[]=restoredCall?[{type:"voiceCall",matchId:lobby.matchId,...restoredCall}]:[];
    if(restoredCall&&!room.inTable(seat.seatId))return {direct:restoredNotice,projections:[]};
    let recipients:SeatRecord[];
    try{
      const ids=scope?room.peers(seat.seatId,scope):lobby.seats.filter(entry=>entry.controller==="human"&&room.inTable(entry.seatId)).map(entry=>entry.seatId);
      if(!ids.includes(seat.seatId))throw new Error("Finish the private call before joining table voice.");
      recipients=lobby.seats.filter(entry=>entry.controller==="human"&&ids.includes(entry.seatId));
    }catch(error){return {direct:[{type:"error",code:"voice-call",message:error instanceof Error?error.message:"Private voice is unavailable."}],projections:[]};}
    if(message.type==="voiceReady"){
      if(!scope)this.tableCall(lobby).add(seat.seatId);
      const updates=this.voicePeerProjections(lobby,scope,seat.seatId);
      return {direct:[...restoredNotice,...updates.filter(entry=>entry.token===token).map(entry=>entry.message)],projections:updates.filter(entry=>entry.token!==token)};
    }
    if(message.type==="voiceSignal"){
      const target=recipients.find(entry=>entry.seatId===message.toSeatId&&entry.seatId!==seat.seatId);
      if(!target)return {direct:[{type:"error",code:scope?"voice-call":"voice",message:"Invalid voice peer."}],projections:[]};
      return {direct:[],projections:[{token:target.token,message:{type:"voiceSignal",matchId:lobby.matchId,fromSeatId:seat.seatId,signal:message.signal,...(scope?{callId:scope}:{})}}]};
    }
    if(message.type==="voiceSpeaking")return {direct:[],projections:recipients.map(entry=>({token:entry.token,message:{type:"voiceSpeaking",matchId:lobby.matchId!,seatId:seat.seatId,speaking:Boolean(message.speaking),...(scope?{callId:scope}:{})}}))};
    lobby.voiceMuted.set(seat.seatId,Boolean(message.muted));
    return {direct:[],projections:recipients.map(entry=>({token:entry.token,message:{type:"voiceMute",matchId:lobby.matchId!,seatId:seat.seatId,muted:Boolean(message.muted),...(scope?{callId:scope}:{})}}))};
  }

  private privateVoiceRoom(lobby:LobbyRecord):PrivateVoiceCalls{
    let room=this.privateVoiceRooms.get(lobby);if(!room){room=new PrivateVoiceCalls(()=>randomUUID());this.privateVoiceRooms.set(lobby,room);}return room;
  }
  private privateCallNotices(lobby:LobbyRecord,call:PrivateVoiceCall):GatewayResult["projections"]{
    return lobby.seats.filter(seat=>seat.controller==="human"&&[call.fromSeatId,call.toSeatId].includes(seat.seatId)).map(seat=>({token:seat.token,message:{type:"voiceCall",matchId:lobby.matchId!,...call}}));
  }
  private voicePeerProjections(lobby:LobbyRecord,callId?:string,scopeSeat?:string):GatewayResult["projections"]{
    const room=this.privateVoiceRoom(lobby),humans=lobby.seats.filter(seat=>seat.controller==="human");
    const ids=callId?room.peers(scopeSeat??"",callId):humans.filter(seat=>room.inTable(seat.seatId)).map(seat=>seat.seatId);
    // The whole table sees the table-call roster; only seats that joined are peers.
    const joined=this.tableCall(lobby),recipients=humans.filter(seat=>ids.includes(seat.seatId));
    const peers=recipients.filter(seat=>callId||joined.has(seat.seatId)).map(seat=>({seatId:seat.seatId,muted:lobby.voiceMuted.get(seat.seatId)??false}));
    return recipients.map(seat=>({token:seat.token,message:{type:"voicePeer",matchId:lobby.matchId!,peers,iceServers:this.iceServers,you:seat.seatId,...(callId?{callId}:{})}}));
  }
  private tableCall(lobby:LobbyRecord):Set<string>{
    let seats=this.tableCalls.get(lobby);if(!seats){seats=new Set();this.tableCalls.set(lobby,seats);}return seats;
  }
  /** The table-call roster for one seat, so a client that has not joined still sees who is in the call. */
  private tableCallRoster(lobby:LobbyRecord,seat:SeatRecord):ServerMessage[]{
    if(seat.controller!=="human")return [];
    return this.voicePeerProjections(lobby).filter(entry=>entry.token===seat.token).map(entry=>entry.message);
  }
  /** Only the last socket for this authenticated seat should call this hook. */
  disconnectSocial(token:string):GatewayResult{
    const lobby=this.lobbyFor(token),seat=lobby?.seats.find(entry=>entry.token===token);
    if(!lobby?.matchId||!seat)return {direct:[],projections:[]};
    const left=this.tableCall(lobby).delete(seat.seatId);
    const changed=this.privateVoiceRoom(lobby).disconnect(seat.seatId);
    for(const call of changed){lobby.voiceMuted.set(call.fromSeatId,true);lobby.voiceMuted.set(call.toSeatId,true);}
    return {direct:[],projections:changed.length||left?[...changed.flatMap(call=>this.privateCallNotices(lobby,call)),...this.voicePeerProjections(lobby)]:[]};
  }

  private humanChatEligible(lobby: LobbyRecord): boolean {
    if (lobby.lab) return false;
    return lobby.seats.filter((seat) => seat.controller === "human").length >= 2 && lobby.engine?.state.status === "playing";
  }

  /** Lab commands follow the viewed seat. Other tables follow the token's own seat. */
  private actingSeat(lobby: LobbyRecord, token: string): SeatRecord | undefined {
    if (lobby.lab && lobby.engine?.state.labViewSeat) {
      const active = lobby.seats.find((entry) => entry.seatId === lobby.engine?.state.labViewSeat && entry.token === token);
      if (active) return active;
    }
    return lobby.seats.find((entry) => entry.token === token);
  }

  private findByCode(code: string): LobbyRecord | undefined {
    const id = this.codeLobby.get(code.trim().toUpperCase());
    return id ? this.lobbies.get(id) : undefined;
  }

  private async createLab(token: string, message: Extract<ClientMessage, { type: "createLab" }>): Promise<LobbyRecord> {
    if (this.tokenLobby.has(token)) throw new Error("Leave the current table before opening a mechanic lab.");
    const races = message.races;
    if (!races || races.length !== 2) throw new Error("A mechanic lab needs two seats.");
    const [race1, race2] = [assertPlayableRace(races[0]), assertPlayableRace(races[1])];
    const resolved: LabPlacement[] = (message.placements ?? []).map((placement) => {
      const summary = summarizeMechanic(placement.definitionId);
      if (!summary.placeable || !summary.playableDefinitionId) {
        throw new Error(summary.placeableReason || `${placement.definitionId} cannot be placed.`);
      }
      return {
        key: placement.key,
        definitionId: summary.playableDefinitionId,
        seatId: placement.seatId,
        zone: placement.zone,
        hostKey: placement.hostKey,
      };
    });
    const subject = message.subjectId ? summarizeMechanic(message.subjectId) : null;
    const note = subject?.found
      ? `${subject.name}: ${subject.behaviorId ?? (subject.placeable ? "vanilla" : "no behavior")} · ${subject.coverage}`
      : "Mechanic lab";
    const seats: SeatRecord[] = [
      { token, seatId: "seat-1", displayName: race1, race: race1, designations: [], controller: "human", acknowledged: true, deck: null },
      { token, seatId: "seat-2", displayName: race2, race: race2, designations: [], controller: "human", acknowledged: true, deck: null },
    ];
    const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY, { cardSemanticsHash: "sample-enabled" });
    const setups: FactionSetup[] = seats.map((seat) => ({
      seatId: seat.seatId,
      race: seat.race,
      factionId: `${seat.race.toLowerCase()}-${seat.seatId}`,
      designations: seat.designations,
      displayName: seat.displayName,
    }));
    const matchId = randomUUID();
    const engine = new Engine(matchId, manifest, setups, 11, { catalog: catalogMap(), lab: true });
    const install = { extraInfluence: message.extraInfluence, note, placements: resolved };
    engine.installLab(install);
    this.selectMatchAuthority(engine);
    this.record?.(engine, seats);
    const lobby: LobbyRecord = {
      id: randomUUID(),
      seats,
      engine,
      matchId,
      privateCode: null,
      practice: false,
      lab: true,
      chat: new ChatRoom(),
      voiceMuted: new Map(),
    };
    this.lobbies.set(lobby.id, lobby);
    this.tokenLobby.set(token, lobby.id);
    await this.persist(lobby);
    return lobby;
  }

  private createLobby(
    token: string,
    displayName: string,
    raceInput: string,
    designationsInput: readonly string[] | undefined,
    practice: boolean,
    privateRoom: boolean,
    capacity?: number,
    humanDeckId?: string,
  ): LobbyRecord {
    if (capacity !== undefined && (!Number.isInteger(capacity) || capacity < 2 || capacity > MAX_MULTIPLAYER_PLAYERS)) throw new Error(`Choose 2–${MAX_MULTIPLAYER_PLAYERS} players.`);
    const claim=humanDeckId?deckFactionClaim(humanDeckId,this.decks):undefined;
    const race = assertPlayableRace(claim?.race??raceInput);
    const designations = normalizeDesignations(claim?.designations??designationsInput, PHASE3_SELECTION);
    const seats: SeatRecord[] = [
      { token, seatId: "seat-1", displayName, race, designations, humanDeckId, controller: "human", acknowledged: false, deck: null,
        deckName: humanDeckId ? this.decks.get(humanDeckId)?.title : undefined },
    ];
    if (practice) {
      const computerRace = race === "Human" ? "Narn" : "Human";
      seats.push({
        token: `computer-${randomUUID()}`,
        seatId: "seat-2",
        displayName: "Scripted seat",
        race: computerRace,
        designations: [],
        controller: "computer",
        acknowledged: true,
        deck: defaultDeck(computerRace),
      });
    }
    const privateCode = practice ? null : shortCode();
    void privateRoom; // Human lobbies remain private join-code rooms.
    const lobby: LobbyRecord = {
      id: randomUUID(),
      capacity: capacity ?? 2, manualStart: capacity !== undefined, rosterLocked: false,
      seats,
      engine: null,
      matchId: null,
      privateCode,
      practice,
      lab: false,
      chat: new ChatRoom(),
      voiceMuted: new Map(),
    };
    this.lobbies.set(lobby.id, lobby);
    for (const seat of seats) this.tokenLobby.set(seat.token, lobby.id);
    if (privateCode) this.codeLobby.set(privateCode, lobby.id);
    if (practice) this.ensureEngine(lobby);
    return lobby;
  }

  private selectFactionDeck(lobby:LobbyRecord,seat:SeatRecord,id:string):void {
    const claim=deckFactionClaim(id,this.decks),candidate={...seat,race:claim.race,designations:[...claim.designations],
      ...(seat.controller==="human"?{humanDeckId:id}:{computerDeckId:id})};
    const selected=loadDeck(id,lobby.seats.filter(other=>other!==seat).map(other=>other.race),this.decks);
    assertFactionSeat(candidate,lobby.seats.filter(other=>other!==seat),this.decks);
    Object.assign(seat,candidate,{deck:null,deckName:selected.saved.title,openingRecipe:undefined,acknowledged:seat.controller==="computer"});
    if(seat.controller==="computer")seat.displayName=`Computer · ${claim.factionLabel}`;
  }

  private ensureEngine(lobby: LobbyRecord): void {
    if (lobby.engine || lobby.seats.length < 2 || lobby.manualStart && !lobby.rosterLocked) return;
    for(const seat of lobby.seats)assertFactionSeat(seat,lobby.seats.filter(other=>other!==seat),this.decks);
    const selectedDecks=lobby.seats.flatMap(seat=>seat.computerDeckId||seat.humanDeckId?[{seat,selected:loadDeck((seat.computerDeckId??seat.humanDeckId)!,lobby.seats.filter(s=>s!==seat).map(s=>s.race),this.decks,true)}]:[]);
    const manifest = resolvePackages([...new Set([...PHASE3_SELECTION,...selectedDecks.flatMap(d=>d.selected.saved.requiredPackages)])], PRODUCT_REGISTRY, { cardSemanticsHash: "sample-enabled" });
    const setups: FactionSetup[] = lobby.seats.map((seat) => ({
      seatId: seat.seatId,
      race: seat.race,
      factionId: `${seat.race.toLowerCase()}-${seat.seatId}`,
      designations: seat.designations,
      displayName: seat.displayName,
    }));
    const matchId = randomUUID();
    if (selectedDecks.some(({ selected }) => !bundledDecks.get(selected.saved.id))) {
      const preview = new Engine(matchId, manifest, setups, 11, { catalog: catalogMap() });
      for (const { seat, selected } of selectedDecks) {
        function apply(kind: string, args?: Record<string, unknown>) {
          const result = preview.apply(seat.seatId, { matchId, kind, commandId: `${seat.seatId}-${kind}`, expectedVersion: preview.state.version, args: args ?? {} });
          if (!result.ok) throw new Error(`${selected.saved.title}: ${result.error?.message ?? "Invalid setup."}`);
        }
        apply("acknowledge");
        apply("submitDeck", { deck: selected.deck });
        apply("selectOpening", savedOpening(preview, seat.seatId, selected));
      }
      if (selectedDecks.some(({ seat }) => !preview.state.openingsSelected[seat.seatId]))
        throw new Error("The saved decks require an additional setup choice.");
    }
    for(const {seat,selected} of selectedDecks){
      seat.deck = selected.deck;
      seat.deckName = selected.saved.title;
      seat.deckSelectionId = selected.saved.id;
      seat.openingRecipe = {ambassadorDefinitionId:selected.ambassador,otherDefinitionIds:selected.opening,secondaryDefinitionId:selected.secondary};
    }
    // Production tables get private entropy; the deterministic kernel persists
    // its RNG state so existing snapshots and replays retain their own sequence.
    const engine = new Engine(matchId, manifest, setups, randomInt(0x100000000), { catalog: catalogMap() });
    engine.state.privateRandom = { algorithm: "hmac-sha256-counter-v1", key: randomBytes(32).toString("hex"), counter: 0 };
    this.selectMatchAuthority(engine);
    this.record?.(engine, lobby.seats);
    const applySetup = (seat: SeatRecord, kind: string, args?: Record<string, unknown>) => {
      const result = engine.apply(seat.seatId, this.makeCommand(engine, kind, args));
      if (this.matchAuthority && !result.ok) throw new Error(result.error?.message ?? "Could not prepare the seat.");
    };
    for (const seat of lobby.seats) {
      if (seat.controller === "computer") {
        const promptConflictInfluence = seat.openingRecipe?.ambassadorDefinitionId === "owner:1692" && Boolean(seat.computerPlayerId);
        applySetup(seat, "setPreference", { autoDeclineOptional: true, ...(promptConflictInfluence ? { promptConflictInfluence: true } : {}) });
      }
      if (seat.acknowledged) applySetup(seat, "acknowledge");
      if (seat.deck && seat.acknowledged) applySetup(seat, "submitDeck", { deck: seat.deck });
      if (seat.controller === "computer" && seat.deck) {
        const selected=selectedDecks.find(d=>d.seat===seat)?.selected;
        if(selected){
          const result=engine.apply(seat.seatId,this.makeCommand(engine,"selectOpening",savedOpening(engine, seat.seatId, selected)));if(!result.ok)throw new Error(result.error?.message??"Invalid computer opening");
        }else this.chooseOpening(engine, seat.seatId, seat.race);
      }
    }
    lobby.engine = engine;
    lobby.matchId = matchId;
  }

  private chooseOpening(engine: Engine, seatId: string, race: string): void {
    const owned = Object.values(engine.state.instances).filter((card) => card.ownerSeat === seatId && card.zone === "submitted");
    const ambassador = owned.find(
      (card) => catalogMap().get(card.definitionId)?.startingAmbassador && catalogMap().get(card.definitionId)?.printedRace === race,
    );
    const character = owned.find((card) => catalogMap().get(card.definitionId)?.primaryType === "character" && card !== ambassador);
    const fleet = owned.find((card) => catalogMap().get(card.definitionId)?.primaryType === "fleet");
    const event = owned.find((card) => catalogMap().get(card.definitionId)?.primaryType === "event");
    if (!ambassador || !character || !fleet || !event) throw new Error(`No legal default opening for ${race}. Choose a compatible computer deck.`);
    const args: Record<string, unknown> = { ambassadorId: ambassador.id, otherIds: [character.id, fleet.id, event.id] };
    if (race === "Non-Aligned") {
      const secondary = owned.find(
        (card) =>
          card !== ambassador &&
          catalogMap().get(card.definitionId)?.startingAmbassador &&
          catalogMap().get(card.definitionId)?.printedRace === "Non-Aligned" &&
          catalogMap().get(card.definitionId)?.species[0] !== catalogMap().get(ambassador.definitionId)?.species[0],
      );
      if (secondary) args.secondaryAmbassadorId = secondary.id;
    }
    const result=engine.apply(seatId, this.makeCommand(engine, "selectOpening", args));
    if(!result.ok)throw new Error(result.error?.message??`Could not select the ${race} opening.`);
  }

  private lobbyCommand(lobby: LobbyRecord, message: ClientMessage, seatId: string): MatchCommand {
    if (message.type === "acknowledge") return this.makeCommand(lobby.engine!, "acknowledge");
    if (message.type === "submitDeck") return this.makeCommand(lobby.engine!, "submitDeck", { deck: lobby.seats.find(seat => seat.seatId === seatId)?.deck ?? message.deck });
    if (message.type === "selectOpening") {
      return this.makeCommand(lobby.engine!, "selectOpening", {
        ambassadorId: message.ambassadorId,
        otherIds: message.otherIds,
        secondaryAmbassadorId: message.secondaryAmbassadorId,
      });
    }
    throw new Error(`Unsupported lobby command for ${seatId}.`);
  }

  /** Measurement only (served when B5_MEASURE_GAMES is set; tools/measure): plays a saved match with
   * every seat on the default computer player, through the same authority, recorder, persistence and
   * computer loop as a table. The digest of the final state shows whether two runs decided alike. */
  async measureGame(saved: Engine["state"], decisions = 1024): Promise<{ matchId: string; version: number; status: string; digest: string; error?: string }> {
    // The recorder needs a UUID; some setups (the ten-seat ones) carry a plain name. The id is only a label,
    // so a fixed UUID made from it keeps every run of the same setup alike.
    const hex = createHash("sha256").update(saved.matchId).digest("hex");
    const state = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(saved.matchId) ? saved
      : { ...saved, matchId: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}` };
    const player = this.computerPlayers.get(DEFAULT_PLAYER_ID);
    const seats: SeatRecord[] = state.factions.map(faction => ({ token: `computer-${randomUUID()}`, seatId: faction.seatId,
      displayName: faction.displayName, race: faction.race, designations: faction.designations, controller: "computer",
      computerPolicy: "heuristic", computerPlayerId: player.definition.id, computerPlayerHash: player.hash, acknowledged: true, deck: null }));
    const engine = new Engine(state.matchId, state.manifest, [], 1, { catalog: catalogMap() }, state);
    this.selectMatchAuthority(engine);
    this.record?.(engine, seats);
    const lobby: LobbyRecord = { id: randomUUID(), seats, engine, matchId: state.matchId, privateCode: null, practice: true, lab: false,
      chat: new ChatRoom(), voiceMuted: new Map() };
    this.lobbies.set(lobby.id, lobby);
    for (const seat of seats) this.tokenLobby.set(seat.token, lobby.id);
    let error: string | undefined;
    try { await this.runComputers(lobby, decisions); } catch (failure) { error = failure instanceof Error ? failure.message : String(failure); }
    return { matchId: state.matchId, version: engine.state.version, status: engine.state.status,
      digest: createHash("sha256").update(JSON.stringify(engine.state)).digest("hex"), error };
  }

  private async runComputers(lobby: LobbyRecord, decisions = 1024): Promise<void> {
    const running = this.computerRuns.get(lobby);
    if (running) return running;
    const run = this.advanceComputers(lobby, decisions);
    this.computerRuns.set(lobby, run);
    try { await run; } finally { this.computerRuns.delete(lobby); }
  }

  private async advanceComputers(lobby: LobbyRecord, decisions = 1024): Promise<void> {
    const engine = lobby.engine;
    if (!engine) return;
    if (engine.state.tutorial && engine.state.tutorial.stage !== "complete") return;
    const attemptedNegotiations=new Set<string>();
    for (let guard = 0; guard < decisions; guard += 1) {
      // Let committed receipts and recipient projections reach the socket before
      // starting another synchronous search/apply cycle. Read authority afterwards.
      await new Promise<void>(resolve => setImmediate(resolve));
      // Negotiation replies are private, out-of-band commands: a human may own
      // the ordinary action choice while a computer owes a draft response.
      let replied=false;
      if(engine.state.monitoredDeals?.drafts.length){
        for(const participant of lobby.seats){
          if(participant.controller!=="computer")continue;
          const reply=monitoredNegotiationReply(engine.project(participant.seatId));
          if(!reply)continue;
          const key=`${participant.seatId}:${String(reply.args.contextId)}:${String(reply.args.revision??reply.args.expectedRevision)}:${reply.args.op}`;
          if(attemptedNegotiations.has(key))continue;
          attemptedNegotiations.add(key);
          const result=await this.command(engine,participant.seatId,{...reply,matchId:engine.state.matchId,commandId:`computer-negotiation-${engine.state.version}-${guard}`});
          if(result.ok){await this.persist(lobby);this.publish?.(this.projections(lobby));replied=true;break;}
        }
      }
      if(replied)continue;
      const pending = engine.state.pending;
      if (!pending) return;
      const seat = lobby.seats.find((entry) => entry.seatId === pending.chooserSeat);
      if (!seat || seat.controller !== "computer") return;
      let agent = this.computerAgents.get(seat);
      if (!agent) {
        agent = seat.computerPolicy === "heuristic" ? this.computerPlayers.create(seat.computerPlayerId ?? DEFAULT_PLAYER_ID, catalogMap().values(), seat.computerPlayerHash) : new LegalPassAgent();
        this.computerAgents.set(seat, agent);
      }
      // The current planner searches in Rust when Rust holds the match; anything it cannot yet
      // answer falls back to the TypeScript player below.
      const native=this.matchAuthority&&agent.agentType==="turn-planning"&&this.computerPlayers.get(seat.computerPlayerId??DEFAULT_PLAYER_ID).definition.policy===DEFAULT_PLAYER_ID
        ?this.matchAuthority:undefined;
      const observationStarted=performance.now();
      // A Rust search reads no planning packet; the TypeScript fallback builds one only when it runs.
      const observed=agent.agentType==="turn-planning"&&!native?engine.observeWithPlanningState(seat.seatId):undefined;
      const observation=observed?.observation??engine.project(seat.seatId);
      const observationElapsedMs=performance.now()-observationStarted;
      const decisionStarted=performance.now();
      const searched = await native?.decide(engine, seat.seatId, { maxSteps: 192, deadlineMs: 1000, ...(MEASURE_UNTIMED ? { untimed: true } : {}) }).catch(error => {
        console.warn("Rust computer player fell back to TypeScript:", String(error));
        return undefined;
      });
      const decision = searched ?? await agent.decide(structuredClone({
        observation,
        planningState: (agent.agentType==="turn-planning"?observed??engine.observeWithPlanningState(seat.seatId):undefined)?.planningState,
        decision: observation.pending?.decision ?? null,
        rememberedEvents: observation.log,
        budget: { maxSteps: agent.agentType === "turn-planning" ? 192 : 10, deadlineMs: 1000 },
      }));
      const decisionElapsedMs=performance.now()-decisionStarted;
      const current = engine.decisionStamp();
      if (current.version !== observation.version || current.decisionId !== observation.pending?.decisionId) continue;
      const applyStarted=performance.now();
      const result = await this.command(engine, seat.seatId, {
        ...decision.command,
        commandId: `computer-${engine.state.version}-${guard}`,
        matchId: engine.state.matchId,
      });
      const applyElapsedMs=performance.now()-applyStarted;
      if(process.env.B5_COMPUTER_DIAGNOSTICS_DIR){
        try{
          await recordComputerDiagnostics(process.env.B5_COMPUTER_DIAGNOSTICS_DIR,{matchId:engine.state.matchId,seat:seat.seatId,policy:seat.computerPlayerId,
            version:observation.version,decisionId:observation.pending?.decisionId,turn:observation.turn,kind:observation.pending?.decision?.kind,
            selected:decision.command.args.optionIds,commandKind:decision.command.kind,elapsedMs:decisionElapsedMs,observationElapsedMs,applyElapsedMs,accepted:result.ok,
            inspection:"inspectDiagnostics" in agent&&typeof agent.inspectDiagnostics==="function"?agent.inspectDiagnostics():undefined});
        }catch(error){console.warn("Computer diagnostics could not be written:",String(error));}
      }
      // Another seat's command may have run first while this one waited its turn.
      if (result.error?.code === "stale-version") continue;
      if (!result.ok) throw new Error(`Computer decision rejected: ${result.error?.message ?? "Unknown error"}. Reconnect to retry.`);
      await this.persist(lobby);
      this.publish?.(this.projections(lobby));
    }
    if (lobby.seats.some(seat => seat.controller === "computer" && seat.seatId === engine.state.pending?.chooserSeat))
      throw new Error("Computer reached its decision limit. Reconnect to continue.");
  }

  private async persist(lobby: LobbyRecord): Promise<void> {
    if (!lobby.engine || !lobby.matchId) return;
    const seats: PersistedLobbySeat[] = lobby.seats.map((seat) => ({
      token: seat.token,
      seatId: seat.seatId,
      displayName: seat.displayName,
      race: seat.race,
      designations: seat.designations,
      controller: seat.controller,
      computerPolicy: seat.computerPolicy,
      computerPlayerId: seat.computerPlayerId,
      computerPlayerHash: seat.computerPlayerHash,
      computerDeckId: seat.computerDeckId,
      humanDeckId: seat.humanDeckId,openingRecipe:seat.openingRecipe,
      deckSelectionId: seat.deckSelectionId, deckName: seat.deckName, resolvedDeck: seat.deckSelectionId ? seat.deck ?? undefined : undefined,
    }));
    await this.store.save({
      matchId: lobby.matchId,
      version: lobby.engine.state.version,
      snapshot: lobby.engine.snapshot(),
      lobbyId: lobby.id,
      seats,
      privateCode: lobby.privateCode,
    });
    await this.store.append(lobby.matchId, lobby.engine.state.sequence, { version: lobby.engine.state.version });
  }

  /**
   * Restore a match into memory (process restart / reconnect).
   * Rebuilds lobby seats and session rows from the persisted roster.
   */
  async resume(matchId: string): Promise<boolean> {
    const existing = [...this.lobbies.values()].find((entry) => entry.matchId === matchId);
    if (existing?.engine) {
      const saved = await this.store.load(matchId);
      if (!saved) return false;
      // An in-memory authority may already contain an archived action that had
      // not reached the recovery store. Never roll that accepted action back.
      return existing.engine.state.version >= saved.version;
    }
    const saved = await this.store.load(matchId);
    if (!saved?.lobbyId || !saved.seats?.length) return false;
    return this.hydrateLobby(saved);
  }

  async resumeByPrivateCode(code: string): Promise<boolean> {
    if (!this.store.loadByPrivateCode) return false;
    const saved = await this.store.loadByPrivateCode(code);
    if (!saved) return false;
    if ([...this.lobbies.values()].some((lobby) => lobby.matchId === saved.matchId)) return true;
    return this.hydrateLobby(saved);
  }

  private async rebindToken(token: string): Promise<void> {
    if (this.sessions.has(token) && this.tokenLobby.has(token)) return;
    for (const lobby of this.lobbies.values()) {
      const seat = lobby.seats.find((entry) => entry.token === token);
      if (seat) {
        this.ensureSession(token, seat.displayName);
        this.tokenLobby.set(token, lobby.id);
        return;
      }
    }
    // Cold start: scan store is not indexed by token; client must requestSnapshot with matchId.
  }

  private async hydrateLobby(saved: NonNullable<Awaited<ReturnType<MatchStore["load"]>>>): Promise<boolean> {
    if (!saved.lobbyId || !saved.seats?.length) return false;
    for (const seat of saved.seats) if (seat.computerPolicy === "heuristic") this.computerPlayers.get(seat.computerPlayerId ?? DEFAULT_PLAYER_ID, seat.computerPlayerHash);
    const seats: SeatRecord[] = saved.seats.map((seat) => ({
      token: seat.token,
      seatId: seat.seatId,
      displayName: seat.displayName,
      race: seat.race,
      designations: seat.designations ?? [],
      controller: seat.controller,
      computerPolicy: seat.computerPolicy,
      computerPlayerId: seat.computerPlayerId,
      computerPlayerHash: seat.computerPlayerHash,
      computerDeckId: seat.computerDeckId,
      humanDeckId: seat.humanDeckId,openingRecipe:seat.openingRecipe,
      deckSelectionId: seat.deckSelectionId, deckName: seat.deckName,
      acknowledged: saved.snapshot.acknowledged[seat.seatId] === true,
      deck: saved.snapshot.submittedDeckLists?.[seat.seatId] ?? seat.resolvedDeck ?? null,
    }));
    const lobby: LobbyRecord = {
      id: saved.lobbyId,
      seats,
      engine: null,
      matchId: saved.matchId,
      privateCode: saved.privateCode ?? null,
      practice: !saved.privateCode && seats.some((seat) => seat.controller === "computer"),
      lab: false,
      chat: new ChatRoom(),
      voiceMuted: new Map(),
    };
    const manifest = saved.snapshot.manifest;
    const setups: FactionSetup[] = seats.map((seat) => ({
      seatId: seat.seatId,
      race: seat.race,
      factionId: `${seat.race.toLowerCase()}-${seat.seatId}`,
      designations: seat.designations,
      displayName: seat.displayName,
    }));
    const engine = new Engine(saved.matchId, manifest, setups, 11, { catalog: catalogMap() });
    engine.restore(saved.snapshot);
    this.selectMatchAuthority(engine);
    this.record?.(engine, seats);
    lobby.engine = engine;
    lobby.lab = engine.state.lab === true;
    this.lobbies.set(lobby.id, lobby);
    for (const seat of seats) {
      this.tokenLobby.set(seat.token, lobby.id);
      this.ensureSession(seat.token, seat.displayName);
    }
    if (lobby.privateCode) this.codeLobby.set(lobby.privateCode, lobby.id);
    if (engine.state.version > saved.version) await this.persist(lobby);
    return engine.state.version >= saved.version;
  }

  private projections(lobby: LobbyRecord): Array<{ token: string; message: ServerMessage }> {
    if (!lobby.engine || !lobby.matchId) return [];
    if (lobby.lab) {
      const seatId = lobby.engine.state.labViewSeat ?? lobby.seats[0]?.seatId;
      const token = lobby.seats.find((seat) => seat.seatId === seatId)?.token;
      if (!seatId || !token) return [];
      return [
        {
          token,
          message: {
            type: "projection",
            matchId: lobby.matchId,
            sequence: lobby.engine.state.sequence,
            observation: lobby.engine.project(seatId),
          },
        },
      ];
    }
    return lobby.seats
      .filter((seat) => seat.controller === "human")
      .map((seat) => ({
        token: seat.token,
        message: {
          type: "projection",
          matchId: lobby.matchId!,
          sequence: lobby.engine!.state.sequence,
          observation: tutorialObservation(lobby.engine!, seat.seatId),
          tutorial: tutorialView(lobby.engine!),
        },
      }));
  }

  private lobbyView(lobby: LobbyRecord, token: string): LobbyView {
    return {
      lobbyId: lobby.id,
      computerPlayers: !lobby.engine ? this.computerPlayers.list().map(p=>({id:p.id,title:p.title})) : undefined,
      computerDecks: !lobby.engine ? practiceDeckSummaries(this.decks).filter(d=>!d.unavailableReason).map(d=>{
        const claim=deckFactionClaim(d.id,this.decks);
        return {id:d.id,title:d.title,race:d.race,factionKey:claim.factionKey,factionLabel:claim.factionLabel};
      }) : undefined,
      capacity:lobby.capacity??lobby.seats.length,hostSeatId:lobby.seats[0]?.seatId,rosterLocked:Boolean(lobby.engine),
      status: lobby.engine?.state.status === "finished" ? "finished" : lobby.engine?.state.status === "playing" ? "playing" : "open",
      matchId: lobby.matchId,
      manifestHash: lobby.engine?.state.manifest.manifestHash ?? null,
      rulesTitle: lobby.engine?.state.tutorial ? "Published original · guided tutorial" : lobby.seats.some(seat => seat.computerPolicy === "heuristic") ? "Published original · saved deck modules" : "Published original + Phase 3 politics modules",
      privateCode: lobby.privateCode,
      practice: lobby.practice,
      lab: lobby.lab,
      labNote: lobby.lab ? lobby.engine?.state.labNote || "Mechanic lab" : null,
      unavailablePresets: [ENGINE_EDITION, CRUSADE_EXPANSION, TOURNAMENT_FORMAT, ALTERNATE_FACTION_POWER]
        .filter((preset) => preset.releaseStatus !== "reviewed")
        .map((preset) => ({
          id: preset.id,
          title: preset.title,
          reason: preset.blockedReason ?? preset.releaseStatus,
        })),
      seats: lobby.seats.map((seat) => ({
        seatId: seat.seatId,
        displayName: seat.displayName,
        race: seat.race,
        factionKey:seatFactionClaim(seat,this.decks).factionKey,factionLabel:seatFactionClaim(seat,this.decks).factionLabel,
        designations: seat.designations,
        deckReady: lobby.engine ? Boolean(lobby.engine.state.decksSubmitted[seat.seatId]) : Boolean(seat.deck || seat.humanDeckId),
        acknowledged: Boolean(lobby.engine?.state.acknowledged[seat.seatId]),
        controller: seat.controller,
        computerDeckId: seat.computerDeckId,deckTitle: seat.controller==="computer"||seat.token===token ? seat.deckName : undefined,
        humanDeckId:seat.token===token?seat.humanDeckId:undefined,openingRecipe:seat.token===token?seat.openingRecipe:undefined,
        computerPlayerId: seat.computerPlayerId,
        computerPlayerTitle: seat.computerPlayerId ? this.computerPlayers.get(seat.computerPlayerId, seat.computerPlayerHash).definition.title : undefined,
      })),
      you:
        lobby.lab && lobby.engine?.state.labViewSeat
          ? lobby.engine.state.labViewSeat
          : lobby.seats.find((seat) => seat.token === token)?.seatId ?? null,
      deckErrors: {},
    };
  }

  private requireLobby(token: string, lobbyId: string): LobbyRecord {
    const lobby = this.lobbies.get(lobbyId);
    if (!lobby || !lobby.seats.some((seat) => seat.token === token)) {
      throw new Error("You are not seated at this table.");
    }
    return lobby;
  }

  private lobbyFor(token: string): LobbyRecord | undefined {
    const id = this.tokenLobby.get(token);
    return id ? this.lobbies.get(id) : undefined;
  }

  private makeCommand(engine: Engine, kind: string, args: Record<string, unknown> = {}): MatchCommand {
    return { matchId: engine.state.matchId, commandId: randomUUID(), expectedVersion: engine.state.version, kind, args };
  }
}

export function defaultDeck(race: string): DeckList {
  if (race === "Human" || race === "Narn") return phase2DuelDeck(race);
  return starterDeck(race);
}
