import { expect } from "vitest";
import { OWNER_POOL } from "@b5/card-catalog";
import type { CardDefinition, AbilityName } from "@b5/rules-api";
import { getBehavior } from "@b5/card-behaviors";
import { currentAbility } from "../../engine-kernel/src/stats";
import { HUMAN, NARN, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { factionStatSetup, enterFactionStat, statPeer } from "./faction-stat-fixtures";
export const characterPolicyIds = ["owner:344", "owner:769", "owner:818", "owner:820", "owner:1098"];
export const characterPolicyCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export function characterPolicySetup(id: string) {
 const s = factionStatSetup(id);
 if (s.definition.startingAmbassador) { s.subject.zone="innerCircle"; s.seat.ambassadorInstanceId=s.subject.id; }
 else enterFactionStat(s);
 return s;
}
export type CharacterPolicySetup = ReturnType<typeof characterPolicySetup>;
export function characterRating(s: CharacterPolicySetup, ability: AbilityName="diplomacy") {
 return currentAbility(s.engine.state, s.engine.state.instances[s.subject.id], s.definition, ability, s.engine["deps"].catalog);
}
export function lennierInHand(s: CharacterPolicySetup) { return injectCard(s.engine,HUMAN,characterPolicyCard("owner:792"),"hand"); }
export function sponsorLennier(s: CharacterPolicySetup) {
 const lennier=lennierInHand(s); must(chooseAction(s.engine,HUMAN,"sponsor:"+lennier.id));
 if(s.engine.state.pending?.resume.flow==="sponsor-pick") must(play(s.engine,HUMAN,s.subject.id));
 expect(s.engine.state.instances[lennier.id].zone).toBe("support"); return lennier;
}
export function weaponFor(s: CharacterPolicySetup, def=characterPolicyCard("owner:258")) {
 const weapon=injectCard(s.engine,HUMAN,def,"hand"); weapon.marks={}; return weapon;
}
export function equipWeapon(s: CharacterPolicySetup) {
 const weapon=weaponFor(s); must(chooseAction(s.engine,HUMAN,"sponsor:"+weapon.id));
 if(s.engine.state.pending?.resume.flow==="sponsor-pick") must(play(s.engine,HUMAN,s.sponsor.id));
 if(s.engine.state.pending?.resume.flow==="attach-enhancement-character") must(play(s.engine,HUMAN,s.subject.id));
 // The same semantic target choice uses the shared attachment continuation.
 if(s.engine.state.pending?.options.some(option=>option.id===s.subject.id)) must(play(s.engine,HUMAN,s.subject.id));
 expect(s.engine.state.instances[weapon.id].attachedTo).toBe(s.subject.id); return weapon;
}
export function pierceContribution(s: CharacterPolicySetup, conflict=s.engine.state.conflicts[0]) {
 return s.engine["contribution"](conflict.commitments.find(entry=>entry.instanceId===s.subject.id)!,conflict);
}
export function nightwatchConflict(s: CharacterPolicySetup, traits=["Nightwatch."]) {
 const peer=statPeer(s,"Narn"), c=conflictFor(s.engine,peer.id);
 c.initiatingCardTraits=traits;
 must(chooseAction(s.engine,HUMAN,`support:${s.subject.id}:${c.id}`));
 s.engine.state.phase="resolution"; return c;
}
export function probeCharacterPolicy(definition: CardDefinition, counterpart?: CardDefinition) {
 const s=characterPolicySetup(definition.id);
 if(definition.id==="owner:344") { sponsorLennier(s); expect(s.subject.rotated).toBe(false); expect(s.seat.appliedInfluence).toBe(0); }
 else if(definition.id==="owner:769") { expect(characterRating(s)).toBe(3); expect(characterRating(s,"intrigue")).toBe(4); }
 else if(definition.id==="owner:818") { s.engine.state.babylon5Influence=7; must(chooseAction(s.engine,NARN,"pass")); expect(characterRating(s)).toBe(7); }
 else if(definition.id==="owner:820") { equipWeapon(s); expect(s.subject.marks.strife).toBe(1); }
 else { nightwatchConflict(s); expect(pierceContribution(s)).toBe(8); }
 if(counterpart) {
  if(definition.id==="owner:769" && counterpart.primaryType==="character") {
   const before=characterRating(s), peer=injectCard(s.engine,NARN,counterpart,"support"); peer.marks={};
   const wife=counterpart.boldTraits.some(trait=>trait.toLowerCase().includes("wife of londo"));
   expect(characterRating(s)).toBe(Math.max(0,before-(wife?1:0))); peer.controllerSeat=HUMAN;
   expect(characterRating(s)).toBe(before+(wife?1:0));
  }
  if(definition.id==="owner:344" && counterpart.primaryType==="character") {
   const def={...counterpart,id:"fixture.named-sponsor-sample",identityKey:"fixture.named-sponsor-sample",personalityKey:null,printedCost:8};
   s.engine["deps"].catalog.set(def.id,def); const base=s.engine["sponsorCost"](s.seat,def,undefined,s.sponsor.id), discounted=s.engine["sponsorCost"](s.seat,def,undefined,s.subject.id);
   expect(discounted).toBe(typeof base==="number"?Math.max(0,base-(def.name==="Lennier"?4:0)):base);
  }
  if(definition.id==="owner:820" && counterpart.primaryType==="enhancement") {
   for(const old of Object.values(s.engine.state.instances)) if(old.attachedTo===s.subject.id) s.engine["removeInstance"](old,"discard");
   const incoming=injectCard(s.engine,HUMAN,counterpart,"support"); incoming.marks={}; const before=s.subject.marks.strife??0;
   if(s.engine["enhancementAttachmentLegal"](incoming,s.subject)) {
    s.engine["applyAttachEnhancement"](HUMAN,incoming.id,s.subject.id,false);
    expect(s.subject.marks.strife??0).toBe(before+(counterpart.boldTraits.some(trait=>/weapon/i.test(trait))?1:0));
   } else expect(s.subject.marks.strife??0).toBe(before);
  }
  if(definition.id==="owner:818" && counterpart.primaryType==="enhancement") {
   const incoming=injectCard(s.engine,HUMAN,counterpart,"hand");
   if(getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.enhancement && counterpart.printedMarks.shadow) expect(s.engine["enhancementAttachmentLegal"](incoming,s.subject)).toBe(false);
  }
  if(definition.id==="owner:818" && counterpart.primaryType==="event") {
   const source=injectCard(s.engine,HUMAN,counterpart,"discard"), ops=getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.event?.ops.filter(op=>op.op==="addMark")??[];
   for(const op of ops) { const before=s.subject.marks[op.mark]??0; s.engine["applyOps"](HUMAN,source,[op],[s.subject.id]); expect(s.subject.marks[op.mark]??0).toBe(before+(op.mark==="shadow"?0:op.amount)); }
  }
  if(definition.id==="owner:818" && counterpart.primaryType==="enhancement") {
   const source=injectCard(s.engine,HUMAN,counterpart,"support");source.marks={}; const before=characterRating(s);
   const bonus=getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.enhancement?.babylonInfluenceWhileInPlay??0;
   if(bonus) {source.zone="discard";expect(characterRating(s)).toBe(before-Math.floor((7+bonus)/2)+Math.floor(7/2));}
  }
  if(definition.id==="owner:1098" && ["conflict","agenda","character"].includes(counterpart.primaryType)) {
   const c=s.engine.state.conflicts[0]; c.initiatingCardTraits=[...counterpart.boldTraits];
   expect(pierceContribution(s,c)).toBe(counterpart.boldTraits.some(trait=>trait.toLowerCase().includes("nightwatch"))?8:4);
  }
 }
 return s;
}
