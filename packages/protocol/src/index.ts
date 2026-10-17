import type { DeckList, MatchCommand, SeatObservation } from "@b5/rules-api";

export interface SessionToken {
  token: string;
  seatId: string;
  displayName: string;
}

export type ClientMessage =
  | { type: "authenticate"; token: string }
  | { type: "createLobby"; displayName: string; race: string; designations?: string[]; practice?: boolean; privateRoom?: boolean }
  | { type: "joinLobby"; lobbyId?: string; privateCode?: string; displayName: string; race: string; designations?: string[] }
  | { type: "submitDeck"; lobbyId: string; deck: DeckList }
  | { type: "acknowledge"; lobbyId: string }
  | { type: "selectOpening"; lobbyId: string; ambassadorId: string; otherIds: string[]; secondaryAmbassadorId?: string }
  | { type: "startMatch"; lobbyId: string }
  | { type: "submitCommand"; command: MatchCommand }
  | { type: "requestSnapshot"; matchId: string }
  | { type: "spectate"; matchId: string }
  | { type: "setPreference"; matchId: string; autoDeclineOptional: boolean };

export type ServerMessage =
  | { type: "session"; token: string; seatId: string }
  | { type: "lobby"; lobby: LobbyView }
  | { type: "projection"; matchId: string; sequence: number; observation: SeatObservation }
  | { type: "commandResult"; commandId: string; ok: boolean; error?: string; version: number }
  | { type: "error"; code: string; message: string };

export interface LobbySeatView {
  seatId: string;
  displayName: string;
  race: string;
  designations?: string[];
  deckReady: boolean;
  acknowledged: boolean;
  controller: "human" | "computer";
}

export interface LobbyView {
  lobbyId: string;
  status: "open" | "playing" | "finished";
  matchId: string | null;
  manifestHash: string | null;
  rulesTitle: string;
  /** Short join code for private 2-player rooms. */
  privateCode?: string | null;
  practice?: boolean;
  unavailablePresets: Array<{ id: string; title: string; reason: string }>;
  seats: LobbySeatView[];
  you: string | null;
  deckErrors: Record<string, string | null>;
}

export interface StoredEvent {
  sequence: number;
  commandId: string;
  actorSeat: string;
  command: MatchCommand;
  version: number;
}

export interface MatchRecord {
  matchId: string;
  snapshot: unknown;
  version: number;
  events: StoredEvent[];
}
