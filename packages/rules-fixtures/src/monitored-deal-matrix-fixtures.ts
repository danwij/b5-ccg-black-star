import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {monitoredSetup,monitoredNativeSupport,monitoredPlay,HUMAN,NARN,serviceRestart} from "./monitored-deal-native-fixtures";
import {action,settle,chooseAction} from "./ongoing-twenty-fixtures";
import type {ServiceSetup} from "./finite-services-five-fixtures";
export const monitoredDealIds=["owner:936","owner:1148"];
function run(s:ServiceSetup):void {
  if(s.definition.id==="owner:936"){monitoredNativeSupport(false,false,false,s);return;}
  const paid=s.seat.appliedInfluence;
  action(s,`sponsor:${s.subjectId}`);settle(s,false,s.hostId);
  expect(s.seat.appliedInfluence-paid).toBe(8);
  const {monitorId,sourceId}=monitoredPlay(s,true,false,true);
  expect(s.engine.state.instances[monitorId].rotated).toBe(false);
  expect(s.subject.rotated).toBe(false);
  action(s,`activate:${s.subjectId}`);settle(s);
  expect(s.subject.rotated).toBe(true);
  expect(s.engine.state.instances[sourceId].zone).toBe("hand");
}
export function probeMonitoredNative(subject:CardDefinition):void {run(monitoredSetup(subject.id));}
export function probeMonitoredIllegal(subject:CardDefinition):void {
  const s=monitoredSetup(subject.id);
  if(subject.id==="owner:936") {
    for(const card of Object.values(s.engine.state.instances))if(card.controllerSeat===HUMAN&&["support","innerCircle"].includes(card.zone))card.rotated=true;
    const before=structuredClone({cards:s.engine.state.instances,rating:s.seat.influenceRating,applied:s.seat.appliedInfluence});
    expect(chooseAction(s.engine,HUMAN,`play:${s.subjectId}`).ok).toBe(false);
    expect({cards:s.engine.state.instances,rating:s.seat.influenceRating,applied:s.seat.appliedInfluence}).toEqual(before);
  }else {
    action(s,`sponsor:${s.subjectId}`);settle(s,false,s.hostId);
    const before={rotated:s.subject.rotated,applied:s.seat.appliedInfluence};
    expect(chooseAction(s.engine,HUMAN,`activate:${s.subjectId}`).ok).toBe(false);
    expect({rotated:s.subject.rotated,applied:s.seat.appliedInfluence}).toEqual(before);
  }
}
export function propertyMonitoredNative(subject:CardDefinition):void {
  const s=monitoredSetup(subject.id),before=s.engine.snapshot();run(s);
  const after={state:s.engine.snapshot(),own:s.engine.project(HUMAN),other:s.engine.project(NARN)};
  s.engine.restore(before);run(s);
  expect({state:s.engine.snapshot(),own:s.engine.project(HUMAN),other:s.engine.project(NARN)}).toEqual(after);
  serviceRestart(s);expect(s.engine.project(HUMAN)).toEqual(after.own);
}
