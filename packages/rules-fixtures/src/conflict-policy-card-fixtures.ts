import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {Engine} from "@b5/engine-kernel";
import {getBehavior} from "@b5/card-behaviors";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,injectCard} from "./power-basis-card-fixtures";
import {conflictFor} from "./passive-wave-fixtures";
export const conflictPolicyBehaviors:Record<string,string>={"owner:549":"character.frederick-lantz","owner:835":"character.lou-welch","owner:935":"enhancement.momentum","owner:1076":"enhancement.peaceful-solutions","owner:1694":"enhancement.win-win-schemes"};
export const persistentPolicyCardIds=Object.keys(conflictPolicyBehaviors);
export function policyCardSetup(id:string,hand=false){const s=powerSetup(id,hand?"hand":"support");for(const [key,ref]of Object.entries(conflictPolicyBehaviors))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});s.seat.influenceRating=50;s.other.influenceRating=50;s.engine.state.babylon5Influence=50;s.subject.marks={};s.subject.faceDown=false;if(id==="owner:935"&&!hand)s.subject.enhancedFactionSeat=HUMAN;
 let sponsor=s.host;if(id==="owner:1694"){s.seat.drakh=true;const def={...s.catalog.get("fixture.human.diplomat")!,id:"fixture.policy-drakh",identityKey:"fixture.policy-drakh",printedRace:"Drakh",behaviorRefsByRuleset:{}};s.catalog.set(def.id,def);sponsor=injectCard(s.engine,HUMAN,def,"innerCircle");if(!hand)s.subject.enhancedFactionSeat=HUMAN;}return {...s,sponsor};}
export function sponsorPolicyCard(s:ReturnType<typeof policyCardSetup>){must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));if(s.engine.state.pending?.resume.flow==="enhance-faction")must(play(s.engine,HUMAN,HUMAN));expect(s.subject.zone).toBe("support");}
export function raisingConflict(s:ReturnType<typeof policyCardSetup>){const c=conflictFor(s.engine,s.host.id,"diplomacy");c.commitments=[];c.initiatorSeat=NARN;c.behaviorId="fixture.conflict.raises-tensions";c.war=false;return c;}
export function probeConflictPolicyCard(id:string,peer?:CardDefinition){const s=policyCardSetup(id,true);sponsorPolicyCard(s);expect(s.seat.appliedInfluence).toBe(s.definition.printedCost);
 if(id==="owner:549"){const c=raisingConflict(s);expect(s.engine["hasTensionOppositionDuty"](HUMAN)).toBe(true);must(chooseAction(s.engine,HUMAN,`oppose:${s.subject.id}:${c.id}`));if(s.engine.state.pending?.resume.flow==="participation-ability")must(play(s.engine,HUMAN,s.engine.state.pending.options[0].id));expect(c.commitments.some(x=>x.instanceId===s.subject.id&&x.role==="oppose")).toBe(true);}
 if(id==="owner:835"){const c=raisingConflict(s);c.war=false;c.behaviorId="conflict.affirmation-of-power";must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,c.id));expect(c.status).toBe("canceled");expect(s.subject.zone).toBe("discard");}
 if(id==="owner:935"){expect(s.engine["extraCardConflictAvailable"](HUMAN)).toBe(true);const c=raisingConflict(s);c.initiatorSeat=HUMAN;c.war=false;c.type="intrigue";c.behaviorId="fixture.conflict.intrigue";s.engine["scoreConflict"](c);expect(c.won).toBe(false);expect(s.subject.zone).toBe("discard");}
 if(id==="owner:1076"){expect(s.engine["warInitiationPayment"](HUMAN)).toBe(5);s.seat.influenceRating=51;expect(s.engine["warInitiationPayment"](HUMAN)).toBe(0);}
 if(id==="owner:1694"){const card=injectCard(s.engine,NARN,s.catalog.get("fixture.narn.diplomat")!,"hand");s.engine["enterPlay"](card,"support",NARN,"sponsor");expect(s.subject.chaos).toBe(1);}
 if(peer){
  if(peer.primaryType==="conflict"){const c=raisingConflict(s);c.war=false;c.behaviorId=peer.behaviorRefsByRuleset["published-original-v1"];c.type="military";if(id==="owner:835"){s.subject.zone="support";s.subject.rotated=false;expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,s.engine["behavior"](s.subject)!.character!.activated!,undefined,c.id)).toBe(false);}}
  if((peer.primaryType==="fleet"||peer.primaryType==="character")&&id==="owner:1694"){const card=injectCard(s.engine,NARN,peer,"hand");const before=s.subject.chaos;s.engine["enterPlay"](card,"support",NARN,"sponsor");const loyal=peer.printedRace==="Narn"||(peer.printedRace!=="Drakh"&&getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.character?.onSponsoredLoyaltyToController);expect(s.subject.chaos-before).toBe(loyal?1:0);}
 }
 const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());expect(restored.project(HUMAN)).toEqual(s.engine.project(HUMAN));return s;}
export {HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor};
