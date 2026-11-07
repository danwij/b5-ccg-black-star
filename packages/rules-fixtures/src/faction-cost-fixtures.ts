import { getBehavior } from "@b5/card-behaviors";
import { expect } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import type { CardDefinition } from "@b5/rules-api";
import type { Engine, CardInstance, FactionState } from "@b5/engine-kernel";
import { HUMAN, NARN, cards, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";

export const factionCostIds = ["owner:404", "owner:607", "owner:838", "owner:1576", "owner:1226"];
export const costCard = (id: string) => OWNER_POOL.find(c => c.id === id)!;
type CostEngine = { sponsorCost(seat: FactionState, card: CardDefinition): number | "illegal"; promotionCost(seat: FactionState, card: CardInstance): number };
export const sponsorCost = (e: Engine, seat: string, card: CardDefinition) => (e as unknown as CostEngine).sponsorCost(factionOf(e, seat), card);
export const promotionCost = (e: Engine, seat: string, card: CardInstance) => (e as unknown as CostEngine).promotionCost(factionOf(e, seat), card);
export function costSetup(id: string, target = HUMAN, resolve = true) {
  const engine = startAction();
  for (const seat of engine.state.factions) { seat.influenceRating = 100; seat.appliedInfluence = 0; }
  const definition = costCard(id); const subject = injectCard(engine, HUMAN, definition, "hand");
  const sponsor = cards(engine.state, HUMAN, "fixture.human.ambassador")[0]; sponsor.rotated = false;
  must(chooseAction(engine, HUMAN, `sponsor:${subject.id}`));
  if (engine.state.pending?.resume.flow === "sponsor-pick") must(play(engine, HUMAN, sponsor.id));
  if (resolve && engine.state.pending?.resume.flow === "enhance-faction") must(play(engine, HUMAN, target));
  return { engine, subject, definition, sponsor };
}
export function war(engine: Engine) {
  engine.state.relations.push({ id: "cost-war", kind: "war", parties: [HUMAN, NARN], duringCivilWar: false });
}
export function defaultPurchase(id: string): CardDefinition {
  return id === "owner:607" ? costCard("owner:1382") : id === "owner:1226" ? costCard("owner:937") :
    catalogMap().get(id === "owner:1576" ? "fixture.human.diplomat" : "fixture.human.cruiser")!;
}
export function expectedDelta(id: string, card: CardDefinition, race: string) {
  if (id === "owner:404") return card.primaryType === "fleet" || (card.primaryType === "character" && (card.printedAbilities.leadership ?? 0) >= 2) ? -1 : 0;
  if (id === "owner:607") return card.primaryType === "group" && card.printedRace === race ? 3 : 0;
  if (id === "owner:838") return card.primaryType === "fleet" ? 1 : 0;
  if (id === "owner:1576") return card.primaryType === "character" ? 1 : 0;
  return card.primaryType === "group" && (!card.printedRace || card.printedRace === "Neutral") ? 2 : 0;
}
export function probeFactionCost(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = costSetup(definition.id); const { engine, subject } = s;
  factionOf(engine, HUMAN).unrest = 3; war(engine);
  const ambassador = engine.state.instances[factionOf(engine, HUMAN).ambassadorInstanceId!]; ambassador.marks = { shadow: 2 };
  const purchase = counterpart ?? defaultPurchase(definition.id);
  subject.suppressed = true; const base = sponsorCost(engine, HUMAN, purchase); subject.suppressed = false;
  const actual = sponsorCost(engine, HUMAN, purchase);
  expect(actual).toBe(base === "illegal" ? "illegal" : Math.max(0, base + expectedDelta(definition.id, purchase, "Human")));
  subject.zone = "discard"; expect(sponsorCost(engine, HUMAN, purchase)).toBe(base);
  subject.zone = "support";
  if (definition.id === "owner:1226" && counterpart && counterpart.primaryType !== "group") {
    const neutral = defaultPurchase(definition.id); const before = sponsorCost(engine, HUMAN, neutral) as number;
    const marked = injectCard(engine, HUMAN, counterpart, "support"); marked.marks = { shadow: 1 }; marked.suppressed = true;
    expect(sponsorCost(engine, HUMAN, neutral)).toBe(before + 1 + ((getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.symbolicMarks || getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.enhancement?.hostGrantsPrintedMarks || getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.group?.ambassadorGrantsPrintedMarks || getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.group?.entryCharacterMarks) ? 0 : (counterpart.printedMarks.shadow ?? 0) + (counterpart.printedMarks.vorlon ?? 0)));
    marked.zone = "discard"; expect(sponsorCost(engine, HUMAN, neutral)).toBe(before);
  }
  // Every matrix layer also traverses a real paid sponsorship, using a supported body.
  const body = defaultPurchase(definition.id); s.sponsor.rotated = false;
  const card = injectCard(engine, HUMAN, body, "hand"); const before = factionOf(engine, HUMAN).appliedInfluence;
  const cost = sponsorCost(engine, HUMAN, body); expect(typeof cost).toBe("number");
  must(chooseAction(engine, HUMAN, `sponsor:${card.id}`));
  if (engine.state.pending?.resume.flow === "sponsor-pick") must(play(engine, HUMAN, s.sponsor.id));
  expect(engine.state.instances[card.id].zone).toBe("support");
  expect(factionOf(engine, HUMAN).appliedInfluence - before).toBe(cost);
  return s;
}
