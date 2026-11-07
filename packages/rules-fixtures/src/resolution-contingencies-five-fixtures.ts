import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import {preDamageAbility} from "../../engine-kernel/src/stats";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,injectCard} from "./power-basis-card-fixtures";
export const resolutionRefs:Record<string,string>={"owner:559":"contingency.further-gains","owner:1067":"contingency.parlay-gains","owner:1074":"contingency.peace-dividend","owner:1121":"contingency.power-in-consensus","owner:1192":"event.raising-the-stakes"};
export const resolutionIds=Object.keys(resolutionRefs);
export function resolutionSetup(id="owner:559"){
 const s=powerSetup(id,"hand");for(const [key,ref]of Object.entries(resolutionRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.seat.influenceRating=50;s.other.influenceRating=40;s.host.printedDelta.diplomacy=12;
 const def=[...s.catalog.values()].find(c=>c.behaviorRefsByRuleset["published-original-v1"]==="conflict.diplomacy")!,card=injectCard(s.engine,HUMAN,def,"support"),effect=getBehavior(def.behaviorRefsByRuleset["published-original-v1"])!.conflict!;
 const conflict=s.engine["addConflict"]({origin:"card",initiatorSeat:HUMAN,type:"diplomacy",cardInstanceId:card.id,behaviorId:effect?getBehavior(def.behaviorRefsByRuleset["published-original-v1"])!.id:"conflict.diplomacy",faceDown:false,status:"initiated",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,alternateParticipationAbilities:[],locationsCapturedIds:[],locationsNeutralizedIds:[],revealedCardId:null});
 const holder=s.catalog.get("fixture.aftermath.destined");if(holder)injectCard(s.engine,HUMAN,holder,"hand");
 const base=s.catalog.get("fixture.human.diplomat")!,actionHolder={...base,id:"fixture.resolution.action-holder",identityKey:"fixture.resolution.action-holder",personalityKey:"fixture.resolution.action-holder",name:"Action holder",printedCost:0,behaviorRefsByRuleset:{}};s.catalog.set(actionHolder.id,actionHolder);injectCard(s.engine,HUMAN,actionHolder,"hand");
 return {...s,get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!;},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!;},get subject(){return s.engine.state.instances[s.subject.id];},get host(){return s.engine.state.instances[s.host.id];},get card(){return s.engine.state.instances[card.id];},get conflict(){return s.engine.state.conflicts.find(c=>c.id===conflict.id)!;}};
}
export function placeResolution(s:ReturnType<typeof resolutionSetup>){must(chooseAction(s.engine,HUMAN,`place:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="attach-contingency")must(play(s.engine,HUMAN,s.card.id));expect(s.subject.attachedTo).toBe(s.card.id);expect(s.subject.faceDown).toBe(true);}
export function stageResolution(s:ReturnType<typeof resolutionSetup>,margin=10,won=margin>0){s.engine.state.pending=null;s.engine.state.phase="resolution";s.engine.state.resolvingConflictId=s.conflict.id;s.engine.state.resolutionQueue=[s.conflict.id];s.engine.state.cursor=0;s.conflict.status="resolved";s.conflict.support=Math.max(0,margin);s.conflict.opposition=Math.max(0,-margin);s.conflict.won=won;s.engine["continueResolvedConflict"](s.conflict);s.engine["pump"]();}
export function revealResolution(s:ReturnType<typeof resolutionSetup>){const p=s.engine.state.pending;expect(p?.resume.flow).toBe("response");expect(p?.options.map(o=>o.id)).toContain(`reveal:${s.subject.id}`);must(play(s.engine,p!.chooserSeat,`reveal:${s.subject.id}`));}
export function snapshotResolution(s:ReturnType<typeof resolutionSetup>){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of [HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export function addResolutionSupporters(s:ReturnType<typeof resolutionSetup>,count=3){
 for(let n=0;n<count;n++){const seat=n===0?HUMAN:n===1?NARN:`resolution-seat-${n}`;if(!s.engine.state.factions.some(f=>f.seatId===seat)){s.engine.state.factions.push({...structuredClone(s.other),seatId:seat,factionId:seat,ambassadorInstanceId:null,eliminated:false});s.engine.state.initiative.push(seat);s.engine.state.preferences[seat]={autoDeclineOptional:true};}
 const card=injectCard(s.engine,seat,s.catalog.get("fixture.human.diplomat")!,"support");s.conflict.commitments.push({instanceId:card.id,entryGeneration:card.entryGeneration,seatId:seat,sideSeat:HUMAN,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"});}
}
export function probeResolution(definition:CardDefinition,peer?:CardDefinition){
 const s=resolutionSetup(definition.id);const other=peer?injectCard(s.engine,peer.primaryType==="character"?NARN:HUMAN,peer,peer.primaryType==="event"?"hand":"support"):undefined;
 if(definition.id==="owner:1192"){
  must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,s.conflict.id));expect(s.seat.appliedInfluence).toBe(5);expect(s.engine["conflictMayAwardDestiny"](s.conflict)).toBe(true);const before=s.engine["markTotal"](s.host,"destiny");stageResolution(s,5);expect(s.engine["markTotal"](s.host,"destiny")).toBe(before+1);
 }else{
  if(other && peer?.primaryType==="conflict"){
   const effect=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.conflict;
   if(effect){
    // Printing-text oracle: target/entry requirements are not participation restrictions.
    // Undercover Investigation alone restricts who may oppose; the other sampled texts do not.
    const unrestricted:Record<string,boolean>={"owner:110":true,"owner:297":true,"owner:1036":true,"owner:1326":true,"owner:1581":false};
    s.engine["addConflict"]({...structuredClone(s.conflict),cardInstanceId:other.id,behaviorId:peer.behaviorRefsByRuleset["published-original-v1"],type:effect.conflictType,multiSide:effect.multiSide,status:"initiated"});
    const hosts=s.engine["contingencyHosts"](HUMAN,s.subject,s.engine["behavior"](s.subject)!.contingency!).map(c=>c.id);
    if(unrestricted[peer.id]!==undefined)expect(hosts.includes(other.id)).toBe(definition.id==="owner:1121"?!effect.multiSide:unrestricted[peer.id]);
   }
  }
  placeResolution(s);
  const participant=other && peer?.primaryType==="character"?other:s.host;s.conflict.commitments.push({instanceId:participant.id,entryGeneration:participant.entryGeneration,seatId:participant.controllerSeat,sideSeat:HUMAN,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"});
  if(definition.id==="owner:1121")addResolutionSupporters(s);
  if(definition.id==="owner:1067" && other && peer?.primaryType==="enhancement" && s.engine["enhancementAttachmentLegal"](other,participant)){other.attachedTo=participant.id;other.faceDown=false;}
  const beforeAbilities=Object.fromEntries((["diplomacy","intrigue","leadership","military","psi"] as const).map(ability=>[ability,preDamageAbility(s.engine.state,participant,s.catalog.get(participant.definitionId)!,ability,s.catalog)])),blocked=s.engine["hostBlocksAbilityIncreases"](participant);
  const before=s.seat.influenceRating,babylon=s.engine.state.babylon5Influence;stageResolution(s);revealResolution(s);
  if(definition.id==="owner:1067"){
   if(s.engine.state.pending?.resume.flow==="parlay-participant")must(play(s.engine,HUMAN,participant.id));expect(s.subject.convertedCardType).toBe("enhancement");expect(s.subject.attachedTo).toBe(participant.id);for(const ability of ["diplomacy","intrigue","leadership","military","psi"] as const)expect(preDamageAbility(s.engine.state,participant,s.catalog.get(participant.definitionId)!,ability,s.catalog)).toBe(beforeAbilities[ability]+(beforeAbilities[ability]>0 && !blocked?1:0));
  }else if(definition.id==="owner:1074")expect(s.engine.state.babylon5Influence).toBe(babylon+2);
  else {expect(s.seat.influenceRating).toBe(before+1);expect(s.engine.state.operations.filter(op=>op.kind==="gainInfluence" && op.sourceInstanceId===s.subject.id).every(op=>op.conflictId===undefined)).toBe(true);}
 }
 snapshotResolution(s);return s;
}
export {HUMAN,NARN,must,play,chooseAction,injectCard};
