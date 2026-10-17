import { randomUUID } from "node:crypto";
import { catalogMap, starterDeck } from "@b5/card-catalog";
import { Engine, LegalPassAgent } from "@b5/engine-kernel";
import type { ServerMessage } from "@b5/protocol";
import type { ClientMessage, LobbyView } from "@b5/protocol";
import type { DeckList, FactionSetup, MatchCommand } from "@b5/rules-api";
import { ALTERNATE_FACTION_POWER, CRUSADE_EXPANSION, ENGINE_EDITION, TOURNAMENT_FORMAT } from "@b5/rules-variants";
import { DEFAULT_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";
import type { MatchStore } from "./store";

interface SeatRecord {
  token: string;
  seatId: string;
  displayName: string;
  race: string;
  controller: "human" | "computer";
  acknowledged: boolean;
  deck: DeckList | null;
}

interface LobbyRecord {
  id: string;
  seats: SeatRecord[];
  engine: Engine | null;
  matchId: string | null;
}

export interface GatewayResult {
  direct: ServerMessage[];
  projections: Array<{ token: string; message: ServerMessage }>;
}

export class GameGateway {
  private sessions = new Map<string, { token: string; displayName: string }>();
  private lobbies = new Map<string, LobbyRecord>();
  private tokenLobby = new Map<string, string>();

  constructor(private readonly store: MatchStore) {}

  openSession(displayName: string): { token: string } {
    const token = randomUUID();
    this.sessions.set(token, { token, displayName });
    return { token };
  }

  async handle(token: string, message: ClientMessage): Promise<GatewayResult> {
    const direct: ServerMessage[] = [];
    const session = this.sessions.get(token);
    if (!session && message.type !== "authenticate") {
      return { direct: [{ type: "error", code: "auth", message: "Authenticate before using the table." }], projections: [] };
    }
    if (message.type === "authenticate") {
      if (!this.sessions.has(message.token)) return { direct: [{ type: "error", code: "auth", message: "Unknown session." }], projections: [] };
      return { direct: [{ type: "session", token: message.token, seatId: message.token }], projections: [] };
    }
    if (!session) return { direct: [{ type: "error", code: "auth", message: "Unknown session." }], projections: [] };
    if (message.type === "createLobby") {
      const lobby = this.createLobby(session.token, message.displayName || session.displayName, message.race, Boolean(message.practice));
      direct.push({ type: "lobby", lobby: this.lobbyView(lobby, session.token) });
    } else if (message.type === "joinLobby") {
      const lobby = this.lobbies.get(message.lobbyId);
      if (!lobby || (lobby.engine && lobby.engine.state.status !== "setup")) {
      return { direct: [{ type: "error", code: "lobby", message: "That table is not open." }], projections: [] };
    }
      if (lobby.seats.some((seat) => seat.token === session.token)) return { direct: [{ type: "lobby", lobby: this.lobbyView(lobby, session.token) }], projections: [] };
      if (lobby.seats.filter((seat) => seat.controller === "human").length >= 5) {
        return { direct: [{ type: "error", code: "lobby", message: "The table is full." }], projections: [] };
      }
      lobby.seats.push({
        token: session.token,
        seatId: `seat-${lobby.seats.length + 1}`,
        displayName: message.displayName,
        race: message.race,
        controller: "human",
        acknowledged: false,
        deck: null,
      });
      this.tokenLobby.set(session.token, lobby.id);
      this.ensureEngine(lobby);
    } else if (message.type === "acknowledge" || message.type === "submitDeck" || message.type === "selectOpening") {
      const lobby = this.requireLobby(session.token, message.lobbyId);
      this.ensureEngine(lobby);
      const seat = lobby.seats.find((entry) => entry.token === session.token);
      if (!seat || !lobby.engine) return { direct: [{ type: "error", code: "lobby", message: "Wait for another player before preparing a deck." }], projections: [] };
      if (message.type === "acknowledge") seat.acknowledged = true;
      if (message.type === "submitDeck") seat.deck = message.deck;
      const command = this.lobbyCommand(lobby, message, seat.seatId);
      const result = lobby.engine.apply(seat.seatId, command);
      if (!result.ok) direct.push({ type: "commandResult", commandId: command.commandId, ok: false, error: result.error?.message, version: result.version });
      await this.persist(lobby);
    } else if (message.type === "submitCommand") {
      const lobby = this.lobbyFor(session.token);
      if (!lobby?.engine) return { direct: [{ type: "error", code: "match", message: "No active match." }], projections: [] };
      const seat = lobby.seats.find((entry) => entry.token === session.token);
      if (!seat) return { direct: [{ type: "error", code: "auth", message: "You are not seated." }], projections: [] };
      const command = { ...message.command, args: { ...message.command.args } };
      delete command.args.actorId;
      const result = lobby.engine.apply(seat.seatId, command);
      direct.push({ type: "commandResult", commandId: command.commandId, ok: result.ok, error: result.error?.message, version: result.version });
      await this.persist(lobby);
      await this.runComputers(lobby);
    } else if (message.type === "requestSnapshot" || message.type === "spectate") {
      const lobby = [...this.lobbies.values()].find((entry) => entry.matchId === message.matchId);
      if (!lobby?.engine) return { direct: [{ type: "error", code: "match", message: "Unknown match." }], projections: [] };
      if (message.type === "spectate") {
        direct.push({ type: "projection", matchId: lobby.matchId, sequence: lobby.engine.state.sequence, observation: lobby.engine.project("spectator") });
        return { direct, projections: [] };
      }
    } else if (message.type === "setPreference") {
      const lobby = this.lobbyFor(session.token);
      const seat = lobby?.seats.find((entry) => entry.token === session.token);
      if (!lobby?.engine || !seat) return { direct: [{ type: "error", code: "match", message: "No active match." }], projections: [] };
      lobby.engine.apply(seat.seatId, this.makeCommand(lobby.engine, "setPreference", { autoDeclineOptional: message.autoDeclineOptional }));
    }
    const lobby = this.lobbyFor(session.token);
    if (lobby) direct.push({ type: "lobby", lobby: this.lobbyView(lobby, session.token) });
    return { direct, projections: lobby ? this.projections(lobby) : [] };
  }

  private createLobby(token: string, displayName: string, race: string, practice: boolean): LobbyRecord {
    const seats: SeatRecord[] = [{ token, seatId: "seat-1", displayName, race, controller: "human", acknowledged: false, deck: null }];
    if (practice) {
      seats.push({
        token: `computer-${randomUUID()}`,
        seatId: "seat-2",
        displayName: "Scripted seat",
        race: race === "Human" ? "Narn" : "Human",
        controller: "computer",
        acknowledged: true,
        deck: starterDeck(race === "Human" ? "Narn" : "Human"),
      });
    }
    const lobby: LobbyRecord = { id: randomUUID(), seats, engine: null, matchId: null };
    this.lobbies.set(lobby.id, lobby);
    for (const seat of seats) this.tokenLobby.set(seat.token, lobby.id);
    if (practice) this.ensureEngine(lobby);
    return lobby;
  }

  private ensureEngine(lobby: LobbyRecord): void {
    if (lobby.engine || lobby.seats.length < 2) return;
    const manifest = resolvePackages(DEFAULT_SELECTION, PRODUCT_REGISTRY, { cardSemanticsHash: "sample-enabled" });
    const setups: FactionSetup[] = lobby.seats.map((seat) => ({
      seatId: seat.seatId,
      race: seat.race,
      factionId: `${seat.race.toLowerCase()}-${seat.seatId}`,
      designations: [],
      displayName: seat.displayName,
    }));
    const matchId = randomUUID();
    const engine = new Engine(matchId, manifest, setups, 11, { catalog: catalogMap() });
    lobby.engine = engine;
    lobby.matchId = matchId;
    for (const seat of lobby.seats) {
      if (seat.controller === "computer") engine.apply(seat.seatId, this.makeCommand(engine, "setPreference", { autoDeclineOptional: true }));
      if (seat.acknowledged) engine.apply(seat.seatId, this.makeCommand(engine, "acknowledge"));
      if (seat.deck) engine.apply(seat.seatId, this.makeCommand(engine, "submitDeck", { deck: seat.deck }));
      if (seat.controller === "computer" && seat.deck) this.chooseOpening(engine, seat.seatId, seat.race);
    }
  }

  private chooseOpening(engine: Engine, seatId: string, race: string): void {
    const owned = Object.values(engine.state.instances).filter((card) => card.ownerSeat === seatId && card.zone === "submitted");
    const ambassador = owned.find((card) => catalogMap().get(card.definitionId)?.startingAmbassador && catalogMap().get(card.definitionId)?.printedRace === race);
    const character = owned.find((card) => catalogMap().get(card.definitionId)?.primaryType === "character" && card !== ambassador);
    const fleet = owned.find((card) => catalogMap().get(card.definitionId)?.primaryType === "fleet");
    const event = owned.find((card) => catalogMap().get(card.definitionId)?.primaryType === "event");
    if (!ambassador || !character || !fleet || !event) return;
    engine.apply(seatId, this.makeCommand(engine, "selectOpening", { ambassadorId: ambassador.id, otherIds: [character.id, fleet.id, event.id] }));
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
      engine.apply(seat.seatId, { ...decision.command, commandId: `computer-${engine.state.version}-${guard}`, matchId: engine.state.matchId });
      await this.persist(lobby);
    }
  }

  private async persist(lobby: LobbyRecord): Promise<void> {
    if (!lobby.engine || !lobby.matchId) return;
    await this.store.save({ matchId: lobby.matchId, version: lobby.engine.state.version, snapshot: lobby.engine.snapshot() });
    await this.store.append(lobby.matchId, lobby.engine.state.sequence, { version: lobby.engine.state.version });
  }

  async resume(matchId: string): Promise<boolean> {
    const saved = await this.store.load(matchId);
    if (!saved) return false;
    const lobby = [...this.lobbies.values()].find((entry) => entry.matchId === matchId);
    if (!lobby?.engine) return false;
    lobby.engine.restore(saved.snapshot);
    return lobby.engine.state.version === saved.version;
  }

  private projections(lobby: LobbyRecord): Array<{ token: string; message: ServerMessage }> {
    if (!lobby.engine || !lobby.matchId) return [];
    return lobby.seats.filter((seat) => seat.controller === "human").map((seat) => ({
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
      rulesTitle: "Published original rules",
      unavailablePresets: [ENGINE_EDITION, CRUSADE_EXPANSION, TOURNAMENT_FORMAT, ALTERNATE_FACTION_POWER].map((preset) => ({
        id: preset.id,
        title: preset.title,
        reason: preset.blockedReason ?? preset.releaseStatus,
      })),
      seats: lobby.seats.map((seat) => ({
        seatId: seat.seatId,
        displayName: seat.displayName,
        race: seat.race,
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
  return starterDeck(race);
}
