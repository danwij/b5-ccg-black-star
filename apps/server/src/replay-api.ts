import type { ReplayStore } from "../../../tools/import/src/game-recording";
import type { ReplayExport, ReplaySummary } from "@b5/protocol";
import { encodeReplayFrame } from "@b5/protocol";
import type { ServerResponse } from "node:http";
import { Readable } from "node:stream";
import type { ReplayMaintenance } from "./replay-maintenance";

export function maintenanceResponse(maintenance: ReplayMaintenance, url: URL, method: string) {
  if (url.pathname === "/replays/maintenance" && method === "GET") return { status: 200, body: maintenance.status() };
  if (url.pathname === "/replays/maintenance/compact" && method === "POST") return { status: 202, body: maintenance.start() };
  if (url.pathname === "/replays/maintenance/cancel" && method === "POST") return { status: 202, body: maintenance.cancel() };
  return { status: 405, body: { error: "Method not allowed." } };
}

const locked = (game: ReplaySummary) => game.source === "match" && game.hasHuman && game.status !== "finished";

export function serveReplay(store: ReplayStore, url: URL, response: ServerResponse, method = "GET", maintenance?: ReplayMaintenance): void {
  const result: ReturnType<typeof replayResponse> = maintenance && (url.pathname === "/replays/maintenance" || url.pathname.startsWith("/replays/maintenance/"))
    ? maintenanceResponse(maintenance, url, method) : replayResponse(store, url, method);
  if (result.download) {
    response.writeHead(result.status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
      "content-disposition": `attachment; filename="${result.filename}"` });
    const stream = Readable.from(result.download);
    stream.on("error", () => response.destroy());
    response.on("close", () => stream.destroy());
    stream.pipe(response); return;
  }
  response.writeHead(result.status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(result.body));
}

/** This API never returns session tokens, authority snapshots, or live human hands. */
export function replayResponse(store: ReplayStore, url: URL, method = "GET"): { status: number; body?: unknown; download?: Iterable<string>; filename?: string } {
  const parts = url.pathname.split("/").filter(Boolean);
  if (method !== "GET" && !(method === "POST" && parts.length === 3 && parts[2] === "compact"))
    return { status: 405, body: { error: "Method not allowed." } };
  const integer = (name: string, fallback: number, min: number) => {
    const value = Number(url.searchParams.get(name) ?? fallback);
    return Number.isSafeInteger(value) && value >= min ? value : fallback;
  };
  if (parts.length === 1) return { status: 200, body: store.list(integer("offset", 0, 0)).map(game => locked(game)
    ? { ...game, seed: undefined, provenance: { cwd: "", argv: [] }, players: game.players.map(({ deck, ...player }) => player) }
    : game) };
  const summary = store.summary(parts[1]);
  if (!summary) return { status: 404, body: { error: "Recording not found." } };
  if (method === "POST" && parts[2] === "compact") {
    if (summary.status !== "finished") return { status: 409, body: { error: "Finish the match before cleaning its recording." } };
    try { return { status: 200, body: store.compact(summary.id) }; }
    catch { return { status: 500, body: { error: "Cleanup failed; the recording was preserved." } }; }
  }
  if (locked(summary)) return { status: 409, body: { error: "This human match is still in progress." } };
  if (parts.length === 2) return { status: 200, body: summary };
  if (parts.length === 3 && parts[2] === "export") {
    const header: Omit<ReplayExport, "frames"> = {
      format: "b5-game-recording", version: 2, exportedAt: new Date().toISOString(),
      partial: summary.status !== "finished", frameCount: summary.lastSequence + 1, summary,
    };
    return { status: 200, filename: `b5-game-${summary.id.replace(/[^a-zA-Z0-9-]/g, "_")}.json`,
      download: exportFrames(store, header) };
  }
  if (parts.length === 3 && parts[2] === "frames") {
    // One action is the default. A short prefix is enough to find the dealt opening.
    return { status: 200, body: store.frames(summary.id, integer("after", -1, -1), Math.min(16, integer("limit", 1, 1))) };
  }
  return { status: 404, body: { error: "Unknown replay resource." } };
}

/** Bound decompression memory and hold a fixed archive boundary for partial evaluations. */
function* exportFrames(store: ReplayStore, header: Omit<ReplayExport, "frames">): Generator<string> {
  yield JSON.stringify(header).slice(0, -1) + ',"frames":[\n';
  let next = 0;
  let previous: ReturnType<typeof encodeReplayFrame>["state"] | undefined;
  while (next < header.frameCount) {
    const batch = store.frames(header.summary.id, next - 1, Math.min(16, header.frameCount - next));
    if (!batch.length) throw new Error("Recording is missing exported frames.");
    for (const frame of batch) {
      if (frame.sequence !== next) throw new Error("Recording has a gap in exported frames.");
      const encoded = encodeReplayFrame(frame, previous);
      yield (next ? ",\n" : "") + JSON.stringify(encoded.frame);
      previous = encoded.state;
      next++;
    }
  }
  yield "\n]}\n";
}
