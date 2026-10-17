import { randomUUID } from "node:crypto";
import {
  assertPlayableRace,
  catalogMap,
  normalizeDesignations,
  phase2DuelDeck,
  starterDeck,
} from "@b5/card-catalog";
import { Engine, LegalPassAgent } from "@b5/engine-kernel";
import type { ServerMessage } from "@b5/protocol";
import type { ClientMessage, LobbyView } from "@b5/protocol";
import type { DeckList, FactionSetup, MatchCommand } from "@b5/rules-api";
import { ALTERNATE_FACTION_POWER, CRUSADE_EXPANSION, ENGINE_EDITION, TOURNAMENT_FORMAT } from "@b5/rules-variants";
import { PHASE3_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";
import type { MatchStore, PersistedLobbySeat } from "./store";

interface SeatRecord {
  token: string;
  seatId: string;
  displayName: string;
  race: string;
  designations: string[];
  controller: "human" | "computer";
  acknowledged: boolean;
  deck: DeckList | null;
}

interface LobbyRecord {
  id: string;
  seats: SeatRecord[];
  engine: Engine | null;
  matchId: string | null;
  /** Short code for private 2-player rooms; null for practice. */
  privateCode: string | null;
  practice: boolean;
}

export interface GatewayResult {
  direct: ServerMessage[];
  projections: Array<{ token: string; message: ServerMessage }>;
}

function shortCode(): string {
  return randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase();
}

export class GameGateway {
  private sessions = new Map<string, { token: string; displayName: string }>();
  private lobbies = new Map<string, LobbyRecord>();
  private tokenLobby = new Map<string, string>();
  private codeLobby = new Map<string, string>();

  constructor(private readonly store: MatchStore) {}

  openSession(displayName: string, resumeToken?: string): { token: string } {
    const token = resumeToken && resumeToken.length > 0 ? resumeToken : randomUUID();
    this.sessions.set(token, { token, displayName });
    return { token };
  }

  /** Rebind a saved seat token after process restart (session row may be missing). */
  ensureSession(token: string, displayName: string): void {
    if (!this.sessions.has(token)) this.sessions.set(token, { token, displayName });
  }

  /** Test/acceptance hook: live engine for a seated token. */
  engineForSeat(token: string): Engine | null {
    return this.lobbyFor(token)?.engine ?? null;
  }

  async handle(token: string, message: ClientMessage): Promise<GatewayResult> {
    const direct: ServerMessage[] = [];
    if (message.type === "authenticate") {
      await this.rebindToken(message.token);
      if (!this.sessions.has(message.token)) {
        return { direct: [{ type: "error", code: "auth", message: "Unknown session." }], projections: [] };
      }
      const lobby = this.lobbyFor(message.token);
      const seatId = lobby?.seats.find((seat) => seat.token === message.token)?.seatId ?? message.token;
      const result: GatewayResult = { direct: [{ type: "session", token: message.token, seatId }], projections: [] };
      if (lobby) {
        result.direct.push({ type: "lobby", lobby: this.lobbyView(lobby, message.token) });
        if (lobby.matchId && lobby.engine) result.projections = this.projections(lobby);
      }
      return result;
    }
    const session = this.sessions.get(token);
    if (!session) {
      return { direct: [{ type: "error", code: "auth", message: "Authenticate before using the table." }], projections: [] };
    }
    if (message.type === "createLobby") {
      try {
        const lobby = this.createLobby(
          session.token,
          message.displayName || session.displayName,
          message.race,
          message.designations,
          Boolean(message.practice),
          Boolean(message.privateRoom),
        );
        direct.push({ type: "lobby", lobby: this.lobbyView(lobby, session.token) });
      } catch (error) {
        return {
          direct: [{ type: "error", code: "lobby", message: error instanceof Error ? error.message : "Could not create lobby." }],
          projections: [],
        };
      }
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
      if (lobby.seats.some((seat) => seat.token === session.token)) {
        return { direct: [{ type: "lobby", lobby: this.lobbyView(lobby, session.token) }], projections: this.projections(lobby) };
      }
      if (lobby.engine && lobby.engine.state.status === "playing") {
        return { direct: [{ type: "error", code: "lobby", message: "That match has already started." }], projections: [] };
      }
      if (lobby.seats.filter((seat) => seat.controller === "human").length >= 2) {
        return { direct: [{ type: "error", code: "lobby", message: "This private table is full (2 players)." }], projections: [] };
      }
      try {
        const race = assertPlayableRace(message.race);
        const designations = normalizeDesignations(message.designations, PHASE3_SELECTION);
        lobby.seats.push({
          token: session.token,
          seatId: `seat-${lobby.seats.length + 1}`,
          displayName: message.displayName,
          race,
          designations,
          controller: "human",
          acknowledged: false,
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
      if (message.type === "acknowledge") seat.acknowledged = true;
      if (message.type === "submitDeck") seat.deck = message.deck;
      const command = this.lobbyCommand(lobby, message, seat.seatId);
      const result = lobby.engine.apply(seat.seatId, command);
      if (!result.ok) {
        direct.push({ type: "commandResult", commandId: command.commandId, ok: false, error: result.error?.message, version: result.version });
      }
      await this.persist(lobby);
    } else if (message.type === "submitCommand") {
      const lobby = this.lobbyFor(session.token);
      if (!lobby?.engine) return { direct: [{ type: "error", code: "match", message: "No active match." }], projections: [] };
      const seat = lobby.seats.find((entry) => entry.token === session.token);
      if (!seat) return { direct: [{ type: "error", code: "auth", message: "You are not seated." }], projections: [] };
      const command = { ...message.command, args: { ...message.command.args } };
      delete command.args.actorId;
      const result = lobby.engine.apply(seat.seatId, command);
      direct.push({
        type: "commandResult",
        commandId: command.commandId,
        ok: result.ok,
        error: result.error?.message,
        version: result.version,
      });
      await this.persist(lobby);
      await this.runComputers(lobby);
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
      this.tokenLobby.set(session.token, lobby.id);
    } else if (message.type === "setPreference") {
      const lobby = this.lobbyFor(session.token);
      const seat = lobby?.seats.find((entry) => entry.token === session.token);
      if (!lobby?.engine || !seat) return { direct: [{ type: "error", code: "match", message: "No active match." }], projections: [] };
      lobby.engine.apply(seat.seatId, this.makeCommand(lobby.engine, "setPreference", { autoDeclineOptional: message.autoDeclineOptional }));
      await this.persist(lobby);
    }
    const lobby = this.lobbyFor(session.token);
    if (lobby) direct.push({ type: "lobby", lobby: this.lobbyView(lobby, session.token) });
    return { direct, projections: lobby ? this.projections(lobby) : [] };
  }

  private findByCode(code: string): LobbyRecord | undefined {
    const id = this.codeLobby.get(code.trim().toUpperCase());
    return id ? this.lobbies.get(id) : undefined;
  }

  private createLobby(
    token: string,
    displayName: string,
    raceInput: string,
    designationsInput: readonly string[] | undefined,
    practice: boolean,
    privateRoom: boolean,
  ): LobbyRecord {
    const race = assertPlayableRace(raceInput);
    const designations = normalizeDesignations(designationsInput, PHASE3_SELECTION);
    const seats: SeatRecord[] = [
      { token, seatId: "seat-1", displayName, race, designations, controller: "human", acknowledged: false, deck: null },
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
      seats,
      engine: null,
      matchId: null,
      privateCode,
      practice,
    };
    this.lobbies.set(lobby.id, lobby);
    for (const seat of seats) this.tokenLobby.set(seat.token, lobby.id);
    if (privateCode) this.codeLobby.set(privateCode, lobby.id);
    if (practice) this.ensureEngine(lobby);
    return lobby;
  }

  private ensureEngine(lobby: LobbyRecord): void {
    if (lobby.engine || lobby.seats.length < 2) return;
    const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY, { cardSemanticsHash: "sample-enabled" });
    const setups: FactionSetup[] = lobby.seats.map((seat) => ({
      seatId: seat.seatId,
      race: seat.race,
      factionId: `${seat.race.toLowerCase()}-${seat.seatId}`,
      designations: seat.designations,
      displayName: seat.displayName,
    }));
    const matchId = randomUUID();
    const engine = new Engine(matchId, manifest, setups, 11, { catalog: catalogMap() });
    lobby.engine = engine;
    lobby.matchId = matchId;
    for (const seat of lobby.seats) {
      if (seat.controller === "computer") {
        engine.apply(seat.seatId, this.makeCommand(engine, "setPreference", { autoDeclineOptional: true }));
      }
      if (seat.acknowledged) engine.apply(seat.seatId, this.makeCommand(engine, "acknowledge"));
      if (seat.deck) engine.apply(seat.seatId, this.makeCommand(engine, "submitDeck", { deck: seat.deck }));
      if (seat.controller === "computer" && seat.deck) this.chooseOpening(engine, seat.seatId, seat.race);
    }
  }

  private chooseOpening(engine: Engine, seatId: string, race: string): void {
    const owned = Object.values(engine.state.instances).filter((card) => card.ownerSeat === seatId && card.zone === "submitted");
    const ambassador = owned.find(
      (card) => catalogMap().get(card.definitionId)?.startingAmbassador && catalogMap().get(card.definitionId)?.printedRace === race,
    );
    const character = owned.find((card) => catalogMap().get(card.definitionId)?.primaryType === "character" && card !== ambassador);
    const fleet = owned.find((card) => catalogMap().get(card.definitionId)?.primaryType === "fleet");
    const event = owned.find((card) => catalogMap().get(card.definitionId)?.primaryType === "event");
    if (!ambassador || !character || !fleet || !event) return;
    const args: Record<string, unknown> = { ambassadorId: ambassador.id, otherIds: [character.id, fleet.id, event.id] };
    if (race === "Non-Aligned") {
      const secondary = owned.find(
        (card) =>
          card !== ambassador &&
          catalogMap().get(card.definitionId)?.startingAmbassador &&
          catalogMap().get(card.definitionId)?.printedRace === "Non-Aligned",
      );
      if (secondary) args.secondaryAmbassadorId = secondary.id;
    }
    engine.apply(seatId, this.makeCommand(engine, "selectOpening", args));
  }

  private lobbyCommand(lobby: LobbyRecord, message: ClientMessage, seatId: string): MatchCommand {
    if (message.type === "acknowledge") return this.makeCommand(lobby.engine!, "acknowledge");
    if (message.type === "submitDeck") return this.makeCommand(lobby.engine!, "submitDeck", { deck: message.deck });
    if (message.type === "selectOpening") {
      return this.makeCommand(lobby.engine!, "selectOpening", {
        ambassadorId: message.ambassadorId,
        otherIds: message.otherIds,
        secondaryAmbassadorId: message.secondaryAmbassadorId,
      });
    }
    throw new Error(`Unsupported lobby command for ${seatId}.`);
  }

  private async runComputers(lobby: LobbyRecord): Promise<void> {
    const engine = lobby.engine;
    if (!engine) return;
    for (let guard = 0; guard < 8; guard += 1) {
      const pending = engine.state.pending;
      if (!pending) return;
      const seat = lobby.seats.find((entry) => entry.seatId === pending.chooserSeat);
      if (!seat || seat.controller !== "computer") return;
      const observation = engine.project(seat.seatId);
      const agent = new LegalPassAgent();
      const decision = await agent.decide({
        observation,
        decision: observation.pending?.decision ?? null,
        rememberedEvents: observation.log,
        budget: { maxSteps: 10, deadlineMs: 20 },
      });
      engine.apply(seat.seatId, {
        ...decision.command,
        commandId: `computer-${engine.state.version}-${guard}`,
        matchId: engine.state.matchId,
      });
      await this.persist(lobby);
    }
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
      existing.engine.restore(saved.snapshot);
      return existing.engine.state.version === saved.version;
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

  private hydrateLobby(saved: NonNullable<Awaited<ReturnType<MatchStore["load"]>>>): boolean {
    if (!saved.lobbyId || !saved.seats?.length) return false;
    const seats: SeatRecord[] = saved.seats.map((seat) => ({
      token: seat.token,
      seatId: seat.seatId,
      displayName: seat.displayName,
      race: seat.race,
      designations: seat.designations ?? [],
      controller: seat.controller,
      acknowledged: true,
      deck: null,
    }));
    const lobby: LobbyRecord = {
      id: saved.lobbyId,
      seats,
      engine: null,
      matchId: saved.matchId,
      privateCode: saved.privateCode ?? null,
      practice: seats.some((seat) => seat.controller === "computer"),
    };
    const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY, { cardSemanticsHash: "sample-enabled" });
    const setups: FactionSetup[] = seats.map((seat) => ({
      seatId: seat.seatId,
      race: seat.race,
      factionId: `${seat.race.toLowerCase()}-${seat.seatId}`,
      designations: seat.designations,
      displayName: seat.displayName,
    }));
    const engine = new Engine(saved.matchId, manifest, setups, 11, { catalog: catalogMap() });
    engine.restore(saved.snapshot);
    lobby.engine = engine;
    this.lobbies.set(lobby.id, lobby);
    for (const seat of seats) {
      this.tokenLobby.set(seat.token, lobby.id);
      this.ensureSession(seat.token, seat.displayName);
    }
    if (lobby.privateCode) this.codeLobby.set(lobby.privateCode, lobby.id);
    return engine.state.version === saved.version;
  }

  private projections(lobby: LobbyRecord): Array<{ token: string; message: ServerMessage }> {
    if (!lobby.engine || !lobby.matchId) return [];
    return lobby.seats
      .filter((seat) => seat.controller === "human")
      .map((seat) => ({
        token: seat.token,
        message: {
          type: "projection",
          matchId: lobby.matchId!,
          sequence: lobby.engine!.state.sequence,
          observation: lobby.engine!.project(seat.seatId),
        },
      }));
  }

  private lobbyView(lobby: LobbyRecord, token: string): LobbyView {
    return {
      lobbyId: lobby.id,
      status: lobby.engine?.state.status === "finished" ? "finished" : lobby.engine?.state.status === "playing" ? "playing" : "open",
      matchId: lobby.matchId,
      manifestHash: lobby.engine?.state.manifest.manifestHash ?? null,
      rulesTitle: "Published original + Phase 3 politics modules",
      privateCode: lobby.privateCode,
      practice: lobby.practice,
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
        designations: seat.designations,
        deckReady: Boolean(lobby.engine?.state.decksSubmitted[seat.seatId]),
        acknowledged: Boolean(lobby.engine?.state.acknowledged[seat.seatId]),
        controller: seat.controller,
      })),
      you: lobby.seats.find((seat) => seat.token === token)?.seatId ?? null,
      deckErrors: {},
    };
  }

  private requireLobby(token: string, lobbyId: string): LobbyRecord {
    const lobby = this.lobbies.get(lobbyId);
    if (!lobby || !lobby.seats.some((seat) => seat.token === token)) {
      throw new Error(`Lobby membership failed for ${token} in ${lobbyId}. Seats: ${lobby?.seats.map((seat) => seat.token).join(",") ?? "missing"}`);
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
