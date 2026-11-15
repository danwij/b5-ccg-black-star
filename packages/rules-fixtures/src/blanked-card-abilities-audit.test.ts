import { expect, it } from "vitest";
import { CATALOG } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { currentAbility, Engine } from "@b5/engine-kernel";
import { HUMAN, NARN, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { conflictFor } from "./passive-wave-fixtures";

// R1 Bonuses and Blanking / Boldface. Removing non-bold rules text must give the
// same abilities as blanking it; printed stats, marks and traits remain intact.
// This supplements the native command fixtures rather than claiming a legal play
// from synthetic state. Each printing is tested in idle and participating states.
const seed = startAction();
const snapshot = seed.snapshot();
const catalog = seed["deps"].catalog;
const abilities = ["diplomacy", "intrigue", "psi", "leadership", "military"] as const;
const subjects = CATALOG.filter(c => /^(owner:|published\.)/.test(c.id) && c.coverageByRuleset["published-original-v1"] === "enabled").filter(c => ["character", "fleet"].includes(c.primaryType) && c.behaviorRefsByRuleset["published-original-v1"]);

for (const definition of subjects) it(`${definition.id} ${definition.name}: blanked ability text matches removal of that text`, () => {
  const engine = new Engine(snapshot.matchId, snapshot.manifest, [], 1, { catalog }, snapshot);
  const source = injectCard(engine, HUMAN, definition, "support");
  const behavior = getBehavior(definition.behaviorRefsByRuleset["published-original-v1"]);
  if (behavior?.character?.cannotBeBlanked) {
    expect(engine["hostTextBlanked"](source)).toBe(false);
    source.suppressed = true;
    expect(engine["hostTextBlanked"](source)).toBe(false);
    return;
  }
  const textless = { ...definition, behaviorRefsByRuleset: {} };
  const textlessCatalog = new Map(catalog); textlessCatalog.set(definition.id, textless);
  for (const context of ["idle", "support", "oppose"] as const) {
    const type = definition.primaryType === "fleet" ? "military" : "diplomacy";
    const conflict = conflictFor(engine, source.id, type);
    conflict.targetFactionSeat = HUMAN;
    conflict.targetLocationId = "audit-location-target";
    conflict.initiatorSeat = context === "oppose" ? NARN : HUMAN;
    conflict.commitments = context === "idle" ? [] : [{ ...conflict.commitments[0], role: context }];
    source.suppressed = true;
    expect(engine["hostTextBlanked"](source)).toBe(true);
    for (const ability of abilities) {
      const expected = currentAbility(engine.state, source, textless, ability, textlessCatalog);
      const actual = currentAbility(engine.state, source, definition, ability, catalog);
      expect(actual, `${context}/${ability}`).toBe(expected);
    }
  }
});
