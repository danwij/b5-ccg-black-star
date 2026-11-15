import { expect, it } from "vitest";
import { CATALOG } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { Engine } from "@b5/engine-kernel";
import { HUMAN, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { auditChoice, auditMenu } from "./audit-protection-fixtures";

// R1 Actions: ordinary printed activated abilities require their source in play.
// Recovery from discard and other special entry methods have distinct commands.
const seed = startAction(), catalog = seed["deps"].catalog;
const subjects = CATALOG.filter(c => /^(owner:|published\.)/.test(c.id) && c.coverageByRuleset["published-original-v1"] === "enabled").filter(c => {
  const b = getBehavior(c.behaviorRefsByRuleset["published-original-v1"]);
  return b && Object.values(b).some(value => value && typeof value === "object" && ("activated" in value || "activatedChoices" in value));
});
for (const definition of subjects) for (const zone of ["hand", "deck", "discard", "removed"] as const) {
  it(`${definition.id} ${definition.name}: ordinary activation rejects source in ${zone}`, () => {
    const engine = new Engine(seed.state.matchId, seed.state.manifest, [], 1, { catalog }, seed.snapshot());
    const source = injectCard(engine, HUMAN, definition, zone); source.marks = {};
    if (zone === "deck") engine.state.deckOrder[HUMAN].push(source.id);
    auditMenu(engine);
    const option = `activate:${source.id}`, before = engine.snapshot();
    expect(engine.state.pending!.options.some(o => o.id === option)).toBe(false);
    expect(auditChoice(engine, option).ok).toBe(false);
    expect({ ...engine.snapshot(), receipts: before.receipts }).toEqual(before);
  });
}
