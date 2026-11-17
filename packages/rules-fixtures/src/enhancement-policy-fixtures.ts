import { expect } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
export const enhancementPolicyIds = ["owner:629", "owner:461", "owner:713", "owner:1237", "owner:1327"];
export const policyCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export function policySetup(id: string, counterpart?: CardDefinition) {
  const engine = startAction(), definition = policyCard(id), seat = factionOf(engine, HUMAN); seat.influenceRating = 50; seat.appliedInfluence = 0;
  const mageDef = { ...catalogMap().get("fixture.human.diplomat")!, id: "fixture.policy-mage", identityKey: "fixture.policy-mage", boldTraits: ["Techno-mage."], printedAbilities: { diplomacy: 6, intrigue: 6, psi: 6, leadership: 6 } }; engine["deps"].catalog.set(mageDef.id, mageDef);
  const sponsor = injectCard(engine, HUMAN, mageDef, "innerCircle"); sponsor.marks.shadow = 3;
  const location = id === "owner:1237" || id === "owner:1327";
  const hostDef: CardDefinition = counterpart?.primaryType === (location ? "location" : "character") && (id !== "owner:713" || counterpart.boldTraits.some(trait => /Techno-mage/i.test(trait))) ? counterpart : location ? catalogMap().get("fixture.human.outpost")! : mageDef;
  const host = injectCard(engine, HUMAN, hostDef, "support"); host.marks = {};
  const sampled = counterpart && counterpart.id !== hostDef.id ? injectCard(engine, id === "owner:1327" ? NARN : HUMAN, counterpart, definition.id === "owner:1237" && counterpart.primaryType === "enhancement" ? "hand" : counterpart.primaryType === "agenda" ? "agenda" : "support") : host;
  const subject = injectCard(engine, HUMAN, definition, "hand"); subject.marks = {};
  return { engine, definition, subject, sponsor, host, hostDef, sampled };
}
export function enterPolicy(s: ReturnType<typeof policySetup>, faction = HUMAN) {
  must(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id));
  for (let n = 0; n < 5; n++) {
    const pending = s.engine.state.pending;
    if (pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
    else if ((pending?.resume.flow === "attach-enhancement" || pending?.resume.flow === "sponsor-enhancement-host")) must(play(s.engine, HUMAN, s.host.id));
    else if (pending?.resume.flow === "enhance-faction") must(play(s.engine, HUMAN, faction));
    else break;
  }
  expect(s.subject.zone).toBe("support");
  if (s.definition.id !== "owner:629") expect(s.subject.attachedTo).toBe(s.host.id);
}
export function policyMilitary(s: ReturnType<typeof policySetup>) { return currentAbility(s.engine.state, s.engine.state.instances[s.host.id], s.hostDef, "military", s.engine["deps"].catalog); }
export function policyOpponent(s: ReturnType<typeof policySetup>, race = "Human") {
  const def = { ...catalogMap().get("fixture.narn.ambassador")!, id: "fixture.policy-opponent", identityKey: "fixture.policy-opponent", printedRace: race, printedAbilities: { diplomacy: 8, intrigue: 8, psi: 8, leadership: 8 } }; s.engine["deps"].catalog.set(def.id, def); return injectCard(s.engine, NARN, def, "support");
}
export function probeEnhancementPolicy(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = policySetup(definition.id, counterpart), military = policyMilitary(s); enterPolicy(s);
  if (definition.id === "owner:629") {
    factionOf(s.engine,HUMAN).unrest=5;expect(s.engine["standardVictoryBlocked"](factionOf(s.engine,HUMAN))).toBe(true);
    factionOf(s.engine,HUMAN).unrest=4;
    const major=counterpart?.primaryType==="agenda" && Boolean(s.engine["behavior"](s.sampled)?.agenda?.major);
    expect(s.engine["standardVictoryBlocked"](factionOf(s.engine,HUMAN))).toBe(Boolean(major));
    if(major) {s.sampled.faceDown=true;expect(s.engine["standardVictoryBlocked"](factionOf(s.engine,HUMAN))).toBe(false);s.sampled.faceDown=false;}
  }
  else if (definition.id === "owner:461") {
    const peer = policyOpponent(s, s.hostDef.printedRace ?? "Human"), conflict = conflictFor(s.engine, peer.id); s.subject.suppressed = true; const otherwiseLegal = s.engine["attackTargets"](s.host, conflict).some(card => card.id === peer.id); s.subject.suppressed = false; expect(s.engine["attackTargets"](s.host, conflict).some(card => card.id === peer.id)).toBe((!s.hostDef.printedRace || s.hostDef.printedRace === "Neutral") && otherwiseLegal);
  } else if (definition.id === "owner:713") {
    expect(s.engine["cannotBeAttacked"](s.host)).toBe(true); conflictFor(s.engine, s.host.id, "psi"); expect(s.engine["cannotBeAttacked"](s.host)).toBe(false);
    if (counterpart?.primaryType === "character" && s.sampled.id !== s.host.id) expect(s.engine["enhancementAttachmentLegal"](s.subject, s.sampled)).toBe(false);
  } else if (definition.id === "owner:1237") {
    const def = counterpart?.primaryType === "enhancement" ? counterpart : policyCard("owner:461"); const cost = s.engine["sponsorCost"](factionOf(s.engine, HUMAN), def); if(def.id==="owner:1536"){expect(cost).toBe("illegal");const host=injectCard(s.engine,HUMAN,Array.from(catalogMap().values()).find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="character.ngrath")!,"support"),printed=1;expect(s.engine["sponsorCost"](factionOf(s.engine,HUMAN),def,host.id)).toBe(printed-1);s.subject.suppressed=true;expect(s.engine["sponsorCost"](factionOf(s.engine,HUMAN),def,host.id)).toBe(printed);s.subject.suppressed=false;s.sponsor.rotated=false;const before=factionOf(s.engine,HUMAN).appliedInfluence;must(chooseAction(s.engine,HUMAN,`sponsor:${s.sampled.id}`));for(let n=0;n<12;n++){const p=s.engine.state.pending;if(!p||p.kind==="action")break;must(play(s.engine,p.chooserSeat,p.options.find(o=>o.id===host.id||o.id===s.sponsor.id)?.id??p.options.find(o=>o.id==="decline")?.id??p.options[0].id));}expect(s.sampled.attachedTo).toBe(host.id);expect(factionOf(s.engine,HUMAN).appliedInfluence-before).toBe(printed-1);return s;}if(def.undefinedInfluenceCost){expect(cost).toBe("illegal");s.subject.suppressed=true;expect(s.engine["sponsorCost"](factionOf(s.engine,HUMAN),def)).toBe("illegal");s.subject.suppressed=false;const fleet=injectCard(s.engine,HUMAN,policyCard("owner:330"),"support");expect(s.engine["sponsorBaseCost"](factionOf(s.engine,HUMAN),def,fleet.id)).toBe(6);expect(s.engine["sponsorCost"](factionOf(s.engine,HUMAN),def,fleet.id)).toBe(6);s.sponsor.rotated=false;const paid=factionOf(s.engine,HUMAN).appliedInfluence;must(chooseAction(s.engine,HUMAN,`sponsor:${s.sampled.id}`));for(let n=0;n<10;n++){const p=s.engine.state.pending;if(!p||p.kind==="action")break;const id=p.options.find(o=>o.id===fleet.id||o.id===s.sponsor.id)?.id??p.options.find(o=>o.id==="decline")?.id??p.options[0].id;must(play(s.engine,p.chooserSeat,id));}expect(s.engine.state.instances[fleet.id].zone).toBe("outside");expect(factionOf(s.engine,HUMAN).appliedInfluence-paid).toBe(6);return s;}expect(cost).not.toBe("illegal"); s.subject.suppressed = true; const baseline = s.engine["sponsorCost"](factionOf(s.engine, HUMAN), def); s.subject.suppressed = false; expect(baseline).not.toBe("illegal"); expect(cost).toBe(Math.max(0, (baseline as number) - 1));
  } else { if (s.sampled.id !== s.subject.id && s.sampled.definitionId === s.definition.id && !s.sampled.attachedTo) s.sampled.marks = {}; expect(policyMilitary(s)).toBe(military + 10); expect(s.engine["markTotal"](s.host, "shadow")).toBe(1); expect(s.engine["factionMarkTotal"](factionOf(s.engine, HUMAN), "shadow")).toBe(counterpart?.id === "owner:642" ? 7 : 4); /* Higher Calling doubles the three character marks; the location mark stays one. */ }
  return s;
}
