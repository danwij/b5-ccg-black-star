import {expect, it, vi} from "vitest";
import {CardMatchProfiler} from "./card-match-profile";

it("retains bounded slow-command identities and isolated partial checkpoints", () => {
  const now = vi.spyOn(performance, "now").mockReturnValue(1000);
  try {
    const profiler = new CardMatchProfiler();
    const context = {ordinal: 1, turn: 3, phase: "action", substep: "action", seat: "seat-1", kind: "submitChoice", flow: "action", optionIds: ["pass"]};
    for (let i = 1; i <= 30; i++) profiler.recordCommand(1000 - i, {...context, ordinal: i});
    const checkpoint = profiler.checkpoint();
    expect(checkpoint.status).toBe("partial");
    expect(checkpoint.phases.apply).toMatchObject({calls: 30, totalMs: 465, maxMs: 30});
    expect(checkpoint.slowCommands).toHaveLength(20);
    expect(checkpoint.slowCommands!.map(c => c.ordinal)).toEqual(Array.from({length: 20}, (_, i) => 30 - i));
    context.optionIds[0] = "changed";
    checkpoint.slowCommands![0].optionIds[0] = "tampered";
    expect(profiler.checkpoint().slowCommands![0].optionIds).toEqual(["pass"]);
  } finally { now.mockRestore(); }
});
