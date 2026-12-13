import { httpPermission, messageBudget, validClientMessage } from "./access-control";
import { AuthStore, canSend } from "./auth";
import { AuthApi, cookieToken, sameOrigin, json } from "./auth-api";
import { writeFileSync, mkdirSync } from "node:fs";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname, extname, join, normalize, relative, isAbsolute, sep } from "node:path";
import { loadOwnerCatalog } from "@b5/card-catalog/owner";
import { catalogMap } from "@b5/card-catalog";
import { summarizeMechanic, resolveLabCard, placeableReason } from "@b5/card-catalog/mechanic";
import { WebSocketServer } from "ws";
import { GameGateway } from "./gateway";
import { SqliteMatchStore } from "./sqlite-match-store";
import { visualPlacement } from "./visual-placement";
import { practiceDeckSummaries } from "./practice-decks";
import { SqliteDeckLibrary } from "./deck-library";
import { serveDeckAdmin } from "./deck-api";
import { deckFactionClaim } from "./faction-seating";
import { ComputerPlayerRegistry } from "./computer-players";
import { ReplayStore, recordGame } from "../../../tools/import/src/game-recording";
import { serveReplay } from "./replay-api";
import { ReplayMaintenance } from "./replay-maintenance";
import { configureServerKernel } from "./kernel-backend";
import { protectWebSocket } from "./websocket-connection";
import { hashedClientAsset, precompressedVariant } from "./static-encoding";

const root = process.cwd();
const kernel = configureServerKernel();
console.log(kernel.backend === "rust-process" ? "Rust engine-service runs matches (rust-process)." : "TypeScript engine runs matches (B5_KERNEL_BACKEND=typescript).");
const ownerCatalog = loadOwnerCatalog(join(root, "data.sqlite"), join(root, "card_images"));
const artworkAliases = new Map<string, string[]>();
for (const definition of catalogMap().values()) for (const printing of definition.printingIds)
  artworkAliases.set(printing, [...(artworkAliases.get(printing) ?? []), definition.id]);
const ownerCards = ownerCatalog.cards.map(card => ({ ...card, definitionIds: artworkAliases.get(card.id) }));
const adminOwnerCards = ownerCards.map(card => ({
  ...card,
  rulesImplemented: placeableReason(resolveLabCard(card.id).playable).placeable,
}));
const matchDbPath = process.env.MATCH_DB_PATH ?? join(root, "matches.sqlite");
const clientDist = process.env.CLIENT_DIST ?? join(root, "apps/client/dist");
const store = new SqliteMatchStore(matchDbPath);
const authDbPath = process.env.AUTH_DB_PATH ?? join(root, ".b5-auth", "accounts.sqlite");
const accounts = new AuthStore(authDbPath);
const authApi = new AuthApi(accounts);
const deckLibrary = new SqliteDeckLibrary(process.env.DECK_DB_PATH ?? join(root, ".b5-decks", "decks.sqlite"));
const deckPrintings = new Set(ownerCards.map(card => card.printingId));
const initialCode = accounts.bootstrap(process.env.AUTH_INITIAL_SIGNUP_CODE);
if (initialCode) {
  mkdirSync(dirname(authDbPath), { recursive: true });
  writeFileSync(join(dirname(authDbPath), "initial-signup-code.txt"), initialCode + "\n", { mode: 0o600 });
  console.log(`Initial signup code saved to ${join(dirname(authDbPath), "initial-signup-code.txt")}`);
}
const replays = new ReplayStore();
const replayMaintenance = new ReplayMaintenance(replays);
const assetRoots = {
  cards: join(root, "card_images"),
  graphics: join(root, "graphics"),
};

const STATIC_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ogg": "audio/ogg",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

/** Owner card art + chrome: filenames are stable content keys. */
const IMAGE_CACHE_CONTROL = "public, max-age=31536000, immutable";
const CLIENT_CACHE_CONTROL = "public, max-age=300";

/** A file that vanished or cannot be read ends its own response, never the process. */
function sendFile(file: string, response: ServerResponse): void {
  createReadStream(file).on("error", () => {
    if (!response.headersSent) response.writeHead(404);
    response.end();
  }).pipe(response);
}

function isImageContentType(type: string): boolean {
  return type.startsWith("image/");
}

function clientFile(url: string): { file: string; type: string } | null {
  if (!existsSync(clientDist)) return null;
  let pathname = "/";
  try {
    pathname = decodeURIComponent(new URL(url, "http://localhost").pathname);
  } catch {
    return null;
  }
  // An encoded separator ("/assets/..%2f") must not turn a public path into another folder.
  if (pathname.split(/[\\/]/).includes("..")) return null;
  const relativeName = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const file = normalize(join(clientDist, relativeName));
  const withinDist = relative(clientDist, file);
  if (withinDist === ".." || withinDist.startsWith(`..${sep}`) || isAbsolute(withinDist)) return null;
  if (!existsSync(file) || !statSync(file).isFile()) {
    const fallback = join(clientDist, "index.html");
    if (pathname.includes(".") || !existsSync(fallback)) return null;
    return { file: fallback, type: STATIC_TYPES[".html"] };
  }
  return { file, type: STATIC_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream" };
}

function assetFile(url: string): { file: string; type: string } | null {
  let pathname = "/";
  try {
    pathname = new URL(url, "http://localhost").pathname;
  } catch {
    return null;
  }
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length !== 3 || parts[0] !== "assets" || (parts[1] !== "cards" && parts[1] !== "graphics")) return null;
  let name = "";
  try {
    name = decodeURIComponent(parts[2]);
  } catch {
    return null;
  }
  // Dots inside a filename (including title ellipses) are valid. Reject path
  // segments, separators and Windows drive/alternate-stream syntax instead.
  if (!name || name === "." || name === ".." || /[/\\:\u0000]/.test(name)) return null;
  const file = join(assetRoots[parts[1] as "cards" | "graphics"], name);
  if (!existsSync(file) || !statSync(file).isFile()) return null;
  const type = name.endsWith(".png") ? "image/png" : name.endsWith(".webp") ? "image/webp" : "image/jpeg";
  return { file, type };
}

const port = Number(process.env.PORT ?? 8787);
const computerPlayers = new ComputerPlayerRegistry();
const gateway = new GameGateway(store, (engine, seats) => recordGame(engine, {
  store: replays, id: engine.state.matchId, source: engine.state.lab ? "lab" : "match", seats,
}), projections => {
  for (const projection of projections)
    for (const socket of sockets.get(projection.token) ?? []) sendAuthorized(socket, projection.message);
}, computerPlayers, kernel.authority, deckLibrary);
const sockets = new Map<string, Set<import("ws").WebSocket>>();
const socketCredentials = new WeakMap<import("ws").WebSocket, string>();
const socketConnections = new WeakMap<import("ws").WebSocket, ReturnType<typeof protectWebSocket>>();
function sendAuthorized(socket: import("ws").WebSocket, message: unknown): void {
  const connection = socketConnections.get(socket);
  if (!connection?.isOpen()) return;
  const user = accounts.authenticate(socketCredentials.get(socket) ?? "");
  if (!user || user.role !== "admin" && !gateway.standardAccountCanAccess(user.gameToken)) { connection.close(1008, "Account access changed."); return; }
  connection.send(message);
}

// Measurement only (tools/measure): with B5_MEASURE_GAMES=<token>, POST /measure/game plays a saved
// match state between computer seats and answers when it ends. Unset (the default), the route does not exist.
const measureToken = process.env.B5_MEASURE_GAMES;
async function measureGame(request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (request.headers["x-b5-measure"] !== measureToken) { json(response, 403, { error: "Measurement token required." }); return; }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    if ((size += (chunk as Buffer).length) > 64 * 1024 * 1024) { json(response, 413, { error: "Saved match is too large." }); request.destroy(); return; }
    chunks.push(chunk as Buffer);
  }
  try { json(response, 200, await gateway.measureGame(JSON.parse(Buffer.concat(chunks).toString("utf8")), Number(request.headers["x-b5-measure-decisions"] ?? 1024))); }
  catch (error) { json(response, 500, { error: error instanceof Error ? error.message : String(error) }); }
}

const server = createServer((request, response) => {
  response.setHeader("x-content-type-options", "nosniff");
  response.setHeader("x-frame-options", "DENY");
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  if (measureToken && request.method === "POST" && path === "/measure/game") { void measureGame(request, response); return; }
  // A clean exit, so `node --cpu-prof` writes its profile.
  if (measureToken && request.method === "POST" && path === "/measure/stop" && request.headers["x-b5-measure"] === measureToken) {
    kernel.authority?.stop(); json(response, 200, { stopping: true }); setTimeout(() => process.exit(0), 100); return;
  }
  const permission = httpPermission(path, request.method ?? "GET");
  const account = accounts.authenticate(cookieToken(request));
  if (permission !== "public" && !account) { json(response, 401, { error: "Please log in." }); return; }
  if (!sameOrigin(request)) { json(response, 403, { error: "Origin is not allowed." }); return; }
  if (permission === "admin" && account?.role !== "admin") { json(response, 403, { error: "Admin access required." }); return; }
  if (permission !== "public") response.setHeader("cache-control", "no-store");
  if (path.startsWith("/auth/")) { void authApi.handle(request, response); return; }
  if (path === "/admin/decks" || path.startsWith("/admin/decks/")) {
    void serveDeckAdmin(request, response, path, deckLibrary, deckPrintings,
      () => accounts.authenticate(cookieToken(request)), () => gateway.refreshDeckChoices());
    return;
  }

  if (request.method === "GET" && request.url === "/practice/players") {
    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify(computerPlayers.list())); return;
  }
  if ((request.method === "GET" || request.method === "POST") && (path === "/replays" || path.startsWith("/replays/"))) {
    const url = new URL(request.url ?? "/", "http://localhost");
    serveReplay(replays, url, response, request.method, replayMaintenance); return;
  }
  if (request.method === "GET" && request.url === "/practice/decks") {
    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify(practiceDeckSummaries(deckLibrary).map(deck => ({
      ...deck, factionLabel: deck.unavailableReason ? undefined : deckFactionClaim(deck.id, deckLibrary).factionLabel,
    }))));
    return;
  }
  if (request.method === "POST" && request.url === "/lab/placement") {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= 32768) chunks.push(chunk);
    });
    request.on("end", () => {
      try {
        if (size > 32768) throw new Error("Visual table is too large.");
        const result = visualPlacement(JSON.parse(Buffer.concat(chunks).toString()));
        response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify(result));
      } catch {
        response.writeHead(400, { "content-type": "application/json" });
        response.end(JSON.stringify({ targets: [], reason: "Unable to read this visual table." }));
      }
    });
    return;
  }
  if (request.url === "/sources/published-card-errata.pdf") {
    const file = join(root, "rule_books", "2. Enginechanges.pdf");
    if (!existsSync(file)) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, { "content-type": "application/pdf" });
    sendFile(file, response);
    return;
  }
  if (request.url === "/health") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true }));
    return;
  }
  if (request.url === "/catalog") {
    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify(account!.role === "admin" ? adminOwnerCards : ownerCards));
    return;
  }
  if (request.url === "/catalog/ranges") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(ownerCatalog.abilityRanges));
    return;
  }
  if (request.url?.startsWith("/lab/mechanic")) {
    const id = new URL(request.url, "http://127.0.0.1").searchParams.get("id") ?? "";
    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify(summarizeMechanic(id)));
    return;
  }
  const asset = request.url ? assetFile(request.url) : null;
  if (asset) {
    response.writeHead(200, { "content-type": asset.type, "cache-control": IMAGE_CACHE_CONTROL });
    sendFile(asset.file, response);
    return;
  }
  if (request.method === "POST" && request.url === "/session") {
    const session = gateway.openSession(account!.username, account!.gameToken);
    json(response, 200, session);
    return;
  }
  const page = request.url ? clientFile(request.url) : null;
  if (page) {
    const immutable = isImageContentType(page.type) || hashedClientAsset(path);
    const variant = precompressedVariant(page.file, request.headers["accept-encoding"]);
    response.writeHead(200, {
      "content-type": page.type,
      "cache-control": immutable ? IMAGE_CACHE_CONTROL : CLIENT_CACHE_CONTROL,
      // Caches must not hand a compressed copy to a client that did not ask for one.
      vary: "Accept-Encoding",
      ...(variant ? { "content-encoding": variant.encoding, "content-length": variant.size } : {}),
    });
    sendFile(variant?.file ?? page.file, response);
    return;
  }
  response.writeHead(404);
  response.end();
});

const allowMessage = messageBudget();
const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 65536,
  verifyClient: ({ req }: { req: import("node:http").IncomingMessage }) => sameOrigin(req) && Boolean(accounts.authenticate(cookieToken(req))) });
wss.on("connection", (socket, request) => {
  let token = "";
  const connection = protectWebSocket(socket, () => {
    socketCredentials.delete(socket);
    if (!token) return;
    const bucket = sockets.get(token);
    bucket?.delete(socket);
    if (bucket?.size === 0) {
      sockets.delete(token);
      for(const projection of gateway.disconnectSocial(token).projections)for(const target of sockets.get(projection.token)??[])sendAuthorized(target,projection.message);
    }
  });
  socketConnections.set(socket, connection);
  socketCredentials.set(socket, cookieToken(request));
  let messageQueue=Promise.resolve();
  socket.on("message", raw => {
    if (!connection.isOpen()) return;
    messageQueue=messageQueue.then(async()=>{
    if (!connection.isOpen()) return;
    try {
      const account = accounts.authenticate(cookieToken(request));
      if (!account) { connection.close(1008, "Please log in."); return; }
      const message: unknown = JSON.parse(String(raw));
      if (!validClientMessage(message)) { connection.send({ type: "error", code: "protocol", message: "Invalid table request." }); return; }
      if (account.role !== "admin" && !allowMessage(account.id, message.type)) { connection.send({ type: "error", code: "rate", message: "Too many requests. Wait a moment and try again." }); return; }
      const tableRestricted = account.role !== "admin" && !gateway.standardAccountCanAccess(account.gameToken) &&
        !["createTutorial", "createPractice", "createLobby", "joinLobby"].includes(message.type);
      if (tableRestricted && message.type !== "authenticate" || !canSend(account, message)) { connection.send({ type: "error", code: "forbidden", message: "Admin access required." }); return; }
      if (message.type === "authenticate") {
        if (message.token !== account.gameToken) { connection.close(1008, "Invalid session."); return; }
        gateway.ensureSession(account.gameToken, account.username);
        token = account.gameToken;
        if (tableRestricted) {
          connection.send({ type: "session", token, seatId: token });
          return;
        }
      }
      if (token && token !== account.gameToken) { connection.close(1008, "Invalid session."); return; }
      if (!token) {
        connection.send({ type: "error", code: "auth", message: "Send authenticate first." });
        return;
      }
      const result = await gateway.handle(token, message, account.role);
      if (connection.isOpen()) {
        const bucket = sockets.get(token) ?? new Set();
        bucket.add(socket);
        sockets.set(token, bucket);
        for (const entry of result.direct) sendAuthorized(socket, entry);
      }
      for (const projection of result.projections) {
        for (const target of sockets.get(projection.token) ?? []) sendAuthorized(target, projection.message);
      }
    } catch (error) {
      // Messages written for players are plain Errors. Anything else (database, system, programming) stays in the log.
      const forPlayer = error instanceof Error && error.constructor === Error && !("code" in error);
      if (!forPlayer) console.error("Table request failed:", error);
      connection.send({ type: "error", code: "server", message: forPlayer ? error.message : "Server error." });
    }
    });
  });
});

// Idle matches leave memory when B5_IDLE_UNLOAD_MINUTES is a positive number; resume reopens them.
const idleMinutes = Number(process.env.B5_IDLE_UNLOAD_MINUTES ?? 0);
if (idleMinutes > 0) setInterval(() => {
  gateway.unloadIdle(token => Boolean(sockets.get(token)?.size), idleMinutes * 60_000)
    .catch(error => console.warn("Idle unload failed:", String(error)));
}, 60_000).unref();

server.listen(port, process.env.B5_BIND_HOST, () => {
  console.log(`B5 match server listening on ${(server.address() as import("node:net").AddressInfo).port} (match store: ${matchDbPath})`);
});
