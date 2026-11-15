import {expect} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition} from "@b5/rules-api";
import {modifierPeerState,modifierSetup,actionModifier,chooseModifier,settleModifier,restartModifier,HUMAN,NARN,must,injectCard,type ModifierSetup} from "./conflict-modifiers-five-fixtures";
export {actionModifier,chooseModifier,restartModifier,HUMAN,NARN,must,injectCard};
export const tacticIds=["owner:225","owner:1671","owner:99","owner:868","owner:1125"];
export function tacticSetup(id:string){const s=modifierSetup(id);s.conflict.type="diplomacy";s.conflict.initiatingCardTraits=["Babylon 4."];
 if(id==="owner:1671"){const d=[...s.catalog.values()].find(d=>getBehavior(d.behaviorRefsByRuleset["published-original-v1"])?.conflict?.originalRaceCharactersOnly)!;s.conflict.behaviorId=d.behaviorRefsByRuleset["published-original-v1"];s.conflict.initiatorSeat=NARN;}
 if(id==="owner:1125")s.conflict.initiatorSeat=HUMAN;
 if(id==="owner:225"||id==="owner:99"){must(actionModifier(s,`support:${s.own.id}:${s.conflict.id}`));settleModifier(s);if(id==="owner:99"){s.engine["markNeutralized"](s.own);s.own.severeDamage=2;}}
 return s;}
export function settleTactic(s:ModifierSetup,restart=false){for(let i=0;i<60;i++){const p=s.engine.state.pending;if(!p||p.kind==="action"||p.kind==="aftermath")break;if(restart)restartModifier(s);
 if(p.resume.flow==="participant-tactic-target"){const plans=p.resume.plans as Array<{targetId:string}>;must(chooseModifier(s,String(plans.findIndex(q=>q.targetId===(s.definition.id==="owner:868"?s.targetId:s.ownId)))));}
 else if(p.resume.flow==="participant-tactic-ability")must(chooseModifier(s,"0"));else if(p.resume.flow==="allow-tension")must(chooseModifier(s,"decline"));else if(p.resume.flow==="ready-action-cost")must(chooseModifier(s,"pay"));else{const before=s.engine.state.pending;settleModifier(s,restart);if(s.engine.state.pending===before)break;}}
 return s;}
export function playTactic(s:ModifierSetup,restart=false){must(actionModifier(s,`play:${s.subject.id}`));settleTactic(s,restart);expect(s.subject.zone).toBe("discard");return s;}
export function runTactic(s:ModifierSetup,restart=false){const id=s.definition.id,prior=s.seat.appliedInfluence;
 if(id==="owner:1671")expect(s.engine["canParticipate"](s.own,s.conflict,"support")).toBe(false);
 playTactic(s,restart);
 if(id==="owner:225"){expect(s.own.rotated).toBe(false);expect(s.seat.appliedInfluence-prior).toBe(2);expect(s.engine["contribution"](s.conflict.commitments.find(e=>e.instanceId===s.ownId)!,s.conflict)).toBe(0);expect(s.engine["canParticipate"](s.own,s.conflict,"support")).toBe(false);expect(s.conflict.commitments.some(e=>e.instanceId===s.ownId)).toBe(true);}
 else if(id==="owner:1671"){must(actionModifier(s,`support:${s.ownId}:${s.conflict.id}`));settleTactic(s,restart);expect(s.conflict.commitments.find(e=>e.instanceId===s.ownId)!.role).toBe("support");expect(s.seat.appliedInfluence-prior).toBe(2);}
 else if(id==="owner:99"){expect(s.own.neutralized).toBe(false);expect(s.own.severeDamage+s.own.normalDamage).toBe(0);const entry=s.conflict.commitments.find(e=>e.instanceId===s.ownId)!;s.engine.state.phase="action";const amount=s.engine["contribution"](entry,s.conflict);s.engine.state.phase="resolution";expect(s.engine["contribution"](entry,s.conflict)).toBe(amount*2);s.engine["expireEndOfTurn"]();expect(s.own.zone).toBe("removed");expect(s.seat.appliedInfluence-prior).toBe(6);}
 else if(id==="owner:868"){expect(s.target.rotated).toBe(false);const entry=s.conflict.commitments.find(e=>e.instanceId===s.targetId)!;expect(entry.role).toBe("participant");expect(s.engine["contribution"](entry,s.conflict)).toBe(0);expect(s.engine["commitmentContests"](entry)).toBe(true);must(actionModifier(s,`support:${s.targetId}:${s.conflict.id}`,NARN));settleTactic(s,restart);expect(s.target.rotated).toBe(true);expect(s.conflict.commitments.filter(e=>e.instanceId===s.targetId)).toHaveLength(2);}
 else{expect(s.own.rotated).toBe(true);expect(s.conflict.commitments.find(e=>e.instanceId===s.ownId)!.role).toBe("support");expect(s.own.aftermathBans).toHaveLength(1);expect(s.seat.appliedInfluence-prior).toBe(Math.ceil(s.catalog.get(s.own.definitionId)!.printedCost!/2));}
 return s;}
export function propertyTactic(d:CardDefinition){const s=tacticSetup(d.id),e=s.engine,before=e.snapshot();runTactic(s);const after={state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)};e.restore(before);s.engine=e;runTactic(s);expect({state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)}).toEqual(after);restartModifier(s);expect(s.engine.project(HUMAN)).toEqual(after.h);expect(s.engine.project(NARN)).toEqual(after.n);}
export function probeTactic(d:CardDefinition,peer?:CardDefinition){const s=tacticSetup(d.id);if(!peer)return runTactic(s);
 const p=injectCard(s.engine,HUMAN,peer,peer.primaryType==="aftermath"?"hand":"support");p.faceDown=false;const preserved=modifierPeerState(p);
 if(d.id==="owner:225"&&peer.primaryType==="character"){
  s.conflict.commitments.push({instanceId:p.id,entryGeneration:p.entryGeneration,seatId:HUMAN,sideSeat:s.conflict.initiatorSeat,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"});p.rotated=true;const prior=s.seat.appliedInfluence;playTactic(s);expect(s.seat.appliedInfluence-prior).toBe(4);expect(p.rotated).toBe(false);expect(s.own.rotated).toBe(false);expect(s.engine["canParticipate"](p,s.conflict,"support")).toBe(false);return s;
 }
 if(d.id==="owner:99"&&peer.primaryType==="character"){
  s.ownId=p.id;s.conflict.commitments.push({instanceId:p.id,entryGeneration:p.entryGeneration,seatId:HUMAN,sideSeat:s.conflict.initiatorSeat,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"});s.engine["markNeutralized"](p);playTactic(s);expect(p.neutralized).toBe(false);s.engine["expireEndOfTurn"]();expect(p.zone).toBe("removed");return s;
 }
 if(d.id==="owner:868"&&peer.primaryType==="fleet"){const plans=s.engine["participantTacticPlans"](HUMAN,s.subject,"marked");expect(plans.some(q=>q.targetId===p.id)).toBe(false);}
 if(d.id==="owner:1125"&&peer.primaryType==="aftermath"){playTactic(s);expect(s.own.rotated).toBe(true);expect(s.own.aftermathBans).toHaveLength(1);expect(s.conflict.commitments.some(e=>e.instanceId===s.ownId&&e.role==="support")).toBe(true);const spec=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.aftermath;if(spec?.target){s.engine.state.phase="resolution";s.conflict.status="resolved";expect(s.engine["aftermathTargets"](HUMAN,s.conflict,spec.target,spec.requireBoldTrait,spec).some(id=>id===s.ownId)).toBe(false);}return s;}
 runTactic(s);expect(modifierPeerState(p)).toBe(preserved);if(d.id==="owner:1671"&&peer.primaryType==="character"){expect(s.conflict.commitments.some(e=>e.instanceId===p.id)).toBe(false);expect(s.engine["canParticipate"](p,s.conflict,"support")).toBe((peer.printedAbilities.diplomacy??0)>0);}return s;
}
