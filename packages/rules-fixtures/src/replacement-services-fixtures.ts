import {expect} from "vitest";
import {bodyAttachmentCounterpart,expectBodyAttachment} from "./body-attachment-counterpart";
import {Engine} from "@b5/engine-kernel";
import type {CardDefinition,AbilityName} from "@b5/rules-api";
import {currentAbility} from "../../engine-kernel/src/stats";
import {powerSetup,injectCard,HUMAN,NARN,must,play,command,chooseAction} from "./power-basis-card-fixtures";
export const serviceRefs:Record<string,string>={"owner:1133":"character.prime-minister-mollari","owner:564":"character.gkar-the-prophet","owner:802":"character.lieutenant-corwin"};
export function serviceSetup(id="owner:1133"){
 const s=powerSetup(id,"hand");for(const [key,ref]of Object.entries(serviceRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.host.zone="support";s.seat.race=id==="owner:1133"?"Centauri":id==="owner:564"?"Narn":"Human";s.seat.influenceRating=50;s.other.influenceRating=10;
 const name=id==="owner:1133"?"Londo Mollari":id==="owner:564"?"G'Kar Enlightened":"Lt. David Corwin";
 const def=[...s.catalog.values()].find(d=>d.name===name)!;const prior=injectCard(s.engine,HUMAN,def,"innerCircle");prior.marks={};s.seat.ambassadorInstanceId=prior.id;
 return {...s,get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!;},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!;},get subject(){return s.engine.state.instances[s.subject.id];},get prior(){return s.engine.state.instances[prior.id];}};
}
export type ServiceSetup=ReturnType<typeof serviceSetup>;
export function serviceReplace(s:ServiceSetup,selection?:string[]){must(chooseAction(s.engine,HUMAN,`replace:${s.prior.id}:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="replacement-transfer")must(command(s.engine,HUMAN,"submitChoice",{decisionId:s.engine.state.pending.decisionId,optionIds:selection??s.engine.state.pending.options.map(o=>o.id)}));}
export function serviceActivate(s:ServiceSetup,mode?:string,target?:string){
 const id=`activate:${s.subject.id}`;must(chooseAction(s.engine,HUMAN,id));if(mode && s.engine.state.pending?.resume.flow==="activate-choice")must(play(s.engine,HUMAN,mode));if(target && s.engine.state.pending?.options.some(o=>o.id===target))must(play(s.engine,HUMAN,target));
}
export function serviceSnapshot(s:ServiceSetup){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},JSON.parse(JSON.stringify(s.engine.snapshot())));for(const viewer of [HUMAN,NARN,"spectator"])expect(restored.project(viewer)).toEqual(s.engine.project(viewer));return restored;}
export function serviceAbility(s:ServiceSetup,ability:AbilityName,target=s.subject){return currentAbility(s.engine.state,target,s.catalog.get(target.definitionId)!,ability,s.catalog);}
export function probeService(def:CardDefinition,peer?:CardDefinition){
 const s=serviceSetup(def.id);s.prior.marks.destiny=2;
 const affected=def.id==="owner:1133" && peer && !["enhancement","aftermath","contingency"].includes(peer.primaryType)?injectCard(s.engine,HUMAN,peer,peer.primaryType==="agenda"?"agenda":"support"):undefined;
 const attached=peer && ["enhancement","aftermath","contingency"].includes(peer.primaryType)?bodyAttachmentCounterpart(s.engine,HUMAN,peer,s.prior):undefined;
 serviceReplace(s);expect(s.prior.zone).toBe("removed");expect(s.subject.zone).toBe("innerCircle");
 if(attached){const removed=def.id==="owner:1133" && ((peer!.printedMarks.shadow??0)>0 || s.engine["definitionPlayedMark"](peer!.id,"shadow"));expectBodyAttachment(attached,s.subject,removed?"removed":def.id==="owner:1133"&&peer!.primaryType==="contingency"?"discard":"support");}
 if(def.id==="owner:1133"){expect(s.seat.appliedInfluence).toBe(14);expect(s.engine["markGainAllowed"](s.subject,"shadow")).toBe(false);
  if(affected)expect(affected.zone).toBe((peer!.printedMarks.shadow??0)>0 || s.engine["definitionPlayedMark"](peer!.id,"shadow")?"removed":peer!.primaryType==="agenda"?"agenda":"support");
 }else if(def.id==="owner:564"){
  const target=peer && ["character","fleet"].includes(peer.primaryType)?injectCard(s.engine,HUMAN,peer,"support"):s.subject;const before=s.engine["cannotBeAttacked"](target);serviceActivate(s);expect(s.engine["cannotBeAttacked"](target)).toBe(before || target===s.subject || peer?.primaryType==="character"&&s.engine["race"](target)==="Narn");expect(s.engine["sustainedActions"](s.subject)).toHaveLength(0);
 }else{if(peer?.primaryType==="fleet"){const fleet=injectCard(s.engine,HUMAN,peer,"support");const spec=s.engine["activationChoices"](s.subject)[0];expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,spec,fleet)).toBe(false);}const target=peer?.primaryType==="character"?injectCard(s.engine,HUMAN,peer,"innerCircle"):s.subject;const before=serviceAbility(s,"diplomacy",target);serviceActivate(s,"abilities",target.id);expect(serviceAbility(s,"diplomacy",target)).toBe(before+1);}
 serviceSnapshot(s);
}
export {injectCard,HUMAN,NARN,must,play,command,chooseAction};
