import {expect} from "vitest";
import {Engine} from "@b5/engine-kernel";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition} from "@b5/rules-api";
import {modifierSetup,modifierPeerState,actionModifier,chooseModifier,restartModifier,settleModifier,HUMAN,NARN,injectCard,must} from "./conflict-modifiers-five-fixtures";
export {actionModifier,chooseModifier,restartModifier,HUMAN,NARN,injectCard,must};
export const tacticalEventIds=["owner:168","owner:655","owner:1196","owner:776","owner:648"];
export function tacticalSetup(id:string){const s=modifierSetup(id),e=s.engine;
 const ownDefinition={...s.catalog.get("fixture.human.officer")!,id:"fixture.tactical.actor",identityKey:"fixture.tactical.actor",name:"Tactical Actor",identityClass:"multiple" as const,printedAbilities:{diplomacy:8,intrigue:8,leadership:8,psi:8}};
 const enemyDefinition={...ownDefinition,id:"fixture.tactical.target",identityKey:"fixture.tactical.target",name:"Tactical Target",printedRace:"Narn",printedAbilities:{diplomacy:20,intrigue:2,leadership:2,psi:2}};
 s.catalog.set(ownDefinition.id,ownDefinition);s.catalog.set(enemyDefinition.id,enemyDefinition);s.ownId=injectCard(e,HUMAN,ownDefinition,"support").id;s.targetId=injectCard(e,NARN,enemyDefinition,"support").id;
 s.conflict.commitments=[];s.conflict.initiatorSeat=NARN;s.conflict.targetFactionSeat=HUMAN;
 if(id==="owner:168"){s.target.leaderOf=s.fleetId;s.target.rotated=true;}
 if(id==="owner:655"){must(actionModifier(s,`support:${s.ownId}:${s.conflictId}`));settleModifier(s);}
 if(id==="owner:1196"){const weak={...enemyDefinition,id:"fixture.tactical.weak",identityKey:"fixture.tactical.weak",printedAbilities:{diplomacy:1}};s.catalog.set(weak.id,weak);const victim=injectCard(e,NARN,weak,"support");s.conflict.commitments.push({instanceId:victim.id,entryGeneration:victim.entryGeneration,seatId:NARN,sideSeat:NARN,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"});must(actionModifier(s,`attack:${s.ownId}:${victim.id}:${s.conflictId}`));settleModifier(s);}
 if(id==="owner:655"||id==="owner:1196"){s.conflict.commitments.push({instanceId:s.targetId,entryGeneration:s.target.entryGeneration,seatId:NARN,sideSeat:NARN,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"});s.target.rotated=true;}
 return s;}
export type TacticalSetup=ReturnType<typeof tacticalSetup>;
export function settleTactical(s:TacticalSetup,restart=false){for(let n=0;n<60;n++){const p=s.engine.state.pending;if(!p||p.kind==="action"||p.kind==="aftermath")break;if(restart)restartModifier(s);let id:string|string[];
 if(p.resume.flow==="tactical-plan"){const plans=p.resume.plans as Array<{attackerId:string;targetId:string}>;const index=plans.findIndex(q=>q.targetId===(s.definition.id==="owner:648"?NARN:s.targetId)&&(s.definition.id==="owner:648"||q.attackerId===s.ownId));expect(index).toBeGreaterThanOrEqual(0);id=String(index);}
 else if(p.resume.flow==="dragon-rotations")id=[s.targetId];else if(p.resume.flow==="special-attack-ability")id=p.options[0].id;else if(p.resume.flow==="attack-ability")id=p.options[0].id;else if(p.resume.flow==="character-ability-use")id=p.options[0].id;
 else {const old=s.engine.state.pending;settleModifier(s,restart);if(s.engine.state.pending===old)break;continue;}must(chooseModifier(s,id));}return s;}
export function runTactical(s:TacticalSetup,restart=false){const before=s.seat.appliedInfluence,damage=s.own.normalDamage;must(actionModifier(s,`play:${s.subject.id}`));settleTactical(s,restart);expect(s.subject.zone).toBe("discard");expect(s.seat.appliedInfluence-before).toBe(s.definition.printedCost);
 if(s.definition.id==="owner:648"){expect(s.target.rotated).toBe(true);expect(s.mage.rotated).toBe(true);}
 else {const history=s.engine.state.attackHistory!.at(-1)!;expect(history.completed).toBe(true);expect(history.attackerId).toBe(s.ownId);expect(history.targetId).toBe(s.targetId);expect(history.damage).toBe(8-damage);expect(s.own.rotated).toBe(true);if(s.definition.id==="owner:168"||s.definition.id==="owner:776")expect(s.conflict.commitments.some(e=>e.instanceId===s.ownId)).toBe(false);if(s.definition.id==="owner:655"){expect(s.conflict.commitments.some(e=>e.instanceId===s.ownId&&e.role==="participant")).toBe(true);expect(s.conflict.commitments.some(e=>e.instanceId===s.ownId&&(e.role==="support"||e.role==="oppose"))).toBe(false);}}
 return s;}
export function propertyTacticalEvent(d:CardDefinition){const s=tacticalSetup(d.id),e=s.engine,before=e.snapshot();runTactical(s);const after={state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)};e.restore(before);s.engine=e;runTactical(s);expect({state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)}).toEqual(after);restartModifier(s);expect(s.engine.project(HUMAN)).toEqual(after.h);expect(s.engine.project(NARN)).toEqual(after.n);}
export function probeTacticalEvent(d:CardDefinition,peer?:CardDefinition){const s=tacticalSetup(d.id);if(!peer)return runTactical(s);const p=injectCard(s.engine,NARN,peer,"support");p.faceDown=false;
 if(peer.primaryType==="character"&&d.id==="owner:648"){s.targetId=p.id;runTactical(s);expect(p.rotated).toBe(true);return s;}
 if(peer.primaryType==="character"&&d.id==="owner:168"){p.leaderOf=s.fleetId;p.rotated=true;s.targetId=p.id;const historyCount=s.engine.state.attackHistory?.length??0;must(actionModifier(s,`play:${s.subject.id}`));settleTactical(s);expect(s.engine.state.attackHistory).toHaveLength(historyCount+1);expect(s.engine.state.attackHistory!.at(-1)!.damage).toBe(8);expect(s.engine.state.attackHistory!.at(-1)!.targetId).toBe(p.id);return s;}
 if(peer.primaryType==="character"&&["owner:655","owner:1196"].includes(d.id)){s.targetId=p.id;s.conflict.commitments.push({instanceId:p.id,entryGeneration:p.entryGeneration,seatId:NARN,sideSeat:NARN,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"});const damage=s.own.normalDamage;must(actionModifier(s,`play:${s.subject.id}`));settleTactical(s);expect(s.engine.state.attackHistory!.at(-1)!.damage).toBe(8-damage);expect(s.engine.state.attackHistory!.at(-1)!.targetId).toBe(p.id);return s;}
 if(peer.primaryType==="character"&&d.id==="owner:776"){s.targetId=p.id;must(actionModifier(s,`play:${s.subject.id}`));settleTactical(s);expect(s.engine.state.attackHistory!.at(-1)!.targetId).toBe(p.id);expect(s.engine.state.attackHistory!.at(-1)!.damage).toBe(8);return s;}
 if(peer.primaryType==="fleet"&&d.id==="owner:168"){s.target.leaderOf=p.id;runTactical(s);expect(s.target.leaderOf).toBe(p.id);return s;}
 if(peer.primaryType==="fleet"&&d.id==="owner:648"){const before=s.engine["dragonCount"](HUMAN);p.controllerSeat=HUMAN;expect(s.engine["dragonCount"](HUMAN)).toBe(before+(peer.boldTraits.some(t=>/Techno-mage/i.test(t))?1:0));runTactical(s);return s;}
 if(peer.primaryType==="fleet"&&["owner:655","owner:1196","owner:776"].includes(d.id)){s.conflict.commitments.push({instanceId:p.id,entryGeneration:p.entryGeneration,seatId:NARN,sideSeat:NARN,role:"support",sourceAbility:"military",asAbility:"military"});const kind=d.id==="owner:655"?"hostile":d.id==="owner:1196"?"rampage":"lashing";expect(s.engine["tacticalEventPlans"](HUMAN,s.subject,kind).some(plan=>plan.targetId===p.id)).toBe(false);return runTactical(s);}
 const preserved=modifierPeerState(p);if(peer.primaryType==="conflict"){s.conflict.cardInstanceId=p.id;s.conflict.revealedCardId=peer.id;}
 runTactical(s);expect(modifierPeerState(p)).toBe(preserved);return s;
}
