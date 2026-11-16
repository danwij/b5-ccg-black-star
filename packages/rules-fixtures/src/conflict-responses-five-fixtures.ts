import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,conflictFor,injectCard} from "./power-basis-card-fixtures";
export const responseRefs:Record<string,string>={"owner:9":"event.a-dying-people","owner:21":"event.a-warning","owner:915":"event.minds-that-matter","owner:1509":"event.the-spiders-web","owner:1714":"event.you-didnt-mean-that"};
export const responseIds=Object.keys(responseRefs);
export function responseSetup(id="owner:9"){
 const s=powerSetup(id,"hand");for(const [key,ref]of Object.entries(responseRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.seat.influenceRating=15;s.other.influenceRating=14;s.host.marks.conspiracy=1;
 const enemy=s.engine.state.instances[s.other.ambassadorInstanceId!];enemy.rotated=false;
 const conflict=conflictFor(s.engine,s.host.id,id==="owner:9"?"military":id==="owner:915"?"psi":"diplomacy");conflict.commitments=[];conflict.initiatorSeat=NARN;conflict.targetFactionSeat=HUMAN;
 if(id==="owner:1509"){conflict.initiatorSeat=HUMAN;conflict.targetFactionSeat=NARN;must(chooseAction(s.engine,NARN,`oppose:${enemy.id}:${conflict.id}`));}
 if(id==="owner:21")injectCard(s.engine,HUMAN,s.catalog.get("owner:585")!,"support");
 if(id==="owner:915")s.host.printedDelta.diplomacy=100;
 s.engine.state.tensions["Human->Narn"]=1;s.engine.state.tensions["Narn->Human"]=1;
 return {...s,enemy,conflict};
}
export type ResponseSetup=ReturnType<typeof responseSetup>;
export function playResponse(s:ResponseSetup){
 must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));
 for(let n=0;n<10 && s.subject.zone==="hand";n++){
  const p=s.engine.state.pending!;if(!p)throw new Error("Missing event continuation");
  const option=p.resume.flow==="event-mark-cost"?s.host.id:p.resume.flow==="target"?s.definition.id==="owner:1509"?s.enemy.id:s.conflict.id:p.options.some(o=>o.id===s.host.id)?s.host.id:p.options[0].id;
  must(play(s.engine,p.chooserSeat,option));
 }
 expect(s.engine.state.instances[s.subject.id].zone).toBe("discard");
}
export function snapshotResponse(s:ResponseSetup){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of [HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export function reverseResponse(s:ResponseSetup){const def=[...s.catalog.values()].find(c=>c.behaviorRefsByRuleset["published-original-v1"]==="event.not-meant-to-be")!,card=injectCard(s.engine,NARN,def,"hand");must(chooseAction(s.engine,NARN,`play:${card.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,NARN,s.engine.state.eventPlays.find(p=>p.sourceInstanceId===s.subject.id)!.id));}
export function probeResponse(definition:CardDefinition,peer?:CardDefinition){
 let s=responseSetup(definition.id);
 if(peer?.primaryType==="conflict"){
  const physical=injectCard(s.engine,NARN,peer,"support"),b=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.conflict;
  Object.assign(s.conflict,{cardInstanceId:physical.id,behaviorId:peer.behaviorRefsByRuleset["published-original-v1"],type:b?.conflictType??"diplomacy",automaticOpposition:b?.automaticOpposition??0,multiSide:b?.multiSide??false,initiatingCardTraits:peer.boldTraits});
  // A multisided conflict has no opposition side for this foreign-initiated A Warning scenario.
  const expected=definition.id==="owner:9"?s.conflict.type==="military" && !peer.printedText.includes("Irrevocable"):definition.id==="owner:21"?!s.conflict.multiSide:definition.id==="owner:915"?s.conflict.type==="psi" && !s.conflict.multiSide:definition.id==="owner:1714"?!peer.printedText.includes("Irrevocable") && (peer.id==="owner:317"?s.engine.state.vorlonInfluence:s.conflict.automaticOpposition)===0:true;
  if(!expected){expect(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`).ok).toBe(false);s=responseSetup(definition.id);}
 }
 if(peer && ["character","fleet"].includes(peer.primaryType)){
  const extra=injectCard(s.engine,definition.id==="owner:1509"?NARN:HUMAN,peer,"support");
  if(definition.id==="owner:1509")expect(s.engine["eventAdditionalTargetLegal"](HUMAN,s.engine["behavior"](s.subject)!.event!,extra)).toBe(false);
 }
 const expectedMages=Object.values(s.engine.state.instances).filter(c=>c.controllerSeat===HUMAN && ["support","innerCircle"].includes(c.zone) && ["character","fleet"].includes(s.catalog.get(c.definitionId)!.primaryType) && s.catalog.get(c.definitionId)!.boldTraits.some(t=>/\bTechno-mage\b/i.test(t))).length;
 playResponse(s);
 if(["owner:9","owner:1714"].includes(definition.id))expect(s.conflict.status).toBe("canceled");
 if(definition.id==="owner:21")expect(s.conflict.strengthAdjustments?.reduce((n,a)=>n+a.amount,0)??0).toBe(3*expectedMages);
 if(definition.id==="owner:915")expect(s.conflict.strengthAdjustments?.at(-1)).toMatchObject({amount:20,role:"oppose"});
 if(definition.id==="owner:1509"){
  expect(s.engine["markTotal"](s.host,"conspiracy")).toBe(0);const entry=s.conflict.commitments.find(c=>c.instanceId===s.enemy.id)!;expect(s.engine["contribution"](entry,s.conflict)).toBe(currentAbility(s.engine.state,s.enemy,s.catalog.get(s.enemy.definitionId)!,"diplomacy",s.catalog));s.engine.state.phase="resolution";expect(s.engine["contribution"](entry,s.conflict)).toBe(0);expect(s.conflict.commitments).toContain(entry);expect(s.enemy.rotated).toBe(true);
 }
 snapshotResponse(s);return s;
}
export {HUMAN,NARN,must,play,chooseAction,conflictFor,injectCard,currentAbility};
