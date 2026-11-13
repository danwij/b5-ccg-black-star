import {expect} from "vitest";
import {currentAbility} from "@b5/engine-kernel";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition,AbilityName,CardType} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,injectCard,conflictFor} from "./power-basis-card-fixtures";
export const participationEventRefs:Record<string,string>={"owner:25":"event.above-it-all","owner:130":"event.between-you-and-the-abyss","owner:1268":"event.sacrifice-play","owner:1541":"event.to-fight-legends","owner:1612":"event.vip-involvement"};
export const participationEventIds=Object.keys(participationEventRefs);
export function participationSetup(id:string,peer?:CardDefinition){
 const s=powerSetup(id,"hand");s.seat.influenceRating=80;s.other.influenceRating=80;
 for(const [key,ref]of Object.entries(participationEventRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 const create=(name:string,type:CardType="character",traits:string[]=[],abilities:Partial<Record<AbilityName,number>>={diplomacy:8,intrigue:4,leadership:3})=>{const d:CardDefinition={...s.catalog.get(type==="fleet"?"fixture.human.cruiser":"fixture.human.diplomat")!,id:name,name,identityKey:name,identityClass:"limited",personalityKey:null,primaryType:type,printedRace:"Human",printedAbilities:abilities,printedMarks:{},boldTraits:traits,normalizedTraits:[],behaviorRefsByRuleset:{}};s.catalog.set(d.id,d);return d;};
 const character=injectCard(s.engine,HUMAN,peer?.primaryType==="character"?peer:create("participation-character","character",["Nightwatch","Psi Corps","Senator"]),"support");
 const fleet=injectCard(s.engine,HUMAN,peer?.primaryType==="fleet"?peer:create("participation-fleet","fleet",[],{military:6}),"support");
 const enemy=injectCard(s.engine,NARN,create("participation-enemy","fleet",[],{military:20}),"support");
 const council=injectCard(s.engine,HUMAN,create("participation-council","character",["Nightwatch"]),"innerCircle");
 const vip2=injectCard(s.engine,HUMAN,create("Prime Minister Fixture"),"support"),vip3=injectCard(s.engine,NARN,create("participation-vip3","character",["Species Ambassador"]),"support");
 const conflict=conflictFor(s.engine,enemy.id,id==="owner:1268"||id==="owner:1541"?"military":"diplomacy");conflict.multiSide=id==="owner:25";
 // A known unrestricted, opposable printed conflict supplies its real participation rules.
 conflict.behaviorId="conflict.diplomacy";
 if(peer?.primaryType==="conflict"){const actual=injectCard(s.engine,HUMAN,peer,"support");const b=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.conflict;conflict.cardInstanceId=actual.id;conflict.behaviorId=peer.behaviorRefsByRuleset["published-original-v1"];conflict.type=b?.conflictType??"diplomacy";conflict.multiSide=b?.multiSide??false;}
 if(id==="owner:1541"){character.marks.destiny=2;const d=s.catalog.get(enemy.definitionId)!;s.catalog.set(d.id,{...d,printedRace:"Shadow"});}
 return {...s,character,fleet,enemy,council,vip2,vip3,conflict,create};
}
export type ParticipationSetup=ReturnType<typeof participationSetup>;
export function refreshParticipation(s:ParticipationSetup){for(const key of ["subject","host","character","fleet","enemy","council","vip2","vip3"] as const)s[key]=s.engine.state.instances[s[key].id];s.seat=s.engine.state.factions.find(f=>f.seatId===HUMAN)!;s.other=s.engine.state.factions.find(f=>f.seatId===NARN)!;s.conflict=s.engine.state.conflicts.find(c=>c.id===s.conflict.id)!;}
export function participationSubmit(s:ParticipationSetup,ids:string|string[]){const p=s.engine.state.pending!;const r=s.engine.apply(p.chooserSeat,{matchId:s.engine.state.matchId,commandId:`participation-${s.engine.state.nextSerial}-${p.decisionId}`,expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:p.decisionId,optionIds:typeof ids==="string"?[ids]:ids}});refreshParticipation(s);return r;}
export function participationAction(s:ParticipationSetup,action:string,actor=HUMAN){s.engine.state.pending={decisionId:`participation-action-${s.engine.state.nextSerial++}`,chooserSeat:actor,kind:"action",optional:false,visibility:"public",prompt:"Action",publicPrompt:"Action",options:[{id:action,label:action}],min:1,max:1,resume:{flow:"action"}};return participationSubmit(s,action);}
export function participationJoin(s:ParticipationSetup,id=s.character.id,actor=HUMAN){must(participationAction(s,`support:${id}:${s.conflict.id}`,actor));for(let i=0;i<5;i++){const p=s.engine.state.pending;if(p?.resume.flow==="participation-side")must(participationSubmit(s,HUMAN));else if(p?.resume.flow==="participation-ability")must(participationSubmit(s,p.options[0].id));else break;}}
export function participationPrepare(s:ParticipationSetup){
 const id=s.subject.definitionId;
 if(id==="owner:1268"||id==="owner:1541"){if(participationRating(s)>0)must(participationAction(s,`lead:${s.character.id}:${s.fleet.id}`));participationJoin(s,s.fleet.id);}
 else {participationJoin(s);if(id==="owner:1612"){participationJoin(s,s.vip2.id);participationJoin(s,s.vip3.id,NARN);}}
}
export function participationPlay(s:ParticipationSetup,recipients=[s.character.id]){must(participationAction(s,`play:${s.subject.id}`));for(let n=0;n<12;n++){const p=s.engine.state.pending;if(!p||p.kind==="action")break;if(p.resume.flow==="target")must(participationSubmit(s,s.character.id));else if(p.resume.flow==="event-target-conflict"||p.resume.stage==="above-conflict")must(participationSubmit(s,s.conflict.id));else if(p.resume.flow==="event-selection")must(participationSubmit(s,recipients));else if(p.kind==="response")must(participationSubmit(s,"decline"));else break;}expect(s.subject.zone).toBe("support");}
export function participationRating(s:ParticipationSetup,id=s.character.id,ability:AbilityName="leadership"){const c=s.engine.state.instances[id];return currentAbility(s.engine.state,c,s.catalog.get(c.definitionId)!,ability,s.catalog);}
export function participationContribution(s:ParticipationSetup,id=s.character.id){return s.engine["contribution"](s.conflict.commitments.find(e=>e.instanceId===id)!,s.conflict);}
export function probeParticipationEvent(definition:CardDefinition,peer?:CardDefinition){
 const s=participationSetup(definition.id,peer),id=definition.id;
 // The sampled printing supplies the actual roles, abilities and conflict restrictions.
 if(peer?.primaryType==="character"){
   const d=s.catalog.get(s.character.definitionId)!;
   if(id==="owner:1268" && (d.identityClass!=="limited" || participationRating(s)<1)){expect(s.engine["eventAdditionalTargetLegal"](HUMAN,s.engine["behavior"](s.subject)!.event!,s.character)).toBe(false);return s;}
   if(id==="owner:130"){s.character.acquiredTraits=[{id:"peer-nightwatch",sourceId:s.council.id,sourceGeneration:s.council.entryGeneration,trait:"Nightwatch",generation:s.character.entryGeneration}];}
   if(id==="owner:1612")s.character.acquiredTraits=[{id:"peer-senator",sourceId:s.council.id,sourceGeneration:s.council.entryGeneration,trait:"Senator",generation:s.character.entryGeneration}];
 }
 if(peer?.primaryType==="conflict"){
   if(id==="owner:25"&&!s.conflict.multiSide || id==="owner:1612"&&(s.conflict.multiSide||!s.engine["conflictParticipationUnrestricted"](s.conflict))){expect(s.engine["eventPlayLegal"](HUMAN,s.subject)).toBe(false);return s;}
 }
 if(s.engine["eventHostProtected"](HUMAN,s.character.id,"character")){expect(s.engine["ordinaryEventTargets"](HUMAN,s.subject).map(c=>c.id)).not.toContain(s.character.id);return s;}
 // Native fixture supplies participant state for the subject; sampled restrictions may forbid joining.
 if(!s.engine["canParticipate"](id==="owner:1268"||id==="owner:1541"?s.fleet:s.character,s.conflict,"support")){
   expect(s.conflict.commitments.some(e=>e.instanceId===s.character.id)).toBe(false);return s;
 }
 participationPrepare(s);
 const leadership=participationRating(s),diplomacy=participationRating(s,s.character.id,"diplomacy"),paid=s.seat.appliedInfluence;
 const phase=s.engine.state.phase;if(id==="owner:1612")s.engine.state.phase="resolution";
 const before=s.conflict.commitments.find(e=>e.instanceId===s.character.id)?participationContribution(s):0;
 s.engine.state.phase=phase;
 participationPlay(s);
 const delta=s.seat.appliedInfluence-paid;
 expect(delta).toBe(id==="owner:25"||id==="owner:1268"?1:id==="owner:130"?4:id==="owner:1612"?9:0);
 if(id==="owner:25"){s.engine.state.phase="resolution";expect(participationContribution(s)).toBe(before+3);}
 if(id==="owner:130"){const values=(["diplomacy","intrigue","psi","leadership","military"] as AbilityName[]).map(a=>({a,n:(s.catalog.get(s.character.definitionId)!.printedAbilities[a]??0)+(s.character.printedDelta[a]??0)})),highest=Math.max(...values.map(v=>v.n));if(values.filter(v=>v.n===highest).length===1 && values.find(v=>v.n===highest)!.a==="diplomacy")expect(participationRating(s,s.character.id,"diplomacy")).toBe(diplomacy+1);expect(s.engine.state.participationPolicies?.some(p=>p.kind==="abyss")).toBe(true);}
 if(id==="owner:1268"){expect(participationRating(s)).toBe(leadership*2);s.engine["scoreConflict"](s.conflict);expect(s.character.neutralized).toBe(true);expect(s.character.severeDamage).toBe(s.catalog.get(s.character.definitionId)!.printedAbilities.leadership??0);}
 if(id==="owner:1541"){expect(s.character.marks.destiny).toBe(1);expect(participationRating(s)).toBe(leadership);s.engine.state.attackContext={attackerId:s.fleet.id,targetId:s.enemy.id} as any;expect(participationRating(s)).toBe(leadership*2);}
 if(id==="owner:1612"){s.engine.state.phase="resolution";expect(participationContribution(s)).toBe(before+5);}
 return s;
}
export function probeParticipationProperty(definition:CardDefinition){const s=participationSetup(definition.id);participationPrepare(s);const saved=structuredClone(s.engine.snapshot());const run=()=>{participationPlay(s);for(const f of s.engine.state.factions)expect(f.appliedInfluence).toBeGreaterThanOrEqual(0);if(definition.id==="owner:1268")s.engine["scoreConflict"](s.conflict);return structuredClone({snapshot:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)});};const expected=run();s.engine.restore(saved);refreshParticipation(s);expect(run()).toEqual(expected);}
export {HUMAN,NARN,must,injectCard};
