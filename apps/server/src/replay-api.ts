import type { ReplayStore } from "../../../tools/import/src/game-recording";
import type { ReplaySummary } from "@b5/protocol";

const locked = (game: ReplaySummary) => game.source === "match" && game.hasHuman && game.status !== "finished";
/** This API never returns session tokens, authority snapshots, or live human hands. */
export function replayResponse(store: ReplayStore, url: URL): { status: number; body: unknown } {
  const parts = url.pathname.split("/").filter(Boolean);
  const integer = (name: string, fallback: number, min: number) => {
    const value = Number(url.searchParams.get(name) ?? fallback);
    return Number.isSafeInteger(value) && value >= min ? value : fallback;
  };
  if (parts.length === 1) return { status: 200, body: store.list(integer("offset", 0, 0)).map(game => locked(game)
    ? { ...game, seed: undefined, provenance: { cwd: "", argv: [] }, players: game.players.map(({ deck, ...player }) => player) }
    : game) };
  const summary = store.summary(parts[1]);
  if (!summary) return { status: 404, body: { error: "Recording not found." } };
  if (locked(summary)) return { status: 409, body: { error: "This human match is still in progress." } };
  if (parts.length === 2) return { status: 200, body: summary };
  if (parts.length === 3 && parts[2] === "frames") {
    // One action is the default. A short prefix is enough to find the dealt opening.
    return { status: 200, body: store.frames(summary.id, integer("after", -1, -1), Math.min(16, integer("limit", 1, 1))) };
  }
  return { status: 404, body: { error: "Unknown replay resource." } };
}
