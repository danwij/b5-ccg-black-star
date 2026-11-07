import { describe, expect, it } from "vitest";
import { getBehavior } from "@b5/card-behaviors";
import { HUMAN, NARN, startAction, must, play } from "./helpers";

describe("conflict cleanup (R1 v1.3b, Resolution step 3)", () => {
  it.each([true, false])("discards a concluded ordinary conflict after aftermaths (won=%s)", won => {
    const engine = startAction({ humanThird: "fixture.conflict.diplomacy", declareHuman: true });
    const conflict = engine.state.conflicts.find(entry => entry.cardInstanceId)!;
    const card = engine.state.instances[conflict.cardInstanceId!]!;
    expect(card.zone).toBe("support");
    conflict.status = "resolved"; conflict.won = won;
    engine.state.phase = "resolution";
    engine.state.resolutionQueue = [conflict.id];
    engine.state.resolvingConflictId = conflict.id;
    engine.state.pending = null;
    engine["openAftermath"]();
    expect(card.zone).toBe("support");
    const pending = () => engine.state.pending;
    for (let step = 0; step < 8; step++) {
      const choice = pending();
      if (choice?.resume.flow !== "aftermath") break;
      must(play(engine, choice.chooserSeat, "pass"));
    }
    expect(engine.state.instances[card.id]!.zone).toBe("discard");
    expect(engine.project(HUMAN).cards.some(entry => entry.viewRef === card.id && entry.zone === "support")).toBe(false);
  });

  it("keeps the trade state after discarding its source and rejects a duplicate racial pact", () => {
    const engine = startAction({ humanThird: "fixture.conflict.diplomacy", declareHuman: true });
    const conflict = engine.state.conflicts.find(entry => entry.cardInstanceId)!;
    const card = engine.state.instances[conflict.cardInstanceId!]!;
    conflict.targetFactionSeat = NARN;
    engine["createRacialTreaty"](conflict, card, "free-trade");
    conflict.status = "resolved";
    engine["cleanupConflict"](conflict);
    expect(card.zone).toBe("discard");
    expect(engine.project(HUMAN).states).toContainEqual(expect.objectContaining({ kind: "free-trade", active: true, parties: [HUMAN, NARN] }));
    const gate = getBehavior("conflict.trade-pact")!.conflict!.targetFaction!;
    expect(engine["factionConflictTargetLegal"](HUMAN, engine.state.factions.find(seat => seat.seatId === NARN)!, gate,
      { type: "diplomacy", behaviorId: "conflict.trade-pact" })).toBe(false);
  });
});
