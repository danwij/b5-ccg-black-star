import { MAX_MULTIPLAYER_PLAYERS, type ClientMessage } from "@b5/protocol";
import { CLIENT_MESSAGE_TYPES } from "./auth";
export function httpPermission(path: string, method: string): "public" | "user" | "admin" {
  if (["/auth/me", "/auth/login", "/auth/signup"].includes(path)) return "public";
  if ((method === "GET" || method === "HEAD") && (["/", "/login", "/signup", "/index.html", "/health", "/favicon.ico"].includes(path) || path.startsWith("/assets/"))) return "public";
  if (path === "/lab" || path.startsWith("/lab/") || path === "/replays" || path.startsWith("/replays/") ||
      path === "/auth/users" || path === "/auth/codes" || path.startsWith("/auth/codes/") ||
      path === "/admin/decks" || path.startsWith("/admin/decks/")) return "admin";
  // New application endpoints require login unless deliberately made public above.
  return "user";
}
const TABLE_ACTIONS = new Set(["createTutorial", "createPractice", "createLobby", "createLab", "joinLobby"]);
/** Per account: 1200 table messages a minute, and 30 new tables or join attempts in 10 minutes
 * (which also keeps six-character private codes from being guessed). */
export function messageBudget(now: () => number = Date.now) {
  const windows = new Map<string, { count: number; until: number }>();
  const take = (key: string, max: number, ms: number) => {
    const time = now();
    let window = windows.get(key);
    if (!window || window.until <= time) windows.set(key, window = { count: 0, until: time + ms });
    return ++window.count <= max;
  };
  return (accountId: string, type: string) =>
    take(`m:${accountId}`, 1200, 60_000) && (!TABLE_ACTIONS.has(type) || take(`t:${accountId}`, 30, 600_000));
}
const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const string = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 4096;
const strings = (value: unknown) => Array.isArray(value) && value.every(string);
const integer = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
const requiredStrings = {
  configureLobby: ["lobbyId"], authenticate: ["token"], createTutorial: [], advanceTutorial: ["matchId"], createPractice: ["playerDeckId", "computerDeckId"],
  createLobby: ["race"], createLab: [], setLabSeat: ["seatId"], joinLobby: ["race"], submitDeck: ["lobbyId"], acknowledge: ["lobbyId"],
  selectOpening: ["lobbyId", "ambassadorId"], startMatch: ["lobbyId"], submitCommand: [], requestSnapshot: ["matchId"], spectate: ["matchId"],
  setPreference: ["matchId"], sendChat: ["matchId", "text", "clientMsgId"], voiceReady: ["matchId"], voiceSignal: ["matchId", "toSeatId"],
  voiceSpeaking: ["matchId"], voiceMute: ["matchId"], voiceCall: ["matchId"], voiceLeave: ["matchId"],
} satisfies Record<ClientMessage["type"], string[]>;
export function validClientMessage(value: unknown): value is ClientMessage {
  if (!record(value) || typeof value.type !== "string" || !CLIENT_MESSAGE_TYPES.has(value.type)) return false;
  const message = value;
  if (requiredStrings[message.type as ClientMessage["type"]].some(name => !string(message[name]))) return false;
  if ("displayName" in message && (typeof message.displayName !== "string" || message.displayName.length > 100)) return false;
  if ("humanDeckId" in message && !string(message.humanDeckId)) return false;
  if ("designations" in message && !strings(message.designations)) return false;
  if (message.callId !== undefined && !string(message.callId)) return false;
  switch (message.type) {
    case "authenticate": return message.restoreMatch === undefined || typeof message.restoreMatch === "boolean";
    case "configureLobby": return (message.capacity === undefined || Number.isInteger(message.capacity) && Number(message.capacity) >= 2 && Number(message.capacity) <= MAX_MULTIPLAYER_PLAYERS) && ["addComputerRace", "addComputerDeckId", "removeComputerSeat", "updateComputerSeat", "humanDeckId", "computerDeckId", "computerPlayerId"].every(key => !(key in message) || string(message[key]));
    case "createLobby": return (message.capacity === undefined || Number.isInteger(message.capacity) && Number(message.capacity) >= 2 && Number(message.capacity) <= MAX_MULTIPLAYER_PLAYERS) && ["practice", "privateRoom"].every(key => !(key in message) || typeof message[key] === "boolean");
    case "joinLobby": return (string(message.privateCode) || string(message.lobbyId)) && ["privateCode", "lobbyId"].every(key => !(key in message) || string(message[key]));
    case "advanceTutorial": return integer(message.revision);
    case "selectOpening": return strings(message.otherIds);
    case "submitDeck": return message.deck === undefined || record(message.deck);
    case "createLab": return strings(message.races) && message.races.length === 2 && Array.isArray(message.placements) && Number.isFinite(message.extraInfluence);
    case "submitCommand": return record(message.command) && ["matchId", "commandId", "kind"].every(key => string((message.command as Record<string, unknown>)[key])) && integer(message.command.expectedVersion) && record(message.command.args);
    case "setPreference": return typeof message.autoDeclineOptional === "boolean";
    case "sendChat": return message.channel === "all" || record(message.channel) && string(message.channel.dm);
    case "voiceCall": return ["invite", "accept", "decline", "leave"].includes(String(message.op)) && (message.op === "invite" ? string(message.toSeatId) && message.callId === undefined : string(message.callId) && message.toSeatId === undefined);
    case "voiceSpeaking": return typeof message.speaking === "boolean";
    case "voiceMute": return typeof message.muted === "boolean";
    case "voiceSignal": return record(message.signal);
    default: return true;
  }
}
