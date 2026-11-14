import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import {preDamageAbility,hasCharacterTrait} from "../../engine-kernel/src/stats";
import type {CardDefinition,CardType} from "@b5/rules-api";
import {timingSetup,timingChoice,restartTiming,declareTimingPeer} from "./enhancement-timing-five-fixtures";
import {statPeer} from "./faction-stat-fixtures";
import {chooseAction} from "./aftermath-response-five-fixtures";
import {HUMAN,NARN,must} from "./helpers";
import {injectCard} from "./card-matrix/inject";
import {conflictFor} from "./passive-wave-fixtures";
import {OWNER_POOL} from "@b5/card-catalog";
export {HUMAN,NARN,must,chooseAction,timingChoice,restartTiming,injectCard,OWNER_POOL,statPeer,conflictFor,hasCharacterTrait};
export const policyFiveIds=["owner:1201","owner:1717","owner:1186","owner:1584","owner:1200"];
export function policySetup(id:string,peer?:CardDefinition){
 const s=timingSetup(id);s.seat.race="Human";
 const locationDefinition:CardDefinition={...OWNER_POOL.find(c=>c.id==="owner:1546")!,id:"fixture.policy-location",identityKey:"fixture.policy-location",name:"Policy test location",behaviorRefsByRuleset:{},printedText:"",boldTraits:[]};s.catalog.set(locationDefinition.id,locationDefinition);const location=injectCard(s.engine,HUMAN,locationDefinition,"support");
 if(id==="owner:1201" || id==="owner:1584"){s.host=location;s.hostId=location.id;}
 const worker=statPeer(s,"Human","character",12,HUMAN);worker.marks={};
 const fleet=statPeer(s,"Human","fleet",12,HUMAN);
 s.sponsor.marks.destiny=2;worker.marks.conspiracy=1;
 if(id==="owner:1186")s.engine.state.factions.find(f=>f.seatId===NARN)!.race="Human";
 return Object.assign(s,{workerId:worker.id,fleetId:fleet.id,peer});
}
export type PolicySetup=ReturnType<typeof policySetup>;
export function enterPolicy(s:PolicySetup,restart=false){
 must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));
 for(let i=0;i<20;i++){
  const p=s.engine.state.pending;if(!p || p.resume.flow==="action")break;
  if(restart)restartTiming(s);
  const q=s.engine.state.pending!,id=q.resume.flow==="sponsor-pick"?s.sponsor.id:q.kind==="response"?"decline":q.resume.flow==="enhance-faction"?HUMAN:s.host.id;
  must(timingChoice(s,id));
 }
 expect(s.subject.zone).toBe("support");expect(s.seat.appliedInfluence).toBe(s.definition.printedCost!);return s;
}
export function policyActivate(s:PolicySetup,target:string,actor=HUMAN){must(chooseAction(s.engine,actor,`activate:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="activate-target"){expect(s.engine.state.pending.options.map(o=>o.id)).toContain(target);must(timingChoice(s,target));}}
export function policyConflict(s:PolicySetup,peer?:CardDefinition){
 const c=peer?declareTimingPeer(s,peer,NARN):conflictFor(s.engine,s.sponsor.id,"diplomacy");
 c.initiatorSeat=NARN;c.targetFactionSeat=HUMAN;c.commitments=[];
 return c;
}
export function destinySupport(s:PolicySetup,peer?:CardDefinition){
 const target=peer?injectCard(s.engine,NARN,peer,"support"):statPeer(s,"Narn","character",12,NARN);
 const ability=peer?.primaryType==="fleet"?"military":"diplomacy",c=policyConflict(s);c.type=ability;
 // A public fixture grant supplies the sampled printing an ability without replacing its text.
 if(currentAbility(s.engine.state,target,s.catalog.get(target.definitionId)!,ability,s.catalog)<=0)target.continuous.push({sourceId:target.id,ability,amount:20,until:"permanent",createsPsi:false});
 must(chooseAction(s.engine,NARN,`support:${target.id}:${c.id}`));
 while(s.engine.state.pending?.kind==="response")must(timingChoice(s,"decline"));
 expect(c.commitments.some(e=>e.instanceId===target.id&&e.role==="support")).toBe(true);
 return {targetId:target.id,conflictId:c.id,ability};
}
export function finishPolicy(s:PolicySetup,restart=false){
 if(restart)restartTiming(s);
 const p=s.engine.state.pending;expect(p?.resume.flow).toBe("policy-action");must(timingChoice(s,p!.options[0].id));
}
export function runPolicy(s:PolicySetup,peer?:CardDefinition,peerType?:CardType){
 if(s.definition.id==="owner:1201"){
  const target=s.engine.state.instances[s.workerId],before=s.seat.appliedInfluence;
  policyActivate(s,target.id);expect(target.rotated).toBe(true);expect(s.seat.appliedInfluence-before).toBe(10);expect(s.engine["markTotal"](target,"vorlon")).toBe(1);expect(hasCharacterTrait(target,s.catalog.get(target.definitionId)!,"Ranger",s.engine.state,s.catalog)).toBe(true);
  if(peer){const card=injectCard(s.engine,HUMAN,peer,"support");if(peerType==="location"){expect(s.engine["enhancementHostLegal"](s.engine["behavior"](s.subject)?.enhancement,card,HUMAN)).toBe(!s.engine["isHomeworld"](card));}else{
   const wasRanger=hasCharacterTrait(card,peer,"Ranger",s.engine.state,s.catalog),shadow=s.engine["markTotal"](card,"shadow");
   if(wasRanger || shadow || !s.engine["markGainAllowed"](card,"vorlon")){const snap=s.engine.snapshot();expect(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}` ).ok).toBe(true);expect(s.engine.state.pending?.options.some(o=>o.id===card.id)).toBe(false);s.engine.restore(snap);}
   else{const before=s.seat.appliedInfluence;policyActivate(s,card.id);expect(card.rotated).toBe(true);expect(s.seat.appliedInfluence-before).toBe(10);expect(s.engine["markTotal"](card,"vorlon")).toBeGreaterThanOrEqual(1);expect(hasCharacterTrait(card,peer,"Ranger",s.engine.state,s.catalog)).toBe(true);}
  }}
 }else if(s.definition.id==="owner:1717"){
  const {targetId,conflictId}=destinySupport(s,peerType==="character"||peerType==="fleet"?peer:undefined),c=s.engine.state.conflicts.find(c=>c.id===conflictId)!;
  const before=s.engine["contribution"](c.commitments.find(e=>e.instanceId===targetId)!,c);expect(before).toBeGreaterThan(0);
  policyActivate(s,targetId);finishPolicy(s);const target=s.engine.state.instances[targetId],live=s.engine.state.conflicts.find(c=>c.id===conflictId)!;
  expect(s.subject.rotated).toBe(true);expect(s.engine["markTotal"](s.sponsor,"destiny")).toBe(1);s.engine.state.phase="resolution";expect(s.engine["contribution"](live.commitments.find(e=>e.instanceId===targetId)!,live)).toBe(0);expect(target.zone).toBe("support");expect(live.commitments).toHaveLength(1);
 }else if(s.definition.id==="owner:1186"){
  const other=s.engine.state.factions.find(f=>f.seatId===NARN)!,before=s.seat.appliedInfluence,rating=other.influenceRating;policyActivate(s,other.ambassadorInstanceId!);expect(s.engine.state.pending?.resume.flow).toBe("policy-action");must(timingChoice(s,"6"));expect(s.seat.appliedInfluence-before).toBe(6);expect(other.temporaryInfluence).toBe(3);expect(other.influenceRating).toBe(rating);
 }else if(s.definition.id==="owner:1200"){
  const fleet=peer?injectCard(s.engine,HUMAN,peer,"support"):s.engine.state.instances[s.fleetId];
  if(peer)fleet.continuous.push({sourceId:fleet.id,ability:"military",amount:10,until:"permanent",createsPsi:false});
  s.engine.state.babylon5Influence=10;const amount=Math.floor(currentAbility(s.engine.state,fleet,s.catalog.get(fleet.definitionId)!,"military",s.catalog)/5);
  policyActivate(s,fleet.id);expect(fleet.rotated).toBe(true);expect(s.subject.rotated).toBe(false);expect(s.engine.state.babylon5Influence).toBe(10+Math.min(9,amount));s.engine["removeInstance"](s.subject,"discard");expect(s.engine.state.babylon5Influence).toBe(10+Math.min(9,amount));s.engine["expireEndOfTurn"]();expect(s.engine.state.babylon5Influence).toBe(10);
 }else{
  if(peerType==="location" && peer){const host=injectCard(s.engine,HUMAN,peer,"support");const race=s.engine["race"](host);expect(s.engine["enhancementHostLegal"](s.engine["behavior"](s.subject)?.enhancement,host,HUMAN)).toBe(race!==s.seat.race);if(race!==s.seat.race){s.subject.attachedTo=host.id;s.hostId=host.id;s.host=host;}}
  const c=policyConflict(s);c.type="intrigue";c.initiatorSeat=HUMAN;c.targetFactionSeat=NARN;c.commitments=[];s.engine.state.phase="resolution";
  const expected=Math.ceil(currentAbility(s.engine.state,s.host,s.catalog.get(s.host.definitionId)!,"military",s.catalog)/5);expect(expected).toBeGreaterThan(0);const before=s.engine["conflictStrength"](c).opposition;s.subject.suppressed=true;const without=s.engine["conflictStrength"](c).opposition;expect(before-without).toBe(expected);s.subject.suppressed=false;
  if(peerType==="conflict" && peer){const c=declareTimingPeer(s,peer,HUMAN);s.engine.state.phase="resolution";const expected=c.type==="intrigue"&&!c.multiSide?Math.ceil(currentAbility(s.engine.state,s.host,s.catalog.get(s.host.definitionId)!,"military",s.catalog)/5):0;const opposition=s.engine["conflictStrength"](c).opposition;s.subject.suppressed=true;expect(opposition-s.engine["conflictStrength"](c).opposition).toBe(expected);s.subject.suppressed=false;}
 }
}
export function probePolicyFive(d:CardDefinition,peer?:CardDefinition,type?:CardType){const s=enterPolicy(policySetup(d.id),true);runPolicy(s,peer,type);return s;}
export function propertyPolicyFive(d:CardDefinition){const s=enterPolicy(policySetup(d.id)),initial=s.engine.snapshot(),engine=s.engine;const run=()=>{runPolicy(s);};run();const after={state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)};expect(after.state).not.toEqual(initial);expect(s.engine).toBe(engine);s.engine.restore(initial);s.subject=s.engine.state.instances[s.subjectId];s.host=s.engine.state.instances[s.hostId];s.sponsor=s.engine.state.instances[s.sponsorId];s.seat=s.engine.state.factions.find(f=>f.seatId===HUMAN)!;run();expect(s.engine).toBe(engine);expect({state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)}).toEqual(after);restartTiming(s);expect(s.engine.project(HUMAN)).toEqual(after.h);expect(s.engine.project(NARN)).toEqual(after.n);}
