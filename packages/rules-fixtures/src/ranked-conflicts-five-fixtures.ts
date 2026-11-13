import {expect} from "vitest";
import type {CardDefinition,AbilityName} from "@b5/rules-api";
import {currentAbility} from "@b5/engine-kernel";
import {resolutionSetup,resolutionDeclare,resolutionAction,resolutionResolve,resolutionSubmit,refreshResolution,HUMAN,NARN,must,injectCard} from "./conflict-resolution-five-fixtures";
export {resolutionDeclare,resolutionResolve,resolutionSubmit,resolutionAction,refreshResolution,HUMAN,NARN,must,injectCard};
export const rankedRefs:Record<string,string>={"owner:191":"campaign-support","owner:541":"forced-down","owner:961":"feeder","owner:1471":"terrorist-bombings","owner:1683":"wheel-fire"};
export const rankedIds=Object.keys(rankedRefs);
export const abilities:AbilityName[]=["diplomacy","intrigue","psi","leadership","military"];
export function rankedSetup(id:string,peer?:CardDefinition){
 const s=resolutionSetup(id);for(const [id,ref]of Object.entries(rankedRefs))s.catalog.set(id,{...s.catalog.get(id)!,behaviorRefsByRuleset:{"published-original-v1":`conflict.${ref}`}});s.definition=s.catalog.get(id)!;
 const target=injectCard(s.engine,NARN,peer?.primaryType==="character" && ["owner:541","owner:961","owner:1471"].includes(id)?peer:s.create("ranked-target"),id==="owner:1471"?"innerCircle":"support");
 if(id==="owner:1471")s.other.ambassadorInstanceId=target.id;
 const participant=peer?.primaryType==="character" && ["owner:191","owner:1683"].includes(id)?injectCard(s.engine,HUMAN,peer,"support"):s.member;
 injectCard(s.engine,NARN,s.create("ranked-alternate"),"support");
 const location=injectCard(s.engine,NARN,peer?.primaryType==="location"?peer:s.catalog.get("owner:427")!,"support");
 return {...s,target,participant,location,peer};
}
export type RankedSetup=ReturnType<typeof rankedSetup>;
export function abilityOf(s:RankedSetup,id:string,a:AbilityName){const c=s.engine.state.instances[id];return currentAbility(s.engine.state,c,s.catalog.get(c.definitionId)!,a,s.catalog);}
export function rankedJoin(s:RankedSetup,id:string,actor=HUMAN,side=actor,ability?:AbilityName){
 must(resolutionAction(s,`support:${id}:${s.conflict.id}`,actor));
 for(let i=0;i<5;i++){const p=s.engine.state.pending;if(p?.resume.flow==="participation-ability")must(resolutionSubmit(s,ability?p.options.find(o=>o.id.split(":")[1]===ability)!.id:p.options[0].id));else if(p?.resume.flow==="participation-side")must(resolutionSubmit(s,side));else break;}
 expect(s.conflict.commitments.some(c=>c.instanceId===id && c.sideSeat===side && c.role==="support")).toBe(true);
}
export function rankedPrepare(s:RankedSetup){
 resolutionDeclare(s);let participant=s.definition.id==="owner:541"?s.fleet:s.participant;
 const choices=s.definition.id==="owner:1683"?abilities:[s.definition.subtypes[0].toLowerCase() as AbilityName],positive=choices.find(a=>abilityOf(s,participant.id,a)>0);
 if(!positive){const before=structuredClone(s.engine.state.instances[participant.id]);expect(resolutionAction(s,`support:${participant.id}:${s.conflict.id}`).ok).toBe(false);expect(s.engine.state.instances[participant.id]).toEqual(before);participant=s.member;}
 rankedJoin(s,participant.id,HUMAN,HUMAN,positive);return participant.id;
}
export function rankedFinish(s:RankedSetup,preferred=s.target.id){
 for(let i=0;i<40;i++){const p=s.engine.state.pending;if(p?.resume.flow==="ranked-conflict"){const id=p.options.some(o=>o.id===preferred)?preferred:p.options.find(o=>o.id!=="decline")?.id??"decline";must(resolutionSubmit(s,id));}else if(p?.kind==="homeworld-bonus")must(resolutionSubmit(s,"decline"));else if(p?.resume.flow==="discard-command-order")must(resolutionSubmit(s,p.options[0].id));else break;}
}
export function addRankedSeat(s:RankedSetup,id:string){const seat={...structuredClone(s.other),seatId:id,factionId:id,displayName:id};seat.ambassadorInstanceId=injectCard(s.engine,id,s.catalog.get(s.engine.state.instances[s.other.ambassadorInstanceId!].definitionId)!,"innerCircle").id;s.engine.state.factions.push(seat);s.engine.state.initiative.push(id);s.engine.state.preferences[id]={...s.engine.state.preferences[NARN]};return seat;}
export function probeRanked(def:CardDefinition,peer?:CardDefinition){
 const s=rankedSetup(def.id,peer),participant=rankedPrepare(s),expected=s.definition.id==="owner:1683"?abilities.reduce((n,a)=>n+abilityOf(s,participant,a),0):abilityOf(s,participant,s.definition.subtypes[0].toLowerCase() as AbilityName),highest=Math.max(...abilities.map(a=>abilityOf(s,s.target.id,a)));
 expect(resolutionAction(s,`oppose:${s.victim.id}:${s.conflict.id}`).ok).toBe(false);expect(s.victim.rotated).toBe(false);
 resolutionResolve(s);expect(s.conflict.sides?.[HUMAN]).toBe(expected);expect(s.conflict.sides?.[NARN]).toBe(0);
 if(def.id==="owner:541"){expect(s.engine.state.pending?.options.some(o=>o.id===s.target.id)).toBe(true);rankedFinish(s);expect(s.engine.state.instances[s.target.id].neutralized).toBe(true);expect(s.seat.influenceRating).toBe(81);}
 if(def.id==="owner:961"){const generation=s.target.entryGeneration;rankedFinish(s);const target=s.engine.state.instances[s.target.id];expect(target.zone).toBe("hand");expect(target.entryGeneration).toBe(generation+1);expect(target.ownerSeat).toBe(NARN);expect(target.continuous).toEqual([]);}
 if(def.id==="owner:1471"){const target=s.engine.state.instances[s.target.id];expect(target.neutralized).toBe(expected>=highest);expect(target.severeDamage).toBe(Math.max(0,expected-highest));expect(target.normalDamage).toBe(expected<highest?expected:0);}
 if(def.id==="owner:1683"){expect(s.engine.state.pending?.options.some(o=>o.id===s.location.id)).toBe(true);rankedFinish(s,s.location.id);expect(s.engine.state.instances[s.location.id].neutralized).toBe(true);}
 if(def.id==="owner:191"){expect(s.seat.scheduledInfluence?.find(g=>g.purpose==="character-sponsor")).toMatchObject({amount:expected,turn:s.engine.state.turn+1,countsForInitiative:false});expect(s.seat.influenceRating).toBe(80);}
 expect(s.conflict.status).toBe("resolved");expect(s.seat.appliedInfluence).toBe(0);return s;
}
export function probeRankedProperty(def:CardDefinition){
 const s=rankedSetup(def.id),snapshot=structuredClone(s.engine.snapshot());
 const run=()=>{rankedPrepare(s);resolutionResolve(s);rankedFinish(s,def.id==="owner:1683"?s.location.id:s.target.id);expect(s.conflict.rankedResolutionDone).toBe(true);return {state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)};};
 const first=run();expect(first.state).not.toEqual(snapshot);s.engine.restore(snapshot);refreshResolution(s);expect(run()).toEqual(first);
}
