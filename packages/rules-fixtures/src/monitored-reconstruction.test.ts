import {expect,it} from "vitest";
import {Engine} from "@b5/engine-kernel";
import type {MonitoredClause,MonitoredTerms} from "@b5/rules-api";
import {capturePublicState,reconstructPlanningState,replacementPlanningState} from "../../engine-kernel/src/public-state-reconstruction";
import {exportPublicHealing,simulatePublicHealing} from "../../engine-kernel/src/public-action-sandbox";
import {monitoredSetup,monitoredPlay,monitoredAccept,monitoredPropose,HUMAN,NARN,serviceRestart} from "./monitored-deal-native-fixtures";
import {put,action,must,chooseAction} from "./ongoing-twenty-fixtures";
import {serviceConflict,serviceResolve} from "./finite-services-five-fixtures";

function rebuild(s:ReturnType<typeof monitoredSetup>) {
 const packet=capturePublicState(s.engine,HUMAN,s.catalog);
 const state=reconstructPlanningState(JSON.parse(JSON.stringify(packet)),packet.binding,s.catalog);
 return {packet,engine:new Engine(state.matchId,state.manifest,[],1,{catalog:s.catalog},state)};
}
function term(clause:Omit<MonitoredClause,"obligatedSeat"|"beneficiarySeat"|"until">):MonitoredTerms {
 return {parties:[HUMAN,NARN],clauses:[{...clause,obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"match"}}as MonitoredClause]};
}
for(const restart of [false,true]) {
 it(`real monitored accepted pact survives public reconstruction and warns before the same native opposition restart=${restart}`,()=>{
  const s=monitoredSetup();
  const conflict=serviceConflict(s,"diplomacy",s.catalog.get("fixture.conflict.diplomacy")!);
  monitoredPlay(s,true,restart);monitoredAccept(s,term({id:"pact",kind:"no-opposition"}));
  action(s,"pass",NARN);
  if(restart)serviceRestart(s);
  const {packet,engine}=rebuild(s);
  expect(packet.monitored?.contracts).toEqual(s.engine.state.monitoredDeals!.contracts);
  expect(engine.state.monitoredDeals?.contexts).toEqual([]);
  expect(engine.state.monitoredDeals?.drafts).toEqual([]);
  expect(engine.state.monitoredSeen?.conflicts.some(c=>c.id===conflict.id&&c.initiated)).toBe(true);
  const option=`oppose:${s.hostId}:${conflict.id}`;
  must(chooseAction(engine,HUMAN,option));must(chooseAction(s.engine,HUMAN,option));
  expect(engine.state.pending?.resume.flow).toBe("monitored-breach");
  expect(engine.state.monitoredBreach?.key).toBe(s.engine.state.monitoredBreach?.key);
  expect(engine.project(HUMAN).factions).toEqual(s.engine.project(HUMAN).factions);
  expect(engine.project(HUMAN).cards).toEqual(s.engine.project(HUMAN).cards);
 });
 it(`private draft changes cannot change public reconstruction or compact capability restart=${restart}`,()=>{
  const s=monitoredSetup();monitoredPlay(s,true,restart);action(s,"pass",NARN);
  monitoredPropose(s,term({id:"private-one",kind:"no-character-attack"}));
  const before=capturePublicState(s.engine,HUMAN,s.catalog),issues:string[]=[];
  const compact=exportPublicHealing(s.engine,HUMAN,s.catalog,issues);
  const publicBefore=s.engine.project("spectator").monitoredDeals;
  const draft=s.engine.state.monitoredDeals!.drafts[0];
  draft.terms=term({id:"private-two",kind:"no-fleet-attack"});
  draft.fingerprint="different-private-revision";draft.revision+=11;draft.acceptedBy=[NARN];
  s.engine.state.monitoredNegotiationRevision=(s.engine.state.monitoredNegotiationRevision??0)+9;
  const after=capturePublicState(s.engine,HUMAN,s.catalog),afterIssues:string[]=[];
  expect(after).toEqual(before);expect(after.monitored).toBeUndefined();
  expect(exportPublicHealing(s.engine,HUMAN,s.catalog,afterIssues)).toEqual(compact);expect(afterIssues).toEqual(issues);
  expect(s.engine.project("spectator").monitoredDeals).toEqual(publicBefore);
  expect(JSON.stringify(after)).not.toContain("private-one");expect(JSON.stringify(after)).not.toContain("private-two");
 });
 it(`priming old public facts never binds the next selector or emits historical conditions restart=${restart}`,()=>{
  const s=monitoredSetup();
  const old=serviceConflict(s,"diplomacy",s.catalog.get("fixture.conflict.diplomacy")!);
  monitoredPlay(s,true,restart);
  monitoredAccept(s,term({id:"next",kind:"support",conflict:{kind:"next",initiatorSeat:NARN},minimum:1,existingContributions:false}as Omit<MonitoredClause,"obligatedSeat"|"beneficiarySeat"|"until">));
  action(s,"pass",NARN);
  s.host.normalDamage=1;
  const {engine}=rebuild(s);
  expect(engine.state.monitoredDeals!.contracts[0].progress[0].selectedConflictId).toBeUndefined();
  const host=engine.state.instances[s.hostId];
  must(chooseAction(engine,HUMAN,`heal:${host.id}`));
  expect(engine.state.monitoredDeals!.contracts[0].progress[0].selectedConflictId).not.toBe(old.id);
  expect(engine.state.monitoredDeals!.contracts[0].fulfillments).toEqual([]);
 });
 it(`public current commitment timing preserves post-acceptance support credit restart=${restart}`,()=>{
  const s=monitoredSetup();
  const conflict=serviceConflict(s,"diplomacy",s.catalog.get("fixture.conflict.diplomacy")!);
  monitoredPlay(s,true,restart);
  const contract=monitoredAccept(s,term({id:"new-support",kind:"support",conflict:{kind:"exact",conflictId:conflict.id},minimum:1,existingContributions:false}as Omit<MonitoredClause,"obligatedSeat"|"beneficiarySeat"|"until">));
  action(s,"pass",NARN);action(s,`support:${s.hostId}:${conflict.id}`);action(s,"pass",NARN);
  if(restart)serviceRestart(s);
  const {packet,engine}=rebuild(s);
  expect(packet.monitored?.commitmentSequences?.some(row=>row.actor===HUMAN&&row.sequence>contract.acceptedAt.sequence)).toBe(true);
  const forged=structuredClone(packet);forged.monitored!.commitmentSequences![0].key+="|not-a-current-commitment";
  expect(()=>reconstructPlanningState(forged,forged.binding,s.catalog)).toThrow("commitment timing");
  const future=structuredClone(packet);future.monitored!.commitmentSequences![0].sequence=s.engine.state.sequence+1;
  expect(()=>reconstructPlanningState(future,future.binding,s.catalog)).toThrow("commitment timing");
  const real=s.engine.state.conflicts.find(c=>c.id===conflict.id)!;
  const rebuilt=engine.state.conflicts.find(c=>c.id===conflict.id)!;
  s.engine.state.phase="resolution";engine.state.phase="resolution";
  s.engine["scoreConflict"](real);engine["scoreConflict"](rebuilt);
  expect(engine.state.monitoredDeals!.contracts[0].progress[0].status).toBe("fulfilled");
  expect(s.engine.state.monitoredDeals!.contracts[0].progress[0].status).toBe("fulfilled");
  expect(engine.state.monitoredDeals!.contracts[0].penalties).toEqual([]);
  expect(engine.project(HUMAN).factions).toEqual(s.engine.project(HUMAN).factions);
 });
}


it("public native penalty hydration preserves the actual floor-clipped loss and its inverse receipt",()=>{
 const s=monitoredSetup();s.seat.influenceRating=4;s.seat.appliedInfluence=0;
 const conflict=serviceConflict(s,"diplomacy",s.catalog.get("fixture.conflict.diplomacy")!);
 monitoredPlay(s);monitoredAccept(s,term({id:"pact",kind:"no-opposition"}));
 action(s,"pass",NARN);
 must(chooseAction(s.engine,HUMAN,`oppose:${s.hostId}:${conflict.id}`));
 const pending=s.engine.state.pending!;
 must(s.engine.apply(HUMAN,{matchId:s.engine.state.matchId,commandId:"confirm-floor",expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:pending.decisionId,optionIds:["confirm"]}}));
 expect(s.seat.influenceRating).toBe(3);
 const original=s.engine.state.operations.find(operation=>operation.monitoredPenalty)!;
 expect(original.amount).toBe(1);
 const {engine}=rebuild(s),copied=engine.state.operations.find(operation=>operation.id===original.id)!;
 expect(copied.monitoredPenalty).toEqual(original.monitoredPenalty);expect(copied.amount).toBe(1);
 expect(engine.state.monitoredPenaltyEffects?.find(effect=>effect.id===original.monitoredPenalty!.id)?.operationId).toBe(original.id);
 // Native inverse primitive is the same path used by source event reversal;
 // its input is the already-performed actual loss, never a fabricated nominal2.
 engine["reverseBenefit"](copied,undefined,true);s.engine["reverseBenefit"](original,undefined,true);
 expect(engine.state.factions.find(faction=>faction.seatId===HUMAN)!.influenceRating).toBe(4);
 expect(engine.project(HUMAN).factions).toEqual(s.engine.project(HUMAN).factions);
});
