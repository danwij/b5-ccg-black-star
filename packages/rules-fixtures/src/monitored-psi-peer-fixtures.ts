import {expect} from "vitest";
import {serviceConflict} from "./finite-services-five-fixtures";
import type {ServiceSetup} from "./finite-services-five-fixtures";
import {action,put,settle,HUMAN,NARN} from "./ongoing-twenty-fixtures";
import {monitoredSetup,monitoredPlay,monitoredAccept,monitoredCommand} from "./monitored-deal-native-fixtures";
import {pick} from "./ongoing-twenty-fixtures";

/** Actual group sponsorship, ordered recovery, and causal ready discrimination. */
export function preparePsiMonitoredPeer(provided?:ServiceSetup,restart=false) {
  const s=monitoredSetup("owner:1148",provided);
  const group=s.subject.definitionId==="owner:1148" ? s.subject : put(s,HUMAN,s.catalog.get("owner:1148")!,"hand");
  const groupId=group.id;
  const paid=s.seat.appliedInfluence;
  action(s,`sponsor:${groupId}`);
  settle(s,restart,s.hostId);
  expect(s.engine.state.instances[groupId].zone).toBe("support");
  expect(s.seat.appliedInfluence-paid).toBe(8);
  expect(s.engine.state.instances[groupId].rotated).toBe(false);
  action(s,"pass",NARN);
  const older=put(s,HUMAN,s.catalog.get("owner:936")!,"discard");
  const play=monitoredPlay(s,true,restart,true);
  expect(s.engine.state.instances[play.monitorId].rotated).toBe(false);
  expect(s.engine.state.instances[groupId].rotated).toBe(false);
  expect(s.engine.state.instances[play.sourceId].zone).toBe("discard");
  const unrelated=put(s,HUMAN,s.make("psi-discard-interleaving","event",{}),"discard");
  action(s,"pass",NARN);
  action(s,`activate:${groupId}`);
  settle(s,restart);
  expect(s.engine.state.instances[groupId].rotated).toBe(true);
  expect(s.engine.state.instances[play.sourceId].zone).toBe("hand");
  expect(s.engine.state.instances[older.id].zone).toBe("discard");
  expect(s.engine.state.instances[unrelated.id].zone).toBe("discard");
  // Ordinary healing is not an explicit monitored fulfillment rotation.
  action(s,"pass",NARN);
  s.engine.state.instances[play.monitorId].normalDamage=1;
  action(s,`heal:${play.monitorId}`);
  settle(s,restart);
  expect(s.engine.state.instances[play.monitorId].rotated).toBe(true);
  expect(s.engine.state.instances[play.monitorId].normalDamage).toBe(0);
  expect(s.engine.state.pending?.resume.flow).not.toBe("monitored-psi");
  expect(s.engine.state.monitoredDeals!.contexts.find(context=>context.id===play.contextId)!.status).toBe("available");
  return {...play,groupId};
}

/** Ready removes live participation, not the completed exact-entry action promise. */
export function psiSequentialCommitWitness(restart=false) {
  const {s,groupId}=preparePsiMonitoredPeer(undefined,restart);
  const first=serviceConflict(s,"diplomacy"),second=serviceConflict(s,"diplomacy");
  const member=put(s,HUMAN,s.make("psi-exact-commit-diplomat","character",{diplomacy:6}),"support");
  action(s,"pass",NARN);
  const generation=member.entryGeneration;
  const contract=monitoredAccept(s,{parties:[HUMAN,NARN],clauses:[first,second].map((conflict,index)=>({
    id:`commit-${index}`,kind:"commit" as const,obligatedSeat:HUMAN,beneficiarySeat:NARN,
    until:{kind:"turn" as const,turn:s.engine.state.turn},conflict:{kind:"exact" as const,conflictId:conflict.id},
    entry:{id:member.id,generation},
  }))});
  for(const [index,conflict] of [first,second].entries()) {
    if(index)action(s,"pass",NARN);
    const result=monitoredCommand(s,HUMAN,{op:"fulfill",contractId:contract.id,clauseId:`commit-${index}`,actionId:`support:${member.id}:${conflict.id}`});
    expect(result.ok,JSON.stringify(result)).toBe(true);
    expect(s.engine.state.pending?.resume.flow).toBe("monitored-psi");
    expect(s.engine.state.instances[groupId].rotated).toBe(true);
    pick(s,"ready",restart);
    settle(s,restart);
    expect(s.engine.state.instances[member.id].rotated).toBe(false);
    expect(s.engine.state.instances[member.id].entryGeneration).toBe(generation);
    expect(s.engine.state.monitoredDeals!.contracts.find(item=>item.id===contract.id)!.progress[index].status).toBe("fulfilled");
  }
  const active=s.engine.state.monitoredDeals!.contracts.find(item=>item.id===contract.id)!;
  expect(active.fulfillments.map(receipt=>receipt.clauseId)).toEqual(["commit-0","commit-1"]);
  return s;
}
