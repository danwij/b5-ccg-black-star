import {describe,it,expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import {startAction,HUMAN,NARN,factionOf,must,command} from "./helpers";
import {injectCard} from "./card-matrix/inject";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
export const refs:Record<string,string>={"owner:560":"aftermath.futility","owner:892":"event.medical-assistance","owner:1345":"character.shakat","owner:435":"aftermath.electron-incantation","owner:1503":"aftermath.the-price-of-fame"};
export function setup(id:string,sample?:import("@b5/rules-api").CardDefinition){const e=startAction(),catalog=e["deps"].catalog;for(const actor of [HUMAN,NARN])must(command(e,actor,"setPreference",{autoDeclineOptional:false}));factionOf(e,HUMAN).influenceRating=40;factionOf(e,NARN).influenceRating=40;const def={...catalog.get(id)!,behaviorRefsByRuleset:{"published-original-v1":refs[id]}};catalog.set(id,def);const hostDef=id==="owner:1345"?def:sample??{...catalog.get("fixture.human.diplomat")!,id:"fixture.recovery-host",identityKey:"fixture.recovery-host",printedCost:7,printedMarks:{},behaviorRefsByRuleset:{}};catalog.set(hostDef.id,hostDef);const host=injectCard(e,NARN,hostDef,"support"),source=id==="owner:1345"?host:injectCard(e,HUMAN,def,"support");source.attachedTo=["owner:892","owner:1345"].includes(id)?null:host.id;if(id==="owner:892")e["moveZone"](source,"hand");if(id==="owner:892"){host.neutralized=true;host.neutralizedAtTurn=e.state.turn-1;}return {e,source,host,catalog};}
export function clearPending(e:Engine){e.state.pending=null;}

export {HUMAN,NARN,must,command,chooseAction,conflictFor,injectCard,factionOf};

export function probeRecoveryConstraint(def:import("@b5/rules-api").CardDefinition,sample?:import("@b5/rules-api").CardDefinition){
 const r=setup(def.id,sample),{e,host,source,catalog}=r;
 if(def.id==="owner:892"){
  must(chooseAction(e,HUMAN,`play:${source.id}`));if(e.state.pending?.resume.flow==="target"){const p=e.state.pending;must(command(e,HUMAN,"submitChoice",{decisionId:p.decisionId,optionIds:[host.id]}));}expect(e.state.instances[host.id].zone).toBe("innerCircle");expect(e.state.instances[host.id].neutralized).toBe(true);
 }else if(def.id==="owner:435"){
  expect(e["hostReadyingBlocked"](host)).toBe(true);const cost=catalog.get(host.definitionId)!.printedCost,options=e["recoveryReleaseOptions"](NARN);if(cost===null)expect(options).toEqual([]);else{expect(options.some(o=>o.id.endsWith(":return"))).toBe(Math.ceil(cost/2)<=40);if(Math.ceil(cost/2)<=40){must(chooseAction(e,NARN,options.find(o=>o.id.endsWith(":return"))!.id));expect(factionOf(e,NARN).appliedInfluence).toBe(Math.ceil(cost/2));expect(source.zone).toBe("hand");}}
 }else if(def.id==="owner:1503"){
  host.marks.destiny=3;const total=e["markTotal"](host,"destiny");expect(e["hostReadyInfluenceCost"](host)).toBe(total);if(!sample){must(chooseAction(e,NARN,e["recoveryReleaseOptions"](NARN)[0].id));expect(e["markTotal"](host,"destiny")).toBe(1);expect(source.zone).toBe("discard");}
 }else if(def.id==="owner:560"){
  const value=currentAbility(e.state,host,catalog.get(host.definitionId)!,"diplomacy",catalog),conflict=conflictFor(e,host.id);conflict.commitments=[];expect(e["futilityParticipationCost"](host,"diplomacy")).toBe(value);if(e["canParticipate"](host,conflict,"support")){must(chooseAction(e,NARN,`support:${host.id}:${conflict.id}`));expect(factionOf(e,NARN).appliedInfluence).toBe(value);expect(conflict.commitments.some(c=>c.instanceId===host.id)).toBe(true);}source.suppressed=true;expect(e["futilityParticipationCost"](host,"diplomacy")).toBe(0);
 }else{
  host.normalDamage=1;must(chooseAction(e,NARN,`heal:${host.id}`));expect(host.normalDamage).toBe(0);expect(factionOf(e,NARN).appliedInfluence).toBe(1);
 }
 const clone=new Engine(e.state.matchId,e.state.manifest,[],1,e["deps"],JSON.parse(JSON.stringify(e.snapshot())));for(const seat of [HUMAN,NARN,"spectator"])expect(clone.project(seat)).toEqual(e.project(seat));return r;
}
