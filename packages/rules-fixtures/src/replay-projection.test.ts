import { describe, expect, it, vi } from "vitest";
import { HUMAN, startAction } from "./helpers";

describe("archival replay projection", () => {
  it("preserves the complete archived view while omitting executable decisions", () => {
    const engine = startAction();
    const before = JSON.stringify(engine.snapshot());
    const live = engine.project(HUMAN);
    expect(live.pending?.decision?.options.length).toBeGreaterThan(0);
    // The previous recording path built this complete replay view, then removed choices.
    const previous = engine["projectView"](engine.state.factions[0].seatId, true);
    previous.pending = null;
    previous.legalActions = [];
    expect(engine.projectReplay()).toEqual(previous);
    expect(engine.projectReplay().cards.some(card => card.zone === "deck" && !card.hidden)).toBe(true);
    expect(engine.project(HUMAN)).toEqual(live);
    expect(JSON.stringify(engine.snapshot())).toBe(before);
  });

  it("does not construct previews or auxiliary legal actions that recording discards", () => {
    const engine = startAction();
    const methods = ["deckPriorityChoices", "extraConflictChoicePreviews", "powerRestrictionActions", "freeCharacterEntryActions"] as const;
    const spies = methods.map(method => vi.spyOn(engine as any, method).mockImplementation(() => {
      throw new Error(`Replay unexpectedly computed ${method}`);
    }));
    try {
      const replay = engine.projectReplay();
      expect(replay.pending).toBeNull();
      expect(replay.legalActions).toEqual([]);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally { for (const spy of spies) spy.mockRestore(); }
    expect(engine.project(HUMAN).pending?.decision?.options.length).toBeGreaterThan(0);
  });
});
