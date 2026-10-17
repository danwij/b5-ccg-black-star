import { createReadStream, existsSync } from "node:fs";
import { createServer } from "node:http";
import { basename, join } from "node:path";
import { loadOwnerCatalog } from "@b5/card-catalog/owner";
import pg from "pg";
import { WebSocketServer } from "ws";
import type { ClientMessage } from "@b5/protocol";
import { GameGateway } from "./gateway";
import { MemoryMatchStore, PostgresMatchStore } from "./store";

const root = process.cwd();
const ownerCatalog = loadOwnerCatalog(join(root, "data.sqlite"), join(root, "card_images"));
const ownerCards = ownerCatalog.cards;
const assetRoots = {
  cards: join(root, "card_images"),
  graphics: join(root, "graphics"),
};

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

async function createStore() {
  if (!process.env.DATABASE_URL) return new MemoryMatchStore();
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const store = new PostgresMatchStore(pool);
  await store.ensureSchema();
  return store;
}

const store = await createStore();
const gateway = new GameGateway(store);
const sockets = new Map<string, Set<import("ws").WebSocket>>();

const server = createServer((request, response) => {
  if (request.url === "/health") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true, cards: ownerCards.length, store: store instanceof PostgresMatchStore ? "postgres" : "memory" }));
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
  const asset = request.url ? assetFile(request.url) : null;
  if (asset) {
    response.writeHead(200, { "content-type": asset.type, "cache-control": "public, max-age=86400" });
    createReadStream(asset.file).pipe(response);
    return;
  }
  if (request.method === "POST" && request.url === "/session") {
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString() || "{}") as { displayName?: string };
      const session = gateway.openSession(body.displayName || "Player");
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(session));
    });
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
  console.log(`B5 match server listening on ${port}`);
});
