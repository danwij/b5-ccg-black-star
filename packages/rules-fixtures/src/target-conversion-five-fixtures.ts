import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition,CardType,AbilityName} from "@b5/rules-api";
import {targetedSetup,beginTargeted,joinTargeted,resolveTargeted,submitTargeted,refreshTargeted,actionTargeted,HUMAN,NARN,must,injectCard} from "./targeted-conflicts-five-fixtures";
import {conflictFor} from "./passive-wave-fixtures";
import {OWNER_POOL} from "@b5/card-catalog";
export {HUMAN,NARN,must,injectCard,OWNER_POOL,actionTargeted,joinTargeted,submitTargeted};
export const targetConversionIds=["owner:645","owner:1079","owner:1155","owner:1466","owner:1523"];
export function targetConversionSetup(id:string,peer?:CardDefinition){
 const s=targetedSetup(id,id!=="owner:1523"?peer:undefined);s.other.influenceRating=80;s.other.appliedInfluence=0;
 if(id==="owner:645")s.victim.continuous.push({sourceId:s.victim.id,ability:"intrigue",amount:10,until:"permanent",createsPsi:false});
 if(id==="owner:1079"&&peer?.primaryType==="character"&&peer.identityClass!=="limited"){const d={...s.create("limited-neighbor"),identityClass:"limited" as const};s.catalog.set(d.id,d);s.add(d,NARN);}
 if(id==="owner:1079"&&(!peer || peer.primaryType!=="character")){const d=s.catalog.get(s.victim.definitionId)!;s.catalog.set(d.id,{...d,identityClass:"limited"});}
 s.fleet.continuous.push({sourceId:s.fleet.id,ability:"military",amount:40,until:"permanent",createsPsi:false});
 return s;
}
export type TargetConversionSetup=ReturnType<typeof targetConversionSetup>;
export function submitConversion(s:TargetConversionSetup,id:string){return submitTargeted(s,id);}
export function restartConversion(s:TargetConversionSetup){s.engine=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},JSON.parse(JSON.stringify(s.engine.snapshot())));refreshTargeted(s);}
export function declareConversion(s:TargetConversionSetup,restart=false){
 must(beginTargeted(s));for(let i=0;i<30&&s.engine.state.phase!=="action";i++){const p=s.engine.state.pending;if(!p)break;if(restart)restartConversion(s);const q=s.engine.state.pending!;
  if(q.resume.flow==="character-conflict-target")must(submitConversion(s,`char-target:${s.victim.id}`));
  else if(q.resume.flow==="target-conversion-ability")must(submitConversion(s,s.definition.id==="owner:645"?"intrigue":q.chooserSeat===HUMAN?(s.peer?.primaryType==="fleet"?"military":"diplomacy"):(s.peer?.primaryType==="fleet"?"intrigue":"psi")));
  else if(q.kind==="declare")must(submitConversion(s,"decline"));else if(q.kind==="conflict")must(submitConversion(s,"pass"));else if(q.kind==="response")must(submitConversion(s,"decline"));else throw new Error(`Unexpected declaration ${q.resume.flow}`);
 }
 s.conflict=s.engine.state.conflicts.find(c=>c.cardInstanceId===s.subject.id)!;expect(s.conflict.status).toBe("initiated");return s;
}
export function winTargetConversion(s:TargetConversionSetup,restart=false){declareConversion(s,restart);joinTargeted(s,s.definition.id==="owner:1523" || s.definition.id==="owner:1079"&&s.peer?.primaryType==="fleet"?s.fleet:s.member);if(s.definition.id==="owner:1079"&&s.peer?.primaryType==="fleet")expect(s.conflict.commitments.some(e=>e.instanceId===s.fleet.id&&e.sourceAbility==="military")).toBe(true);resolveTargeted(s);return s;}
export function ability(s:TargetConversionSetup,target=s.victim,name:AbilityName="intrigue"){return currentAbility(s.engine.state,target,s.catalog.get(target.definitionId)!,name,s.catalog);}
export function laterParticipation(s:TargetConversionSetup){const type=(s.catalog.get(s.victim.definitionId)!.printedAbilities.intrigue??0)===0&&(s.catalog.get(s.victim.definitionId)!.printedAbilities.diplomacy??0)>0?"diplomacy":"intrigue";const c=conflictFor(s.engine,s.victim.id,type);c.commitments=[];s.conflict=c;s.engine.state.phase="action";s.engine.state.substep="action";s.engine.state.pending=null;s.victim.rotated=false;joinTargeted(s,s.victim,NARN,"oppose");return c;}
export function suppressPsi(s:TargetConversionSetup,restart=false){const c=laterParticipation(s);must(actionTargeted(s,`activate:${s.subject.id}`));if(s.engine.snapshot().pending?.resume.flow==="activate-target"){if(restart)restartConversion(s);must(submitConversion(s,c.id));}expect(ability(s,s.victim,"psi")).toBe(1);expect(s.subject.zone).toBe("discard");return c;}
export function temptationUpkeep(s:TargetConversionSetup,pay=true,restart=false){s.engine.state.phase="draw";s.engine.state.pending=null;s.engine.state.cursor=0;expect(s.engine["promptEnhancementUpkeep"]()).toBe(true);expect(s.engine.snapshot().pending?.chooserSeat).toBe(s.victim.ownerSeat);if(restart)restartConversion(s);must(submitConversion(s,pay?"pay":"discard"));}
export function killingCandidate(s:TargetConversionSetup,peer?:CardDefinition){const d=peer??s.catalog.get("owner:1335")!,c=injectCard(s.engine,HUMAN,d,"hand");s.engine.state.shadowWar=false;s.engine.state.shadowWarHasBegun=false;s.engine.state.shadowVorlonInfluenceLocked=false;s.host.marks={shadow:4};s.host.rotated=false;s.engine.state.phase="action";s.engine.state.pending=null;return c;}
export function killingSponsor(s:TargetConversionSetup,peer?:CardDefinition,restart=false,expectedCost?:number){const c=killingCandidate(s,peer),paid=s.seat.appliedInfluence;expect(s.engine["canSponsor"](s.seat,c)).toBe(false);must(actionTargeted(s,`activate:${s.subject.id}`));if(restart)restartConversion(s);if(s.engine.snapshot().pending?.resume.flow==="killing-us-sponsor")must(submitConversion(s,c.id));for(let i=0;i<10;i++){const p=s.engine.state.pending;if(!p || p.kind==="action")break;if(restart)restartConversion(s);const q=s.engine.state.pending!;if(q.resume.flow==="sponsor-pick")must(submitConversion(s,s.host.id));else if(q.kind==="response")must(submitConversion(s,"decline"));else throw new Error(`Unexpected sponsor ${q.resume.flow}`);}
 expect(s.engine.state.instances[c.id].zone).toBe("support");expect(s.subject.zone).toBe("discard");expect(s.seat.appliedInfluence-paid).toBe(expectedCost??dCost(s,c.definitionId));expect(s.engine.state.shadowWar).toBe(false);return s.engine.state.instances[c.id];}
function dCost(s:TargetConversionSetup,id:string){return s.catalog.get(id)!.printedCost;}
export function runTargetEffect(s:TargetConversionSetup){
 if(s.definition.id==="owner:645"){expect(ability(s)).toBe(1);s.victim.continuous.push({sourceId:s.victim.id,ability:"intrigue",amount:3,until:"permanent",createsPsi:false});expect(ability(s)).toBe(4);s.subject.suppressed=true;expect(ability(s)).toBeGreaterThan(4);s.subject.suppressed=false;}
 else if(s.definition.id==="owner:1079"){if(s.peer?.id==="owner:1573"){const c=conflictFor(s.engine,s.victim.id,"intrigue");s.engine.state.phase="action";s.engine.state.pending=null;expect(actionTargeted(s,`oppose:${s.victim.id}:${c.id}`,NARN).ok).toBe(false);expect(s.subject.convertedCardType).toBe("aftermath");const positive=winTargetConversion(targetConversionSetup(s.definition.id));runTargetEffect(positive);return s;}laterParticipation(s);s.member.rotated=false;must(actionTargeted(s,`attack:${s.member.id}:${s.victim.id}:${s.conflict.id}`));for(let i=0;i<8&&s.engine.state.pending?.kind==="response";i++)must(submitConversion(s,"decline"));expect(s.victim.zone).toBe("removed");expect(s.subject.zone).toBe("discard");}
 else if(s.definition.id==="owner:1155")suppressPsi(s);
 else if(s.definition.id==="owner:1466"){const paid=s.other.appliedInfluence,cost=s.catalog.get(s.victim.definitionId)!.printedCost;if(cost===null){temptationUpkeep(s,false);expect(s.other.appliedInfluence).toBe(paid);expect(s.victim.zone).toBe("discard");expect(s.subject.zone).toBe("discard");}else{temptationUpkeep(s);expect(s.other.appliedInfluence-paid).toBe(cost);expect(s.victim.zone).toBe("support");expect(s.subject.convertedCardType).toBe("enhancement");}}
 else killingSponsor(s);
}
export function probeTargetConversion(d:CardDefinition,peer?:CardDefinition,type?:CardType){
 if(d.id==="owner:1523"&&peer){const s=winTargetConversion(targetConversionSetup(d.id)),c=killingCandidate(s,peer),spec=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"]),war=!!(spec?.character?.sponsorDuringShadowWar||spec?.fleet?.sponsorDuringShadowWar||spec?.fleet?.sponsorAfterShadowWarAndNamedEntry);if(!war || !s.engine["killingUsCandidates"](HUMAN).some(t=>t.id===c.id)){expect(s.engine["killingUsCandidates"](HUMAN).some(t=>t.id===c.id)).toBe(false);expect(c.zone).toBe("hand");runTargetEffect(s);return s;}s.engine["removeInstance"](c,"discard");killingSponsor(s,peer);return s;}
 const s=targetConversionSetup(d.id,peer),eligible=!(d.id==="owner:1079"&&peer?.primaryType==="character"&&peer.identityClass!=="limited" || d.id==="owner:1155"&&peer&&(peer.printedAbilities.psi??0)<=0);
 if(!eligible){must(beginTargeted(s));const p=s.engine.state.pending;expect(p?.options.some(o=>o.id===`char-target:${s.victim.id}`)).toBe(false);expect(submitConversion(s,`char-target:${s.victim.id}`).ok).toBe(false);expect(s.victim.zone).toBe("support");const positive=winTargetConversion(targetConversionSetup(d.id));runTargetEffect(positive);return positive;}
 winTargetConversion(s);if(d.id==="owner:1466"&&peer&&getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.character?.cannotBeEnhanced){expect(s.subject.convertedCardType).toBeUndefined();expect(s.subject.zone).toBe("discard");const positive=winTargetConversion(targetConversionSetup(d.id));runTargetEffect(positive);return positive;}
 expect(s.subject.convertedCardType).toBe(d.id==="owner:1466"?"enhancement":"aftermath");runTargetEffect(s);return s;
}
export function propertyTargetConversion(d:CardDefinition){const s=targetConversionSetup(d.id),engine=s.engine,before=engine.snapshot();const run=()=>{winTargetConversion(s);runTargetEffect(s);};run();const after={state:engine.snapshot(),h:engine.project(HUMAN),n:engine.project(NARN)};expect(after.state).not.toEqual(before);engine.restore(before);refreshTargeted(s);run();expect(s.engine).toBe(engine);expect({state:engine.snapshot(),h:engine.project(HUMAN),n:engine.project(NARN)}).toEqual(after);restartConversion(s);expect(s.engine.project(HUMAN)).toEqual(after.h);expect(s.engine.project(NARN)).toEqual(after.n);}
