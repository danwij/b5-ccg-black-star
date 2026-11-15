import { expect, it } from "vitest";
import { CATALOG } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { Engine } from "@b5/engine-kernel";
import { HUMAN, NARN, must, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { conflictFor } from "./passive-wave-fixtures";
import { auditChoice, auditMenu, finishAudit } from "./audit-protection-fixtures";

// R1 Bonuses and Blanking / Attack: a blanked defender must behave like the
// same printing with non-bold behavior removed, including command permissions
// and both halves of the attack exchange. Printed marks and traits survive.
const seed = startAction();
const catalog = seed["deps"].catalog;
const subjects = CATALOG.filter(c => /^(owner:|published\.)/.test(c.id) && c.coverageByRuleset["published-original-v1"] === "enabled").filter(c => ["character", "fleet"].includes(c.primaryType) && c.behaviorRefsByRuleset["published-original-v1"] && !getBehavior(c.behaviorRefsByRuleset["published-original-v1"])?.character?.cannotBeBlanked);

for (const definition of subjects) it(`${definition.id} ${definition.name}: native attack on blanked text matches removal of text`, () => {
  const engine = new Engine(seed.state.matchId, seed.state.manifest, [], 1, { catalog }, seed.snapshot());
  const source = injectCard(engine, NARN, definition, "support");
  source.marks = {};
  source.suppressed = true; source.printedDelta.leadership = 100;
  if (definition.primaryType === "fleet") source.printedDelta.military = 100;
  if (getBehavior(definition.behaviorRefsByRuleset["published-original-v1"])?.fleet?.attackDamageResistPerEnhancement) {
    const attachment = injectCard(engine, NARN, catalog.get("owner:1620")!, "support");
    attachment.attachedTo = source.id; attachment.suppressed = true; attachment.marks = {};
  }
  const ability = definition.primaryType === "fleet" ? "military" : "diplomacy";
  const attacker = injectCard(engine, HUMAN, catalog.get(definition.primaryType === "fleet" ? "fixture.human.cruiser" : "fixture.human.diplomat")!, "support");
  attacker.printedDelta[ability] = 7 - (catalog.get(attacker.definitionId)!.printedAbilities[ability] ?? 0);
  attacker.printedDelta.leadership = 100;
  const conflict = conflictFor(engine, source.id, ability);
  const textlessCatalog = new Map(catalog);
  textlessCatalog.set(definition.id, { ...definition, behaviorRefsByRuleset: {} });
  const reference = new Engine(engine.state.matchId, engine.state.manifest, [], 1, { catalog: textlessCatalog }, engine.snapshot());
  const attack = `attack:${attacker.id}:${source.id}:${conflict.id}`;
  const run = (e: Engine) => {
    auditMenu(e);
    expect(e.state.pending!.options.some(o => o.id === attack)).toBe(true);
    must(auditChoice(e, attack)); finishAudit(e, source.id);
    const outcome = (id: string) => {
      const c = e.state.instances[id];
      return { normal: c.normalDamage, severe: c.severeDamage, neutralized: c.neutralized, rotated: c.rotated, zone: c.zone };
    };
    return { defender: outcome(source.id), attacker: outcome(attacker.id), payments: e.state.factions.map(f => f.appliedInfluence) };
  };
  expect(run(engine)).toEqual(run(reference));
});
