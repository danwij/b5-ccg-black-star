import { createRequire } from "node:module";
import { gzipSync, gunzipSync } from "node:zlib";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { compactReplayState, type ReplayFrame } from "@b5/protocol";
import { ReplayStore, recordGame } from "../../../tools/import/src/game-recording";
import { createTutorialEngine } from "./tutorial";
import { ReplayMaintenance } from "./replay-maintenance";
import { maintenanceResponse } from "./replay-api";
import { httpPermission } from "./access-control";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
function fixture(count = 140) {
  const dir = mkdtempSync(join(tmpdir(), "b5-online-cleanup-")), path = join(dir, "archive.sqlite");
  const store = new ReplayStore(path), { engine } = createTutorialEngine();
  const id = recordGame(engine, { source: "evaluation", store });
  const first = store.frames(id)[0], summary = { ...store.summary(id)!, lastSequence: count - 1 };
  const db = new DatabaseSync(path), frames: ReplayFrame[] = [];
  db.exec("DELETE FROM replay_frames");
  for (let sequence = 0; sequence < count; sequence++) {
    const frame = structuredClone(first); frame.sequence = sequence; frame.observation.version = sequence;
    frame.observation.cards[0].normalDamage = sequence % 3;
    frame.observation.cards[0].rotated = Boolean(sequence % 2);
    frames.push(frame);
    db.prepare("INSERT INTO replay_frames VALUES (?,?,?)").run(id, sequence, gzipSync(JSON.stringify(frame)));
  }
  db.prepare("UPDATE replay_games SET summary=? WHERE id=?").run(JSON.stringify(summary), id);
  return { dir, path, store, db, id, frames, summary,
    close() { store.close(); db.close(); rmSync(dir, { recursive: true, force: true }); } };
}
const state = (frame: ReplayFrame) => JSON.parse(JSON.stringify(compactReplayState(frame)));

it("converts a fixed prefix while other connections append and seek between short transactions", async () => {
  const f = fixture(), writer = new ReplayStore(f.path), reader = new ReplayStore(f.path);
  try {
    const appended = structuredClone(f.frames.at(-1)!); appended.sequence++; appended.observation.version++;
    let batches = 0, total = 0;
    const work = f.store.compactOnline(f.id, progress => {
      expect(progress.frames).toBeLessThanOrEqual(4); batches++; total += progress.frames;
      if (batches === 1) setImmediate(() => {
        // This writer can acquire its lock before cleanup finishes.
        writer.write({ ...f.summary, lastSequence: appended.sequence }, appended);
        expect(state(reader.frames(f.id, 126, 1)[0])).toEqual(state(f.frames[127]));
      });
    });
    expect(total).toBe(4); // remaining work yields to the event loop
    await work;
    expect(total).toBe(140); expect(batches).toBe(35);
    expect(f.store.summary(f.id)?.lastSequence).toBe(140);
    const actual = reader.frames(f.id, -1, 200);
    expect(actual.map(state)).toEqual([...f.frames, appended].map(state));
    expect(actual.map(frame => frame.sequence)).toEqual(Array.from({ length: 141 }, (_, i) => i));
  } finally { writer.close(); reader.close(); f.close(); }
});

it("rolls back only a failed batch and safely resumes a partially converted archive", async () => {
  const f = fixture(12);
  try {
    const original = f.db.prepare("SELECT frame FROM replay_frames WHERE sequence=4").get()!.frame;
    f.db.exec("CREATE TRIGGER reject_cleanup BEFORE UPDATE ON replay_frames WHEN old.sequence=5 BEGIN SELECT RAISE(ABORT,'busy test'); END");
    await expect(f.store.compactOnline(f.id, () => {})).rejects.toThrow("busy test");
    expect(f.db.prepare("SELECT frame FROM replay_frames WHERE sequence=4").get()!.frame).toEqual(original);
    expect(JSON.parse(gunzipSync(f.db.prepare("SELECT frame FROM replay_frames WHERE sequence=0").get()!.frame as Uint8Array).toString()).format).toBe("b5-compact-frame");
    f.db.exec("DROP TRIGGER reject_cleanup");
    await f.store.compactOnline(f.id, () => {});
    expect(f.store.frames(f.id, -1, 20).map(state)).toEqual(f.frames.map(state));
  } finally { f.close(); }
});

it("runs one admin job with cancellation and retry", async () => {
  const f = fixture(12), maintenance = new ReplayMaintenance(f.store);
  try {
    expect(httpPermission("/replays/maintenance", "GET")).toBe("admin");
    expect(httpPermission("/replays/maintenance/compact", "POST")).toBe("admin");
    const start = maintenanceResponse(maintenance, new URL("http://local/replays/maintenance/compact"), "POST");
    expect(start.status).toBe(202);
    expect(maintenance.start().startedAt).toBe(maintenance.status().startedAt);
    maintenance.cancel(); await maintenance.settled(); expect(maintenance.status().status).toBe("cancelled");
    maintenance.start(); await maintenance.settled();
    expect(maintenance.status()).toMatchObject({ status: "complete", totalGames: 1, completedGames: 1, frames: 12, failedGames: 0 });
    expect(maintenance.status().afterBytes).toBeLessThan(maintenance.status().beforeBytes);
    expect(maintenanceResponse(maintenance, new URL("http://local/replays/maintenance/compact"), "GET").status).toBe(405);
    expect(f.store.frames(f.id, -1, 20).map(state)).toEqual(f.frames.map(state));
  } finally { f.close(); }
});

it("cancels after a committed batch and snapshots match identifiers before new games arrive", async () => {
  const f = fixture(12);
  try {
    let cancelled = false, frames = 0;
    await f.store.compactOnline(f.id, batch => { frames += batch.frames; cancelled = true; }, () => cancelled);
    expect(frames).toBe(4);
    expect(f.store.frames(f.id, -1, 20).map(state)).toEqual(f.frames.map(state));
    const original = f.store.compactOnline.bind(f.store);
    let added = false;
    f.store.compactOnline = async (...args) => {
      if (!added) { added = true; recordGame(createTutorialEngine().engine, { source: "evaluation", store: f.store }); }
      await original(...args);
    };
    const maintenance = new ReplayMaintenance(f.store);
    maintenance.start(); await maintenance.settled();
    expect(maintenance.status()).toMatchObject({ status: "complete", totalGames: 1, completedGames: 1 });
    expect(f.store.ids()).toHaveLength(2);
    maintenance.start(); await maintenance.settled();
    expect(maintenance.status()).toMatchObject({ status: "complete", totalGames: 2, completedGames: 2 });
  } finally { f.close(); }
});
