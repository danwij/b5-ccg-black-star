import {expect} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition} from "@b5/rules-api";
import {tacticalSetup,actionModifier,chooseModifier,HUMAN,NARN,must,restartModifier,injectCard} from "./tactical-events-five-fixtures";
import {modifierPeerState,settleModifier} from "./conflict-modifiers-five-fixtures";
export {actionModifier,chooseModifier,HUMAN,NARN,must,restartModifier,injectCard};
export const recoveryBatchIds=["owner:632","owner:1015","owner:1033","owner:1246","owner:1563"];
export function recoverySetup(id:string){const s=tacticalSetup(id);s.host.marks.conspiracy=12;
 if(id==="owner:632"){s.fleet.controllerSeat=HUMAN;s.engine["markNeutralized"](s.fleet);s.fleet.severeDamage=2;s.targetId=s.fleetId;}
 if(id==="owner:1015"){s.engine["moveZone"](s.own,"innerCircle");const incomingDefinition={...s.catalog.get(s.own.definitionId)!,id:"fixture.recovery.incoming",identityKey:"fixture.recovery.incoming",name:"Recovery Recruited Officer"};s.catalog.set(incomingDefinition.id,incomingDefinition);const incoming=injectCard(s.engine,HUMAN,incomingDefinition,"hand");must(actionModifier(s,`sponsor:${incoming.id}`));for(let n=0;n<12;n++){const p=s.engine.state.pending;if(!p||p.kind==="action")break;if(p.options.some(o=>o.id===s.ownId))must(chooseModifier(s,s.ownId));else if(p.options.some(o=>o.id==="decline"))must(chooseModifier(s,"decline"));else must(chooseModifier(s,p.options[0].id));}expect(s.own.rotated).toBe(true);}
 if(id==="owner:1246"){for(const c of Object.values(s.engine.state.instances))if(c.controllerSeat===HUMAN&&c.zone==="agenda")s.engine["removeInstance"](c,"discard");const agenda=injectCard(s.engine,HUMAN,s.catalog.get("owner:91")!,"discard");s.targetId=agenda.id;}
 if(id==="owner:1563"){s.conflict.initiatorSeat=HUMAN;must(actionModifier(s,`oppose:${s.targetId}:${s.conflictId}`,NARN));settleModifier(s);}
 return s;}
export type RecoverySetup=ReturnType<typeof recoverySetup>;
export function settleRecovery(s:RecoverySetup,restart=false,payReturn=false,recycle=false){for(let n=0;n<80;n++){const p=s.engine.state.pending;if(!p||p.kind==="action"||p.kind==="aftermath")break;if(restart)restartModifier(s);let id:string|string[];
 if(p.resume.flow==="recovery-plan"){const plans=p.resume.plans as Array<{targetId:string;payerId?:string;mode:string}>;const target=s.definition.id==="owner:1015"||s.definition.id==="owner:1033"?s.ownId:s.targetId;const index=plans.findIndex(q=>q.targetId===target&&(!q.payerId||q.payerId===s.ownId));expect(index).toBeGreaterThanOrEqual(0);id=String(index);}
 else if(p.resume.flow==="recovery-payment")id=payReturn?"pay":"decline";else if(p.resume.flow==="recovery-marks")id=p.options.slice(0,Number(p.resume.count)).map(o=>o.id);else if(p.resume.flow==="recovery-recycle")id=recycle?"purge":"decline";else if(p.resume.flow==="ready-action-cost")id="pay";else if(p.resume.flow==="event-rotation-cost")id=s.hostId;
 else {const old=s.engine.state.pending;settleModifier(s,restart);if(s.engine.state.pending===old)break;continue;}must(chooseModifier(s,id));}return s;}
export function runRecovery(s:RecoverySetup,restart=false,payReturn=false,recycle=false){const before=s.seat.appliedInfluence,conspiracy=s.host.marks.conspiracy??0,severe=s.target.severeDamage,printedMilitary=s.catalog.get(s.target.definitionId)!.printedAbilities.military??0;must(actionModifier(s,`play:${s.subject.id}`));settleRecovery(s,restart,payReturn,recycle);
 if(s.definition.id==="owner:632"){expect(s.target.neutralized).toBe(false);expect(s.target.severeDamage).toBe(0);expect(s.target.normalDamage).toBe(printedMilitary+severe);expect(s.own.leaderOf).toBe(s.targetId);expect(s.own.rotated).toBe(true);}
 else if(s.definition.id==="owner:1015"){expect(s.own.rotated).toBe(false);expect(s.subject.zone).toBe(recycle?"hand":"discard");}
 else if(s.definition.id==="owner:1033"){expect(s.own.zone).toBe("innerCircle");expect(s.own.rotated).toBe(false);expect(s.host.marks.conspiracy).toBe(conspiracy-Math.ceil(s.catalog.get(s.own.definitionId)!.printedCost!/3));}
 else if(s.definition.id==="owner:1246"){expect(s.target.zone).toBe("agenda");expect(s.target.lastEntryMethod).toBe("sponsor");expect(s.host.rotated).toBe(true);}
 else {expect(s.conflict.commitments.find(e=>e.instanceId===s.targetId)!.role).toBe("support");expect(s.conflict.commitments.find(e=>e.instanceId===s.targetId)!.sideSeat).toBe(HUMAN);expect(s.host.marks.conspiracy).toBe(conspiracy-7);}
 expect(s.seat.appliedInfluence-before).toBe((s.definition.id==="owner:1015"?5:s.definition.id==="owner:1246"?10:0)+(payReturn?5:0));if(payReturn)expect(s.engine.state.endTurnEventReturns!.at(-1)!.handOnly).toBe(true);return s;
}
export function propertyRecoveryBatch(d:CardDefinition){const s=recoverySetup(d.id),e=s.engine,before=e.snapshot();runRecovery(s);const after={state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)};e.restore(before);s.engine=e;runRecovery(s);expect({state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)}).toEqual(after);restartModifier(s);expect(s.engine.project(HUMAN)).toEqual(after.h);expect(s.engine.project(NARN)).toEqual(after.n);}
export function probeRecoveryBatch(d:CardDefinition,peer?:CardDefinition){const s=recoverySetup(d.id);if(!peer)return runRecovery(s);const p=injectCard(s.engine,d.id==="owner:1563"?NARN:HUMAN,peer,"support");p.faceDown=false;
 if(d.id==="owner:632"&&peer.primaryType==="fleet"){s.engine["markNeutralized"](p);p.severeDamage=2;s.targetId=p.id;return runRecovery(s);}
 if(d.id==="owner:632"&&peer.primaryType==="character"){s.target.severeDamage=0;const spec=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.character;if((peer.printedAbilities.leadership??0)>0&&!(spec?.cannotLeadFleetNames??[]).includes(s.catalog.get(s.target.definitionId)!.name)){s.ownId=p.id;return runRecovery(s);}expect(s.engine["recoveryEventPlans"](HUMAN,s.subject,"heroic").some(q=>q.payerId===p.id)).toBe(false);return runRecovery(s);}
 if(d.id==="owner:1033"&&peer.primaryType==="character"){const spec=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.character;if(peer.printedCost!==null&&!peer.startingAmbassador&&!spec?.cannotPromote&&!spec?.cannotInnerCircle){s.ownId=p.id;const marks=s.host.marks.conspiracy??0;must(actionModifier(s,`play:${s.subject.id}`));settleRecovery(s);expect(p.zone).toBe("innerCircle");expect(s.host.marks.conspiracy).toBe(marks-Math.max(0,Math.ceil(peer.printedCost/3)-(peer.boldTraits.some(t=>/Nightwatch/i.test(t))?1:0)));return s;}expect(s.engine["recoveryEventPlans"](HUMAN,s.subject,"position").some(q=>q.targetId===p.id)).toBe(false);return runRecovery(s);}
 if(d.id==="owner:1563"&&peer.primaryType==="character"){s.conflict.commitments=s.conflict.commitments.filter(e=>e.instanceId!==s.targetId);const ability=Object.entries(peer.printedAbilities).filter(([a,n])=>a!=="military"&&n!>0).sort((a,z)=>z[1]!-a[1]!)[0]?.[0] as "diplomacy"|"intrigue"|"psi"|"leadership"|undefined;if(!ability){expect(s.engine["recoveryEventPlans"](HUMAN,s.subject,"triple").some(q=>q.targetId===p.id)).toBe(false);return runRecovery(recoverySetup(d.id));}s.conflict.type=ability;s.targetId=p.id;s.conflict.commitments.push({instanceId:p.id,entryGeneration:p.entryGeneration,seatId:NARN,sideSeat:NARN,role:"oppose",sourceAbility:ability,asAbility:ability});must(actionModifier(s,`play:${s.subject.id}`));settleRecovery(s);expect(s.conflict.commitments.find(e=>e.instanceId===p.id)!.role).toBe("support");return s;}
 if(d.id==="owner:1246"&&peer.primaryType==="agenda"){
  const major=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.agenda?.major??false;
  if(!major){s.engine["moveZone"](p,"agenda");expect(s.engine["eventPlayLegal"](HUMAN,s.subject)).toBe(false);return runRecovery(recoverySetup(d.id));}
  s.engine["moveZone"](p,"discard");
  if(peer.printedRace==="Drakh"&&!s.seat.drakh){
    // Return to Ideals sponsors normally; a Human faction cannot sponsor this Drakh agenda.
    const checkpoint=s.engine.snapshot(),witnessId=s.targetId,paid=s.seat.appliedInfluence,rotated=s.host.rotated;
    for(const card of Object.values(s.engine.state.instances))if(card.ownerSeat===HUMAN&&card.zone==="discard"&&card.id!==p.id&&s.catalog.get(card.definitionId)!.primaryType==="agenda")s.engine["moveZone"](card,"removed");
    expect(actionModifier(s,`play:${s.subject.id}`).ok).toBe(false);
    expect(s.seat.appliedInfluence).toBe(paid);expect(s.host.rotated).toBe(rotated);
    expect(s.engine.state.instances[p.id].zone).toBe("discard");expect(s.subject.zone).toBe("hand");
    s.engine.restore(checkpoint);s.targetId=witnessId;
    runRecovery(s);
    expect(s.engine.state.instances[p.id].zone).toBe("discard");expect(s.engine.state.instances[p.id].definitionId).toBe(peer.id);
    return s;
  }
  s.targetId=p.id;return runRecovery(s);
 }
 if(d.id==="owner:1015"&&peer.primaryType==="aftermath"){const a=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.aftermath;if(a&&["character","controlled-character","any-participant"].includes(a.target??"")){p.attachedTo=s.ownId;s.own.rotated=false;must(actionModifier(s,`play:${s.subject.id}`));const pending=s.engine.state.pending;if(pending?.resume.flow==="recovery-plan"){const plans=pending.resume.plans as Array<{targetId:string}>;must(chooseModifier(s,String(plans.findIndex(q=>q.targetId===p.id))));}settleRecovery(s);expect(p.zone).toBe("discard");expect(s.subject.zone).toBe("discard");return s;}}
 if(d.id==="owner:1015"){expect(s.engine["recoveryEventPlans"](HUMAN,s.subject,"not-dead").some(plan=>plan.targetId===p.id)).toBe(false);}
 if(peer.primaryType==="conflict"){s.conflict.cardInstanceId=p.id;s.conflict.revealedCardId=peer.id;}
 const preserved=modifierPeerState(p);runRecovery(s);expect(modifierPeerState(p)).toBe(preserved);return s;
}
