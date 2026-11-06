import { expect } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, cards, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
export const markEventIds = ["owner:133", "owner:465", "owner:577", "owner:806", "owner:1713"];
export const markEventCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export function markEventSetup(id: string, counterpart?: CardDefinition) {
  const engine = startAction(); for (const seat of engine.state.factions) { seat.influenceRating = 40; seat.appliedInfluence = 0; }
  const definition = markEventCard(id); const subject = injectCard(engine, HUMAN, definition, "hand");
  const targetDef = counterpart && (id === "owner:133" || id === "owner:577" && counterpart.primaryType === "fleet") ? counterpart : catalogMap().get(id === "owner:577" ? "fixture.human.cruiser" : "fixture.narn.diplomat")!;
  const target = injectCard(engine, id === "owner:577" ? HUMAN : NARN, targetDef, "support"); target.marks = { strife: 1 };
  if (id === "owner:577") { target.printedDelta.military = 8 - (targetDef.printedAbilities.military ?? 0); factionOf(engine, HUMAN).unrest = 4; }
  const human = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
  const narn = id === "owner:465" && counterpart?.primaryType === "character" ? target : cards(engine.state, NARN, "fixture.narn.ambassador")[0];
  if (id === "owner:465" && counterpart?.primaryType === "character") factionOf(engine, NARN).ambassadorInstanceId = target.id;
  human.marks = { vorlon: 3 }; narn.marks = { shadow: 1 };
  if (id === "owner:806") for (const seat of engine.state.factions) {
    for (const card of Object.values(engine.state.instances).filter(card => card.controllerSeat === seat.seatId && card.zone === "agenda")) card.zone = "discard";
    const agenda = injectCard(engine, seat.seatId, catalogMap().get("fixture.agenda.hidden-major")!, "agenda"); agenda.faceDown = false;
  }
  const conflict = conflictFor(engine, target.id, "intrigue");
  const conflictCard = injectCard(engine, HUMAN, counterpart?.primaryType === "conflict" ? counterpart : OWNER_POOL.find(card => card.primaryType === "conflict" && card.coverageByRuleset["published-original-v1"] === "enabled")!, "support");
  conflict.cardInstanceId = conflictCard.id; conflict.revealedCardId = conflictCard.id;
  return { engine, definition, subject, target, targetDef, human, narn, conflict, conflictCard };
}
export function useMarkEvent(s: ReturnType<typeof markEventSetup>) {
  must(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`));
  if (s.engine.state.pending?.resume.flow === "target") must(play(s.engine, HUMAN, s.definition.id === "owner:1713" ? s.conflict.id : s.target.id));
}
export function totalMarks(s: ReturnType<typeof markEventSetup>, mark: "strife" | "shadow" | "vorlon" = "strife") {
  return (s.engine as unknown as { markTotal(card: typeof s.target, mark: string): number }).markTotal(s.engine.state.instances[s.target.id], mark);
}
export function probeMarkEvent(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = markEventSetup(definition.id, counterpart); const before = totalMarks(s);
  if (definition.id === "owner:806" && counterpart?.primaryType === "agenda") {
    const agenda = Object.values(s.engine.state.instances).find(card => card.controllerSeat === NARN && card.zone === "agenda")!;
    agenda.definitionId = counterpart.id;
    if (!s.engine["behavior"](agenda)?.agenda?.major) {
      expect(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`).ok).toBe(false);
      expect(s.engine.state.shadowWar).toBe(false); return s;
    }
  }
  const leader = definition.id === "owner:577" && counterpart?.primaryType === "character" && (counterpart.printedAbilities.leadership ?? 0) > 0
    ? injectCard(s.engine, HUMAN, counterpart, "support") : undefined;
  if (leader) must(chooseAction(s.engine, HUMAN, `lead:${leader.id}:${s.target.id}`));
  const shadow = s.engine.state.shadowInfluence; const vorlon = s.engine.state.vorlonInfluence;
  useMarkEvent(s);
  expect(s.subject.zone).toBe("discard"); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(definition.printedCost ?? 0);
  if (definition.id === "owner:133") expect(totalMarks(s)).toBe(before + 1);
  if (definition.id === "owner:465") { expect(s.human.marks.vorlon).toBe(4); expect(s.narn.marks.shadow).toBe(2); expect(s.engine.state.shadowInfluence).toBe(shadow + 1); }
  if (definition.id === "owner:577") { expect(s.target.neutralized).toBe(true); expect(factionOf(s.engine, HUMAN).unrest).toBe(3); if (leader) expect(leader.neutralized).toBe(true); }
  if (definition.id === "owner:806") expect(s.engine.state.shadowWar).toBe(true);
  if (definition.id === "owner:1713") { expect(s.conflict.status).toBe("canceled"); expect(s.conflictCard.zone).toBe("discard"); expect(s.engine.state.vorlonInfluence).toBe(vorlon + 2); expect(s.human.marks.vorlon).toBe(3); }
  return s;
}
