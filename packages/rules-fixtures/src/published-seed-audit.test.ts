import { expect, it } from "vitest";
import { catalogMap, PUBLISHED_ENABLED } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import { HUMAN, NARN, factionOf, must, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { conflictFor } from "./passive-wave-fixtures";
import { assertAuditReplay, auditChoice, auditMenu, finishAudit } from "./audit-protection-fixtures";
import { probeCommandReplay } from "./card-matrix/replay";

for (const definition of PUBLISHED_ENABLED) it(`${definition.id} same-engine command replay and recipient views`, () => probeCommandReplay(definition));

// R3 overlays: printed ability payment, rather than a temporary/current penalty.
it("published.non-aligned-aide pays one printed Diplomacy for exactly ten supplied support", () => {
  const engine = startAction(), catalog = engine["deps"].catalog;
  const definition = catalog.get("published.non-aligned-aide")!;
  const source = injectCard(engine, HUMAN, definition, "support");
  const conflict = conflictFor(engine, source.id); conflict.commitments = [];
  assertAuditReplay(engine, () => {
    auditMenu(engine); must(auditChoice(engine, `activate:${source.id}`)); finishAudit(engine, conflict.id);
    const c = engine.state.conflicts.find(c => c.id === conflict.id)!;
    engine["scoreConflict"](c);
    expect(c.support).toBe(10);
    expect(c.commitments.some(p => p.instanceId === source.id)).toBe(false);
    const paid = engine.state.instances[source.id];
    expect(paid.rotated).toBe(true);
    expect(paid.printedDelta.diplomacy).toBe(-1);
    expect(currentAbility(engine.state, paid, definition, "diplomacy", catalog)).toBe(2);
    expect(factionOf(engine, HUMAN).appliedInfluence).toBe(0);
  });
});
for (const mode of ["zero-printed", "wrong-conflict", "blanked", "participation-ban"] as const) it(`published.non-aligned-aide rejects ${mode} without payment`, () => {
  const engine = startAction(), source = injectCard(engine, HUMAN, catalogMap().get("published.non-aligned-aide")!, "support");
  const conflict = conflictFor(engine, source.id, mode === "wrong-conflict" ? "intrigue" : "diplomacy"); conflict.commitments = [];
  if (mode === "zero-printed") source.printedDelta.diplomacy = -3;
  if (mode === "blanked") source.suppressed = true;
  if (mode === "participation-ban") conflict.behaviorId = "conflict.consolidated-position";
  auditMenu(engine); const before = engine.snapshot();
  expect(auditChoice(engine, `activate:${source.id}`).ok).toBe(false);
  expect(engine.state.instances[source.id].rotated).toBe(false);
  expect(engine.state.instances[source.id].printedDelta).toEqual(before.instances[source.id].printedDelta);
  expect(engine.state.conflicts[0].support).toBe(0);
});

it("published.non-aligned-captain returns only the top Non-Aligned fleet, paying printed Leadership", () => {
  const engine = startAction(), definition = catalogMap().get("published.non-aligned-captain")!;
  const source = injectCard(engine, HUMAN, definition, "support");
  const nonAligned = [...engine["deps"].catalog.values()].find(c => c.primaryType === "fleet" && c.printedRace === "Non-Aligned")!;
  const older = injectCard(engine, HUMAN, nonAligned, "discard");
  const top = injectCard(engine, HUMAN, nonAligned, "discard");
  const foreign = injectCard(engine, HUMAN, catalogMap().get("fixture.narn.cruiser")!, "discard");
  assertAuditReplay(engine, () => {
    auditMenu(engine); must(auditChoice(engine, `activate:${source.id}`)); finishAudit(engine, top.id);
    expect(engine.state.instances[top.id].zone).toBe("hand");
    expect(engine.state.instances[top.id].faceDown).toBe(true);
    expect(engine.state.instances[older.id].zone).toBe("discard");
    expect(engine.state.instances[foreign.id].zone).toBe("discard");
    expect(engine.state.instances[source.id].printedDelta.leadership).toBe(-1);
    expect(engine.state.instances[source.id].rotated).toBe(true);
    expect(engine.project(NARN).cards.some(c => c.viewRef === top.id)).toBe(false);
  });
});
it("published.non-aligned-captain cannot pay from a zero printed Leadership", () => {
  const engine = startAction(), source = injectCard(engine, HUMAN, catalogMap().get("published.non-aligned-captain")!, "support");
  source.printedDelta.leadership = -2;
  const nonAligned = [...engine["deps"].catalog.values()].find(c => c.primaryType === "fleet" && c.printedRace === "Non-Aligned")!;
  const target = injectCard(engine, HUMAN, nonAligned, "discard");
  auditMenu(engine);
  expect(auditChoice(engine, `activate:${source.id}`).ok).toBe(false);
  expect(engine.state.instances[source.id].rotated).toBe(false);
  expect(engine.state.instances[target.id].zone).toBe("discard");
});

it("published.non-aligned-captain follows the owner's explicit top-to-bottom discard order", () => {
  const engine = startAction(), source = injectCard(engine, HUMAN, catalogMap().get("published.non-aligned-captain")!, "support");
  const fleet = [...engine["deps"].catalog.values()].find(c => c.primaryType === "fleet" && c.printedRace === "Non-Aligned")!;
  const selectedTop = injectCard(engine, HUMAN, fleet, "discard");
  const lower = injectCard(engine, HUMAN, fleet, "discard");
  engine.state.discardOrder![HUMAN] = [selectedTop.id, ...engine.state.discardOrder![HUMAN].filter(id => id !== selectedTop.id)];
  assertAuditReplay(engine, () => {
    auditMenu(engine); must(auditChoice(engine, `activate:${source.id}`)); finishAudit(engine, selectedTop.id);
    expect(engine.state.instances[selectedTop.id].zone).toBe("hand");
    expect(engine.state.instances[lower.id].zone).toBe("discard");
    expect(engine.state.discardOrder![HUMAN]).not.toContain(selectedTop.id);
  });
});

it("published.non-aligned-aide support cancels through Interference while its printed payment remains paid", () => {
  const engine = startAction(), source = injectCard(engine, HUMAN, catalogMap().get("published.non-aligned-aide")!, "support");
  for (const seat of engine.state.factions) { seat.influenceRating = 30; seat.appliedInfluence = 0; }
  const event = injectCard(engine, NARN, catalogMap().get("owner:701")!, "hand");
  const conflict = conflictFor(engine, source.id); conflict.commitments = [];
  const liveConflict = () => engine.state.conflicts.find(c => c.id === conflict.id)!;
  assertAuditReplay(engine, () => {
    auditMenu(engine); must(auditChoice(engine, `activate:${source.id}`)); finishAudit(engine, conflict.id);
    engine["scoreConflict"](liveConflict()); expect(liveConflict().support).toBe(10);
    auditMenu(engine, NARN); must(auditChoice(engine, `play:${event.id}`));
    for (let i = 0; i < 20 && engine.state.pending?.resume.flow !== "action"; i++) {
      const p = engine.state.pending!;
      const id = p.resume.flow === "ready-action-cost" ? "pay" : p.kind === "response" ? "decline" : source.id;
      must(auditChoice(engine, id));
    }
    engine["scoreConflict"](liveConflict()); expect(liveConflict().support).toBe(0);
    expect(engine.state.instances[source.id].rotated).toBe(false);
    expect(engine.state.instances[source.id].printedDelta.diplomacy).toBe(-1);
    auditMenu(engine);
    expect(auditChoice(engine, `activate:${source.id}`).ok).toBe(false);
    expect(engine.state.instances[source.id].printedDelta.diplomacy).toBe(-1);
  });
});

it("published.non-aligned-aide rechecks source blanking after a restored conflict-target choice", () => {
  const engine = startAction(), source = injectCard(engine, HUMAN, catalogMap().get("published.non-aligned-aide")!, "support");
  const first = conflictFor(engine, source.id); first.commitments = [];
  const second = conflictFor(engine, source.id); second.commitments = [];
  engine.state.conflicts = [first, second];
  auditMenu(engine); must(auditChoice(engine, `activate:${source.id}`));
  expect(engine.state.pending?.resume.flow).toBe("activate-target");
  engine.restore(JSON.parse(JSON.stringify(engine.snapshot())));
  engine.state.instances[source.id].suppressed = true;
  expect(auditChoice(engine, first.id).ok).toBe(false);
  expect(engine.state.instances[source.id].rotated).toBe(false);
  expect(engine.state.instances[source.id].printedDelta.diplomacy ?? 0).toBe(0);
  expect(factionOf(engine, HUMAN).appliedInfluence).toBe(0);
});
