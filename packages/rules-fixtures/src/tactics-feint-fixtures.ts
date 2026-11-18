import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {currentAbility} from "@b5/engine-kernel";
import {getBehavior} from "@b5/card-behaviors";
import {serviceSetup,put,declare,action,settle,pick,HUMAN,NARN,chooseAction} from "./ongoing-twenty-fixtures";
import {serviceRestart} from "./finite-services-five-fixtures";

export function feintSetup(){
  const s=serviceSetup("owner:504");
  s.catalog.set("owner:504",{...s.catalog.get("owner:504")!,behaviorRefsByRuleset:{"published-original-v1":"event.feint"}});
  return s;
}
export function runFeint(s:ReturnType<typeof feintSetup>,restart=false,peer?:CardDefinition){
  const original=put(s,HUMAN,s.make("feint-original","conflict",{},[],"conflict.diplomacy"),"hand");
  const c=declare(s,original.id,restart);
  const actual=peer?.primaryType==="conflict"?put(s,HUMAN,peer,"hand"):undefined;
  const sheridanDefinition=Array.from(s.catalog.values()).find(d=>getBehavior(d.behaviorRefsByRuleset["published-original-v1"])?.character?.initiateHandConflictExtra)!;
  const sheridan=put(s,HUMAN,sheridanDefinition,"innerCircle");
  const revealed=actual??original,paid=s.seat.appliedInfluence,ordinal=s.engine["actionChanceOrdinal"](HUMAN);
  action(s,`play:${s.subjectId}`);
  settle(s,restart,c.id,revealed.id);
  expect(s.seat.appliedInfluence-paid).toBe(3*ordinal);
  expect(s.engine.state.conflicts.find(q=>q.id===c.id)!.status).toBe("canceled");
  expect(s.engine.state.instances[original.id].zone).toBe("hand");
  const duty=s.engine.state.feintDuties!.at(-1)!;
  expect(duty.cardId).toBe(revealed.id);
  expect(s.engine.state.instances[revealed.id].revealedHandKey).toBe(s.engine.state.instances[revealed.id].secretKey);
  const forced=s.engine["feintSheridans"](HUMAN);
  if(!forced.length){
    expect(actual).toBeDefined();
    expect(s.engine.state.instances[actual!.id].zone).toBe("hand");
    expect(duty.conflictId).toBeUndefined();
    return s;
  }
  expect(chooseAction(s.engine,HUMAN,"pass").ok).toBe(false);
  action(s,`activate:${sheridan.id}`);
  settle(s,restart,`declare:${revealed.id}`);
  const created=s.engine.state.conflicts.find(q=>q.id===s.engine.state.feintDuties!.at(-1)!.conflictId)!;
  expect(created.cardInstanceId).toBe(revealed.id);
  expect(s.engine.state.instances[sheridan.id].rotated).toBe(true);
  if(actual)return s;
  let participant=put(s,HUMAN,peer??s.make("feint-supporter","character",{diplomacy:4}));
  if(!s.engine["canParticipate"](participant,created,"support")){
    expect(chooseAction(s.engine,HUMAN,`support:${participant.id}:${created.id}`).ok).toBe(false);
    s.engine["removeInstance"](participant,"removed");
    participant=put(s,HUMAN,s.make("feint-support-witness","character",{diplomacy:4}));
  }
  const definition=s.catalog.get(participant.definitionId)!,before=currentAbility(s.engine.state,participant,definition,"diplomacy",s.catalog);
  action(s,`support:${participant.id}:${created.id}`);settle(s,restart);
  const committed=s.engine.state.conflicts.find(c=>c.id===created.id)!.commitments.some(e=>e.instanceId===participant.id&&e.role==="support");
  expect(currentAbility(s.engine.state,s.engine.state.instances[participant.id],definition,"diplomacy",s.catalog)).toBe(before+(committed?5:0));
  if(!committed){
    const witness=put(s,HUMAN,s.make("feint-first-real-participant","character",{diplomacy:4}));
    action(s,`support:${witness.id}:${created.id}`);settle(s,restart);
    expect(s.engine.state.conflicts.find(c=>c.id===created.id)!.feintFirst?.id).toBe(witness.id);
    expect(currentAbility(s.engine.state,s.engine.state.instances[witness.id],s.catalog.get(witness.definitionId)!,"diplomacy",s.catalog)).toBe(9);
  }
  if(!peer){
    expect(currentAbility(s.engine.state,s.engine.state.instances[participant.id],definition,"psi",s.catalog)).toBe(0);
    expect(currentAbility(s.engine.state,s.engine.state.instances[participant.id],definition,"military",s.catalog)).toBe(0);
  }
  const other=put(s,HUMAN,s.make("feint-later-supporter","character",{diplomacy:3}));
  const laterBefore=currentAbility(s.engine.state,other,s.catalog.get(other.definitionId)!,"diplomacy",s.catalog);
  action(s,`support:${other.id}:${created.id}`);settle(s,restart);
  expect(currentAbility(s.engine.state,s.engine.state.instances[other.id],s.catalog.get(other.definitionId)!,"diplomacy",s.catalog)).toBe(laterBefore);
  return s;
}
export function probeFeint(d:CardDefinition,peer?:CardDefinition){return runFeint(feintSetup(),false,peer);}
export function propertyFeint(d:CardDefinition){
  const s=feintSetup(),before=s.engine.snapshot();runFeint(s);
  const after={state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)};
  s.engine.restore(before);runFeint(s);
  expect({state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)}).toEqual(after);
  serviceRestart(s);expect(s.engine.project(HUMAN)).toEqual(after.h);
}
