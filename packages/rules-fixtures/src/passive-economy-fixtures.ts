import { expect } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, cards, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
export const passiveEconomyIds = ["owner:896", "owner:912", "owner:984", "owner:1146", "owner:1202"];
export const economyCard = (id: string) => OWNER_POOL.find(c => c.id === id)!;
export function economySetup(id: string) {
  const engine = startAction(), definition = economyCard(id), seat = factionOf(engine, HUMAN); seat.influenceRating = 100; seat.appliedInfluence = 0;
  if (definition.printedRace && definition.printedRace !== "Neutral") seat.race = definition.printedRace;
  const sponsor = cards(engine.state, HUMAN, "fixture.human.ambassador")[0]; sponsor.rotated = false;
  if (id === "owner:1202") sponsor.marks.vorlon = 1;
  const subject = injectCard(engine, HUMAN, definition, "hand"); must(chooseAction(engine, HUMAN, `sponsor:${subject.id}`));
  for (let i = 0; i < 15 && engine.state.pending && engine.state.pending.resume.flow !== "action"; i++) must(play(engine, engine.state.pending.chooserSeat, engine.state.pending.resume.flow === "sponsor-pick" ? sponsor.id : "decline"));
  return { engine, definition, subject, sponsor };
}
export function extraNightwatch(s: ReturnType<typeof economySetup>, count = 2) {
  for (let i = 0; i < count; i++) {
    const base = catalogMap().get("fixture.human.diplomat")!, definition = { ...base, id: `fixture.nightwatch-${i}`, identityKey: `fixture.nightwatch-${i}`, boldTraits: ["Nightwatch."] };
    s.engine["deps"].catalog.set(definition.id, definition); injectCard(s.engine, HUMAN, definition, "innerCircle");
  }
}
export function economyPrice(s: ReturnType<typeof economySetup>, definition = economyCard("owner:1197")) {
  return s.engine["sponsorCost"](factionOf(s.engine, HUMAN), definition);
}
export function economyPromote(s: ReturnType<typeof economySetup>, definition = economyCard(s.definition.id === "owner:984" ? "owner:1318" : "owner:1197")) {
  const target = injectCard(s.engine, HUMAN, definition, "support"); s.sponsor.rotated = false;
  const cost = s.engine["promotionCost"](factionOf(s.engine, HUMAN), target), before = factionOf(s.engine, HUMAN).appliedInfluence;
  must(chooseAction(s.engine, HUMAN, `promote:${target.id}`));
  for (let i = 0; i < 10 && s.engine.state.pending && s.engine.state.pending.resume.flow !== "action"; i++) must(play(s.engine, s.engine.state.pending.chooserSeat, s.engine.state.pending.resume.flow === "sponsor-pick" ? s.sponsor.id : "decline"));
  expect(target.zone).toBe("innerCircle"); expect(factionOf(s.engine, HUMAN).appliedInfluence - before).toBe(cost); return { target, cost };
}
export function probePassiveEconomy(card: CardDefinition, counterpart?: CardDefinition) {
  const s = economySetup(card.id); expect(s.subject.zone).toBe("support");
  if (card.id === "owner:1202") {
    const before = factionOf(s.engine, HUMAN).influenceRating; factionOf(s.engine, NARN).influenceRating = before + 5; s.engine["calculateInitiative"](); expect(s.engine.state.initiative).toEqual([NARN, HUMAN]); expect(factionOf(s.engine, HUMAN).influenceRating).toBe(before);
    if (counterpart) { s.sponsor.marks.vorlon = 0; const marker = injectCard(s.engine, HUMAN, counterpart, counterpart.primaryType === "agenda" ? "agenda" : "support"); marker.marks.vorlon = 1; expect(s.engine["factionMarkTotal"](factionOf(s.engine, HUMAN), "vorlon")).toBeGreaterThanOrEqual(1); }
  } else if (card.id === "owner:984") {
    extraNightwatch(s); const targetDef = counterpart ?? economyCard("owner:1318"), target = injectCard(s.engine, HUMAN, targetDef, "support");
    const discounted = s.engine["promotionCost"](factionOf(s.engine, HUMAN), target); s.subject.suppressed = true; const normal = s.engine["promotionCost"](factionOf(s.engine, HUMAN), target); s.subject.suppressed = false;
    expect(discounted).toBe(normal - (targetDef.boldTraits.some(t => /Nightwatch/i.test(t)) ? 2 : 0)); target.zone = "discard";
    if (!counterpart) expect(economyPromote(s).cost).toBe(9);
  } else if (card.id === "owner:1146") {
    if (counterpart) { const target = injectCard(s.engine, HUMAN, counterpart, "support"), discounted = s.engine["promotionCost"](factionOf(s.engine, HUMAN), target); s.subject.suppressed = true; expect(discounted).toBe(Math.max(0, s.engine["promotionCost"](factionOf(s.engine, HUMAN), target) - 2)); }
    else expect(economyPromote(s).cost).toBe(5);
  } else {
    const targetDef = counterpart ?? economyCard("owner:1197"), discounted = economyPrice(s, targetDef); s.subject.suppressed = true; const normal = economyPrice(s, targetDef); s.subject.suppressed = false;
    const ambassadorPresent = targetDef.printedRace && targetDef.printedRace !== "Neutral" && s.engine.state.factions.some(seat => { const amb = seat.ambassadorInstanceId && s.engine.state.instances[seat.ambassadorInstanceId]; return amb && ["support", "innerCircle"].includes(amb.zone) && catalogMap().get(amb.definitionId)?.printedRace === targetDef.printedRace; });
    if (typeof normal === "number") expect(discounted).toBe(Math.max(0, normal - (card.id === "owner:896" ? 1 : ambassadorPresent ? 0 : 2))); else expect(discounted).toBe("illegal");
    if (!counterpart) { const target = injectCard(s.engine, HUMAN, targetDef, "hand"); s.sponsor.rotated = false; const before = factionOf(s.engine, HUMAN).appliedInfluence; must(chooseAction(s.engine, HUMAN, `sponsor:${target.id}`)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id)); expect(target.zone).toBe("support"); expect(factionOf(s.engine, HUMAN).appliedInfluence - before).toBe(card.id === "owner:896" ? 5 : 4); }
  }
  return s;
}
