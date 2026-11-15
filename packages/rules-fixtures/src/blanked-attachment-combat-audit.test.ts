import { expect, it } from "vitest";
import { CATALOG } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { currentAbility, Engine } from "@b5/engine-kernel";
import { HUMAN, NARN, must, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { conflictFor } from "./passive-wave-fixtures";
import { auditChoice, auditMenu, finishAudit } from "./audit-protection-fixtures";

// R1 Bonuses and Blanking. Blanking the granting attachment removes its live
// contribution; the host's printed stats/marks and the attachment itself remain.
const seed = startAction(), catalog = seed["deps"].catalog;
const subjects = CATALOG.filter(c => /^(owner:|published\.)/.test(c.id) && c.coverageByRuleset["published-original-v1"] === "enabled").filter(c => {
  const b = getBehavior(c.behaviorRefsByRuleset["published-original-v1"]);
  return ["character", "fleet"].includes(b?.enhancement?.attachTo ?? "") ||
    !!b?.aftermath && Object.keys(b.aftermath).some(k => k.startsWith("host"));
});
for (const definition of subjects) it(`${definition.id} ${definition.name}: blanked attachment contributes no live ability or attack effect`, () => {
  const engine = new Engine(seed.state.matchId, seed.state.manifest, [], 1, { catalog }, seed.snapshot());
  const b = getBehavior(definition.behaviorRefsByRuleset["published-original-v1"]);
  const fleet = b?.enhancement?.attachTo === "fleet" || b?.aftermath?.target === "damaged-fleet" || b?.aftermath?.target === "participant-fleet";
  const source = injectCard(engine, NARN, definition, "support"); source.suppressed = true; source.marks = {};
  if (!engine["hostTextBlanked"](source)) {
    expect(b?.enhancement?.irrevocable || definition.effectiveTextByRuleset[engine.state.manifest.rulesetId].includes("Irrevocable")).toBeTruthy();
    return;
  }
  const hostDef = catalog.get(fleet ? "fixture.narn.cruiser" : "fixture.narn.diplomat")!;
  const host = injectCard(engine, NARN, hostDef, "support");
  host.printedDelta.leadership = 100;
  if (fleet) host.printedDelta.military = 100;
  source.attachedTo = host.id;
  const ability = fleet ? "military" : "diplomacy";
  const attacker = injectCard(engine, HUMAN, catalog.get(fleet ? "fixture.human.cruiser" : "fixture.human.diplomat")!, "support");
  attacker.printedDelta[ability] = 7 - (catalog.get(attacker.definitionId)!.printedAbilities[ability] ?? 0);
  attacker.printedDelta.leadership = 100;
  const conflict = conflictFor(engine, host.id, ability);
  // Host-grant icons must not become generic attachment marks when their
  // interpretation metadata is removed from the reference program.
  const grantIcons = b?.enhancement?.hostGrantsPrintedMarks || b?.enhancement?.hostMarkWhileParticipatingUsing || b?.enhancement?.hostMarkWhileConflictType;
  const textless = new Map(catalog); textless.set(definition.id, { ...definition,
    ...(grantIcons ? { printedMarks: {} } : {}), behaviorRefsByRuleset: {} });
  const reference = new Engine(engine.state.matchId, engine.state.manifest, [], 1, { catalog: textless }, engine.snapshot());
  if (grantIcons) reference.state.instances[source.id].marks = {};
  for (const a of ["diplomacy", "intrigue", "psi", "leadership", "military"] as const) {
    expect(currentAbility(engine.state, host, hostDef, a, catalog), a).toBe(currentAbility(reference.state, reference.state.instances[host.id], hostDef, a, textless));
  }
  const attack = `attack:${attacker.id}:${host.id}:${conflict.id}`;
  const run = (e: Engine) => {
    auditMenu(e); expect(e.state.pending!.options.some(o => o.id === attack)).toBe(true);
    must(auditChoice(e, attack)); finishAudit(e, host.id);
    return [host.id, attacker.id].map(id => { const c = e.state.instances[id]; return { normal: c.normalDamage, severe: c.severeDamage, neutralized: c.neutralized, rotated: c.rotated, zone: c.zone }; });
  };
  expect(run(engine)).toEqual(run(reference));
});
