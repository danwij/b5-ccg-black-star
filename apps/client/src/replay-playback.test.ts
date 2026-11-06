import { describe, expect, it } from "vitest";
import type { ReplayFrame } from "@b5/protocol";
import { openingSequence, ReplayFrameCache, ReplayPlayback } from "./replay-playback";

const frame = (sequence: number) => ({ sequence } as ReplayFrame);
const board = (sequence: number, status: string, zones: string[]): ReplayFrame => ({
  sequence,
  observation: {
    status,
    hand: zones.filter(zone => zone === "hand").map(zone => ({ zone })),
    cards: zones.filter(zone => zone !== "hand").map(zone => ({ zone })),
  },
} as ReplayFrame);

describe("recorded game playback", () => {
  it("plays one action after the dwell and steps immediately when asked", async () => {
    let clock = 0;
    const shown: number[] = [];
    const p = new ReplayPlayback(frame(0), 3, async n => frame(n + 1), async f => { shown.push(f.sequence); }, () => clock);
    p.play();
    clock = 1999; await p.advance(); expect(shown).toEqual([]);
    clock = 2000; await p.advance(); expect(shown).toEqual([1]);
    clock = 2000; await p.advance(true); expect(shown).toEqual([1, 2]);
    p.pause(); clock = 10000; await p.advance(); expect(shown).toEqual([1, 2]);
    await p.advance(true); expect(shown).toEqual([1, 2, 3]); expect(p.ended).toBe(true); expect(p.paused).toBe(true);
    p.play(); await p.advance(true); expect(shown).toHaveLength(3);
  });
  it("starts the next dwell after the board is shown", async () => {
    let clock = 0;
    const p = new ReplayPlayback(frame(0), 2, async n => frame(n + 1), async () => { clock += 600; }, () => clock);
    p.play(); clock = 2000; await p.advance();
    clock = 4599; await p.advance(); expect(p.frame.sequence).toBe(1);
    clock = 4600; await p.advance(); expect(p.frame.sequence).toBe(2);
  });
  it("cancels an in-flight advance when a viewer starts inspecting", async () => {
    let clock = 0, deliver!: (f: ReplayFrame) => void;
    let presented = false;
    const p = new ReplayPlayback(frame(0), 2, () => new Promise(resolve => { deliver = resolve; }), async () => { presented = true; }, () => clock);
    p.play(); clock = 2000;
    const advance = p.advance(); p.pause(); deliver(frame(1)); await advance;
    expect(p.frame.sequence).toBe(0); expect(presented).toBe(false);
  });
  it("rejects gaps rather than skipping recorded actions", async () => {
    let clock = 0;
    const p = new ReplayPlayback(frame(0), 3, async () => frame(2), async () => {}, () => clock);
    clock = 2000; await expect(p.advance(true)).rejects.toThrow("missing action");
    expect(p.frame.sequence).toBe(0);
  });
  it("seeks to an action without waiting and stops at the ends", async () => {
    let clock = 0;
    const shown: number[] = [];
    const p = new ReplayPlayback(frame(0), 5, async n => frame(n + 1), async f => { shown.push(f.sequence); }, () => clock);
    await p.seek(4); expect(shown).toEqual([4]); expect(p.frame.sequence).toBe(4); expect(p.paused).toBe(true);
    clock = 10; await p.seek(0); expect(p.frame.sequence).toBe(0);
    await p.seek(99); expect(p.frame.sequence).toBe(5); expect(p.ended).toBe(true);
    await p.seek(-3); expect(p.frame.sequence).toBe(0);
  });
  it("cancels an in-flight step when the viewer scrubs again", async () => {
    let calls = 0;
    const delivered: Array<(frame: ReplayFrame | undefined) => void> = [];
    let clock = 0;
    const shown: number[] = [];
    const p = new ReplayPlayback(frame(0), 5, () => new Promise(resolve => { delivered[calls++] = resolve; }), async f => { shown.push(f.sequence); }, () => clock);
    p.play(); clock = 2000;
    const advance = p.advance();
    const seek = p.seek(3);
    delivered[0]?.(frame(1));
    delivered[1]?.(frame(3));
    await advance; await seek;
    expect(p.frame.sequence).toBe(3); expect(shown).toEqual([3]); expect(p.paused).toBe(true);
  });
  it("rejects a seek that skips a recorded action", async () => {
    const p = new ReplayPlayback(frame(1), 5, async () => frame(4), async () => {}, () => 0);
    await expect(p.seek(3)).rejects.toThrow("missing action");
    expect(p.frame.sequence).toBe(1);
  });
});

describe("opening board", () => {
  it("opens on the first frame where the match is playing", () => {
    const frames = [
      board(0, "setup", []),
      board(1, "setup", ["submitted"]),
      board(2, "setup", ["hand", "innerCircle"]),
      board(3, "playing", ["hand", "innerCircle"]),
      board(4, "finished", ["hand", "innerCircle"]),
    ];
    expect(openingSequence(frames)).toBe(3);
  });
  it("uses the latest frame that already shows cards when play never starts", () => {
    const frames = [board(0, "setup", []), board(1, "setup", ["submitted"]), board(2, "setup", ["innerCircle"])];
    expect(openingSequence(frames)).toBe(2);
  });
  it("stays on the first frame when no cards were dealt", () => {
    expect(openingSequence([board(4, "setup", [])])).toBe(4);
    expect(openingSequence([])).toBe(0);
  });
});

describe("replay frame cache", () => {
  it("keeps a small window and drops the oldest frame", () => {
    const cache = new ReplayFrameCache(2);
    cache.put(frame(0)); cache.put(frame(1)); cache.put(frame(2));
    expect(cache.get(0)).toBeUndefined();
    expect(cache.get(1)?.sequence).toBe(1);
    expect(cache.get(2)?.sequence).toBe(2);
  });
});
