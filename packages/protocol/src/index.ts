import type { DeckList, MatchCommand, SeatObservation } from "@b5/rules-api";
import type { ContextualCard } from "./contextual-decks.mjs";
import type { CompactReplayFrame } from "./compact-replay";
export { encodeReplayFrame, decodeReplayFrame, decodeReplayFrames, compactReplayState } from "./compact-replay";
export type { CompactReplayFrame, ReplayCardResolver } from "./compact-replay";
export type { ReplayMaintenanceStatus } from "./replay-maintenance";
export type { ContextualCard } from "./contextual-decks.mjs";
export { resolveContextualDeck, contextualDeckNotes } from "./contextual-decks.mjs";

export interface ReplaySummary {
  schemaVersion: 1;
  /** Stable recording UUID, preserved across match recovery and replay. */
  id: string; matchId: string; source: "match" | "evaluation" | "lab";
  startedAt: string; updatedAt: string; status: SeatObservation["status"]; lastSequence: number; hasHuman: boolean;
  players: Array<{ seatId: string; name: string; race: string; controller: "human" | "computer"; deckName: string; deckSelectionId?: string; deck?: DeckList; computerPlayerId?: string; computerPlayerHash?: string }>;
  manifest: SeatObservation["manifest"]; seed?: number;
  provenance: { cwd: string; argv: string[]; node?: string; frozenSource?: string; frozenHash?: string };
}

export function canExportRecording(game: ReplaySummary): boolean {
  return game.source !== "match" || !game.hasHuman || game.status === "finished";
}

export interface ReplayFrame {
  sequence: number; recordedAt: string; actor?: string; command?: MatchCommand; actionLabel?: string; observation: SeatObservation;
}

/** Portable analysis archive. Frames describe recorded views, not an executable save. */
export interface ReplayExport {
  format: "b5-game-recording";
  version: 2;
  exportedAt: string;
  partial: boolean;
  frameCount: number;
  summary: ReplaySummary;
  frames: CompactReplayFrame[];
}

export interface SessionToken {
  token: string;
  seatId: string;
  displayName: string;
}

export interface DeckRecipe {
  title: string;
  description: string;
  race: string;
  ruleset: string;
  format: string;
  designations: string[];
  requiredPackages: string[];
  cards: Array<{ printingId: number; count: number }>;
  ambassador?: number;
  opening: Array<number | null>;
  secondaryAmbassador?: number;
  contextualCards?: ContextualCard[];
}

export interface DeckDraft {
  id: string;
  recipe: DeckRecipe;
  version: number;
  publishedVersion?: number;
  revision?: number;
  archived?: boolean;
  bundled?: boolean;
  updatedAt?: string;
}

export interface DeckIssue {
  field: "title" | "race" | "packages" | "cards" | "opening";
  message: string;
  printingId?: number;
}

export interface PracticeDeckSummary {
  id: string;
  title: string;
  race: string;
  factionLabel?: string;
  description: string;
  cardCount: number;
  ambassadorPrintingId: number;
  secondaryAmbassadorPrintingId?: number;
  openingPrintingIds: number[];
  cards: Array<{ printingId: number; count: number }>;
  contextualCards?: ContextualCard[];
  opening: string[];
  unavailableReason: string | null;
}

export interface ComputerPlayerSummary {
  id: string; title: string; description: string;
  calibration: "baseline" | "experimental" | "evaluated";
  hash: string;
}

export type TutorialArea = "hand" | "innerCircle" | "support" | "agenda" | "aftermath" | "deck" | "discard" | "conflicts" | "sharedInfluence" | "tensions" | "opponent" | "resources" | "controls";

/** The tutorial's parts, in order; the menu can start at any of them. */
export const TUTORIAL_PARTS = Object.freeze(["Your first cards", "Growing your faction", "Your first conflict", "Combat"]);

export interface TutorialView {
  revision: number;
  /** 1-based index into TUTORIAL_PARTS. */
  part?: number;
  turn?: number;
  phase?: import("@b5/rules-api").PhaseName;
  title: string;
  body: string;
  action: string;
  cardRef?: string;
  /** Public board region to outline during this reading lesson. */
  area?: TutorialArea;
  drawnTypes: string[];
  explainedTypes: string[];
  hideOpponent: boolean;
  complete: boolean;
  /** Gameplay steps must be completed through the normal card/table controls. */
  waitingForAction?: boolean;
  instruction?: string;
}

/** All-table chat, or a whisper to one human seat. */
export type ChatChannel = "all" | { dm: string };

export type VoiceSignalPayload =
  | { kind: "offer"; sdp: string }
  | { kind: "answer"; sdp: string }
  | { kind: "ice"; candidate: string; sdpMid: string | null; sdpMLineIndex: number | null };

export const MAX_MULTIPLAYER_PLAYERS = 10;
export const MULTIPLAYER_PLAYER_COUNTS = Object.freeze(Array.from({length:MAX_MULTIPLAYER_PLAYERS-1},(_,index)=>index+2));

/** Race against race: the limits the server accepts (docs/same-race-team-play-plan.md). */
export const RACE_TEAM_LIMITS = Object.freeze({ power: [30, 40], lead: [10, 20] } as const);
/** Race against race: the values a new race table starts at (step 4 victory grid, docs/same-race-team-play-plan.md). */
export const RACE_TEAM_START = Object.freeze({ power: 35, lead: 15 } as const);

export type ClientMessage =
  | { type: "configureLobby"; lobbyId: string; capacity?: number; addComputerRace?: string; addComputerDeckId?: string; removeComputerSeat?: string; updateComputerSeat?: string; humanDeckId?: string; computerDeckId?: string; computerPlayerId?: string;
      /** Race against race with the host's values, or null for every faction for itself. */
      raceTeams?: { power: number; lead: number } | null; fillComputers?: boolean }
  | { type: "createTutorial"; displayName: string; part?: number }
  | { type: "advanceTutorial"; matchId: string; revision: number }
  | { type: "authenticate"; token: string; restoreMatch?: boolean }
  | { type: "createPractice"; displayName: string; playerDeckId: string; computerDeckId: string; computerPlayerId?: string }
  | { type: "createLobby"; displayName: string; race: string; humanDeckId?: string; designations?: string[]; practice?: boolean; privateRoom?: boolean; capacity?: number }
  | {
      type: "createLab";
      displayName: string;
      races: [string, string];
      extraInfluence: number;
      subjectId: string;
      placements: Array<{
        key: string;
        definitionId: string;
        seatId: string;
        zone: "play" | "hand" | "discard";
        hostKey?: string;
      }>;
    }
  | { type: "setLabSeat"; seatId: string }
  /** Without a deck the server offers one that fits; in race against race, the host's partner first. */
  | { type: "joinLobby"; lobbyId?: string; privateCode?: string; displayName: string; race?: string; humanDeckId?: string; designations?: string[] }
  | { type: "submitDeck"; lobbyId: string; deck?: DeckList }
  | { type: "acknowledge"; lobbyId: string }
  | { type: "selectOpening"; lobbyId: string; ambassadorId: string; otherIds: string[]; secondaryAmbassadorId?: string }
  | { type: "startMatch"; lobbyId: string }
  | { type: "submitCommand"; command: MatchCommand }
  | { type: "requestSnapshot"; matchId: string }
  | { type: "spectate"; matchId: string }
  | { type: "setPreference"; matchId: string; autoDeclineOptional: boolean }
  | { type: "sendChat"; matchId: string; channel: ChatChannel; text: string; clientMsgId: string }
  | { type: "voiceCall"; matchId: string; op: "invite" | "accept" | "decline" | "leave"; toSeatId?: string; callId?: string }
  /** Join the table call; with `callId`, attach to a consented private call instead. */
  | { type: "voiceReady"; matchId: string; callId?: string }
  /** Leave the table call. */
  | { type: "voiceLeave"; matchId: string }
  | { type: "voiceSignal"; matchId: string; toSeatId: string; signal: VoiceSignalPayload; callId?: string }
  | { type: "voiceSpeaking"; matchId: string; speaking: boolean; callId?: string }
  | { type: "voiceMute"; matchId: string; muted: boolean; callId?: string };

export interface ChatMessageView {
  messageId: string;
  matchId: string;
  fromSeatId: string;
  channel: ChatChannel;
  text: string;
  sentAt: number;
  clientMsgId?: string;
}

export type IceServerConfig = { urls: string | string[]; username?: string; credential?: string };

export type ServerMessage =
  | { type: "session"; token: string; seatId: string }
  | { type: "lobby"; lobby: LobbyView }
  | { type: "projection"; matchId: string; sequence: number; observation: SeatObservation; tutorial?: TutorialView }
  | { type: "commandResult"; commandId: string; ok: boolean; error?: string; version: number }
  | { type: "error"; code: string; message: string }
  | { type: "chatMessage"; message: ChatMessageView }
  | { type: "chatHistory"; matchId: string; messages: ChatMessageView[] }
  | { type: "voiceCall"; matchId: string; callId: string; fromSeatId: string; toSeatId: string; status: "invited" | "active" | "ended" }
  | { type: "chatError"; code: string; message: string; clientMsgId?: string }
  | {
      type: "voicePeer";
      callId?: string;
      matchId: string;
      /** Seats currently in this call. Every human seat at the table receives the table roster. */
      peers: Array<{ seatId: string; muted: boolean }>;
      iceServers: IceServerConfig[];
      /** Local seat should create offers toward seats with a lower seatId (mesh bootstrap). */
      you: string;
    }
  | { type: "voiceSignal"; matchId: string; fromSeatId: string; signal: VoiceSignalPayload; callId?: string }
  | { type: "voiceSpeaking"; matchId: string; seatId: string; speaking: boolean; callId?: string }
  | { type: "voiceMute"; matchId: string; seatId: string; muted: boolean; callId?: string };

export interface LobbySeatView {
  factionKey?: string;
  factionLabel?: string;
  humanDeckId?: string;
  openingRecipe?: {ambassadorDefinitionId:string;otherDefinitionIds:string[];secondaryDefinitionId?:string};
  computerDeckId?: string;
  deckTitle?: string;
  seatId: string;
  displayName: string;
  race: string;
  designations?: string[];
  deckReady: boolean;
  acknowledged: boolean;
  controller: "human" | "computer";
  computerPlayerId?: string;
  computerPlayerTitle?: string;
}

export interface LobbyView {
  computerPlayers?: Array<{id:string;title:string}>;
  computerDecks?: Array<{id:string;title:string;race:string;factionKey?:string;factionLabel?:string}>;
  capacity?: number;
  hostSeatId?: string;
  /** Set at a race-against-race table. `problem` says why the seats cannot start yet. */
  raceTeams?: { power: number; lead: number; problem: string | null };
  rosterLocked?: boolean;
  lobbyId: string;
  status: "open" | "playing" | "finished";
  matchId: string | null;
  manifestHash: string | null;
  rulesTitle: string;
  /** Short join code for private 2-player rooms. */
  privateCode?: string | null;
  practice?: boolean;
  /** Mechanic lab: one browser plays both seats. Not a private or practice table. */
  lab?: boolean;
  /** Subject mechanic line for the lab banner. */
  labNote?: string | null;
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

/** Public lobby claims guide the picker; the gateway validates every selection again. */
export function availableFactionDecks(lobby:LobbyView,exceptSeatId?:string) {
 const others=lobby.seats.filter(seat=>seat.seatId!==exceptSeatId);
 const occupied=new Set(others.map(seat=>seat.factionKey??seat.race));
 return (lobby.computerDecks??[]).filter(deck=>!occupied.has(deck.factionKey??deck.race)
  && !(lobby.raceTeams && others.filter(seat=>seat.race===deck.race).length>=2));
}
