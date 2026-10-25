import {expect} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import {Engine} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,injectCard} from "./power-basis-card-fixtures";
export const additionalRefs:Record<string,string>={"owner:754":"character.king-arthur","owner:890":"group.media-circus","owner:1042":"event.opportunity-for-chaos","owner:1285":"character.sebastian","owner:1295":"event.secret-strike"};
export const additionalIds=Object.keys(additionalRefs);
export function additionalSetup(id="owner:754",peer?:CardDefinition){
 const s=powerSetup(id,"hand");for(const [key,ref]of Object.entries(additionalRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.seat.influenceRating=50;s.other.influenceRating=30;s.subject.marks={};s.host.printedDelta.intrigue=3;if(id==="owner:1285")s.host.marks.vorlon=3;if(id==="owner:1042")s.host.marks.shadow=5;
 // Keep a genuine optional action available so forced passes cannot resolve the test conflict before its interaction assertions.
 const base=s.catalog.get("fixture.human.diplomat")!,holder={...base,id:"fixture.additional.action-holder",identityKey:"fixture.additional.action-holder",personalityKey:"fixture.additional.action-holder",name:"Action window holder",printedCost:0,printedRace:"Human",printedMarks:{},boldTraits:[],behaviorRefsByRuleset:{}};s.catalog.set(holder.id,holder);injectCard(s.engine,HUMAN,holder,"hand");
 const targetDefinition=peer?.primaryType==="character"?peer:s.catalog.get("owner:672")!,target=injectCard(s.engine,NARN,targetDefinition,"support");target.marks={};
 return {...s,get subject(){return s.engine.state.instances[s.subject.id];},get host(){return s.engine.state.instances[s.host.id];},get target(){return s.engine.state.instances[target.id];}};
}
export function enterAdditional(s:ReturnType<typeof additionalSetup>){must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));expect(s.subject.zone).toBe("support");s.host.rotated=false;}
export function declareAdditional(s:ReturnType<typeof additionalSetup>,targetId=s.target.id){
 s.engine.state.turn++;s.engine.state.phase="conflict";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptConflict"]();must(play(s.engine,HUMAN,`declare-printed:${s.subject.id}:${s.subject.entryGeneration}`));if(s.engine.state.pending?.resume.flow==="printed-conflict-target")must(play(s.engine,HUMAN,targetId));return s.engine.state.conflicts.find(c=>c.printedSource?.id===s.subject.id)!;
}
export function snapshotAdditional(s:ReturnType<typeof additionalSetup>){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of [HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export function playSecret(s:ReturnType<typeof additionalSetup>,sourceOption?:string,rotationId=s.host.id){
 must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="event-rotation-cost")must(play(s.engine,HUMAN,rotationId));
 if(s.engine.state.pending?.resume.flow==="immediate-declaration-source")must(play(s.engine,HUMAN,sourceOption??s.engine.state.pending.options[0].id));
 for(let n=0;n<12 && s.engine.state.immediateDeclaration;n++){const p=s.engine.state.pending;if(!p)throw new Error("Missing immediate declaration continuation");must(play(s.engine,p.chooserSeat,p.options[0].id));}
 expect(s.engine.state.immediateDeclaration).toBeUndefined();
}
export function probeAdditional(definition:CardDefinition,peer?:CardDefinition){
 const s=additionalSetup(definition.id,peer);
 if(["owner:754","owner:890","owner:1285"].includes(definition.id)){
  enterAdditional(s);
  let target=s.target;
  if(definition.id==="owner:890" && !s.engine["printedConflictTargets"](s.subject).some(c=>c.id===target.id)){
   expect(s.engine["effectiveBoldTraits"](target).some(trait=>/\bMedia\b/i.test(trait))).toBe(false);target=injectCard(s.engine,NARN,s.catalog.get("owner:672")!,"support");
  }
  const beforeDestiny=s.engine["markTotal"](target,"destiny"),beforeDiplomacy=target.printedDelta.diplomacy??0,c=declareAdditional(s,target.id);expect(c).toBeDefined();
  if(definition.id==="owner:754")expect(c.commitments.some(e=>e.instanceId===s.subject.id && e.role==="support")).toBe(true);
  if(["owner:754","owner:890"].includes(definition.id)){
   if(definition.id==="owner:890" && s.engine["canParticipate"](s.host,c,"support"))must(chooseAction(s.engine,HUMAN,`support:${s.host.id}:${c.id}`));
   if(peer?.primaryType==="character" && s.engine["canParticipate"](target,c,"oppose"))must(chooseAction(s.engine,NARN,`oppose:${target.id}:${c.id}`));
  }
  const beforeHand=s.engine["hand"](HUMAN).length;s.engine["scoreConflict"](c);c.status="resolved";
  s.engine["applyConflictCardRewards"](c);
  if(definition.id==="owner:754")expect(s.engine["hand"](HUMAN).length).toBe(beforeHand+(c.won?1:0));
  if(definition.id==="owner:890")expect(target.printedDelta.diplomacy??0).toBe(beforeDiplomacy+(c.won?1:0));
  if(definition.id==="owner:1285" && c.won)expect(s.engine["markTotal"](target,"destiny")).toBe(Math.max(0,beforeDestiny-1));
 }else if(definition.id==="owner:1295"){
  const fallback=injectCard(s.engine,HUMAN,[...s.catalog.values()].find(c=>c.behaviorRefsByRuleset["published-original-v1"]==="conflict.diplomacy")!,"hand");
  const candidate=peer?.primaryType==="conflict"?injectCard(s.engine,HUMAN,peer,"hand"):undefined;
  const source=peer && ["agenda","enhancement"].includes(peer.primaryType)?injectCard(s.engine,HUMAN,peer,peer.primaryType==="agenda"?"agenda":"support"):undefined;
  if(source && getBehavior(peer!.behaviorRefsByRuleset["published-original-v1"])?.agenda?.declareAgainstFirstOnes){s.engine.state.shadowWar=true;s.engine.state.shadowWarHasBegun=true;}
  if(peer?.primaryType==="character")s.target.controllerSeat=HUMAN;
  const rotation=peer?.primaryType==="character" && s.engine["eventRotationCandidates"](HUMAN,s.engine["behavior"](s.subject)!.event!).some(c=>c.id===s.target.id)?s.target:s.host;
  const options=s.engine["immediateDeclarationOptions"](HUMAN,5),selected=candidate && options.some(o=>o.id===`declare:${candidate.id}`)?candidate:fallback,sourceOption=source?options.find(o=>o.id.includes(`:${source.id}:`)):undefined;
  playSecret(s,sourceOption?.id??`declare:${selected.id}`,rotation.id);
  if(sourceOption)expect(s.engine.state.conflicts.some(c=>c.origin===(peer!.primaryType==="agenda"?"agenda":"enhancement") && c.status==="initiated")).toBe(true);
  else expect(s.engine.state.conflicts.some(c=>c.cardInstanceId===selected.id && c.status==="initiated")).toBe(true);
  expect(rotation.rotated).toBe(true);expect(s.seat.appliedInfluence).toBeGreaterThanOrEqual(5);
 }else{
  const source=peer && peer.primaryType!=="character"?injectCard(s.engine,NARN,peer,peer.primaryType==="agenda"?"agenda":peer.primaryType==="conflict"?"hand":"support"):s.target;
  must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));expect(s.engine["openConflictDeclarations"]()).toBe(false);s.engine.state.turn++;expect(s.engine["openConflictDeclarations"]()).toBe(true);
  s.engine.state.phase="conflict";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(NARN);s.engine["promptConflict"]();
  const option=s.engine.state.pending?.options.find(o=>o.id.startsWith("declare-") && o.id.includes(`:${source.id}:`));
  if(option){
   must(play(s.engine,NARN,option.id));
   for(let n=0;n<10 && s.engine.state.pending && ["printed-conflict-target","declare-psi-inspection","generated-discard-type"].includes(String(s.engine.state.pending.resume.flow));n++){const pending=s.engine.state.pending;must(play(s.engine,pending.chooserSeat,pending.options[0].id));}
   expect(s.engine["declarationSourceAvailable"](NARN,option.id)).toBe(false);expect(s.engine["declarationSourceAvailable"](HUMAN,option.id)).toBe(true);
  }else expect(s.engine.state.pending?.options.some(o=>o.id.includes(`:${source.id}:`))).toBe(false);
  if(peer?.primaryType==="conflict")expect(s.engine["declarationSourceAvailable"](NARN,`declare:${source.id}`)).toBe(true);
 }
 snapshotAdditional(s);return s;
}
export {HUMAN,NARN,must,play,chooseAction,injectCard};
