import { expect } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { Engine, type CardInstance } from "@b5/engine-kernel";
import type { AbilityName, CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { conflictFor } from "./passive-wave-fixtures";

export const protectionIds = ["owner:100", "owner:278", "owner:638", "owner:1602"];
export const attackRestrictionIds = ["owner:922", "owner:1447"];

export function auditChoice(engine: Engine, id: string) {
  const p = engine.state.pending!;
  return engine.apply(p.chooserSeat, { matchId: engine.state.matchId,
    commandId: `audit-${engine.state.version}-${engine.state.nextSerial}-${p.decisionId}-${id}`,
    expectedVersion: engine.state.version, kind: "submitChoice", args: { decisionId: p.decisionId, optionIds: [id] } });
}

export function auditMenu(engine: Engine, actor = HUMAN) {
  engine.state.phase = "action";
  engine.state.cursor = engine["turnOrder"]().indexOf(actor);
  engine.state.pending = null;
  engine["promptAction"](false);
}

export function restartAudit(engine: Engine) {
  return new Engine(engine.state.matchId, engine.state.manifest, [], 1,
    { catalog: engine["deps"].catalog }, JSON.parse(JSON.stringify(engine.snapshot())));
}

export function finishAudit(engine: Engine, target: string) {
  for (let i = 0; i < 20 && engine.state.pending?.resume.flow !== "action"; i++) {
    const p = engine.state.pending!;
    const id = p.options.some(o => o.id === target) ? target
      : p.resume.flow === "sponsor-pick" ? factionOf(engine, p.chooserSeat).ambassadorInstanceId!
      : p.kind === "response" ? "decline"
      : p.options.length === 1 ? p.options[0].id : undefined;
    if (!id) throw new Error(`Unresolved protection choice ${p.resume.flow}: ${p.options.map(o => o.id)}`);
    must(auditChoice(engine, id));
  }
  expect(engine.state.pending?.resume.flow).toBe("action");
}

export function protectionSetup(definition: CardDefinition, peer?: CardDefinition, attackAbility?: AbilityName) {
  const engine = startAction();
  for (const f of engine.state.factions) { f.influenceRating = 40; f.appliedInfluence = 0; }
  const fleet = ["owner:100", "owner:1602", "owner:1400", "owner:1092"].includes(definition.id);
  const ability = attackAbility ?? (fleet ? "military" : definition.id === "owner:638" ? "intrigue" : "diplomacy");
  const targetDef = peer ?? catalogMap().get(fleet ? "fixture.narn.cruiser" : "fixture.narn.diplomat")!;
  const target = injectCard(engine, NARN, targetDef, "support");
  // Keep both combatants alive so a neutralization cannot hide a bad reduction.
  target.printedDelta.leadership = 100;
  target.printedDelta.military = fleet ? 100 : 0;
  const attacker = injectCard(engine, HUMAN, catalogMap().get(fleet ? "fixture.human.cruiser" : "fixture.human.diplomat")!, "support");
  const printed = engine["deps"].catalog.get(attacker.definitionId)!.printedAbilities[ability] ?? 0;
  attacker.printedDelta[ability] = 7 - printed;
  attacker.printedDelta.leadership = 100;
  const source = injectCard(engine, HUMAN, definition, "hand");
  const conflict = conflictFor(engine, target.id, ability);
  return { engine, target, attacker, source, conflict, ability };
}

/** R1 Attack/Damage; the four effective printings grant protection until turn end. */
export function probeProtection(definition: CardDefinition, peer?: CardDefinition) {
  const fleet = definition.id === "owner:100" || definition.id === "owner:1602";
  if (peer && peer.primaryType !== (fleet ? "fleet" : "character")) {
    const s = protectionSetup(definition, peer);
    const legal = catalogMap().get(fleet ? "fixture.human.cruiser" : "fixture.human.diplomat")!;
    injectCard(s.engine, NARN, legal, "support");
    injectCard(s.engine, HUMAN, legal, "support");
    auditMenu(s.engine);
    must(auditChoice(s.engine, `play:${s.source.id}`));
    expect(s.engine.state.pending!.options.some(o => o.id === s.target.id)).toBe(false);
    expect(auditChoice(s.engine, s.target.id).ok).toBe(false);
    expect(s.engine.state.instances[s.source.id].zone).toBe("hand");
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
    return s;
  }
  const s = protectionSetup(definition, peer);
  auditMenu(s.engine);
  expect(s.engine.state.pending!.options.some(o => o.id === `play:${s.source.id}`)).toBe(true);
  must(auditChoice(s.engine, `play:${s.source.id}`));
  finishAudit(s.engine, s.target.id);
  expect(s.source.zone).toBe("discard");
  expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(definition.printedCost);
  s.engine = restartAudit(s.engine);
  const target = s.engine.state.instances[s.target.id];
  const attack = `attack:${s.attacker.id}:${target.id}:${s.conflict.id}`;
  auditMenu(s.engine);
  if (definition.id === "owner:1602") {
    expect(s.engine.state.pending!.options.some(o => o.id === attack)).toBe(false);
    const before = s.engine.snapshot();
    expect(auditChoice(s.engine, attack).ok).toBe(false);
    expect(s.engine.state.instances[target.id].normalDamage).toBe(0);
    expect(s.engine.state.instances[s.attacker.id].rotated).toBe(false);
    expect(s.engine.state.factions.map(f => f.appliedInfluence)).toEqual(before.factions.map(f => f.appliedInfluence));
  } else {
    expect(s.engine.state.pending!.options.some(o => o.id === attack)).toBe(true);
    must(auditChoice(s.engine, attack));
    finishAudit(s.engine, target.id);
    expect(s.engine.state.instances[target.id].normalDamage).toBe(4);
  }
  return s;
}

/** R1 Restrictions: test execution as well as a freshly generated option menu. */
export function probeAttackRestriction(definition: CardDefinition, peer?: CardDefinition) {
  const engine = startAction();
  const subject = injectCard(engine, HUMAN, definition, "support");
  const target = injectCard(engine, NARN, peer ?? catalogMap().get("fixture.narn.diplomat")!, "support");
  subject.printedDelta.diplomacy = target.printedDelta.diplomacy = 5;
  subject.printedDelta.leadership = target.printedDelta.leadership = 100;
  const conflict = conflictFor(engine, target.id);
  const attack = `attack:${subject.id}:${target.id}:${conflict.id}`;
  auditMenu(engine);
  expect(engine.state.pending!.options.some(o => o.id === attack)).toBe(false);
  expect(auditChoice(engine, attack).ok).toBe(false);
  expect(engine.state.instances[subject.id].rotated).toBe(false);
  expect(engine.state.instances[target.id].normalDamage).toBe(0);
  if (peer?.primaryType === "fleet") return { engine, subject, target };
  // A plain character in the same conflict can attack through the native path.
  const plain = injectCard(engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "support");
  plain.printedDelta.leadership = 100;
  auditMenu(engine);
  const legal = `attack:${plain.id}:${target.id}:${conflict.id}`;
  expect(engine.state.pending!.options.some(o => o.id === legal)).toBe(true);
  must(auditChoice(engine, legal));
  finishAudit(engine, target.id);
  expect(engine.state.instances[target.id].normalDamage).toBeGreaterThan(0);
  return { engine, subject, target };
}

export function assertAuditReplay(engine: Engine, run: () => void) {
  const before = engine.snapshot();
  run();
  const views = () => ({ state: engine.snapshot(), human: engine.project(HUMAN), other: engine.project(NARN) });
  const after = views();
  expect(after.state).not.toEqual(before);
  engine.restore(before);
  run();
  expect(views()).toEqual(after);
  const restarted = restartAudit(engine);
  expect(restarted.project(HUMAN)).toEqual(after.human);
  expect(restarted.project(NARN)).toEqual(after.other);
}

export function advanceAuditTurn(engine: Engine) {
  const turn = engine.state.turn;
  for (let i = 0; i < 100 && engine.state.turn === turn; i++) {
    const p = engine.state.pending!;
    const option = p.options.find(o => ["pass", "decline", "none", "sustain:none", "abstain"].includes(o.id));
    if (!option) throw new Error(`Unresolved turn boundary ${p.resume.flow}`);
    must(auditChoice(engine, option.id));
  }
  expect(engine.state.turn).toBeGreaterThan(turn);
}

export function probeIncomingWard(definition: CardDefinition) {
  const engine = startAction();
  const subject = injectCard(engine, HUMAN, definition, "support");
  subject.printedDelta.leadership = 100;
  const attacker = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
  attacker.printedDelta.diplomacy = 5; attacker.printedDelta.leadership = 100;
  const conflict = conflictFor(engine, subject.id); conflict.initiatorSeat = NARN;
  assertAuditReplay(engine, () => {
    auditMenu(engine, NARN);
    const attack = `attack:${attacker.id}:${subject.id}:${conflict.id}`;
    expect(engine.state.pending!.options.some(o => o.id === attack)).toBe(false);
    expect(auditChoice(engine, attack).ok).toBe(false);
    expect(engine.state.instances[attacker.id].rotated).toBe(false);
    expect(engine.state.instances[subject.id].normalDamage).toBe(0);
    engine.state.instances[subject.id].suppressed = true;
    auditMenu(engine, NARN);
    expect(engine.state.pending!.options.some(o => o.id === attack)).toBe(true);
    must(auditChoice(engine, attack));
    finishAudit(engine, subject.id);
    expect(engine.state.instances[subject.id].normalDamage).toBeGreaterThan(0);
  });
}
