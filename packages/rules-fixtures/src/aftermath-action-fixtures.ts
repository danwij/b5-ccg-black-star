import {finishDiscardChoices} from "./discard-integration-fixtures";
import { expect } from "vitest";
import { OWNER_POOL } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import type { CardDefinition } from "@b5/rules-api";
import { factionStatSetup, statPeer, statRating } from "./faction-stat-fixtures";
import { HUMAN, NARN, must, play, factionOf } from "./helpers";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";
export const aftermathActionIds=["owner:12","owner:18","owner:1097","owner:1219","owner:1499"];
export function aftermathActionSetup(id:string,counterpart?:CardDefinition){
 const s=factionStatSetup(id);
 let host=id==="owner:18"?s.sponsor:statPeer(s,"Human","character",8,HUMAN);
 if(counterpart&&(counterpart.primaryType==="character"||(["owner:1097","owner:1499"].includes(id)&&["fleet","location"].includes(counterpart.primaryType)))) {if(host!==s.sponsor)host.zone="removed";host=injectCard(s.engine,HUMAN,counterpart,id==="owner:18"?"innerCircle":"support");if(id==="owner:18")s.seat.ambassadorInstanceId=host.id;}
 else {const d=s.engine["deps"].catalog.get(host.definitionId)!;s.engine["deps"].catalog.set(d.id,{...d,printedAbilities:{diplomacy:8,intrigue:3,leadership:4,psi:0},boldTraits:["Crusade","Explorer"]});}
 host.marks=id==="owner:1499"?{destiny:3}:{};
 const enemy=statPeer(s),conflict=conflictFor(s.engine,enemy.id,id==="owner:18"?"intrigue":"diplomacy");
 conflict.initiatingCardTraits=["Explorer"];if(id==="owner:1499")conflict.behaviorId="conflict.babylon-4";
 if(counterpart?.primaryType==="conflict"){const c=injectCard(s.engine,HUMAN,counterpart,"discard");conflict.cardInstanceId=c.id;conflict.behaviorId=counterpart.behaviorRefsByRuleset["published-original-v1"];conflict.type=getBehavior(conflict.behaviorId)?.conflict?.conflictType??"diplomacy";conflict.initiatingCardTraits=[...counterpart.boldTraits];}
 conflict.commitments.push({instanceId:host.id,entryGeneration:host.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"});
 if(id==="owner:18")s.engine["markNeutralized"](enemy);
 conflict.status="resolved";conflict.won=true;
 s.engine.state.phase="resolution";s.engine.state.substep="aftermath";s.engine.state.resolutionQueue=[conflict.id];s.engine.state.cursor=0;
 s.engine.state.preferences[HUMAN].autoDeclineOptional=false;s.engine.state.preferences[NARN].autoDeclineOptional=false;
 return {...s,host,enemy,conflict};
}
export type AftermathActionSetup=ReturnType<typeof aftermathActionSetup>;
export function playAftermathAction(s:AftermathActionSetup){
 s.engine.state.pending={decisionId:`aftermath-action-${s.engine.state.nextSerial++}`,chooserSeat:HUMAN,kind:"aftermath",optional:false,visibility:"public",prompt:"Aftermath",publicPrompt:"Aftermath",options:[{id:`aftermath:${s.subject.id}`,label:s.definition.name}],min:1,max:1,resume:{flow:"aftermath"}};
 const result=play(s.engine,HUMAN,`aftermath:${s.subject.id}`);
 return result.ok&&s.engine.state.pending?.resume.flow==="aftermath-target"?play(s.engine,HUMAN,s.host.id):result;
}
export function actionRound(s:AftermathActionSetup){s.engine.state.phase="action";s.engine.state.substep="action";s.engine.state.pending=null;s.engine.state.cursor=0;}
export function activateAftermath(s:AftermathActionSetup){actionRound(s);return chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`);}
export function puzzleCopies(s:AftermathActionSetup,count=3){const copies=[s.subject];for(let i=1;i<count;i++){const host=statPeer(s,"Human","character",3,HUMAN),c=injectCard(s.engine,HUMAN,s.definition,"support");c.attachedTo=host.id;copies.push(c);}return copies;}
let commandSerial=0;
export function chooseMany(s:AftermathActionSetup,ids:string[],fixedId?:string){const p=s.engine.state.pending!;return s.engine.apply(HUMAN,{matchId:s.engine.state.matchId,commandId:fixedId??`aftermath-multi-${++commandSerial}`,expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:p.decisionId,optionIds:ids}});}
export function probeAftermathAction(id:string,counterpart?:CardDefinition){
 const s=aftermathActionSetup(id,counterpart);
 if(!s.engine["aftermathLegal"](HUMAN,s.subject,s.conflict)){expect(playAftermathAction(s).ok).toBe(false);expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");return s;}
 must(playAftermathAction(s));expect(s.subject.zone).toBe("support");
 if(id==="owner:12"){
  const draws=(counterpart&&counterpart.primaryType!=="character"&&counterpart.primaryType!=="conflict"?[counterpart,counterpart]:[s.definition,s.definition]).map(d=>injectCard(s.engine,HUMAN,d,"deck"));
  s.engine.state.deckOrder[HUMAN]=draws.map(c=>c.id);must(activateAftermath(s));if(s.engine.state.pending?.resume.flow==="activate-choice")must(play(s.engine,HUMAN,"main-deck"));expect(draws.map(c=>c.zone)).toEqual(["hand","hand"]);expect(s.subject.zone).toBe("discard");
 } else if(id==="owner:18"){
  actionRound(s);s.host.rotated=false;s.conflict.status="initiated";s.conflict.won=null;s.conflict.commitments=[];
  if(counterpart?.primaryType==="character"){
   const options=s.engine["contextualParticipationOptions"](s.host,s.conflict,"support");expect(options.some(o=>o.source==="diplomacy"&&o.as==="diplomacy")).toBe(statRating(s,s.host,"diplomacy")>0);s.subject.suppressed=true;expect(s.engine["attachedParticipationAbilities"](s.host,s.conflict)).toEqual([]);return s;
  }
  const requiredTrait=getBehavior(s.conflict.behaviorId)?.conflict?.participationRequireBoldTrait;
  if(requiredTrait && !s.engine["effectiveBoldTraits"](s.host).some(trait=>trait.toLowerCase().includes(requiredTrait.toLowerCase()))){
   expect(chooseAction(s.engine,HUMAN,`support:${s.host.id}:${s.conflict.id}`).ok).toBe(false);expect(s.engine.state.instances[s.host.id].rotated).toBe(false);expect(s.engine.state.conflicts.find(c=>c.id===s.conflict.id)!.commitments).toEqual([]);return s;
  }
  must(chooseAction(s.engine,HUMAN,`support:${s.host.id}:${s.conflict.id}`));if(s.engine.state.pending?.resume.flow==="participation-ability")must(play(s.engine,HUMAN,"diplomacy:diplomacy:full"));
  const c=s.conflict.commitments.find(c=>c.instanceId===s.host.id)!;expect([c.sourceAbility,c.asAbility]).toEqual(["diplomacy","diplomacy"]);expect(s.engine["contribution"](c,s.conflict)).toBe(statRating(s,s.host,"diplomacy"));
 } else if(id==="owner:1097"){
  const copies=puzzleCopies(s),before=s.seat.influenceRating;must(activateAftermath(s));must(chooseMany(s,copies.map(c=>c.id)));finishDiscardChoices(s.engine);s.seat=factionOf(s.engine,HUMAN);expect(copies.map(c=>c.zone)).toEqual(["discard","discard","discard"]);expect(s.seat.influenceRating).toBe(before+1);
 } else if(id==="owner:1219"){
  expect(s.subject.attachedTo).toBeNull();expect(s.subject.enhancedFactionSeat).toBe(HUMAN);
  if(counterpart?.primaryType==="character"&&!s.engine["effectiveBoldTraits"](s.host).some(t=>/explorer/i.test(t))){expect(activateAftermath(s).ok).toBe(false);return s;}
  must(activateAftermath(s));if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,s.host.id));expect(s.subject.rotated).toBe(true);expect(s.engine["cannotBeAttacked"](s.host,s.enemy)).toBe(true);
 } else {
  s.engine.state.shadowInfluence=10;s.host.marks.destiny=5;must(activateAftermath(s));must(play(s.engine,HUMAN,"shadow"));expect(s.engine.state.shadowInfluence).toBe(10-5-(s.engine["deps"].catalog.get(s.host.definitionId)!.printedMarks.destiny??0));expect(s.subject.zone).toBe("discard");
 }
 return s;
}
export {HUMAN,NARN,must,play,statPeer,statRating,chooseAction,injectCard,OWNER_POOL};
