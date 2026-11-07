import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {HeuristicAgent} from "@b5/engine-kernel";
import {startAction,HUMAN,NARN,factionOf,must,play,command} from "./helpers";
import {injectCard,restart} from "./peace-and-order-five-fixtures";
import {conflictFor} from "./passive-wave-fixtures";
export const resolutionAftermathRefs:Record<string,string>={"owner:2":"aftermath.a-better-place","owner:58":"aftermath.all-alone-in-the-night","owner:1169":"aftermath.pundits"};
export function setupResolution(id:string,won=true){
 const e=startAction(),catalog=e["deps"].catalog,source=injectCard(e,HUMAN,catalog.get(id)!,"hand");
 factionOf(e,HUMAN).influenceRating=40;factionOf(e,HUMAN).appliedInfluence=0;factionOf(e,NARN).influenceRating=40;
 injectCard(e,NARN,{...catalog.get("owner:58")!,id:"fixture.resolution-hold",identityKey:"fixture.resolution-hold",name:"Fixture resolution hold"},"hand");
 const ambassador=e.state.instances[factionOf(e,HUMAN).ambassadorInstanceId!],c=conflictFor(e,ambassador.id,id==="owner:2"?"psi":"diplomacy");
 c.commitments=[];c.status="resolved";c.won=won;c.rewardThresholdMet=won;c.support=won?12:2;c.opposition=won?1:7;
 e.state.phase="resolution";e.state.substep="aftermath";e.state.resolvingConflictId=c.id;e.state.resolutionQueue=[c.id];e.state.cursor=0;e.state.aftermathMarks=[];e.state.pending=null;
 return {e,c,catalog,source,ambassador};
}
export type ResolutionSetup=ReturnType<typeof setupResolution>;
export function participant(s:ResolutionSetup,seat=HUMAN,role:"support"|"oppose"|"attack"|"leader"="support",definition?:CardDefinition){
 const id=`fixture.resolution-peer-${s.e.state.nextSerial++}`,base=definition??s.catalog.get("fixture.human.diplomat")!;
 const card=injectCard(s.e,seat,{...base,id,identityKey:id,personalityKey:id,primaryType:"character",printedAbilities:{diplomacy:8,intrigue:8,psi:6},behaviorRefsByRuleset:{},identityClass:"limited"},"innerCircle");
 s.c.commitments.push({instanceId:card.id,entryGeneration:card.entryGeneration,seatId:seat,sideSeat:role==="oppose"?NARN:HUMAN,role,sourceAbility:"psi",asAbility:"psi"});return card;
}
export function media(s:ResolutionSetup,n=1,definition?:CardDefinition){return Array.from({length:n},()=>{const base=definition??s.catalog.get("fixture.human.diplomat")!,id=`fixture.media-${s.e.state.nextSerial++}`;return injectCard(s.e,HUMAN,{...base,id,identityKey:id,personalityKey:id,boldTraits:[...base.boldTraits,"Media"],behaviorRefsByRuleset:{}},"support");});}
export function prompt(s:ResolutionSetup){s.e.state.pending=null;s.e.state.cursor=s.e["turnOrder"]().indexOf(HUMAN);s.e["promptAftermath"]();}
export function start(s:ResolutionSetup){prompt(s);must(play(s.e,HUMAN,`aftermath:${s.source.id}`));}
export function pay(s:ResolutionSetup,ids:string[]){if(s.e.state.instances[s.source.id].zone==="discard")return;const p=s.e.state.pending!;must(command(s.e,HUMAN,"submitChoice",{decisionId:p.decisionId,optionIds:ids}));}
export async function botInput(s:ResolutionSetup){const observation=s.e.project(HUMAN),input={observation,decision:observation.pending!.decision!,rememberedEvents:[],budget:{maxSteps:1,deadlineMs:1000}};return new HeuristicAgent(s.catalog.values()).decide(input);}
export function printedGain(s:ResolutionSetup,seat=HUMAN,amount=3){s.e["withConflictBenefit"](s.c,()=>s.e["applyOps"](seat,s.source,[{op:"gainInfluence",amount}],[]));}
export function probeResolutionAftermath(d:CardDefinition,other?:CardDefinition){
 const s=setupResolution(d.id,d.id!=="owner:1169");
 if(d.id==="owner:2"){
  const payer=participant(s),before=factionOf(s.e,HUMAN).influenceRating;printedGain(s);start(s);pay(s,[payer.id]);expect(payer.zone).toBe("removed");expect(factionOf(s.e,HUMAN).influenceRating).toBe(before);expect(s.c.won).toBe(true);
  if(other){const t=setupResolution(d.id),sample=injectCard(t.e,HUMAN,other,"innerCircle");t.c.commitments.push({instanceId:sample.id,entryGeneration:sample.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"psi",asAbility:"psi"});const eligible=other.primaryType==="character"&&["limited","unique"].includes(other.identityClass)&&t.e["isTeep"](sample);expect(t.e["resolutionAftermathPayers"](HUMAN,t.c,"better-place").includes(sample)).toBe(eligible);if(eligible){start(t);pay(t,[sample.id]);expect(sample.zone).toBe("removed");}else expect(t.e["aftermathLegal"](HUMAN,t.source,t.c)).toBe(false);}
 }else if(d.id==="owner:58"){
  const victim=participant(s,NARN,"oppose"),safe=participant(s,HUMAN,"support");factionOf(s.e,NARN).unrest=3;start(s);expect(victim.normalDamage).toBe(3);expect(safe.normalDamage).toBe(0);
  if(other){const t=setupResolution(d.id),sample=injectCard(t.e,NARN,other,"support"),opposer=participant(t,NARN,"oppose");t.c.commitments.push({instanceId:sample.id,entryGeneration:sample.entryGeneration,seatId:NARN,sideSeat:HUMAN,role:"support",sourceAbility:"military",asAbility:"military"});factionOf(t.e,NARN).unrest=2;start(t);expect(sample.normalDamage).toBe(0);expect(sample.severeDamage).toBe(0);expect(opposer.normalDamage).toBe(2);expect(t.e.state.operations.some(o=>o.kind==="damage"&&o.targetInstanceId===sample.id)).toBe(false);}
 }else{const cards=media(s,4);if(other){const sample=injectCard(s.e,HUMAN,other,other.primaryType==="aftermath"?"hand":"support");if(other.primaryType!=="aftermath"){const eligible=s.e["effectiveBoldTraits"](sample).some(t=>/(?:^|\.)\s*Media(?:\.|\s|$)/i.test(t))&&!sample.neutralized&&s.e["canRotateCard"](sample,HUMAN);expect(s.e["resolutionAftermathPayers"](HUMAN,s.c,"pundits").includes(sample)).toBe(eligible);if(eligible)cards[3]=sample;}}start(s);const copy=restart(s.e);pay(s,cards.map(c=>c.id));pay({...s,e:copy},cards.map(c=>c.id));expect(s.c.aftermathOutcome?.margin).toBe(10);expect(s.c.won).toBe(false);expect(cards.every(c=>c.rotated)).toBe(true);expect(copy.project(NARN)).toEqual(s.e.project(NARN));}
 expect(s.source.zone).toBe("discard");const copy=restart(s.e);expect(copy.project(HUMAN)).toEqual(s.e.project(HUMAN));return s;
}
export {HUMAN,NARN,factionOf,must,play,restart,injectCard};
