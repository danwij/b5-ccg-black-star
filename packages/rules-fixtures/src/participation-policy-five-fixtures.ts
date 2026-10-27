import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import type {CardDefinition,CardType,AbilityName} from "@b5/rules-api";
import {getBehavior} from "@b5/card-behaviors";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor,command} from "./power-basis-card-fixtures";
export const participantRefs:Record<string,string>={"owner:60":"event.all-or-nothing","owner:756":"event.know-your-enemy","owner:797":"event.level-the-playing-field","owner:1017":"event.not-our-concern","owner:1020":"event.not-in-vain"};
export const participantIds=Object.keys(participantRefs);
export function participantPeer(s:{engine:Engine;catalog:Map<string,CardDefinition>},type:CardType="character",seat=HUMAN,race=seat===HUMAN?"Human":"Narn",peer?:CardDefinition){
 const base=peer??s.catalog.get(type==="fleet"?"fixture.human.cruiser":"fixture.human.diplomat")!,def=peer??{...base,id:`policy-peer-${s.engine.state.nextSerial++}`,identityKey:`policy-peer-${s.engine.state.nextSerial++}`,primaryType:type,printedRace:race,printedCost:4,printedMarks:{},boldTraits:[],printedAbilities:type==="fleet"?{military:6}:{diplomacy:8,intrigue:5,leadership:3},behaviorRefsByRuleset:{}} as CardDefinition;s.catalog.set(def.id,def);return injectCard(s.engine,seat,def,"support");
}
export function participantSetup(id:string,peer?:CardDefinition){
 const s=powerSetup(id,"hand");for(const [key,ref]of Object.entries(participantRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});s.seat.influenceRating=80;s.other.influenceRating=30;s.host.rotated=false;
 const character=participantPeer(s),fleet=participantPeer(s,"fleet"),enemy=participantPeer(s,"character",NARN),conflict=conflictFor(s.engine,enemy.id,id==="owner:1020"?"diplomacy":"military");
 if(peer?.primaryType==="conflict"){const instance=injectCard(s.engine,HUMAN,peer,"support");conflict.cardInstanceId=instance.id;const body=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.conflict;conflict.type=body?.conflictType??"diplomacy";conflict.multiSide=body?.multiSide??false;}
 s.other.unrest=3;
 if(id==="owner:1020"){must(chooseAction(s.engine,HUMAN,`support:${character.id}:${conflict.id}`));character.normalDamage=20;s.engine["checkNeutralization"](character);}
 return {...s,definition:s.catalog.get(id)!,character,fleet,enemy,conflict};
}
export type ParticipantSetup=ReturnType<typeof participantSetup>;
export function useParticipantPolicy(s:ParticipantSetup,targetId?:string){
 must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));
 for(let n=0;n<12;n++){const p=s.engine.state.pending;if(!p || p.kind==="action")break;
 let option:string|undefined;if(p.resume.flow==="target")option=targetId??(s.definition.id==="owner:1017"?s.other.ambassadorInstanceId!:s.definition.id==="owner:797"||s.definition.id==="owner:1020"?s.character.id:s.conflict.id);
 else if(p.resume.flow==="event-target-conflict")option=s.conflict.id;else break;
 must(play(s.engine,p.chooserSeat,option));}
}
export function participantRating(s:ParticipantSetup,id:string,ability:AbilityName){const c=s.engine.state.instances[id];return currentAbility(s.engine.state,c,s.catalog.get(c.definitionId)!,ability,s.catalog);}
export function participantSnapshot(s:ParticipantSetup){const engine=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of [HUMAN,NARN,"spectator"])expect(engine.project(seat)).toEqual(s.engine.project(seat));return engine;}
export function reverseParticipantEvent(s:ParticipantSetup){const record=s.engine.state.eventPlays.find(p=>p.sourceInstanceId===s.subject.id)!,counter=injectCard(s.engine,NARN,[...s.catalog.values()].find(c=>c.behaviorRefsByRuleset["published-original-v1"]==="event.not-meant-to-be")!,"hand");s.other.influenceRating=80;must(chooseAction(s.engine,NARN,`play:${counter.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,NARN,record.id));expect(record.reversed).toBe(true);}
export function probeParticipantPolicy(definition:CardDefinition,peer?:CardDefinition){
 const s=participantSetup(definition.id);
 if(peer?.primaryType==="conflict"){
  const actual=injectCard(s.engine,HUMAN,peer,"support"),body=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.conflict;
  s.conflict.cardInstanceId=actual.id;s.conflict.behaviorId=peer.behaviorRefsByRuleset["published-original-v1"];s.conflict.type=body?.conflictType??"diplomacy";s.conflict.multiSide=body?.multiSide??false;
  if(s.conflict.type!=="military"){expect(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`).ok).toBe(false);expect(s.subject.zone).toBe("hand");return s;}
 }

 if(definition.id==="owner:60"){must(chooseAction(s.engine,HUMAN,`lead:${s.character.id}:${s.fleet.id}`));useParticipantPolicy(s);must(chooseAction(s.engine,HUMAN,`support:${s.fleet.id}:${s.conflict.id}`));expect(participantRating(s,s.character.id,"leadership")).toBe(5);expect(participantRating(s,s.fleet.id,"military")).toBe(11);}
 if(definition.id==="owner:756"){must(chooseAction(s.engine,HUMAN,`support:${s.fleet.id}:${s.conflict.id}`));useParticipantPolicy(s);expect(participantRating(s,s.fleet.id,"military")).toBe(8);}
 if(definition.id==="owner:797"){useParticipantPolicy(s);must(chooseAction(s.engine,HUMAN,`support:${s.character.id}:${s.conflict.id}`));if(s.engine.state.pending?.resume.flow==="participation-ability")must(play(s.engine,HUMAN,"diplomacy:diplomacy:full"));const record=s.conflict.commitments.find(c=>c.instanceId===s.character.id)!;expect(record.sourceAbility).toBe("diplomacy");expect(record.asAbility).toBe("diplomacy");}
 if(definition.id==="owner:1017"){useParticipantPolicy(s);const unrelated={...structuredClone(s.conflict),id:"unrelated",targetFactionSeat:HUMAN,initiatorSeat:HUMAN,targetCardId:null,targetLocationId:null,commitments:[]};s.engine.state.conflicts.push(unrelated);expect(s.engine["canParticipate"](s.enemy,unrelated,"support")).toBe(false);}
 if(definition.id==="owner:1020"){useParticipantPolicy(s);const record=s.conflict.commitments.find(e=>e.instanceId===s.character.id)!;s.engine.state.phase="resolution";expect(s.engine["contribution"](record,s.conflict)).toBe(8);expect(s.character.neutralized).toBe(true);expect(s.character.normalDamage).toBe(0);expect(s.character.severeDamage).toBe(12);}
 if(peer){
  if(peer.primaryType==="conflict"){
   const actual=injectCard(s.engine,HUMAN,peer,"support");s.conflict.cardInstanceId=actual.id;
   expect(s.engine["policyConflictLegal"](HUMAN,definition.id==="owner:60"?"leadership-risk":"racial-fleet-bonus",s.conflict)).toBe(s.conflict.type==="military");
  }else if(["character","fleet"].includes(peer.primaryType)){
   const copy=participantPeer(s,peer.primaryType,definition.id==="owner:1017"?NARN:HUMAN,peer.printedRace??"Narn",peer);
   if(definition.id==="owner:1017"){
    const c:Engine["state"]["conflicts"][number]={...structuredClone(s.conflict),id:"peer-unrelated",initiatorSeat:HUMAN,targetFactionSeat:HUMAN,targetCardId:null,targetLocationId:null};
    expect(s.engine["participationTextAllows"](copy,c)).toBe(false);c.targetCardId=copy.id;c.targetCardGeneration=copy.entryGeneration;expect(s.engine["participationTextAllows"](copy,c)).toBe(true);
   }else if(definition.id==="owner:797"){
    copy.printedDelta={};s.subject=injectCard(s.engine,HUMAN,s.definition,"hand");useParticipantPolicy(s,copy.id);
    const options=s.engine["contextualParticipationOptions"](copy,s.conflict,"support"),values=(["diplomacy","intrigue","psi","leadership","military"] as AbilityName[]).map(a=>({a,n:participantRating(s,copy.id,a)})),max=Math.max(...values.map(v=>v.n)),highest=values.filter(v=>v.n===max);
    if(highest.length===1 && max>0 && s.engine["abilityUseAllowed"](copy,highest[0].a,"support",s.conflict,highest[0].a))expect(options.some(o=>o.source===highest[0].a && o.as===highest[0].a)).toBe(true);
    if(s.engine["canParticipate"](copy,s.conflict,"support")){must(chooseAction(s.engine,HUMAN,`support:${copy.id}:${s.conflict.id}`));const pending=s.engine.state.pending;if(pending?.resume.flow==="participation-ability")must(play(s.engine,HUMAN,pending.options[0].id));expect(s.conflict.commitments.some(c=>c.instanceId===copy.id)).toBe(true);}
   }else if(definition.id==="owner:1020" && peer.primaryType==="character"){
    const abilities=(["diplomacy","intrigue","psi","leadership"] as AbilityName[]).filter(a=>participantRating(s,copy.id,a)>0);
    if(abilities.length){const c=conflictFor(s.engine,s.enemy.id,abilities[0]);s.engine.state.phase="action";if(s.engine["canParticipate"](copy,c,"support")){must(chooseAction(s.engine,HUMAN,`support:${copy.id}:${c.id}`));copy.normalDamage=100;s.engine["checkNeutralization"](copy);s.subject=injectCard(s.engine,HUMAN,s.definition,"hand");useParticipantPolicy(s,copy.id);s.engine.state.phase="resolution";expect(s.engine["contribution"](c.commitments.find(e=>e.instanceId===copy.id)!,c)).toBeGreaterThan(0);}}
   }else if(definition.id==="owner:756" && peer.primaryType==="fleet"){
    const before=participantRating(s,copy.id,"military");if(s.engine["canParticipate"](copy,s.conflict,"support")){must(chooseAction(s.engine,HUMAN,`support:${copy.id}:${s.conflict.id}`));expect(participantRating(s,copy.id,"military")).toBeGreaterThanOrEqual(before);}
   }else if(definition.id==="owner:60" && peer.primaryType==="fleet"){
    if(s.engine["canParticipate"](copy,s.conflict,"support")){must(chooseAction(s.engine,HUMAN,`support:${copy.id}:${s.conflict.id}`));s.conflict.automaticOpposition=10000;s.engine["scoreConflict"](s.conflict);expect(copy.neutralized).toBe(true);}
   }else if(definition.id==="owner:60" && peer.primaryType==="character"){
    const before=participantRating(s,copy.id,"leadership"),ship=participantPeer(s,"fleet");if(!copy.rotated && before>0){const joined=chooseAction(s.engine,HUMAN,`lead:${copy.id}:${ship.id}`);if(joined.ok){must(chooseAction(s.engine,HUMAN,`support:${ship.id}:${s.conflict.id}`));expect(participantRating(s,copy.id,"leadership")).toBe(before+2);}}
   }
  }
 }

 return s;
}
export {HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor,command};
