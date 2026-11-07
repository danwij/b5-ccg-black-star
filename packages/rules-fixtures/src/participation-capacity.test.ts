import { describe, expect, it, vi } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, cards, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { conflictFor } from "./passive-wave-fixtures";

function setup() {
  const engine = startAction();
  const subject = injectCard(engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "support");
  const conflict = conflictFor(engine, cards(engine.state, NARN, "fixture.narn.ambassador")[0].id);
  return { engine, subject, conflict };
}

describe("internal participation capacity probes", () => {
  it.each(["ready", "rotated", "damaged", "neutralized", "concealed"])("preserves native option IDs and strengths for a %s card", mode => {
    const { engine, subject, conflict } = setup();
    if (mode === "rotated") subject.rotated = true;
    if (mode === "damaged") subject.normalDamage = 1;
    if (mode === "neutralized") subject.neutralized = true;
    if (mode === "concealed") subject.faceDown = true;
    const before = JSON.stringify(engine.snapshot());
    for (const seat of [HUMAN, NARN]) {
      const live = engine["participationOptions"](seat, conflict);
      const capacity = engine["participationOptions"](seat, conflict, false);
      expect(capacity.map(({ label, ...data }) => data)).toEqual(live.map(({ label, ...data }) => data));
      expect(live.every(option => option.label.length > 0)).toBe(true);
      expect(capacity.every(option => option.label === "")).toBe(true);
      if (mode === "ready" && seat === HUMAN) expect(live.some(option => option.id.startsWith(`support:${subject.id}:`))).toBe(true);
    }
    expect(JSON.stringify(engine.snapshot())).toBe(before);
  });

  it("keeps control measurements identical without formatting human-facing labels", () => {
    const { engine } = setup();
    const original = engine["participationOptions"].bind(engine);
    const legacy = vi.spyOn(engine as any, "participationOptions").mockImplementation((...args: unknown[]) => original(args[0] as string, args[1] as Parameters<typeof original>[1]));
    const expected = engine["controlMeasure"](HUMAN, false, false, false);
    legacy.mockRestore();
    const labels = vi.spyOn(engine as any, "participationLabel").mockImplementation(() => { throw new Error("Internal probe formatted an unused label"); });
    try {
      expect(engine["controlMeasure"](HUMAN, false, false, false)).toEqual(expected);
      expect(labels).not.toHaveBeenCalled();
    } finally { labels.mockRestore(); }
  });
});
