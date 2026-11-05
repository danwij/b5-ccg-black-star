import { describe, expect, it } from "vitest";
import type { ReplayFrame } from "@b5/protocol";
import { ReplayPlayback } from "./replay-playback";

const frame = (sequence: number) => ({ sequence } as ReplayFrame);
describe("recorded game playback", () => {
  it("plays exactly one action per interval, including manual stepping and slow presentation", async () => {
    let clock = 0;
    const shown: number[] = [];
    const p = new ReplayPlayback(frame(0), 3, async n => frame(n + 1), async f => { shown.push(f.sequence); clock += 600; }, () => clock);
    p.play();
    clock = 1999; await p.advance(); await p.advance(true); expect(shown).toEqual([]);
    clock = 2000; await p.advance(); expect(shown).toEqual([1]);
    clock = 4599; await p.advance(true); expect(shown).toEqual([1]);
    clock = 4600; await p.advance(); expect(shown).toEqual([1, 2]);
    p.pause(); clock = 10000; await p.advance(); expect(shown).toEqual([1, 2]);
    await p.advance(true); expect(shown).toEqual([1, 2, 3]); expect(p.ended).toBe(true); expect(p.paused).toBe(true);
    p.play(); await p.advance(true); expect(shown).toHaveLength(3);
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
});
