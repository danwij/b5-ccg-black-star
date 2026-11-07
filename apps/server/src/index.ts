import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { basename, extname, join, normalize } from "node:path";
import { loadOwnerCatalog } from "@b5/card-catalog/owner";
import { catalogMap } from "@b5/card-catalog";
import { summarizeMechanic } from "@b5/card-catalog/mechanic";
import { WebSocketServer } from "ws";
import type { ClientMessage } from "@b5/protocol";
import { GameGateway } from "./gateway";
import { SqliteMatchStore } from "./sqlite-match-store";
import { visualPlacement } from "./visual-placement";
import { practiceDeckSummaries } from "./practice-decks";
import { ComputerPlayerRegistry } from "./computer-players";
import { ReplayStore, recordGame } from "../../../tools/import/src/game-recording";
import { replayResponse } from "./replay-api";

const root = process.cwd();
const ownerCatalog = loadOwnerCatalog(join(root, "data.sqlite"), join(root, "card_images"));
const artworkAliases = new Map<string, string[]>();
for (const definition of catalogMap().values()) for (const printing of definition.printingIds)
  artworkAliases.set(printing, [...(artworkAliases.get(printing) ?? []), definition.id]);
const ownerCards = ownerCatalog.cards.map(card => ({ ...card, definitionIds: artworkAliases.get(card.id) }));
const matchDbPath = process.env.MATCH_DB_PATH ?? join(root, "matches.sqlite");
const clientDist = process.env.CLIENT_DIST ?? join(root, "apps/client/dist");
const store = new SqliteMatchStore(matchDbPath);
const replays = new ReplayStore();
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
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

/** Owner card art + chrome: filenames are stable content keys. */
const IMAGE_CACHE_CONTROL = "public, max-age=31536000, immutable";
const CLIENT_CACHE_CONTROL = "public, max-age=300";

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
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const file = normalize(join(clientDist, relative));
  if (!file.startsWith(normalize(clientDist)) || !existsSync(file) || !statSync(file).isFile()) {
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
  if (name !== basename(name) || name.includes("..")) return null;
  const file = join(assetRoots[parts[1] as "cards" | "graphics"], name);
  if (!existsSync(file)) return null;
  const type = name.endsWith(".png") ? "image/png" : name.endsWith(".webp") ? "image/webp" : "image/jpeg";
  return { file, type };
}

const port = Number(process.env.PORT ?? 8787);
const computerPlayers = new ComputerPlayerRegistry();
const gateway = new GameGateway(store, (engine, seats) => recordGame(engine, {
  store: replays, id: engine.state.matchId, source: engine.state.lab ? "lab" : "match", seats,
}), projections => {
  for (const projection of projections)
    for (const socket of sockets.get(projection.token) ?? []) socket.send(JSON.stringify(projection.message));
}, computerPlayers);
const sockets = new Map<string, Set<import("ws").WebSocket>>();

const server = createServer((request, response) => {
  if (request.method === "GET" && request.url === "/practice/players") {
    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify(computerPlayers.list())); return;
  }
  if (request.method === "GET" && request.url?.startsWith("/replays")) {
    const url = new URL(request.url, "http://localhost");
    const result = replayResponse(replays, url);
    response.writeHead(result.status, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify(result.body)); return;
  }
  if (request.method === "GET" && request.url === "/practice/decks") {
    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify(practiceDeckSummaries()));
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
    response.writeHead(200, { "content-type": "application/pdf" });
    createReadStream(join(root, "rule_books", "2. Enginechanges.pdf")).pipe(response);
    return;
  }
  if (request.url === "/health") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true, cards: ownerCards.length, store: "sqlite", matchDb: matchDbPath }));
    return;
  }
  if (request.url === "/catalog") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(ownerCards));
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
    createReadStream(asset.file).pipe(response);
    return;
  }
  if (request.method === "POST" && request.url === "/session") {
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString() || "{}") as { displayName?: string; token?: string };
      const session = gateway.openSession(body.displayName || "Player", body.token);
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(session));
    });
    return;
  }
  const page = request.url ? clientFile(request.url) : null;
  if (page) {
    response.writeHead(200, {
      "content-type": page.type,
      "cache-control": isImageContentType(page.type) ? IMAGE_CACHE_CONTROL : CLIENT_CACHE_CONTROL,
    });
    createReadStream(page.file).pipe(response);
    return;
  }
  response.writeHead(404);
  response.end();
});

const wss = new WebSocketServer({ server, path: "/ws" });
wss.on("connection", (socket) => {
  let token = "";
  socket.on("message", async (raw) => {
    try {
      const message = JSON.parse(String(raw)) as ClientMessage;
      if (message.type === "authenticate") token = message.token;
      if (!token) {
        socket.send(JSON.stringify({ type: "error", code: "auth", message: "Send authenticate first." }));
        return;
      }
      const result = await gateway.handle(token, message.type === "authenticate" ? message : message);
      const bucket = sockets.get(token) ?? new Set();
      bucket.add(socket);
      sockets.set(token, bucket);
      for (const entry of result.direct) socket.send(JSON.stringify(entry));
      for (const projection of result.projections) {
        for (const target of sockets.get(projection.token) ?? []) target.send(JSON.stringify(projection.message));
      }
    } catch (error) {
      socket.send(JSON.stringify({ type: "error", code: "server", message: error instanceof Error ? error.message : "Server error." }));
    }
  });
  socket.on("close", () => {
    if (!token) return;
    sockets.get(token)?.delete(socket);
  });
});

server.listen(port, () => {
  console.log(`B5 match server listening on ${port} (match store: ${matchDbPath})`);
});
