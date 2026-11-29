import type { IncomingMessage, ServerResponse } from "node:http";
import { json } from "./auth-api";
import type { Account } from "./auth";
import { deckCardOptions, DeckRequestError, readDeckRecipe, SqliteDeckLibrary, validateDeckRecipe } from "./deck-library";

export async function serveDeckAdmin(request: IncomingMessage, response: ServerResponse, path: string,
  library: SqliteDeckLibrary, knownPrintings: ReadonlySet<number>, authenticate: () => Account | null,
  changed: () => void): Promise<void> {
  try {
    if (authenticate()?.role !== "admin") throw new DeckRequestError(403, "Admin access required.");
    if (request.method === "GET" && path === "/admin/decks") {
      json(response, 200, library.drafts());
      return;
    }
    if (request.method === "GET" && path === "/admin/decks/options") {
      json(response, 200, deckCardOptions(knownPrintings));
      return;
    }
    const route = /^\/admin\/decks\/(custom-[a-f0-9-]{36})(?:\/(publish|archive))?$/.exec(path);
    if (request.method === "GET" && route && !route[2]) {
      json(response, 200, library.draft(route[1]!));
      return;
    }
    if (request.method !== "POST" || !route && !["/admin/decks", "/admin/decks/validate"].includes(path))
      throw new DeckRequestError(404, "Unknown deck action.");
    if (request.headers["content-type"]?.split(";")[0]?.trim() !== "application/json")
      throw new DeckRequestError(415, "Send a JSON deck request.");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      const buffer = Buffer.from(chunk);
      size += buffer.length;
      if (size > 256 * 1024) {
        request.resume();
        throw new DeckRequestError(413, "The deck request is too large.");
      }
      chunks.push(buffer);
    }
    let body: { recipe?: unknown; version?: unknown; id?: string };
    try {
      body = JSON.parse(Buffer.concat(chunks).toString());
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    } catch {
      throw new DeckRequestError(400, "Send a valid deck request.");
    }
    const account = authenticate();
    if (account?.role !== "admin") throw new DeckRequestError(403, "Admin access required.");
    const id = route?.[1];
    const version = body.version;
    if (id && (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1))
      throw new DeckRequestError(400, "Supply the saved draft version.");
    if (route?.[2] === "publish" || route?.[2] === "archive") {
      const draft = route[2] === "publish" ? library.publish(id!, version as number, account.id) : library.archive(id!, version as number, account.id);
      json(response, 200, draft);
      try { changed(); } catch (error) { console.error("Deck choices could not refresh", error); }
      return;
    }
    const existingId = id ?? (path.endsWith("/validate") && typeof body.id === "string" && body.id.startsWith("custom-") ? body.id : undefined);
    const recipe = readDeckRecipe(body.recipe, knownPrintings, existingId ? library.draft(existingId).recipe : undefined);
    if (path.endsWith("/validate")) {
      json(response, 200, { issues: validateDeckRecipe(recipe) });
      return;
    }
    json(response, id ? 200 : 201, library.save(recipe, account.id, id, version as number | undefined));
  } catch (error) {
    if (error instanceof DeckRequestError) json(response, error.status, { error: error.message, issues: error.issues });
    else {
      console.error("Deck library request failed", error);
      json(response, 500, { error: "The deck library could not complete this request. Try again." });
    }
  }
}
