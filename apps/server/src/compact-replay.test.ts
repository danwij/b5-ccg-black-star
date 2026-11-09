import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { compactReplayState, decodeReplayFrames, encodeReplayFrame, type ReplayExport, type ReplayFrame } from "@b5/protocol";
import { ReplayStore, recordGame, replayCardDetails } from "../../../tools/import/src/game-recording";
import { createTutorialEngine } from "./tutorial";
import { replayResponse } from "./replay-api";
import { httpPermission } from "./access-control";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
function fixture() {
  const store = new ReplayStore(":memory:");
  const { engine } = createTutorialEngine();
  const id = recordGame(engine, { source: "evaluation", store });
  const frame = store.frames(id)[0], summary = store.summary(id)!;
  store.close();
  return { frame, summary, id };
}

describe("compact replay", () => {
  it("round trips default resets, removals, reordering and shared card references without retaining prose", () => {
    const { frame, summary } = fixture();
    const frames = [structuredClone(frame)];
    const next = structuredClone(frame); next.sequence = 1;
    next.observation.cards[0].normalDamage = 4;
    next.observation.cards[0].rotated = true;
    next.observation.cards[0].attachedTo = "host";
    next.observation.cards[0].marks = { destiny: 2 };
    next.observation.cards.reverse();
    next.observation.globals.shadowWar = true;
    next.observation.globals.shadowInfluence = 7;
    next.observation.factions[0].unrest = 3;
    next.observation.factions[0].eliminated = true;
    next.observation.states = [{ id: "war-test", kind: "war", parties: ["seat-1", "seat-2"] }];
    frames.push(next);
    const reset = structuredClone(frame); reset.sequence = 2;
    frames.push(reset);
    let previous: ReturnType<typeof compactReplayState> | undefined;
    const encoded = frames.map(frame => { const item = encodeReplayFrame(frame, previous); previous = item.state; return item.frame; });
    const json = JSON.stringify(encoded);
    expect(json).not.toContain('"normalDamage":0');
    expect(json).not.toContain('"rotated":false');
    expect(json).not.toContain('"marks":{}');
    expect(json).not.toContain('"log"');
    expect(json).not.toContain('"text"');
    expect(json).not.toContain('"printedCost"');
    const decoded = decodeReplayFrames(JSON.parse(json), summary, replayCardDetails);
    expect(decoded).toEqual(frames);
    expect(decoded[2].observation.cards[0].normalDamage).toBe(0);
    expect(decoded[2].observation.cards[0].rotated).toBe(false);
    expect(decoded[2].observation.cards[0].attachedTo).toBeUndefined();
    expect(decoded[2].observation.cards[0].marks).toEqual({});
    // Mutating a returned frame cannot change another frame or its decoder base.
    decoded[0].observation.cards[0].effectiveTraits!.push("test");
    expect(decoded[2].observation.cards[0].effectiveTraits).not.toContain("test");
  });

  it("cleans legacy recordings atomically, preserves replay state and can seek across checkpoints after restart", () => {
    const { frame, summary, id } = fixture();
    const dir = mkdtempSync(join(tmpdir(), "b5-compact-")), path = join(dir, "archive.sqlite");
    const db = new DatabaseSync(path);
    db.exec("CREATE TABLE replay_games(id TEXT PRIMARY KEY, summary TEXT NOT NULL); CREATE TABLE replay_frames(game_id TEXT, sequence INTEGER, frame BLOB, PRIMARY KEY(game_id,sequence));");
    const count = 260;
    db.prepare("INSERT INTO replay_games VALUES (?,?)").run(id, JSON.stringify({ ...summary, status: "finished", lastSequence: count - 1 }));
    const expected: ReplayFrame[] = [];
    for (let sequence = 0; sequence < count; sequence++) {
      const next = structuredClone(frame); next.sequence = sequence;
      next.observation.version = sequence;
      next.observation.cards[0].normalDamage = sequence % 3 ? 2 : 0;
      next.observation.cards[0].rotated = Boolean(sequence % 2);
      expected.push(next);
      db.prepare("INSERT INTO replay_frames VALUES (?,?,?)").run(id, sequence, gzipSync(JSON.stringify({ ...next,
        actionLabel: "legacy action", observation: { ...next.observation, log: Array.from({length: sequence}, () => ({ text: "legacy prose log" })) } })));
    }
    db.close();
    let store = new ReplayStore(path);
    try {
      const result = replayResponse(store, new URL(`http://local/replays/${id}/compact`), "POST");
      expect(result.status).toBe(200);
      const size = result.body as { beforeBytes: number; afterBytes: number };
      expect(size.afterBytes).toBeLessThan(size.beforeBytes * 0.3);
      store.close(); store = new ReplayStore(path);
      for (const after of [127, -1, 255, 17, 126, 258]) expect(store.frames(id, after, 2)).toEqual(expected.slice(after + 1, after + 3));
      const exported = JSON.parse([...replayResponse(store, new URL(`http://local/replays/${id}/export`)).download!].join("")) as ReplayExport;
      expect(decodeReplayFrames(exported.frames, exported.summary, replayCardDetails)).toEqual(expected);
      const second = store.compact(id);
      expect(second.afterBytes).toBe(second.beforeBytes);
      const raw = new DatabaseSync(path, { readOnly: true });
      try {
        const sample = raw.prepare("SELECT frame FROM replay_frames WHERE sequence=0").get()!;
        const text = gunzipSync(sample.frame as Uint8Array).toString();
        expect(text).not.toContain('"log"'); expect(text).not.toContain('"name"'); expect(text).not.toContain('"text"');
      } finally { raw.close(); }
    } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
  });

  it("refuses cleanup of active matches and rolls back a failed conversion", () => {
    expect(httpPermission("/replays/id/compact", "POST")).toBe("admin");
    const { frame, summary, id } = fixture();
    const store = new ReplayStore(":memory:");
    try {
      store.write(summary, frame);
      expect(replayResponse(store, new URL(`http://local/replays/${id}/compact`), "POST").status).toBe(409);
      expect(replayResponse(store, new URL(`http://local/replays/${id}/compact`)).status).toBe(404);
      const db = Reflect.get(store, "db") as InstanceType<typeof DatabaseSync>;
      db.prepare("INSERT INTO replay_frames VALUES (?,?,?)").run(id, 1, Buffer.from("corrupted"));
      const before = db.prepare("SELECT frame FROM replay_frames WHERE sequence=0").get()!.frame;
      expect(() => store.compact(id)).toThrow();
      expect(db.prepare("SELECT frame FROM replay_frames WHERE sequence=0").get()!.frame).toEqual(before);
    } finally { store.close(); }
  });
});
