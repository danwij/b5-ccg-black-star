import { createRequire } from "node:module";
import { randomUUID, createHash } from "node:crypto";
import { resolve, dirname } from "node:path";
import { mkdirSync, existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync, gunzipSync } from "node:zlib";
import type { DatabaseSync } from "node:sqlite";
import type { Engine } from "@b5/engine-kernel";
import type { ReplayFrame, ReplaySummary } from "@b5/protocol";

/** Independent archive: a committed frame survives even if an evaluation worker is killed. */
const sourceDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const frozenPath = resolve(sourceDirectory, "frozen-run.json");
const frozenBytes = existsSync(frozenPath) ? readFileSync(frozenPath) : undefined;
const frozen = frozenBytes ? JSON.parse(frozenBytes.toString()) : undefined;
const frozenHash = frozenBytes ? createHash("sha256").update(frozenBytes).digest("hex") : undefined;
export class ReplayStore {
  private db: DatabaseSync;
  constructor(path = process.env.REPLAY_DB_PATH ?? resolve(frozen?.sourceRoot ?? sourceDirectory, "replays.sqlite")) {
    mkdirSync(dirname(path), { recursive: true });
    const sqlite = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
    this.db = new sqlite.DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=30000; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS replay_games (id TEXT PRIMARY KEY, summary TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS replay_frames (game_id TEXT NOT NULL, sequence INTEGER NOT NULL,
        frame BLOB NOT NULL, PRIMARY KEY(game_id, sequence));`);
  }
  list(offset = 0, limit = 30): ReplaySummary[] {
    return this.db.prepare("SELECT summary FROM replay_games ORDER BY rowid DESC LIMIT ? OFFSET ?")
      .all(limit, offset).map(row => JSON.parse(String(row.summary)));
  }
  summary(id: string): ReplaySummary | null {
    const row = this.db.prepare("SELECT summary FROM replay_games WHERE id=?").get(id);
    return row ? JSON.parse(String(row.summary)) : null;
  }
  frames(id: string, after = -1, limit = 1): ReplayFrame[] {
    return this.db.prepare("SELECT frame FROM replay_frames WHERE game_id=? AND sequence>? ORDER BY sequence LIMIT ?")
      .all(id, after, limit).map(row => JSON.parse(gunzipSync(row.frame as Uint8Array).toString()));
  }
  write(summary: ReplaySummary, frame: ReplayFrame): void {
    const compressed = gzipSync(JSON.stringify(frame));
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("INSERT INTO replay_frames VALUES (?, ?, ?)").run(summary.id, frame.sequence, compressed);
      this.db.prepare("INSERT INTO replay_games VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET summary=excluded.summary")
        .run(summary.id, JSON.stringify(summary));
      this.db.exec("COMMIT");
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }
  close(): void { this.db.close(); }
}

let defaultStore: ReplayStore | undefined;
const attached = new WeakSet<Engine>();
export function recordGame(engine: Engine, options: {
  source: "match" | "evaluation" | "lab";
  seats?: Array<{ seatId: string; controller: "human" | "computer"; deckName?: string; computerPlayerId?: string; computerPlayerHash?: string }>;
  store?: ReplayStore; seed?: number; id?: string;
}): string {
  if (attached.has(engine)) throw new Error("Engine already has a game recorder.");
  const id = options.id ?? randomUUID();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))
    throw new Error("A recorded game ID must be a UUID.");
  const store = options.store ?? (defaultStore ??= new ReplayStore());
  const prior = store.summary(id);
  if (prior) {
    const latest = store.frames(id, prior.lastSequence - 1)[0];
    if (!latest) throw new Error("Archive is missing its last committed frame.");
    const missing = latest.observation.version - engine.state.version;
    if (missing < 0) throw new Error("Recovery snapshot is ahead of its recording; refusing to skip actions.");
    // The archive commits before the recovery store. Complete that narrow crash
    // window before accepting another command, so reconnect cannot branch history.
    if (missing > 0) {
      if (JSON.stringify(prior.manifest) !== JSON.stringify(engine.state.manifest)) throw new Error("Recording rules do not match recovery rules.");
      const frames = store.frames(id, prior.lastSequence - missing, missing);
      if (frames.length !== missing) throw new Error("Archive recovery has a missing action.");
      for (const frame of frames) {
        if (!frame.actor || !frame.command || frame.command.expectedVersion !== engine.state.version || !engine.apply(frame.actor, frame.command).ok)
          throw new Error("Unable to recover the last recorded action.");
      }
    }
  }
  attached.add(engine);
  const startedAt = prior?.startedAt ?? new Date().toISOString();
  const seed = options.seed ?? prior?.seed ?? (engine.state.version === 0 ? engine.state.randomState : undefined);
  let sequence = prior?.lastSequence ?? -1;
  const save = (actor?: string, command?: ReplayFrame["command"], actionLabel?: string) => {
    const observation = engine.projectReplay();
    // Recorded views have no executable decisions; playback never invokes the engine.
    observation.legalActions = []; observation.pending = null;
    const recordedAt = new Date().toISOString();
    const players = engine.state.factions.map(seat => ({ seatId: seat.seatId, name: seat.displayName, race: seat.race,
      computerPlayerId: options.seats?.find(entry => entry.seatId === seat.seatId)?.computerPlayerId ?? prior?.players.find(entry => entry.seatId === seat.seatId)?.computerPlayerId,
      computerPlayerHash: options.seats?.find(entry => entry.seatId === seat.seatId)?.computerPlayerHash ?? prior?.players.find(entry => entry.seatId === seat.seatId)?.computerPlayerHash,
      controller: options.seats?.find(entry => entry.seatId === seat.seatId)?.controller ?? "computer" as const,
      deckName: options.seats?.find(entry => entry.seatId === seat.seatId)?.deckName
        ?? prior?.players.find(entry => entry.seatId === seat.seatId)?.deckName ?? `${seat.race} deck`,
      deck: engine.state.submittedDeckLists?.[seat.seatId] }));
    const summary: ReplaySummary = { schemaVersion: 1, id, matchId: engine.state.matchId, source: options.source,
      startedAt, updatedAt: recordedAt, status: engine.state.status, lastSequence: ++sequence,
      hasHuman: players.some(seat => seat.controller === "human"), players,
      manifest: engine.state.manifest, seed,
      provenance: prior?.provenance ?? { cwd: process.cwd(), argv: process.argv, node: process.version,
        ...(frozen ? { frozenSource: frozenPath, frozenHash } : {}) } };
    store.write(summary, { sequence, recordedAt, actor, command, actionLabel, observation });
  };
  if (!prior) save();
  const apply = engine.apply.bind(engine);
  let recordingFailure: unknown;
  engine.apply = (actor, command) => {
    if (recordingFailure) throw new Error("Recording failed; restart the match server before continuing.", { cause: recordingFailure });
    const version = engine.state.version;
    const selected = command.args?.optionIds;
    const actionLabel = command.kind === "submitChoice" && Array.isArray(selected)
      ? selected.map(id => engine.state.pending?.options.find(option => option.id === id)?.label ?? "Recorded choice").join(", ")
      : command.kind.replace(/([a-z])([A-Z])/g, "$1 $2");
    const result = apply(actor, command);
    if (result.ok && engine.state.version !== version) {
      try { save(actor, command, actionLabel); }
      catch (error) { recordingFailure = error; throw error; }
    }
    return result;
  };
  return id;
}
