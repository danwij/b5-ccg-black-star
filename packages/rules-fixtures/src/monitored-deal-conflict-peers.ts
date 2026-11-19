import {expect} from "vitest";
import type {AbilityName,CardDefinition} from "@b5/rules-api";
import type {ServiceSetup} from "./finite-services-five-fixtures";
import {serviceConflict,serviceResolve} from "./finite-services-five-fixtures";
import {monitoredSetup,monitoredPlay,monitoredAccept,monitoredCommand,HUMAN,NARN} from "./monitored-deal-native-fixtures";
import {preparePsiMonitoredPeer} from "./monitored-psi-peer-fixtures";
import {prepareCurrentConflictPeer} from "./final-conflict-peer-context";
import {put,action,pick,settle,chooseAction} from "./ongoing-twenty-fixtures";
function extraLeague(s:ServiceSetup,index:number):void {
  const seat=structuredClone(s.other),id=`monitored-league-${index}`;
  Object.assign(seat,{seatId:id,factionId:id,displayName:`League ${index}`,race:"Non-Aligned",eliminated:false,influenceRating:10,appliedInfluence:0,ambassadorInstanceId:null});
  s.engine.state.factions.push(seat);s.engine.state.initiative.push(id);s.engine.state.preferences[id]={autoDeclineOptional:true};
  const definition=[...s.catalog.values()].filter(card=>card.primaryType==="character"&&card.startingAmbassador&&card.printedRace==="Non-Aligned")[index]!;
  const ambassador=put(s,id,definition,"innerCircle");seat.ambassadorInstanceId=ambassador.id;
}
function fleetFaction(s:ServiceSetup,race:string):void {
  if(race===s.seat.race)return;
  const old=s.seat.ambassadorInstanceId!,definition=[...s.catalog.values()].find(card=>card.primaryType==="character"&&card.startingAmbassador&&card.printedRace===race)!;
  const ambassador=put(s,HUMAN,definition,"innerCircle");s.seat.ambassadorInstanceId=ambassador.id;s.seat.race=race;
  delete s.engine.state.instances[old];
  if(race===s.other.race&&!s.engine.state.civilWarRaces.includes(race))s.engine.state.civilWarRaces.push(race);
}
function prepareSubject(subject:CardDefinition) {
  const s=monitoredSetup(subject.id);
  const opening=subject.id==="owner:1148"?preparePsiMonitoredPeer(s):monitoredPlay(s,true);
  return {s,opening};
}
function memberPeer(subject:CardDefinition,peer:CardDefinition):void {
  const {s}=prepareSubject(subject);
  if(peer.primaryType==="fleet"&&peer.printedRace&&peer.printedRace!=="Neutral")fleetFaction(s,peer.printedRace);
  if(peer.id==="owner:1012"){extraLeague(s,0);extraLeague(s,1);}
  if(peer.id==="owner:1307")extraLeague(s,0);
  const sponsor=put(s,HUMAN,s.make("monitored-peer-sponsor"),"innerCircle"),card=put(s,HUMAN,peer,"hand");
  if(peer.id==="owner:34")sponsor.marks.conspiracy=4;
  const paid=s.seat.appliedInfluence;
  action(s,`sponsor:${card.id}`);settle(s,false,sponsor.id);
  expect(s.engine.state.instances[card.id].zone).toBe("support");
  expect(s.seat.appliedInfluence-paid).toBe(peer.id==="owner:1012"?10:peer.printedCost);
  const ability=(Object.entries(peer.printedAbilities).filter(([name,value])=>name!=="leadership"&&Number(value)>0).sort((a,b)=>Number(b[1])-Number(a[1]))[0]?.[0]??"military") as AbilityName;
  const amount=peer.printedAbilities[ability]!;
  const conflict=serviceConflict(s,ability);
  const contract=monitoredAccept(s,{parties:[HUMAN,NARN],clauses:[
    {id:"actual-peer-action",kind:"commit",obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"match"},conflict:{kind:"exact",conflictId:conflict.id},entry:{id:card.id,generation:card.entryGeneration}},
    {id:"actual-peer-strength",kind:"support",obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"match"},conflict:{kind:"exact",conflictId:conflict.id},minimum:amount,existingContributions:false},
  ]});
  action(s,`support:${card.id}:${conflict.id}`);settle(s);
  expect(s.engine.state.instances[card.id].rotated).toBe(true);
  expect(s.engine.snapshot().pending?.resume.flow).not.toBe("monitored-psi");
  const current=s.engine.state.conflicts.find(item=>item.id===conflict.id)!;
  expect(current.commitments).toContainEqual(expect.objectContaining({instanceId:card.id,entryGeneration:card.entryGeneration,seatId:HUMAN,role:"support"}));
  serviceResolve(s,current);
  const pact=s.engine.state.monitoredDeals!.contracts.find(item=>item.id===contract.id)!;
  expect(pact.progress.map(item=>item.status)).toEqual(["fulfilled","fulfilled"]);
  expect(pact.penalties).toEqual([]);
  expect(current.support).toBe(amount);
  expect(s.engine.state.instances[card.id].definitionId).toBe(peer.id);
}
function conflictPeer(subject:CardDefinition,peer:CardDefinition):void {
  const {s}=prepareSubject(subject);
  const sample=put(s,NARN,peer,"hand"),member=put(s,HUMAN,s.make("monitored-conflict-supporter","character",{diplomacy:20,intrigue:20,psi:20,military:20}),"support");
  const context=prepareCurrentConflictPeer(s,peer,NARN,HUMAN);
  let target=context.targetId;
  if(peer.id==="owner:110")target=member.id;
  if(peer.id==="owner:1006") {
    const definition=[...s.catalog.values()].find(card=>card.primaryType==="contingency"&&card.coverageByRuleset["published-original-v1"]==="enabled")!;
    const contingency=put(s,HUMAN,definition,"support");contingency.faceDown=true;contingency.attachedTo=s.seat.ambassadorInstanceId;target=HUMAN;
  }
  const contract=monitoredAccept(s,{parties:[HUMAN,NARN],clauses:[
    {id:"next-peer-action",kind:"commit",obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"match"},conflict:{kind:"next",initiatorSeat:NARN},entry:{id:member.id,generation:member.entryGeneration}},
    {id:"next-peer-strength",kind:"support",obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"match"},conflict:{kind:"next",initiatorSeat:NARN},minimum:20,existingContributions:false},
  ]});
  // Arrange the next ordinary Conflict Round; all printed declaration choices,
  // costs, targets, reveal/initiation and later support remain native commands.
  s.engine.state.turn++;s.engine.state.phase="conflict";s.engine.state.substep="declare";s.engine.state.pending=null;
  s.engine.state.cursor=s.engine["turnOrder"]().indexOf(NARN);
  for(const seat of s.engine.state.factions){seat.conflictDeclared=false;delete seat.printedConflictDeclinedTurn;delete seat.openDeclarationsDeclinedTurn;seat.appliedInfluence=0;}
  s.engine["promptConflict"]();
  pick(s,`declare:${sample.id}`);
  for(let n=0;n<80&&s.engine.snapshot().phase!=="action";n++) {
    const pending=s.engine.snapshot().pending;if(!pending)break;
    const chosen=pending.options.find(option=>option.id===target||option.id===`faction-target:${target}`||option.id===`seat:${target}`)??pending.options.find(option=>option.id==="decline")??pending.options[0];pick(s,chosen.id);
  }
  const conflict=s.engine.state.conflicts.find(item=>item.cardInstanceId===sample.id)!;
  expect(conflict?.status).toBe("initiated");expect(conflict.faceDown).toBe(false);
  expect(conflict.behaviorId).toBe(peer.behaviorRefsByRuleset["published-original-v1"]);
  expect(s.engine.state.monitoredDeals!.contracts.find(item=>item.id===contract.id)!.progress.every(item=>item.selectedConflictId===conflict.id)).toBe(true);
  action(s,`support:${member.id}:${conflict.id}`);settle(s);
  const active=s.engine.state.conflicts.find(item=>item.id===conflict.id)!;
  serviceResolve(s,active);
  const pact=s.engine.state.monitoredDeals!.contracts.find(item=>item.id===contract.id)!;
  expect(pact.progress.map(item=>item.status)).toEqual(["fulfilled","fulfilled"]);expect(pact.penalties).toEqual([]);
  expect(active.support).toBe(20);expect(active.won).toBe(true);
  expect(s.engine.state.instances[sample.id].definitionId).toBe(peer.id);
}
export function probeMonitoredConflictPeer(subject:CardDefinition,peer:CardDefinition):void {
  if(peer.primaryType==="conflict")return conflictPeer(subject,peer);
  if(peer.primaryType==="character"||peer.primaryType==="fleet")return memberPeer(subject,peer);
  throw new Error(`Unsupported Monitored conflict/member peer ${peer.id}`);
}
