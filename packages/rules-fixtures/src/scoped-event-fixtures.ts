import { expect } from "vitest";
import { getBehavior } from "@b5/card-behaviors";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
export const scopedEventIds = ["owner:52", "owner:590", "owner:766", "owner:924", "owner:1389"];
export const scopedCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export function scopedSetup(id: string, counterpart?: CardDefinition) {
  const engine = startAction(); for (const seat of engine.state.factions) { seat.influenceRating = 30; seat.appliedInfluence = 0; }
  const definition = scopedCard(id); const subject = injectCard(engine, HUMAN, definition, "hand");
  const type = id === "owner:590" ? "enhancement" : "character";
  const converts = id === "owner:590" && counterpart?.primaryType === "conflict" && Boolean(getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.enhancement);
  const targetDef = counterpart?.primaryType === type || converts ? counterpart! : id === "owner:590" ? scopedCard("owner:1528") : id === "owner:52" ? scopedCard("owner:965") : catalogMap().get("fixture.narn.diplomat")!;
  // Na'Toth is not an Assistant; use the exact printed Assistant as the default oracle.
  const actualDef = id === "owner:52" && !counterpart ? scopedCard("owner:1437") : targetDef;
  const target = injectCard(engine, NARN, actualDef, "support"); target.marks = {};
  target.printedDelta.leadership = 30;
  if (id === "owner:924") target.marks = { destiny: 2, doom: 1, conspiracy: 3, strife: 2 };
  if (id === "owner:590") { const host = injectCard(engine, NARN, catalogMap().get("fixture.narn.cruiser")!, "support"); target.attachedTo = host.id; }
  factionOf(engine, NARN).unrest = 3;
  if (id === "owner:1389") for (let i = 0; i < 9; i++) injectCard(engine, NARN, catalogMap().get("fixture.event.gain-one")!, "hand");
  return { engine, definition, subject, target, targetDef: actualDef };
}
export function useScoped(s: ReturnType<typeof scopedSetup>, targetId?: string) {
  must(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`));
  if (s.engine.state.pending?.resume.flow === "target") must(play(s.engine, HUMAN, targetId ?? (s.definition.id === "owner:766" || s.definition.id === "owner:1389" ? factionOf(s.engine, NARN).ambassadorInstanceId! : s.target.id)));
}
export function reverseScoped(s: Pick<ReturnType<typeof scopedSetup>, "engine" | "definition">, actor = NARN, eventId = s.definition.id) {
  factionOf(s.engine, actor).influenceRating = 30; s.engine.state.lastChanceSequence[actor] = -1;
  const reversal = injectCard(s.engine, actor, catalogMap().get("published.not-meant-to-be")!, "hand");
  must(chooseAction(s.engine, actor, `play:${reversal.id}`));
  if (s.engine.state.pending?.resume.flow === "target") must(play(s.engine, actor, s.engine.state.eventPlays.find(p => p.definitionId === eventId && !p.reversed)!.id));
}
export function probeScopedEvent(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = scopedSetup(definition.id, counterpart);
  if (definition.id === "owner:590" && counterpart?.primaryType === "conflict" && s.targetDef.id !== counterpart.id) {
    const ordinaryConflict = injectCard(s.engine, NARN, counterpart, "support");
    expect((s.engine as unknown as { targetsFor(actor: string, kind: string): typeof s.target[] }).targetsFor(HUMAN, "enhancement").some(card => card.id === ordinaryConflict.id)).toBe(false);
  }
  if(definition.id==="owner:590" && (s.targetDef.irrevocable||getBehavior(s.targetDef.behaviorRefsByRuleset["published-original-v1"])?.enhancement?.irrevocable)){
    expect(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`).ok).toBe(false);
    expect(s.subject.zone).toBe("hand");expect(s.target.textSuppressions??[]).toEqual([]);return s;
  }
  const before = factionOf(s.engine, NARN).appliedInfluence;
  const hand = Object.values(s.engine.state.instances).filter(card => card.ownerSeat === NARN && card.zone === "hand").length;
  const marks = Object.fromEntries((["destiny","doom","conspiracy","strife","shadow","vorlon"] as const).map(mark=>[mark,s.engine["markTotal"](s.target,mark)]));
  useScoped(s); expect(s.subject.zone).toBe("discard");
  if (definition.id === "owner:52") expect(s.target.normalDamage).toBe(s.targetDef.boldTraits.some(trait => trait.includes("Ambassador's Assistant")) ? 2 : 0);
  if (definition.id === "owner:590") expect(s.target.textSuppressions).toHaveLength(1);
  if (definition.id === "owner:766") expect(factionOf(s.engine, NARN).appliedInfluence - before).toBe(6);
  if (definition.id === "owner:1389") expect(factionOf(s.engine, NARN).appliedInfluence - before).toBe(Math.floor(hand / 3));
  if (definition.id === "owner:924") {
    // R1 cannot precedence; R2:p128:e3/e7: Ulkesh prevents Vorlon purges, including compulsory effects.
    const blocked=getBehavior(s.targetDef.behaviorRefsByRuleset["published-original-v1"])?.character?.blockPurgeMarksWhileInPlay??[];
    for (const mark of ["destiny","doom","conspiracy","strife","shadow","vorlon"] as const) expect(s.engine["markTotal"](s.target,mark)).toBe(marks[mark]-(marks[mark]>=2&&!blocked.includes(mark)?1:0));
  }
  return s;
}
