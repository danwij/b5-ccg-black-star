import { describe, expect, it, vi } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import type { CardInstance } from "@b5/engine-kernel";
import { attachedCards } from "../../engine-kernel/src/stats";
import { HUMAN, NARN, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";

function setup() {
  const engine = startAction();
  const host = injectCard(engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "support");
  const peer = injectCard(engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "support");
  const armor = [...catalogMap().values()].find(card => card.behaviorRefsByRuleset["published-original-v1"] === "enhancement.armor-1")!;
  const attachment = injectCard(engine, HUMAN, armor, "support");
  attachment.attachedTo = host.id;
  return { engine, host, peer, attachment };
}

describe("planning card read batches", () => {
  it("preserves card views, order and the original state", () => {
    const { engine, host, peer, attachment } = setup();
    const cards = [host, peer, attachment];
    const before = JSON.stringify(engine.snapshot());
    expect(engine["planningCardViews"](cards)).toEqual(cards.map(card => engine["planningCardView"](card)));
    expect(engine["planningCardViews"]([])).toEqual([]);
    expect(JSON.stringify(engine.snapshot())).toBe(before);
  });

  it("performs fewer repeated instance scans for the same views", () => {
    const { engine, host, peer, attachment } = setup();
    const original = Object.values;
    let scans = 0;
    const spy = vi.spyOn(Object, "values").mockImplementation((value: unknown) => {
      if (value === engine.state.instances) scans++;
      return original(value as object);
    });
    let separate: ReturnType<typeof engine["planningCardView"]>[];
    let batched: ReturnType<typeof engine["planningCardViews"]>;
    let separateScans = 0, batchedScans = 0;
    try {
      separate = [host, peer, attachment].map(card => engine["planningCardView"](card));
      separateScans = scans; scans = 0;
      batched = engine["planningCardViews"]([host, peer, attachment]);
      batchedScans = scans;
    } finally { spy.mockRestore(); }
    expect(batched!).toEqual(separate!);
    expect(batchedScans).toBeLessThan(separateScans);
  });

  it.each(["card-views", "asset-changes"])("%s shares attachment indexes inside the batch and releases them afterward", mode => {
    const { engine, host, peer } = setup();
    const before = [host, peer].map(card => engine["planningCardView"](card));
    const read = engine["planningCardView"].bind(engine);
    const indexes: CardInstance[][] = [];
    const spy = vi.spyOn(engine as any, "planningCardView").mockImplementation((...args: unknown[]) => {
      indexes.push(attachedCards(engine.state, host.id));
      return read(args[0] as CardInstance);
    });
    try {
      if (mode === "card-views") engine["planningCardViews"]([host, peer]);
      else engine["planningAssetChanges"](before);
      expect(indexes).toHaveLength(2);
      expect(indexes[0]).toBe(indexes[1]);
      expect(attachedCards(engine.state, host.id)).not.toBe(indexes[0]);
    } finally { spy.mockRestore(); }
  });

  it.each(["card-views", "asset-changes"])("%s releases indexes when a view fails", mode => {
    const { engine, host, peer, attachment } = setup();
    const before = [host, peer].map(card => engine["planningCardView"](card));
    const read = engine["planningCardView"].bind(engine);
    let calls = 0;
    const spy = vi.spyOn(engine as any, "planningCardView").mockImplementation((...args: unknown[]) => {
      if (++calls === 2) throw new Error("Failed planning view");
      return read(args[0] as CardInstance);
    });
    try {
      expect(() => mode === "card-views" ? engine["planningCardViews"]([host, peer]) : engine["planningAssetChanges"](before)).toThrow("Failed planning view");
    } finally { spy.mockRestore(); }
    attachment.attachedTo = peer.id;
    expect(attachedCards(engine.state, host.id)).not.toContain(attachment);
    expect(attachedCards(engine.state, peer.id)).toContain(attachment);
    expect(engine["planningCardViews"]([host, peer])).toEqual([host, peer].map(card => engine["planningCardView"](card)));
  });

  it.each(["damage", "rotation", "mark", "attachment", "blanking", "control", "definition", "removal"])("refreshes every view after %s changes", mode => {
    const { engine, host, peer, attachment } = setup();
    const before = engine["planningCardViews"]([host, peer]);
    if (mode === "damage") host.normalDamage = 1;
    if (mode === "rotation") host.rotated = true;
    if (mode === "mark") host.marks.strife = 1;
    if (mode === "attachment") attachment.attachedTo = peer.id;
    if (mode === "blanking") host.suppressed = true;
    if (mode === "control") host.controllerSeat = NARN;
    if (mode === "definition") host.definitionId = "fixture.narn.diplomat";
    if (mode === "removal") delete engine.state.instances[host.id];
    const remaining = [host, peer].filter(card => engine.state.instances[card.id]);
    expect(engine["planningCardViews"](remaining)).toEqual(remaining.map(card => engine["planningCardView"](card)));
    expect(engine["planningAssetChanges"](before)).toEqual(before.map(card => ({
      before: card,
      after: engine.state.instances[card.viewRef] && engine["inPlay"](engine.state.instances[card.viewRef])
        ? engine["planningCardView"](engine.state.instances[card.viewRef]) : undefined,
    })));
    expect(before[0].normalDamage).toBe(0);
    if (mode === "removal") expect(engine["planningAssetChanges"](before)[0].after).toBeUndefined();
  });
});
