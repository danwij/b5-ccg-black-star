import { phase2DuelDeck } from "@b5/card-catalog";
import type { ClientMessage, LobbyView, ServerMessage } from "@b5/protocol";
import type { SeatObservation } from "@b5/rules-api";

export type MatchSessionListener = {
  onLobby?: (lobby: LobbyView) => void;
  onObservation?: (observation: SeatObservation) => void;
  onError?: (message: string) => void;
  onStatus?: (status: string) => void;
};

const STORAGE_TOKEN = "b5.session.token";
const STORAGE_MATCH = "b5.session.matchId";
const STORAGE_NAME = "b5.session.displayName";

/**
 * Browser seat adapter for the authoritative match gateway.
 * Catalog search does not use this — deck builder / table play will.
 */
export class MatchSession {
  token = "";
  lobby: LobbyView | null = null;
  observation: SeatObservation | null = null;
  private socket: WebSocket | null = null;
  private readonly listeners: MatchSessionListener;
  private deckSubmitted = false;
  private openingSubmitted = false;

  constructor(listeners: MatchSessionListener = {}) {
    this.listeners = listeners;
  }

  async startPractice(displayName = "Player", race = "Human"): Promise<void> {
    await this.beginSession(displayName);
    this.send({ type: "createLobby", displayName, race, practice: true });
  }

  async hostPrivate(displayName = "Player", race = "Human"): Promise<void> {
    await this.beginSession(displayName);
    this.send({ type: "createLobby", displayName, race, practice: false, privateRoom: true });
  }

  async joinPrivate(privateCode: string, displayName = "Player", race = "Narn"): Promise<void> {
    await this.beginSession(displayName);
    this.send({ type: "joinLobby", privateCode: privateCode.trim().toUpperCase(), displayName, race });
  }

  /** Restore after reload using the last token + match id. */
  async reconnect(): Promise<boolean> {
    const token = sessionStorage.getItem(STORAGE_TOKEN);
    const matchId = sessionStorage.getItem(STORAGE_MATCH);
    const displayName = sessionStorage.getItem(STORAGE_NAME) || "Player";
    if (!token || !matchId) return false;
    this.deckSubmitted = true;
    this.openingSubmitted = true;
    this.listeners.onStatus?.("Reconnecting…");
    const session = (await fetch("/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName, token }),
    }).then((response) => response.json())) as { token: string };
    this.token = session.token;
    this.ensureSession(displayName);
    await this.connectSocket();
    this.send({ type: "authenticate", token: this.token });
    this.send({ type: "requestSnapshot", matchId });
    return true;
  }

  async prepareSeat(): Promise<void> {
    if (!this.lobby || !this.token) throw new Error("No lobby.");
    if (this.deckSubmitted) return;
    const race = this.lobby.seats.find((seat) => seat.seatId === this.lobby!.you)?.race ?? "Human";
    this.deckSubmitted = true;
    this.listeners.onStatus?.("Submitting Phase-2 duel deck…");
    this.send({ type: "acknowledge", lobbyId: this.lobby.lobbyId });
    this.send({ type: "submitDeck", lobbyId: this.lobby.lobbyId, deck: phase2DuelDeck(race) });
  }

  async selectOpeningFromHand(): Promise<boolean> {
    if (!this.lobby || !this.observation || this.openingSubmitted) return false;
    const hand = this.observation.hand;
    const ambassador = hand.find((card) => card.name?.toLowerCase().includes("ambassador"));
    const character = hand.find((card) => card.primaryType === "character" && card.viewRef !== ambassador?.viewRef);
    const fleet = hand.find((card) => card.primaryType === "fleet");
    const event = hand.find((card) => card.primaryType === "event");
    if (!ambassador || !character || !fleet || !event) {
      this.listeners.onError?.("Opening hand is missing ambassador / character / fleet / event.");
      return false;
    }
    this.openingSubmitted = true;
    this.listeners.onStatus?.("Selecting opening cards…");
    this.send({
      type: "selectOpening",
      lobbyId: this.lobby.lobbyId,
      ambassadorId: ambassador.viewRef,
      otherIds: [character.viewRef, fleet.viewRef, event.viewRef],
    });
    return true;
  }

  isAtTable(): boolean {
    return Boolean(this.observation && this.observation.status !== "setup");
  }

  async chooseLegalAction(optionId: string): Promise<void> {
    if (!this.observation || !this.lobby?.matchId) return;
    const decision = this.observation.pending?.decision;
    if (!decision) return;
    this.send({
      type: "submitCommand",
      command: {
        matchId: this.lobby.matchId,
        commandId: crypto.randomUUID(),
        expectedVersion: this.observation.version,
        kind: "submitChoice",
        args: { decisionId: decision.decisionId, optionIds: [optionId] },
      },
    });
  }

  async advancePracticeSetup(): Promise<void> {
    if (!this.lobby) return;
    // Private rooms wait for the second seat before submitting decks.
    if (!this.lobby.practice && this.lobby.seats.filter((seat) => seat.controller === "human").length < 2) return;
    if (!this.deckSubmitted) {
      await this.prepareSeat();
      return;
    }
    if (this.observation?.status === "setup" && this.observation.hand.length > 0 && !this.openingSubmitted) {
      await this.selectOpeningFromHand();
    }
  }

  dispose(): void {
    this.socket?.close();
    this.socket = null;
  }

  clearSavedSession(): void {
    sessionStorage.removeItem(STORAGE_TOKEN);
    sessionStorage.removeItem(STORAGE_MATCH);
    sessionStorage.removeItem(STORAGE_NAME);
  }

  private async beginSession(displayName: string): Promise<void> {
    this.deckSubmitted = false;
    this.openingSubmitted = false;
    this.observation = null;
    this.lobby = null;
    this.clearSavedSession();
    this.listeners.onStatus?.("Opening session…");
    const session = (await fetch("/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName }),
    }).then((response) => response.json())) as { token: string };
    this.token = session.token;
    this.ensureSession(displayName);
    await this.connectSocket();
    this.send({ type: "authenticate", token: this.token });
  }

  private ensureSession(displayName: string): void {
    sessionStorage.setItem(STORAGE_TOKEN, this.token);
    sessionStorage.setItem(STORAGE_NAME, displayName);
  }

  private connectSocket(): Promise<void> {
    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    const url = `${protocol}://${window.location.host}/ws`;
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      this.socket = socket;
      socket.addEventListener("open", () => resolve());
      socket.addEventListener("error", () => reject(new Error("WebSocket failed.")));
      socket.addEventListener("message", (event) => {
        try {
          this.onMessage(JSON.parse(String(event.data)) as ServerMessage);
        } catch (error) {
          this.listeners.onError?.(error instanceof Error ? error.message : "Bad server message.");
        }
      });
    });
  }

  private send(message: ClientMessage): void {
    this.socket?.send(JSON.stringify(message));
  }

  private onMessage(message: ServerMessage): void {
    if (message.type === "error") {
      this.listeners.onError?.(message.message);
      return;
    }
    if (message.type === "lobby") {
      this.lobby = message.lobby;
      if (message.lobby.matchId) sessionStorage.setItem(STORAGE_MATCH, message.lobby.matchId);
      this.listeners.onLobby?.(message.lobby);
      const code = message.lobby.privateCode ? ` · code ${message.lobby.privateCode}` : "";
      this.listeners.onStatus?.(
        message.lobby.status === "playing"
          ? "Match in progress"
          : message.lobby.status === "finished"
            ? "Match finished"
            : `Lobby ${message.lobby.status}${code}`,
      );
      if (message.lobby.matchId && !this.observation) {
        this.send({ type: "requestSnapshot", matchId: message.lobby.matchId });
      }
      return;
    }
    if (message.type === "projection") {
      this.observation = message.observation;
      if (this.lobby?.matchId) sessionStorage.setItem(STORAGE_MATCH, this.lobby.matchId);
      this.listeners.onObservation?.(message.observation);
      if (message.observation.status === "finished") {
        const winners = message.observation.winners.map((winner) => winner.seatId).join(", ");
        this.listeners.onStatus?.(winners ? `Victory: ${winners}` : "Match finished");
        return;
      }
      this.listeners.onStatus?.(
        message.observation.pending?.youAreChooser
          ? message.observation.pending.publicPrompt
          : `${message.observation.phase} · turn ${message.observation.turn}`,
      );
    }
  }
}
