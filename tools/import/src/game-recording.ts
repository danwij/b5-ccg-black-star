import { createRequire } from "node:module";
import { randomUUID, createHash } from "node:crypto";
import { resolve, dirname } from "node:path";
import { mkdirSync, existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync, gunzipSync } from "node:zlib";
import type { DatabaseSync } from "node:sqlite";
import type { Engine } from "@b5/engine-kernel";
import type { ReplayFrame, ReplaySummary } from "@b5/protocol";
import { compactReplayState, decodeReplayFrame, encodeReplayFrame } from "@b5/protocol";
import type { CompactReplayFrame } from "@b5/protocol";
import { getCard } from "@b5/card-catalog";

export const replayCardDetails = (id: string, ruleset: string) => {
  const card = getCard(id);
  if (!card) throw new Error(`Replay card ${id} is unavailable in this catalog.`);
  return { name: card.name, primaryType: card.primaryType, printedCost: card.printedCost,
    text: card.effectiveTextByRuleset[ruleset], errata: id.startsWith("published.") };
};
type CompactState = ReturnType<typeof compactReplayState>;
const pack = (frame: CompactReplayFrame) => gzipSync(JSON.stringify({ format: "b5-compact-frame", frame }));

/** Independent archive: a committed frame survives even if an evaluation worker is killed. */
const sourceDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const frozenPath = resolve(sourceDirectory, "frozen-run.json");
const frozenBytes = existsSync(frozenPath) ? readFileSync(frozenPath) : undefined;
const frozen = frozenBytes ? JSON.parse(frozenBytes.toString()) : undefined;
const frozenHash = frozenBytes ? createHash("sha256").update(frozenBytes).digest("hex") : undefined;
export class ReplayStore {
  private db: DatabaseSync;
  private previous?: { id: string; sequence: number; state: CompactState };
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
  ids(): string[] { return this.db.prepare("SELECT id FROM replay_games ORDER BY rowid").all().map(row => String(row.id)); }
  summary(id: string): ReplaySummary | null {
    const row = this.db.prepare("SELECT summary FROM replay_games WHERE id=?").get(id);
    return row ? JSON.parse(String(row.summary)) : null;
  }
  frames(id: string, after = -1, limit = 1): ReplayFrame[] {
    if (limit <= 0) return [];
    const first = this.db.prepare("SELECT sequence FROM replay_frames WHERE game_id=? AND sequence>? ORDER BY sequence LIMIT 1").get(id, after);
    if (!first) return [];
    const summary = this.summary(id);
    if (!summary) throw new Error("Recording has no summary.");
    const cached = this.previous?.id === id && this.previous.sequence === Number(first.sequence) - 1 ? this.previous : undefined;
    // Version 2 checkpoints are implicit every 128 frames. Legacy rows are all
    // full frames, so the same boundary works without changing the shared schema.
    const checkpoint = cached ? Number(first.sequence) : Math.floor(Number(first.sequence) / 128) * 128;
    let state = cached?.state;
    const frames: ReplayFrame[] = [];
    const rows = this.db.prepare("SELECT sequence, frame FROM replay_frames WHERE game_id=? AND sequence>=? ORDER BY sequence LIMIT ?")
      .all(id, checkpoint, Number(first.sequence) - checkpoint + limit);
    let next = checkpoint;
    for (const row of rows) {
      if (Number(row.sequence) !== next++) throw new Error("Recording has a gap in its frames.");
      const stored = JSON.parse(gunzipSync(row.frame as Uint8Array).toString());
      let frame: ReplayFrame;
      if (stored.format === "b5-compact-frame") {
        const decoded = decodeReplayFrame(stored.frame, summary, state, replayCardDetails);
        frame = decoded.frame; state = decoded.state;
      } else { frame = stored; state = compactReplayState(frame); }
      if (frame.sequence !== Number(row.sequence)) throw new Error("Recording frame sequence does not match its index.");
      this.previous = { id, sequence: frame.sequence, state: state! };
      if (frame.sequence > after) frames.push(frame);
    }
    return frames;
  }
  write(summary: ReplaySummary, frame: ReplayFrame): void {
    let previous = this.previous?.id === summary.id && this.previous.sequence === frame.sequence - 1 ? this.previous.state : undefined;
    if (frame.sequence > 0 && previous === undefined) {
      const prior = this.frames(summary.id, frame.sequence - 2, 1)[0];
      if (!prior || prior.sequence !== frame.sequence - 1) throw new Error("Recording is missing the preceding frame.");
      previous = compactReplayState(prior);
    }
    const checkpoint = frame.sequence % 128 === 0;
    const encoded = encodeReplayFrame(frame, checkpoint ? undefined : previous);
    const compressed = pack(encoded.frame);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("INSERT INTO replay_frames (game_id, sequence, frame) VALUES (?, ?, ?)")
        .run(summary.id, frame.sequence, compressed);
      this.db.prepare("INSERT INTO replay_games VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET summary=excluded.summary")
        .run(summary.id, JSON.stringify(summary));
      this.db.exec("COMMIT");
      this.previous = { id: summary.id, sequence: frame.sequence, state: encoded.state };
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }
  /** Atomic per match. Leaves actions, identities and changing state intact; drops printed details and prose logs. */
  compact(id: string): { frames: number; beforeBytes: number; afterBytes: number } {
    if (!this.summary(id)) throw new Error("Recording not found.");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const bytes = () => Number(this.db.prepare("SELECT coalesce(sum(length(frame)),0) AS bytes FROM replay_frames WHERE game_id=?").get(id)!.bytes);
      const beforeBytes = bytes();
      let previous: CompactState | undefined, count = 0;
      this.previous = undefined;
      for (;;) {
        const batch = this.frames(id, count - 1, 16);
        if (!batch.length) break;
        for (const frame of batch) {
          if (frame.sequence !== count) throw new Error("Recording has a gap in its frames.");
          const checkpoint = count % 128 === 0;
          const encoded = encodeReplayFrame(frame, checkpoint ? undefined : previous);
          this.db.prepare("UPDATE replay_frames SET frame=? WHERE game_id=? AND sequence=?")
            .run(pack(encoded.frame), id, count);
          previous = encoded.state; count++;
        }
      }
      const afterBytes = bytes();
      this.db.exec("COMMIT");
      return { frames: count, beforeBytes, afterBytes };
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
    finally { this.previous = undefined; }
  }
  /** Online conversion: bounded transactions, no summary writes and a fixed archive prefix. */
  async compactOnline(id: string, progress: (batch: { frames: number; beforeBytes: number; afterBytes: number }) => void,
    cancelled: () => boolean = () => false): Promise<void> {
    const summary = this.summary(id);
    if (!summary) throw new Error("Recording not found.");
    // Accepted frames are immutable. Capture the prefix; concurrent appends and
    // summary updates remain untouched. Every batch commits before yielding.
    const boundary = summary.lastSequence + 1;
    let next = 0, previous: CompactState | undefined;
    while (next < boundary && !cancelled()) {
      const batch = this.frames(id, next - 1, Math.min(4, boundary - next));
      if (!batch.length) throw new Error("Recording has a gap in its frames.");
      let state = previous;
      const updates = batch.map(frame => {
        if (frame.sequence !== next++) throw new Error("Recording has a gap in its frames.");
        const encoded = encodeReplayFrame(frame, frame.sequence % 128 === 0 ? undefined : state);
        state = encoded.state;
        return { sequence: frame.sequence, bytes: pack(encoded.frame) };
      });
      let beforeBytes = 0, afterBytes = 0;
      this.db.exec("BEGIN IMMEDIATE");
      try {
        for (const update of updates) {
          const original = this.db.prepare("SELECT length(frame) AS bytes FROM replay_frames WHERE game_id=? AND sequence=?").get(id, update.sequence);
          if (!original) throw new Error("Recording changed during cleanup.");
          beforeBytes += Number(original.bytes); afterBytes += update.bytes.length;
          this.db.prepare("UPDATE replay_frames SET frame=? WHERE game_id=? AND sequence=?").run(update.bytes, id, update.sequence);
        }
        this.db.exec("COMMIT");
      } catch (error) { this.db.exec("ROLLBACK"); throw error; }
      previous = state;
      progress({ frames: updates.length, beforeBytes, afterBytes });
      await new Promise<void>(resolve => setImmediate(resolve));
    }
  }
  /** For offline maintenance only; close other users of the database first. */
  vacuum(): void { this.db.exec("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;"); }
  close(): void { this.db.close(); }
}

let defaultStore: ReplayStore | undefined;
const attached = new WeakSet<Engine>();
export function recordGame(engine: Engine, options: {
  source: "match" | "evaluation" | "lab";
  seats?: Array<{ seatId: string; controller: "human" | "computer"; deckName?: string; deckSelectionId?: string; computerPlayerId?: string; computerPlayerHash?: string }>;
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
      deckSelectionId: options.seats?.find(entry => entry.seatId === seat.seatId)?.deckSelectionId
        ?? prior?.players.find(entry => entry.seatId === seat.seatId)?.deckSelectionId,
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
    const finish = <R extends { ok: boolean }>(result: R): R => {
      if (result.ok && engine.state.version !== version) {
        try { save(actor, command, actionLabel); }
        catch (error) { recordingFailure = error; throw error; }
      }
      return result;
    };
    const result = apply(actor, command);
    // An authority running off the event loop answers later.
    return result instanceof Promise ? result.then(finish) as unknown as typeof result : finish(result);
  };
  return id;
}
