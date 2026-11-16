import { expect, it } from "vitest";
import { CATALOG } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { Engine } from "@b5/engine-kernel";
import { HUMAN, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { auditChoice, auditMenu } from "./audit-protection-fixtures";

// R1 Blanking: an omitted menu action must also reject a submitted semantic
// command, without paying, rotating, moving cards, or changing a continuation.
const seed = startAction(), catalog = seed["deps"].catalog;
const subjects = CATALOG.filter(c => /^(owner:|published\.)/.test(c.id) && c.coverageByRuleset["published-original-v1"] === "enabled").filter(c => {
  const b = getBehavior(c.behaviorRefsByRuleset["published-original-v1"]);
  return b && !c.irrevocable && !b.character?.cannotBeBlanked && !b.agenda?.cannotBeBlanked && !b.enhancement?.irrevocable &&
    Object.values(b).some(value => value && typeof value === "object" && ("activated" in value || "activatedChoices" in value));
});
for (const definition of subjects) it(`${definition.id} ${definition.name}: blanked activation is unavailable and rejects without side effects`, () => {
  const engine = new Engine(seed.state.matchId, seed.state.manifest, [], 1, { catalog }, seed.snapshot());
  const source = injectCard(engine, HUMAN, definition, definition.primaryType === "agenda" ? "agenda" : "support");
  source.marks = {}; source.suppressed = true; source.faceDown = false;
  expect(engine["hostTextBlanked"](source)).toBe(true);
  auditMenu(engine);
  const option = `activate:${source.id}`, before = engine.snapshot();
  expect(engine.state.pending!.options.some(o => o.id === option)).toBe(false);
  expect(auditChoice(engine, option).ok).toBe(false);
  expect({ ...engine.snapshot(), receipts: before.receipts }).toEqual(before);
});
