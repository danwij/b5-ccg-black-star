import { expect } from "vitest";
import { getBehavior } from "@b5/card-behaviors";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import type { CardDefinition, AbilityName } from "@b5/rules-api";
import { HUMAN, NARN, cards, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";

export const characterCountIds = ["owner:46", "owner:603", "owner:741", "owner:748", "owner:1720"];
export const countCard = (id: string) => OWNER_POOL.find((card) => card.id === id)!;
export function characterCountSetup(definition: CardDefinition) {
  const engine = startAction();
  const seat = factionOf(engine, HUMAN); seat.influenceRating = 50; seat.appliedInfluence = 0;
  if (definition.printedRace && definition.printedRace !== "Neutral") seat.race = definition.printedRace;
  // Mechanism fixtures sponsor Corps cards within a Corps faction; admission boundaries have separate tests.
  if(engine["psiCorpsCard"](definition))seat.psiCorps=true;
  const subject = injectCard(engine, HUMAN, definition, "hand");
  const sponsor = cards(engine.state, HUMAN, "fixture.human.ambassador")[0]; sponsor.rotated = false;
  // Isolate the sponsored mechanism in an already-converted faction; native conversion is covered by drakh-search/completion.
  if(definition.printedRace==="Drakh"){seat.drakh=true;sponsor.loyaltyRace="Drakh";}
  must(chooseAction(engine, HUMAN, `sponsor:${subject.id}`));
  for (let guard = 0; guard < 15 && engine.state.pending; guard++) {
    const pending = engine.state.pending;
    if (pending.resume.flow === "action") break;
    must(play(engine, pending.chooserSeat, pending.resume.flow === "sponsor-pick" ? sponsor.id : "decline"));
  }
  return { engine, subject, sponsor, definition };
}
export function countRating(setup: ReturnType<typeof characterCountSetup>, ability: AbilityName) {
  const subject = setup.engine.state.instances[setup.subject.id];
  return currentAbility(setup.engine.state, subject, setup.definition, ability, catalogMap());
}
export function probeCharacterCountWave(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = characterCountSetup(definition); const { engine, subject } = s;
  expect(subject.zone).toBe("support");
  if (definition.id === "owner:46") {
    const peer = injectCard(engine, NARN, counterpart ?? catalogMap().get("fixture.narn.ambassador")!, "support");
    peer.marks.conspiracy = 3; subject.marks.conspiracy = 1;
    const peerDefinition = catalogMap().get(peer.definitionId)!;
    const printed = getBehavior(peerDefinition.behaviorRefsByRuleset["published-original-v1"])?.enhancement?.hostGrantsPrintedMarks ? 0 : peerDefinition.printedMarks.conspiracy ?? 0;
    const expected = 3 + Math.floor((4 + printed) / 2);
    expect(countRating(s, "intrigue")).toBe(expected);
    subject.normalDamage = 2; expect(countRating(s, "intrigue")).toBe(expected);
    peer.zone = "discard"; expect(countRating(s, "intrigue")).toBe(3);
  } else if (definition.id === "owner:603" || definition.id === "owner:1720") {
    const ability = definition.id === "owner:603" ? "diplomacy" : "intrigue";
    const peerDef = counterpart ?? (definition.id === "owner:603" ? OWNER_POOL.find((card) => card.boldTraits.some((trait) => trait.includes("Grey Council Member")))! : catalogMap().get("fixture.human.diplomat")!);
    const before = countRating(s, ability);
    const peer = injectCard(engine, HUMAN, peerDef, "innerCircle");
    const qualifies = definition.id === "owner:603" ? peerDef.boldTraits.some((trait) => trait.includes("Grey Council Member")) : peerDef.printedRace === "Human";
    expect(countRating(s, ability)).toBe(before + (qualifies ? 1 : 0));
    peer.neutralized = true; expect(countRating(s, ability)).toBe(before + (qualifies ? 1 : 0));
    peer.controllerSeat = NARN; expect(countRating(s, ability)).toBe(before);
  } else if (definition.id === "owner:741") {
    subject.normalDamage = 2; expect(countRating(s, "diplomacy")).toBe(3);
    const attacker = injectCard(engine, NARN, counterpart ?? catalogMap().get("fixture.narn.ambassador")!, "support");
    attacker.printedDelta.diplomacy = 3; attacker.rotated = false;
    const conflict = conflictFor(engine, subject.id);
    const result = chooseAction(engine, NARN, `attack:${attacker.id}:${subject.id}:${conflict.id}`);
    // Some sampled characters explicitly cannot attack; their restriction remains authoritative.
    if (result.ok) expect(engine.state.instances[subject.id].neutralized).toBe(true);
    else {
      const flags = getBehavior((counterpart ?? catalogMap().get("fixture.narn.ambassador")!).behaviorRefsByRuleset["published-original-v1"])?.character;
      expect(Boolean(flags?.cannotAttack || flags?.participationRequiresOwnOrTargetedConflict)).toBe(true);
      expect(engine.state.instances[subject.id].normalDamage).toBe(2);
    }
  } else if (definition.id === "owner:748") {
    const target = injectCard(engine, NARN, counterpart ?? catalogMap().get("fixture.human.ambassador")!, "support");
    const conflict = conflictFor(engine, target.id);
    const mundaneHuman = (counterpart ?? catalogMap().get("fixture.human.ambassador")!).printedRace === "Human" &&
      currentAbility(engine.state, target, catalogMap().get(target.definitionId)!, "psi", catalogMap()) === 0;
    const result = chooseAction(engine, HUMAN, `attack:${subject.id}:${target.id}:${conflict.id}`);
    if (mundaneHuman) expect(result.ok).toBe(false);
    else if (result.ok) expect(engine.state.instances[subject.id].rotated).toBe(true);
    // Enemy immunity (e.g. cannot be attacked) must not be overridden by this subject.
    else {
      expect(getBehavior((counterpart ?? catalogMap().get("fixture.human.ambassador")!).behaviorRefsByRuleset["published-original-v1"])?.character?.cannotBeAttacked).toBe(true);
      expect(engine.state.instances[subject.id].rotated).toBe(false);
    }
  }
}
