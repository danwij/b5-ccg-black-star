import { describe, expect, it } from "vitest";
import { HUMAN, startAction } from "./helpers";

describe("command checkpoint transport history", () => {
  it("rolls back receipt replacements, events and board mutations after a failed command", () => {
    const engine = startAction(), before = engine.snapshot();
    const priorId = Object.keys(before.receipts)[0];
    const execute = engine["executeCommandBody"];
    engine["executeCommandBody"] = () => {
      engine.state.factions[0].influenceRating += 10;
      engine.state.events.push({sequence: 99999, type: "public", summary: "must roll back"});
      engine.state.receipts[priorId] = {ok: false, commandId: priorId, version: 99999, events: []};
      engine.state.receipts.temporary = engine.state.receipts[priorId];
      throw new Error("forced failure after mutation");
    };
    const result = engine.apply(HUMAN, {matchId: engine.state.matchId, commandId: "rollback-check", expectedVersion: engine.state.version, kind: "submitChoice", args: {}});
    engine["executeCommandBody"] = execute;
    expect(result.ok).toBe(false);
    const after = engine.snapshot();
    delete after.receipts["rollback-check"];
    expect(after).toEqual(before);
    expect(engine.apply(HUMAN, {matchId: engine.state.matchId, commandId: priorId, expectedVersion: -1, kind: "submitChoice", args: {}})).toEqual(before.receipts[priorId]);
  });

  it("keeps public snapshots and restored receipt history detached", () => {
    const engine = startAction(), saved = engine.snapshot(), expected = structuredClone(saved);
    const id = Object.keys(saved.receipts)[0];
    saved.receipts[id].version = -100;
    saved.events[0].summary = "changed snapshot";
    expect(engine.snapshot()).toEqual(expected);
    engine.restore(expected);
    expected.receipts[id].version = -200;
    expected.events[0].summary = "changed restore input";
    expect(engine.state.receipts[id].version).not.toBe(-200);
    expect(engine.state.events[0].summary).not.toBe("changed restore input");
  });
});
