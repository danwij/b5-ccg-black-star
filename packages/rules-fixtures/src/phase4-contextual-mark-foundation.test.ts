import { describe, expect, it } from "vitest";
import { addContextualMark, contextualMarkTotal, purgeContextualMarks } from "../../engine-kernel/src/contextual-marks";
import { characterMarkCount, factionMarkCount } from "../../engine-kernel/src/stats";
import { HUMAN, NARN, cards, factionOf, startAction } from "./helpers";
import { conflictFor } from "./passive-wave-fixtures";
import { chooseAction } from "./passive-wave-fixtures";
import { must } from "./helpers";

function setup() {
  const engine = startAction();
  const recipient = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
  const source = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
  recipient.marks = {};
  const total = () => contextualMarkTotal(engine.state, engine.state.instances[recipient.id], "strife", card => !engine["hostTextBlanked"](card));
  const grant = (id = "entry-mark") => addContextualMark(recipient, {
    id, mark: "strife", amount: 1, source: { id: source.id, generation: source.entryGeneration },
  });
  return { engine, recipient, source, total, grant };
}

describe("contextual mark receipt foundation / R2:p124:e2-e4", () => {
  it("shares possessed mark totals between engine, stats and faction accounting", () => {
    const s = setup(); s.grant(); const catalog = s.engine["deps"].catalog;
    expect(s.total()).toBe(1);
    expect(s.engine["markTotal"](s.recipient, "strife")).toBe(1);
    expect(characterMarkCount(s.engine.state, s.recipient, "strife", catalog)).toBe(1);
    expect(factionMarkCount(s.engine.state, factionOf(s.engine, HUMAN), "strife", catalog)).toBe(1);
  });
  it("cannot refresh a purged entry receipt by running the hook again", () => {
    const s = setup(); s.grant();
    expect(purgeContextualMarks(s.engine.state, s.recipient, "strife", 1, () => true)).toEqual([{ id: "entry-mark", amount: 1 }]);
    expect(s.grant()).toBe(false); expect(s.total()).toBe(0);
  });
  it("uses the authoritative purge operation and does not create attachment purge debt", () => {
    const s = setup(); s.grant();
    s.engine["applyOps"](HUMAN, s.source, [{ op: "purgeMark", mark: "strife", amount: 1 }], [s.recipient.id]);
    expect(s.total()).toBe(0); expect(s.recipient.purgedAttachedMarks?.strife ?? 0).toBe(0);
    s.grant("independent-grant"); expect(s.total()).toBe(1);
  });
  it("does not spend a purge on an inactive grant", () => {
    const s = setup(); s.grant(); s.source.zone = "discard";
    expect(purgeContextualMarks(s.engine.state, s.recipient, "strife", 1, () => true)).toEqual([]);
    expect(s.recipient.contextualMarkGrants![0].purged).toBe(0);
  });
  it("source departure and a new source generation cannot revive an old grant", () => {
    const s = setup(); s.grant(); s.source.zone = "discard"; expect(s.total()).toBe(0);
    s.source.zone = "support"; s.source.entryGeneration++; expect(s.total()).toBe(0);
  });
  it("blanking suspends an unpurged grant without issuing another receipt", () => {
    const s = setup(); s.grant(); s.source.suppressed = true; expect(s.total()).toBe(0);
    s.source.suppressed = false; expect(s.total()).toBe(1); expect(s.recipient.contextualMarkGrants).toHaveLength(1);
  });
  it("recipient departure or replacement generation cannot carry an old receipt", () => {
    const s = setup(); s.grant(); s.recipient.zone = "discard"; expect(s.total()).toBe(0);
    s.recipient.zone = "support"; s.recipient.entryGeneration++; expect(s.total()).toBe(0);
    expect(s.grant()).toBe(true); expect(s.total()).toBe(1);
  });
  it("participation marks do not mistake numeric strength for participation", () => {
    const s = setup(); const conflict = conflictFor(s.engine, s.source.id, "intrigue");
    addContextualMark(s.recipient, { id: "conflict-mark", mark: "strife", amount: 1, participatingIn: conflict.id });
    expect(s.total()).toBe(0);
    conflict.commitments.push({ instanceId: s.recipient.id, entryGeneration: s.recipient.entryGeneration, seatId: HUMAN, sideSeat: HUMAN, role: "support", sourceAbility: "intrigue", asAbility: "intrigue" });
    expect(s.total()).toBe(1); conflict.status = "canceled"; expect(s.total()).toBe(0);
  });
  it("an attacking-player mark applies only on outgoing attacks against that player", () => {
    const s = setup(); addContextualMark(s.recipient, { id: "oath", mark: "strife", amount: 1, attacking: { kind: "seat", seatId: NARN } });
    expect(s.total()).toBe(0);
    s.engine.state.attackContext = { attackerId: s.source.id, targetId: s.recipient.id, conflictId: "attack" }; expect(s.total()).toBe(0);
    s.engine.state.attackContext = { attackerId: s.recipient.id, targetId: s.source.id, conflictId: "attack" }; expect(s.total()).toBe(1);
    s.source.controllerSeat = HUMAN; expect(s.total()).toBe(0);
  });
  it("an attacker-entry predicate distinguishes the same printing returning to play", () => {
    const s = setup(); addContextualMark(s.recipient, { id: "vendetta", mark: "strife", amount: 1, attacking: { kind: "card", entry: { id: s.source.id, generation: s.source.entryGeneration } } });
    s.engine.state.attackContext = { attackerId: s.recipient.id, targetId: s.source.id, conflictId: "attack" }; expect(s.total()).toBe(1);
    s.source.entryGeneration++; expect(s.total()).toBe(0);
  });
  it("turn grants expire independently of other grant scopes", () => {
    const s = setup(); s.grant(); addContextualMark(s.recipient, { id: "turn", mark: "strife", amount: 1, untilTurn: s.engine.state.turn });
    expect(s.total()).toBe(2); s.engine.state.turn++; expect(s.total()).toBe(1);
  });
  it("snapshot restore preserves depletion and produces the same future total", () => {
    const s = setup(); s.grant(); const before = s.engine.snapshot();
    s.engine["applyOps"](HUMAN, s.source, [{ op: "purgeMark", mark: "strife", amount: 1 }], [s.recipient.id]);
    const depleted = s.engine.snapshot(); expect(s.total()).toBe(0);
    s.engine.restore(before); expect(s.total()).toBe(1);
    s.engine.restore(depleted); expect(s.total()).toBe(0);
  });
  it.each([false, true])("reversal restores only the original depleted recipient entry (new entry: %s)", newEntry => {
    const s = setup(); s.grant();
    purgeContextualMarks(s.engine.state, s.recipient, "strife", 1, () => true);
    const generation = s.recipient.entryGeneration;
    if (newEntry) s.recipient.entryGeneration++;
    s.engine["reverseBenefit"]({ id: "purge", kind: "contextualMarkPurge", seatId: HUMAN, amount: 1,
      reversible: true, reversed: false, targetInstanceId: s.recipient.id, targetEntryGeneration: generation, combatRestrictionId: "entry-mark" });
    expect(s.recipient.contextualMarkGrants![0].purged).toBe(newEntry ? 1 : 0);
    expect(s.total()).toBe(newEntry ? 0 : 1);
  });
  it("a native entry clears the prior recipient's contextual grants", () => {
    const s = setup(); s.grant();
    s.engine["enterPlay"](s.recipient, "support", HUMAN, "returnToPlay");
    expect(s.recipient.contextualMarkGrants).toEqual([]); expect(s.total()).toBe(0);
  });
  it("a player-scoped Strife grant adds two outgoing attack damage through the real attack command", () => {
    const s = setup(); const conflict = conflictFor(s.engine, s.source.id, "intrigue");
    s.recipient.printedDelta.intrigue = 4; s.source.printedDelta.intrigue = 4;
    s.recipient.printedDelta.leadership = 100; s.source.printedDelta.leadership = 100;
    addContextualMark(s.recipient, { id: "oath", mark: "strife", amount: 1, attacking: { kind: "seat", seatId: NARN } });
    const snapshot = s.engine.snapshot();
    must(chooseAction(s.engine, HUMAN, `attack:${s.recipient.id}:${s.source.id}:${conflict.id}`));
    const grantedDamage = s.engine.state.instances[s.source.id].normalDamage;
    s.engine.restore(snapshot); s.engine.state.instances[s.recipient.id].contextualMarkGrants = [];
    must(chooseAction(s.engine, HUMAN, `attack:${s.recipient.id}:${s.source.id}:${conflict.id}`));
    expect(grantedDamage - s.engine.state.instances[s.source.id].normalDamage).toBe(2);
  });
  it.each([0, -1, 0.5, Infinity])("rejects invalid grant amount %s without adding a receipt", amount => {
    const s = setup(); expect(() => addContextualMark(s.recipient, { id: "invalid", mark: "strife", amount })).toThrow();
    expect(s.recipient.contextualMarkGrants ?? []).toEqual([]);
  });
});
