import { expect } from "vitest";
import { OWNER_POOL } from "@b5/card-catalog";
import type { CardDefinition } from "@b5/rules-api";
import { powerOf } from "../../engine-kernel/src/stats";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
export const economyPolicyIds = ["owner:41", "owner:177", "owner:394", "owner:610", "owner:1474"];
export const economyCard = (id: string) => OWNER_POOL.find(c => c.id === id)!;
export function economySetup(id: string) {
 const engine = startAction(), seat = factionOf(engine, HUMAN); seat.influenceRating = 60; seat.appliedInfluence = 0;
 const definition = economyCard(id), subject = injectCard(engine, HUMAN, definition, "hand"); subject.marks = {};
 const sponsor = engine.state.instances[seat.ambassadorInstanceId!]; return { engine, subject, definition, sponsor };
}
export function enterEconomy(s: ReturnType<typeof economySetup>, target = HUMAN) {
 must(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id));
 if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
 if (s.engine.state.pending?.resume.flow === "enhance-faction") must(play(s.engine, HUMAN, target));
 expect(s.subject.zone).toBe("support");
}
export function probeEconomyPolicy(definition: CardDefinition, counterpart?: CardDefinition) {
 const s = economySetup(definition.id); const hand = s.engine["hand"](HUMAN).length; enterEconomy(s); const seat = factionOf(s.engine, HUMAN); seat.unrest = 3;
 if (definition.id === "owner:41") {
  const candidate = counterpart ?? OWNER_POOL.find(c => c.coverageByRuleset["published-original-v1"] === "enabled" && /requires? \d+ shadow marks?/i.test(c.printedText))!;
  const surcharge = s.engine["shadowCardSurcharge"](seat, candidate); s.subject.suppressed = true; const base = s.engine["sponsorCost"](seat, candidate); s.subject.suppressed = false; const cost = s.engine["sponsorCost"](seat, candidate); if (base !== "illegal") expect(cost).toBe(base + surcharge); expect(surcharge === 0 || surcharge === 6).toBe(true);
  if (candidate.primaryType === "event") { const card = injectCard(s.engine, HUMAN, candidate, "hand"), cost = s.engine["eventInfluenceCost"](HUMAN, card, null); s.subject.suppressed = true; expect(cost - s.engine["eventInfluenceCost"](HUMAN, card, null)).toBe(surcharge); s.subject.suppressed = false; }
 } else if (definition.id === "owner:177") {
  if (counterpart) injectCard(s.engine, HUMAN, counterpart, "hand"); expect(s.engine["paidDrawCost"](HUMAN)).toBe(3 + Math.floor(s.engine["hand"](HUMAN).length / 4)); expect(s.engine["paidDrawCost"](NARN)).toBe(3);
 } else if (definition.id === "owner:394") { expect(s.engine["hand"](HUMAN)).toHaveLength(hand); expect(s.engine["paidDrawCost"](HUMAN)).toBe(5); }
 else if (definition.id === "owner:610") {
  expect(definition.printedCost).toBeNull(); expect(s.engine["sponsorCost"](seat, definition)).toBe(2); expect(powerOf(seat, s.engine.state, s.engine["deps"].catalog)).toBe(58);
  if (counterpart) { const sampled = injectCard(s.engine, HUMAN, counterpart, counterpart.primaryType === "agenda" ? "agenda" : "support"); s.subject.suppressed = true; const base = powerOf(seat, s.engine.state, s.engine["deps"].catalog); s.subject.suppressed = false; expect(powerOf(seat, s.engine.state, s.engine["deps"].catalog)).toBe(base - 2); expect(sampled.definitionId).toBe(counterpart.id); }
 } else {
  expect(s.engine["victoryCheckBlocked"](seat)).toBe(true); const c = conflictFor(s.engine, s.sponsor.id); if (counterpart?.primaryType === "conflict") { const card = injectCard(s.engine, HUMAN, counterpart, "support"); c.cardInstanceId = card.id; c.behaviorId = counterpart.behaviorRefsByRuleset["published-original-v1"]; } c.status = "resolved"; c.won = true; expect(s.engine["victoryCheckBlocked"](seat)).toBe(false);
 }
 return s;
}
