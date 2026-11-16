import {finishDiscardChoices} from "./discard-integration-fixtures";
import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,conflictFor,injectCard} from "./power-basis-card-fixtures";
import {command} from "./helpers";
export const growthRefs:Record<string,string>={"owner:193":"character.captain-daniels","owner:562":"character.gkar-enlightened","owner:728":"character.jason-ironheart","owner:825":"character.lord-mollari","owner:928":"character.mister-allan"};
export const growthIds=Object.keys(growthRefs);
export function growthSetup(id="owner:193"){
 const s=powerSetup(id,["owner:562","owner:825","owner:928"].includes(id)?"hand":"support");for(const [key,ref]of Object.entries(growthRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});s.subject.marks={};s.seat.influenceRating=15;s.other.influenceRating=14;
 const prior=injectCard(s.engine,HUMAN,s.catalog.get(id==="owner:562"?"owner:566":id==="owner:825"?"owner:818":"owner:1720")!,"innerCircle");prior.marks={};
 if(id==="owner:562")prior.printedDelta.psi=1;if(id==="owner:825")prior.marks.shadow=3;
 const location=injectCard(s.engine,HUMAN,s.catalog.get("fixture.location.human-outpost")??[...s.catalog.values()].find(d=>d.primaryType==="location" && d.coverageByRuleset["published-original-v1"]==="enabled")!,"support");
 const conflict=conflictFor(s.engine,s.host.id);conflict.initiatorSeat=NARN;conflict.targetFactionSeat=HUMAN;conflict.commitments=[];conflict.automaticOpposition=0;
 return {...s,definition:s.catalog.get(id)!,get subject(){return s.engine.state.instances[s.subject.id];},get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!;},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!;},get prior(){return s.engine.state.instances[prior.id];},get location(){return s.engine.state.instances[location.id];},get conflict(){return s.engine.state.conflicts.find(c=>c.id===conflict.id)!;}};
}
export type GrowthSetup=ReturnType<typeof growthSetup>;
export function enterGrowth(s:GrowthSetup){if(["owner:562","owner:825","owner:928"].includes(s.definition.id)){must(chooseAction(s.engine,HUMAN,`replace:${s.prior.id}:${s.subject.id}`));finishDiscardChoices(s.engine);}}
export function growReady(s:GrowthSetup){s.engine.state.phase="ready";s.engine["applyReadyEffects"]();}
export function offerDaniels(s:GrowthSetup){s.engine.state.phase="resolution";s.engine.state.resolvingConflictId=s.conflict.id;expect(s.engine["promptResolutionCharacterOpposition"](s.conflict)).toBe(true);}
export function snapshotGrowth(s:GrowthSetup){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of [HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export function probeGrowth(definition:CardDefinition,peer?:CardDefinition){const s=growthSetup(definition.id);let attachment,standalone;if(peer && ["owner:562","owner:825","owner:928"].includes(definition.id) && ["enhancement","aftermath","contingency"].includes(peer.primaryType)){const sampled=injectCard(s.engine,peer.primaryType==="enhancement" && !peer.subtypes.some(t=>t.toLowerCase()==="character")?NARN:HUMAN,peer,"support");if(peer.primaryType==="enhancement" && !peer.subtypes.some(t=>t.toLowerCase()==="character")){standalone=sampled;standalone.controllerSeat=NARN;if(peer.subtypes.some(t=>t.toLowerCase()==="global"))standalone.uncontrolledGlobal=true;}else{attachment=sampled;attachment.attachedTo=s.prior.id;}}
 enterGrowth(s);
 if(standalone){expect(standalone.zone).toBe(peer!.id==="owner:1510"?"discard":"support");expect(standalone.attachedTo).toBeNull();}
 if(attachment){const transferred=definition.id==="owner:928"?peer!.primaryType==="enhancement":peer!.primaryType!=="contingency";const live=s.engine.state.instances[attachment.id];expect(live.zone).toBe(transferred?"support":"discard");if(transferred){expect(live.attachedTo).toBe(s.subject.id);s.engine["removeInstance"](live,"discard");s.engine["reconcileReplacementTreatments"]();}}
 if(definition.id==="owner:193"){if(peer?.primaryType==="location")injectCard(s.engine,HUMAN,peer,"support");offerDaniels(s);const count=Object.values(s.engine.state.instances).filter(c=>c.controllerSeat===HUMAN && ["support","innerCircle"].includes(c.zone) && s.catalog.get(c.definitionId)!.primaryType==="location").length;must(play(s.engine,HUMAN,"accept"));expect(s.conflict.strengthAdjustments?.at(-1)?.amount).toBe(count);expect(s.subject.rotated).toBe(false);expect(s.conflict.commitments).toEqual([]);}
 if(definition.id==="owner:562"){expect(s.subject.neutralized).toBe(true);expect(s.subject.rotated).toBe(true);expect(s.engine["markTotal"](s.subject,"strife")).toBe(0);}
 if(definition.id==="owner:825")expect(currentAbility(s.engine.state,s.subject,s.definition,"leadership",s.catalog)).toBe(3);
 if(definition.id==="owner:928")expect(currentAbility(s.engine.state,s.subject,s.definition,"diplomacy",s.catalog)).toBe(2);
 if(definition.id==="owner:728"){growReady(s);expect(currentAbility(s.engine.state,s.subject,s.definition,"psi",s.catalog)).toBe(12);}
 snapshotGrowth(s);return s;
}
export {HUMAN,NARN,must,play,chooseAction,injectCard,command,currentAbility};
