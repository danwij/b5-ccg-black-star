import { expect } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { currentAbility, type Engine } from "@b5/engine-kernel";
import type { AbilityName, CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, answerUntil, factionOf, must, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { conflictFor } from "./passive-wave-fixtures";
import { assertAuditReplay, auditChoice, auditMenu, finishAudit, protectionSetup } from "./audit-protection-fixtures";

// Independent expectations from these printings; never copy legality or amounts from getBehavior.
export const boostExpectations: Record<string, AbilityName> = {
  "owner:483": "intrigue", "owner:903": "leadership", "owner:1147": "psi",
};
export const alternateExpectations: Record<string, { type: AbilityName; ability: AbilityName }> = {
  "owner:11": { type: "intrigue", ability: "diplomacy" },
  "owner:301": { type: "military", ability: "intrigue" },
  "owner:1272": { type: "military", ability: "diplomacy" },
  "owner:1383": { type: "intrigue", ability: "military" },
  "owner:1407": { type: "diplomacy", ability: "leadership" },
};
export const politicalAuditIds = ["owner:227", "owner:1086", "owner:1110"];
export const markAftermathExpectations = { "owner:997": "doom", "owner:1684": "destiny" } as const;
export const fleetConditionExpectations = { "owner:35": 3, "owner:137": 4, "owner:525": 4, "owner:1071": 3, "owner:1100": 5 } as const;

function funded() {
  const engine = startAction();
  for (const f of engine.state.factions) { f.influenceRating = 40; f.appliedInfluence = 0; }
  return engine;
}
function stat(engine: Engine, id: string, ability: AbilityName) {
  return currentAbility(engine.state, engine.state.instances[id], engine["deps"].catalog.get(engine.state.instances[id].definitionId)!, ability, engine["deps"].catalog);
}

export function probeAuditBoost(definition: CardDefinition, peer?: CardDefinition) {
  const engine = funded(), ability = boostExpectations[definition.id];
  const source = injectCard(engine, HUMAN, definition, "support");
  const target = injectCard(engine, HUMAN, peer ?? catalogMap().get("fixture.minbari.ambassador")!, "support");
  // Psi Academy requires an actual teep; other boosts accept any character.
  const eligible = (!peer || peer.primaryType === "character") && (definition.id !== "owner:1147" || stat(engine, target.id, "psi") > 0);
  if (!eligible) {
    injectCard(engine, HUMAN, catalogMap().get("fixture.minbari.ambassador")!, "support");
    auditMenu(engine);
    must(auditChoice(engine, `activate:${source.id}`));
    if (engine.state.pending?.resume.flow === "activate-target") {
      expect(engine.state.pending.options.some(o => o.id === target.id)).toBe(false);
      expect(auditChoice(engine, target.id).ok).toBe(false);
    }
    expect(stat(engine, target.id, ability)).toBe(peer?.printedAbilities[ability] ?? 0);
    return;
  }
  const base = stat(engine, target.id, ability);
  assertAuditReplay(engine, () => {
    auditMenu(engine);
    must(auditChoice(engine, `activate:${source.id}`));
    finishAudit(engine, target.id);
    expect(engine.state.instances[source.id].rotated).toBe(true);
    expect(stat(engine, target.id, ability)).toBe(base + 2);
    expect(factionOf(engine, HUMAN).appliedInfluence).toBe(0);
    engine["removeInstance"](engine.state.instances[source.id], "discard");
    expect(stat(engine, target.id, ability)).toBe(base);
  });
}

export function probeAuditAlternate(definition: CardDefinition, peer?: CardDefinition) {
  const engine = funded(), expected = alternateExpectations[definition.id];
  const source = injectCard(engine, HUMAN, definition, "hand");
  const target = injectCard(engine, HUMAN, peer?.primaryType === "character" ? peer : catalogMap().get("fixture.human.ambassador")!, "support");
  target.printedDelta[expected.ability] = 6;
  target.printedDelta[expected.type] = -(engine["deps"].catalog.get(target.definitionId)!.printedAbilities[expected.type] ?? 0);
  const conflict = conflictFor(engine, target.id, expected.type);
  conflict.commitments = [];
  if (peer?.primaryType === "conflict") {
    const card = injectCard(engine, NARN, peer, "submitted");
    conflict.cardInstanceId = card.id;
    conflict.behaviorId = peer.behaviorRefsByRuleset["published-original-v1"];
    conflict.type = peer.subtypes.find(t => ["Diplomacy", "Intrigue", "Military", "Psi", "Leadership"].includes(t))?.toLowerCase()??"untyped" as AbilityName;
    if (conflict.type !== expected.type) {
      auditMenu(engine);
      expect(auditChoice(engine, `play:${source.id}`).ok).toBe(false);
      expect(engine.state.instances[source.id].zone).toBe("hand");
      expect(factionOf(engine, HUMAN).appliedInfluence).toBe(0);
      return;
    }
  }
  const contribution = stat(engine, target.id, expected.ability);
  assertAuditReplay(engine, () => {
    auditMenu(engine);
    must(auditChoice(engine, `play:${source.id}`));
    finishAudit(engine, conflict.id);
    expect(engine.state.conflicts[0].alternateParticipationAbilities).toContain(expected.ability);
    expect(factionOf(engine, HUMAN).appliedInfluence).toBe(1);
    auditMenu(engine);
    const option = `support:${target.id}:${conflict.id}`;
    must(auditChoice(engine, option));
    for (let i = 0; i < 10 && engine.state.pending?.resume.flow !== "action"; i++) {
      const p = engine.state.pending!;
      const choice = p.options.find(o => o.id === `${expected.ability}:${expected.ability}:full` || o.id === expected.ability)
        ?? p.options.find(o => o.id === "decline") ?? (p.options.length === 1 ? p.options[0] : undefined);
      if (!choice) throw new Error(`Unresolved alternative participation ${p.resume.flow}: ${p.options.map(o => o.id)}`);
      must(auditChoice(engine, choice.id));
    }
    const entry = engine.state.conflicts[0].commitments.find(c => c.instanceId === target.id)!;
    expect(entry).toBeTruthy();
    expect(entry.sourceAbility).toBe(expected.ability);
    expect(entry.role).toBe("support");
    const entryDamage = peer?.name === "Death of a Planet" ? 3 : 0;
    expect(engine.state.instances[target.id].normalDamage).toBe(entryDamage);
    expect(engine["contribution"](entry, engine.state.conflicts[0])).toBe(contribution - entryDamage);
    expect(engine.state.instances[target.id].rotated).toBe(true);
  });
}

export function probeAuditPolitics(definition: CardDefinition, sign: -1 | 1 = 1) {
  const engine = funded(), source = injectCard(engine, HUMAN, definition, "hand");
  engine.state.tensions["Human->Narn"] = 2;
  engine.state.tensions["Narn->Human"] = 3;
  factionOf(engine, NARN).unrest = 2;
  assertAuditReplay(engine, () => {
    auditMenu(engine);
    must(auditChoice(engine, `play:${source.id}`));
    for (let i = 0; i < 10 && engine.state.pending?.resume.flow !== "action"; i++) {
      const p = engine.state.pending!;
      const id = p.resume.flow === "signed-delta" ? `delta:${sign > 0 ? "+" : ""}${sign}`
        : p.resume.flow === "tension-destination" ? `race:Narn`
        : p.options.some(o => o.id === NARN) ? NARN
        : p.options.some(o => o.id === factionOf(engine, NARN).ambassadorInstanceId) ? factionOf(engine, NARN).ambassadorInstanceId!
        : p.kind === "response" ? "decline" : undefined;
      if (!id) throw new Error(`Unresolved political choice ${p.resume.flow}: ${p.options.map(o => o.id)}`);
      must(auditChoice(engine, id));
    }
    expect(engine.state.instances[source.id].zone).toBe("discard");
    expect(factionOf(engine, HUMAN).appliedInfluence).toBe(definition.id === "owner:1110" ? 5 : 1);
    if (definition.id === "owner:1110") {
      expect(factionOf(engine, NARN).unrest).toBe(2 + sign);
      expect(engine.state.tensions["Human->Narn"]).toBe(2);
    } else {
      expect(engine.state.tensions["Human->Narn"]).toBe(2 + sign);
      expect(engine.state.tensions["Narn->Human"]).toBe(definition.id === "owner:1086" ? 4 : 3);
    }
  });
}

export function probeAuditReadyHeal(definition: CardDefinition) {
  const engine = funded(), source = injectCard(engine, HUMAN, definition, "support");
  source.normalDamage = 3; source.severeDamage = 1; source.printedDelta.leadership = 20;
  assertAuditReplay(engine, () => {
    const turn = engine.state.turn;
    auditMenu(engine);
    for (let i = 0; i < 80 && !(engine.state.turn > turn && engine.state.phase === "action"); i++) {
      const p = engine.state.pending!;
      const option = p.options.find(o => ["pass", "decline", "none", "sustain:none", "abstain"].includes(o.id));
      if (!option) throw new Error(`Unresolved Ready boundary ${p.resume.flow}`);
      must(auditChoice(engine, option.id));
    }
    expect(engine.state.turn).toBeGreaterThan(turn);
    const card = engine.state.instances[source.id];
    expect(card.normalDamage).toBe(2);
    expect(card.severeDamage).toBe(1);
  });
}

export function probeAuditFleetCondition(definition: CardDefinition, peer?: CardDefinition) {
  const engine = funded(), source = injectCard(engine, HUMAN, definition, "support");
  const base = stat(engine, source.id, "military");
  const conflict = conflictFor(engine, source.id, "military");
  conflict.commitments = [];
  conflict.targetFactionSeat = HUMAN;
  if (definition.id === "owner:1100") {
    const location = injectCard(engine, HUMAN, peer ?? catalogMap().get("owner:219")!, "support");
    conflict.targetLocationId = location.id;
  }
  const role = ["owner:1071", "owner:1100"].includes(definition.id) ? "oppose" : "support";
  assertAuditReplay(engine, () => {
    auditMenu(engine);
    must(auditChoice(engine, `${role}:${source.id}:${conflict.id}`));
    finishAudit(engine, HUMAN);
    const c = engine.state.conflicts.find(c => c.id === conflict.id)!;
    const entry = c.commitments.find(e => e.instanceId === source.id)!;
    expect(entry.role).toBe(role);
    expect(engine["contribution"](entry, c)).toBe(base + fleetConditionExpectations[definition.id as keyof typeof fleetConditionExpectations]);
    engine.state.instances[source.id].suppressed = true;
    expect(stat(engine, source.id, "military")).toBe(base);
    engine.state.instances[source.id].suppressed = false;
    c.targetFactionSeat = NARN; c.targetLocationId = null; c.commitments = [];
    expect(stat(engine, source.id, "military")).toBe(base);
  });
}

function aftermathWindow(engine: Engine, sourceId: string, conflictId: string) {
  engine.state.phase = "resolution";
  engine.state.substep = "aftermath";
  engine.state.resolutionQueue = [conflictId];
  engine.state.resolvingConflictId = conflictId;
  engine.state.cursor = 0;
  engine.state.pending = { decisionId: `audit-aftermath-${engine.state.nextSerial++}`, chooserSeat: HUMAN,
    kind: "aftermath", optional: false, visibility: "public", prompt: "Aftermath", publicPrompt: "Aftermath",
    options: [{ id: `aftermath:${sourceId}`, label: "Play aftermath" }, { id: "pass", label: "Pass" }], min: 1, max: 1, resume: { flow: "aftermath" } };
}

export function probeAuditMarkAftermath(definition: CardDefinition, peer?: CardDefinition) {
  const engine = funded(), source = injectCard(engine, HUMAN, definition, "hand");
  const target = injectCard(engine, HUMAN, peer ?? catalogMap().get("fixture.human.diplomat")!, "support");
  const conflict = conflictFor(engine, target.id);
  conflict.commitments[0].role = "support"; conflict.won = definition.id !== "owner:997"; conflict.status = "resolved";
  const mark = markAftermathExpectations[definition.id as keyof typeof markAftermathExpectations];
  source.marks = {};
  if (definition.id === "owner:1684" && peer?.primaryType !== "fleet") { target.zone = "innerCircle"; target.neutralized = true; }
  const before = engine["markTotal"](target, mark);
  assertAuditReplay(engine, () => {
    aftermathWindow(engine, source.id, conflict.id);
    if (peer && peer.primaryType !== "character") {
      expect(auditChoice(engine, `aftermath:${source.id}`).ok).toBe(false);
      expect(engine["markTotal"](engine.state.instances[target.id], mark)).toBe(before);
      expect(engine.state.instances[source.id].zone).toBe("hand");
      return;
    }
    must(auditChoice(engine, `aftermath:${source.id}`));
    if (engine.state.pending?.resume.flow === "aftermath-target") must(auditChoice(engine, target.id));
    expect(engine["markTotal"](engine.state.instances[target.id], mark)).toBe(before + 1);
    expect(engine.state.instances[source.id]).toMatchObject({ zone: "support", attachedTo: target.id });
  });
}

export function probeAuditLocationAftermath(definition: CardDefinition, peer?: CardDefinition, captured = false) {
  const engine = funded(), source = injectCard(engine, HUMAN, definition, "hand");
  const target = injectCard(engine, NARN, peer ?? catalogMap().get("fixture.narn.diplomat")!, "support");
  const location = injectCard(engine, captured ? HUMAN : NARN, catalogMap().get("fixture.human.outpost")!, "support");
  location.capturedFromSeat = captured ? NARN : null;
  const conflict = conflictFor(engine, target.id, "military");
  conflict.won = true; conflict.status = "resolved";
  conflict.locationsCapturedIds = captured ? [location.id] : [];
  conflict.locationsNeutralizedIds = captured ? [] : [location.id];
  assertAuditReplay(engine, () => {
    aftermathWindow(engine, source.id, conflict.id);
    must(auditChoice(engine, `aftermath:${source.id}`));
    if (engine.state.pending?.resume.flow === "aftermath-target") must(auditChoice(engine, target.id));
    expect(engine.state.instances[target.id].neutralized).toBe(true);
    expect(engine.state.instances[target.id].severeDamage).toBe(5);
    expect(engine.state.instances[source.id].zone).toBe("discard");
  });
}

export function probeAuditAuthority(definition: CardDefinition, won = true) {
  const engine = funded(), source = injectCard(engine, HUMAN, definition, "hand");
  const member = injectCard(engine, won ? HUMAN : NARN, catalogMap().get("fixture.human.officer")!, "support");
  member.printedDelta.leadership = 5;
  assertAuditReplay(engine, () => {
    engine.state.phase = "conflict"; engine.state.cursor = 0;
    for (const f of engine.state.factions) f.conflictDeclared = false;
    engine.state.pending = null;
    engine["promptConflict"]();
    must(auditChoice(engine, `declare:${source.id}`));
    for (let i = 0; i < 20 && engine.snapshot().pending?.resume.flow !== "action"; i++) {
      const p = engine.state.pending!;
      const decline = p.options.find(o => o.id === "decline");
      if (!decline) throw new Error(`Unresolved declaration ${p.resume.flow}`);
      must(auditChoice(engine, decline.id));
    }
    const conflict = engine.state.conflicts.find(c => c.cardInstanceId === source.id)!;
    expect(conflict.status).toBe("initiated");
    auditMenu(engine, won ? HUMAN : NARN);
    must(auditChoice(engine, `${won ? "support" : "oppose"}:${member.id}:${conflict.id}`));
    finishAudit(engine, member.id);
    const rating = factionOf(engine, HUMAN).influenceRating, power = factionOf(engine, HUMAN).powerBonus;
    for (let i = 0; i < 40 && engine.state.conflicts.find(c => c.id === conflict.id)?.status !== "resolved"; i++) {
      const p = engine.state.pending!;
      const pass = p.options.find(o => ["pass", "decline", "none", "sustain:none"].includes(o.id));
      if (!pass) throw new Error(`Unresolved authority resolution ${p.resume.flow}`);
      must(auditChoice(engine, pass.id));
    }
    expect(engine.state.conflicts.find(c => c.id === conflict.id)?.won).toBe(won);
    expect(factionOf(engine, HUMAN).powerBonus).toBe(power + (won ? 1 : 0));
    // Printed losing penalty is independent of influence rewards for winning.
    if (!won) expect(factionOf(engine, HUMAN).influenceRating).toBe(rating - 2);
  });
}

export function probeAuditStealth(definition: CardDefinition, peer?: CardDefinition, doom = false) {
  const s = protectionSetup(definition, peer);
  s.target.ownerSeat = s.target.controllerSeat = HUMAN;
  s.attacker.ownerSeat = s.attacker.controllerSeat = NARN;
  s.conflict.commitments[0].seatId = s.conflict.commitments[0].sideSeat = HUMAN;
  s.conflict.initiatorSeat = NARN;
  if (doom) s.engine.state.instances[factionOf(s.engine, HUMAN).ambassadorInstanceId!].marks.doom = 1;
  assertAuditReplay(s.engine, () => {
    auditMenu(s.engine);
    must(auditChoice(s.engine, `sponsor:${s.source.id}`));
    finishAudit(s.engine, s.target.id);
    expect(s.engine.state.instances[s.source.id].attachedTo).toBe(s.target.id);
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(definition.printedCost);
    auditMenu(s.engine, NARN);
    must(auditChoice(s.engine, `attack:${s.attacker.id}:${s.target.id}:${s.conflict.id}`));
    finishAudit(s.engine, s.target.id);
    expect(s.engine.state.instances[s.target.id].normalDamage).toBe(doom ? 7 : 4);
  });
}

export function probeAuditSpinDoctors(definition: CardDefinition, peer?: CardDefinition) {
  const s = protectionSetup(definition, peer?.primaryType === "character" ? peer : undefined);
  s.source.ownerSeat = s.source.controllerSeat = NARN; s.source.zone = "support"; s.source.faceDown = false;
  if (peer?.primaryType === "conflict") {
    const card = injectCard(s.engine, HUMAN, peer, "submitted");
    s.conflict.cardInstanceId = card.id;
    s.conflict.behaviorId = peer.behaviorRefsByRuleset["published-original-v1"];
    s.conflict.type = peer.subtypes.find(t => ["Diplomacy", "Intrigue", "Military", "Psi", "Leadership"].includes(t))?.toLowerCase()??"untyped" as AbilityName;
    if (s.conflict.type !== "diplomacy") {
      auditMenu(s.engine, NARN);
      expect(auditChoice(s.engine, `activate:${s.source.id}`).ok).toBe(false);
      expect(s.engine.state.instances[s.source.id].rotated).toBe(false);
      return;
    }
  }
  assertAuditReplay(s.engine, () => {
    auditMenu(s.engine, NARN);
    must(auditChoice(s.engine, `activate:${s.source.id}`));
    finishAudit(s.engine, s.conflict.id);
    expect(s.engine.state.instances[s.source.id].rotated).toBe(true);
    auditMenu(s.engine);
    must(auditChoice(s.engine, `attack:${s.attacker.id}:${s.target.id}:${s.conflict.id}`));
    finishAudit(s.engine, s.target.id);
    expect(s.engine.state.instances[s.target.id].normalDamage).toBe(4);
  });
}

export function probeAuditPicket(definition: CardDefinition, peer?: CardDefinition) {
  const s = protectionSetup(definition);
  const protectedFleet = injectCard(s.engine, NARN, peer ?? catalogMap().get("fixture.narn.cruiser")!, "support");
  if (peer?.primaryType === "character") protectedFleet.printedDelta.leadership = 100;
  s.conflict.commitments.push({ ...s.conflict.commitments[0], instanceId: protectedFleet.id });
  s.source.ownerSeat = s.source.controllerSeat = NARN;
  s.engine.state.preferences[NARN].autoDeclineOptional = false;
  assertAuditReplay(s.engine, () => {
    auditMenu(s.engine, NARN);
    must(auditChoice(s.engine, `place:${s.source.id}`));
    finishAudit(s.engine, s.target.id);
    expect(s.engine.state.instances[s.source.id].attachedTo).toBe(s.target.id);
    expect(s.engine.state.instances[s.source.id].faceDown).toBe(true);
    auditMenu(s.engine);
    must(auditChoice(s.engine, `attack:${s.attacker.id}:${s.target.id}:${s.conflict.id}`));
    let revealed = false;
    for (let i = 0; i < 30 && s.engine.state.pending?.resume.flow !== "action"; i++) {
      const p = s.engine.state.pending!;
      const reveal = p.options.find(o => o.id === `reveal:${s.source.id}`);
      if (reveal) {
        revealed = true;
        s.engine.restore(JSON.parse(JSON.stringify(s.engine.snapshot())));
      }
      must(auditChoice(s.engine, reveal?.id ?? "decline"));
    }
    expect(revealed).toBe(true);
    expect(s.engine.state.instances[s.source.id].zone).toBe("discard");
    expect(s.engine.state.instances[protectedFleet.id].cannotBeAttackedUntilEot ?? false).toBe(!peer || peer.primaryType === "fleet");
    expect(s.engine.state.instances[s.target.id].cannotBeAttackedUntilEot ?? false).toBe(false);
    const attacker = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.cruiser")!, "support");
    auditMenu(s.engine);
    const attack = `attack:${attacker.id}:${protectedFleet.id}:${s.conflict.id}`;
    if (peer && peer.primaryType !== "fleet") {
      expect(s.engine.state.pending!.options.some(o => o.id === attack)).toBe(true);
      must(auditChoice(s.engine, attack));
      finishAudit(s.engine, protectedFleet.id);
      expect(s.engine.state.instances[protectedFleet.id].normalDamage).toBe(3);
      return;
    }
    expect(s.engine.state.pending!.options.some(o => o.id === attack)).toBe(false);
    expect(auditChoice(s.engine, attack).ok).toBe(false);
    expect(s.engine.state.instances[attacker.id].rotated).toBe(false);
  });
}
