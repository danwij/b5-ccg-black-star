import {expect} from "vitest";
import type {MonitoredTerms} from "@b5/rules-api";
import {serviceSetup,put,action,pick,settle,HUMAN,NARN,serviceRestart,chooseAction} from "./ongoing-twenty-fixtures";
import {serviceConflict,serviceResolve,type ServiceSetup} from "./finite-services-five-fixtures";
export {HUMAN,NARN,serviceRestart};
/** Native development harness; selected descriptors are explicit until reviewed pool enablement. */
export function monitoredSetup(id="owner:936",provided?:ServiceSetup):ServiceSetup {
  const s=provided??serviceSetup(id);
  for(const [cardId,ref] of [["owner:936","event.monitored-deal"],["owner:1148","group.psi-arbitrators"]]) {
    const definition=s.catalog.get(cardId)!;
    s.catalog.set(cardId,{...definition,behaviorRefsByRuleset:{...definition.behaviorRefsByRuleset,"published-original-v1":ref}});
  }
  return s;
}
export function monitoredCommand(s:ServiceSetup,actor:string,intent:unknown) {
  return s.engine.apply(actor,{matchId:s.engine.state.matchId,commandId:`monitored-fixture-${s.engine.state.version}-${Object.keys(s.engine.state.receipts).length}`,expectedVersion:s.engine.state.version,
    kind:"monitoredDeal",args:intent as Record<string,unknown>});
}
export function monitoredPlay(s=monitoredSetup(),yes=true,restart=false,psiReady=false) {
  const definition=[...s.catalog.values()].find(card=>card.primaryType==="character"&&
    (card.printedAbilities.psi??0)>=5&&card.coverageByRuleset["published-original-v1"]==="enabled"&&
    card.name==="Lyta Alexander")??[...s.catalog.values()].find(card=>card.primaryType==="character"&&
      (card.printedAbilities.psi??0)>=5&&card.coverageByRuleset["published-original-v1"]==="enabled")!;
  const monitor=put(s,HUMAN,definition,"support");
  const subject=s.subject.definitionId==="owner:936"?s.subject:put(s,HUMAN,s.catalog.get("owner:936")!,"hand");
  action(s,`play:${subject.id}`);
  for(let n=0;n<30;n++) {
    const pending=s.engine.snapshot().pending;
    if(pending?.resume.flow==="monitored-deal-start")break;
    if(!pending)throw new Error("The native monitored opening did not appear.");
    const option=(psiReady&&pending.resume.flow==="monitored-psi"?pending.options.find(item=>item.id==="ready"):undefined)??pending.options.find(item=>item.id===monitor.id)??pending.options.find(item=>item.id==="play")??pending.options.find(item=>item.id==="decline")??pending.options[0];
    pick(s,option.id,restart);
  }
  expect(s.engine.snapshot().pending?.resume.flow).toBe("monitored-deal-start");
  expect(s.engine.state.instances[monitor.id].rotated).toBe(!psiReady);
  pick(s,yes?"yes":"no",restart);
  return {s,monitorId:monitor.id,sourceId:subject.id,contextId:s.engine.state.monitoredDeals?.contexts.at(-1)?.id};
}
export function monitoredPropose(s:ServiceSetup,terms?:MonitoredTerms) {
  const context=s.engine.state.monitoredDeals!.contexts.at(-1)!;
  const actual=terms??{parties:[HUMAN,NARN],clauses:[{id:"peace",kind:"no-war",obligatedSeat:HUMAN,
    beneficiarySeat:NARN,until:{kind:"match"}}]} as MonitoredTerms;
  const result=monitoredCommand(s,HUMAN,{op:"propose",contextId:context.id,terms:actual});
  expect(result.ok,JSON.stringify(result)).toBe(true);
  return s.engine.state.monitoredDeals!.drafts.at(-1)!;
}
export function monitoredAccept(s:ServiceSetup,terms?:MonitoredTerms) {
  const draft=monitoredPropose(s,terms);
  for(const actor of draft.terms.parties) {
    const result=monitoredCommand(s,actor,{op:"accept",contextId:draft.contextId,revision:draft.revision,fingerprint:draft.fingerprint});
    expect(result.ok,JSON.stringify({result,pending:s.engine.state.pending})).toBe(true);
  }
  return s.engine.state.monitoredDeals!.contracts.at(-1)!;
}

/** Public board arrangement plus an actual legal native opposition intent. */
export function monitoredOppositionWarning(restart=false,provided?:ServiceSetup) {
  const s=monitoredSetup("owner:936",provided);
  const conflict=serviceConflict(s,"diplomacy");
  const play=monitoredPlay(s,true,restart);
  const contract=monitoredAccept(s,{parties:[HUMAN,NARN],clauses:[{id:"peace",kind:"no-opposition",
    obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"match"}}]});
  const option=`oppose:${s.hostId}:${conflict.id}`;
  expect(s.engine["actionOptions"](HUMAN,false).some(action=>action.id===option)).toBe(true);
  const before={rotated:s.host.rotated,applied:s.seat.appliedInfluence,rating:s.seat.influenceRating};
  const result=chooseAction(s.engine,HUMAN,option);
  expect(result.ok,JSON.stringify(result)).toBe(true);
  expect(s.engine.snapshot().pending?.resume.flow).toBe("monitored-breach");
  expect({rotated:s.host.rotated,applied:s.seat.appliedInfluence,rating:s.seat.influenceRating}).toEqual(before);
  if(restart)serviceRestart(s);
  return {...play,contractId:contract.id,conflictId:conflict.id,option,before};
}

export function monitoredNativeSupport(restart=false,shortfall=false,explicit=false,provided?:ServiceSetup) {
  const s=provided??monitoredSetup(),conflict=serviceConflict(s,"diplomacy");
  const member=put(s,HUMAN,s.make("monitored-diplomat","character",{diplomacy:12}),"support");
  monitoredPlay(s,true,restart);
  const contract=monitoredAccept(s,{parties:[HUMAN,NARN],clauses:[
    {id:"promise-entry",kind:"commit",obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"turn",turn:s.engine.state.turn},conflict:{kind:"exact",conflictId:conflict.id},entry:{id:member.id,generation:member.entryGeneration}},
    {id:"own-support",kind:"support",obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"turn",turn:s.engine.state.turn},conflict:{kind:"exact",conflictId:conflict.id},minimum:shortfall?13:12,existingContributions:false},
  ]});
  const option=`support:${member.id}:${conflict.id}`;
  if(explicit) {
    s.engine.state.actionOpportunitySeat=HUMAN;
    s.engine.state.pending={decisionId:`monitored-native-menu-${s.engine.state.nextSerial++}`,chooserSeat:HUMAN,kind:"action",optional:false,visibility:"public",prompt:"Action",publicPrompt:"Action",
      options:s.engine["actionOptions"](HUMAN,false),min:1,max:1,resume:{flow:"action"}};
    expect(s.engine.monitoredDealProjection(HUMAN).fulfillmentChoices?.some(row=>row.clauseId==="promise-entry"&&row.actions.some(action=>action.id===option))).toBe(true);
    const result=monitoredCommand(s,HUMAN,{op:"fulfill",contractId:contract.id,clauseId:"promise-entry",actionId:option});expect(result.ok,JSON.stringify(result)).toBe(true);
  }else action(s,option);
  const active=s.engine.state.monitoredDeals!.contracts.find(item=>item.id===contract.id)!;
  expect(active.progress.find(item=>item.clauseId==="promise-entry")!.status).toBe("fulfilled");
  if(restart)serviceRestart(s);
  // Other-side/global/supplied strength cannot pay this player's own contribution.
  s.engine["applyOps"](NARN,s.host,[{op:"conflictStrength",role:"support",amount:100}],[conflict.id]);
  const rating=s.seat.influenceRating;
  serviceResolve(s,s.engine.state.conflicts.find(item=>item.id===conflict.id)!);
  const resolved=s.engine.state.monitoredDeals!.contracts.find(item=>item.id===contract.id)!;
  expect(resolved.progress.find(item=>item.clauseId==="own-support")!.status).toBe(shortfall?"impossible":"fulfilled");
  expect(s.seat.influenceRating).toBe(rating-(shortfall?2:0));
  return s;
}
export function monitoredNativeReversal(restart=false) {
  const {s,monitorId}=monitoredPlay(undefined,true,restart);
  const contract=monitoredAccept(s),source=s.engine.state.eventPlays.find(play=>play.id===contract.source.sourcePlayId)!;
  const definition=[...s.catalog.values()].find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="event.not-meant-to-be")!;
  const reverse=(actor:string,target:string)=>{
    const event=put(s,actor,definition,"hand");action(s,`play:${event.id}`,actor);
    for(let n=0;n<30;n++){const pending=s.engine.snapshot().pending;if(!pending||pending.kind==="action")break;
      const option=pending.options.find(item=>item.id===target)??pending.options.find(item=>item.id==="play")??pending.options.find(item=>item.id==="decline")??pending.options[0];pick(s,option.id,restart);}
    return s.engine.state.eventPlays.find(play=>play.sourceInstanceId===event.id)!;
  };
  const first=reverse(NARN,source.id);
  expect(s.engine.state.monitoredDeals!.contracts[0].reversed).toBe(true);
  expect(s.engine.state.instances[monitorId].rotated).toBe(false);
  expect(source.reversed||s.engine.state.eventPlays.find(play=>play.id===source.id)!.reversed).toBe(true);
  expect(first).toBeTruthy();
  reverse(HUMAN,first.id);
  expect(s.engine.state.monitoredDeals!.contracts[0].reversed).toBe(false);
  expect(s.engine.state.instances[monitorId].rotated).toBe(true);
  return s;
}

export function monitoredNativeVote(restart=false,breach=false) {
  const {s}=monitoredPlay(undefined,true,restart);
  s.engine["openVote"](HUMAN);
  const ballot=s.engine.monitoredDealFacts().ballots[0];
  expect(s.engine.snapshot().pending?.kind).toBe("vote");
  const unit=ballot.entitlements.find(entry=>entry.controllerSeat===HUMAN&&entry.remainingVotes>0)!;
  const contract=monitoredAccept(s,{parties:[HUMAN,NARN],clauses:[{id:"vote-unit",kind:"vote",obligatedSeat:HUMAN,
    beneficiarySeat:NARN,until:{kind:"match"},ballotId:ballot.id,entitlementIds:[unit.id],optionId:"yes",votes:"all"}]});
  if(restart)serviceRestart(s);
  const paid=s.seat.appliedInfluence,rating=s.seat.influenceRating;
  if(breach) {
    pick(s,"no",restart);
    expect(s.engine.snapshot().pending?.resume.flow).toBe("monitored-breach");
    expect({paid:s.seat.appliedInfluence,rating:s.seat.influenceRating}).toEqual({paid,rating});
    const result=monitoredCommand(s,HUMAN,{op:"confirm-breach",key:s.engine.monitoredDealProjection(HUMAN).warning!.key});
    expect(result.ok,JSON.stringify(result)).toBe(true);
    expect(s.seat.influenceRating).toBe(rating-2);
    expect(s.engine.state.monitoredDeals!.contracts.find(item=>item.id===contract.id)!.endedReason).toBe("confirmed-voluntary-breach");
  }else {
    expect(s.engine.monitoredDealProjection(HUMAN).fulfillmentChoices?.some(row=>row.clauseId==="vote-unit"&&row.actions.some(action=>action.id==="yes"))).toBe(true);
    const result=monitoredCommand(s,HUMAN,{op:"fulfill",contractId:contract.id,clauseId:"vote-unit",actionId:"yes"});
    expect(result.ok,JSON.stringify(result)).toBe(true);
    expect(s.engine.state.monitoredDeals!.contracts.find(item=>item.id===contract.id)!.progress[0].status).toBe("fulfilled");
    expect({paid:s.seat.appliedInfluence,rating:s.seat.influenceRating}).toEqual({paid,rating});
  }
  return s;
}
export function monitoredNativeDeadline(restart=false,closingPromisor=true) {
  const s=monitoredSetup(),conflict=serviceConflict(s,"diplomacy");
  const member=put(s,HUMAN,s.make("deadline-diplomat","character",{diplomacy:12}),"support");
  monitoredPlay(s,true,restart);
  const contract=monitoredAccept(s,{parties:[HUMAN,NARN],clauses:[{id:"due-entry",kind:"commit",obligatedSeat:HUMAN,
    beneficiarySeat:NARN,until:{kind:"turn",turn:s.engine.state.turn},conflict:{kind:"exact",conflictId:conflict.id},entry:{id:member.id,generation:member.entryGeneration}}]});
  const rating=s.seat.influenceRating;
  action(s,"pass",closingPromisor?NARN:HUMAN);
  action(s,"pass",closingPromisor?HUMAN:NARN);
  if(closingPromisor) {
    expect(s.engine.snapshot().pending?.resume.flow).toBe("monitored-breach");
    expect(s.seat.influenceRating).toBe(rating);
    const warning=s.engine.monitoredDealProjection(HUMAN).warning!;
    const result=monitoredCommand(s,HUMAN,{op:"confirm-breach",key:warning.key});expect(result.ok,JSON.stringify(result)).toBe(true);
    expect(s.engine.state.monitoredDeals!.contracts.find(item=>item.id===contract.id)!.status).toBe("ended");
  }else {
    expect(s.engine.state.monitoredDeals!.contracts.find(item=>item.id===contract.id)!.progress[0].status).toBe("impossible");
  }
  expect(s.seat.influenceRating).toBe(rating-2);
  return s;
}

export function monitoredReverseEvent(s:ServiceSetup,actor:string,target:string,restart=false) {
  const definition=[...s.catalog.values()].find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="event.not-meant-to-be")!;
  const event=put(s,actor,definition,"hand");action(s,`play:${event.id}`,actor);
  for(let n=0;n<30;n++){const pending=s.engine.snapshot().pending;if(!pending||pending.kind==="action")break;
    const option=pending.options.find(item=>item.id===target)??pending.options.find(item=>item.id==="play")??pending.options.find(item=>item.id==="decline")??pending.options[0];pick(s,option.id,restart);}
  return s.engine.state.eventPlays.find(play=>play.sourceInstanceId===event.id)!;
}
export function monitoredClippedPenaltyReversal(restart=false) {
  const s=monitoredSetup(),conflict=serviceConflict(s,"diplomacy");
  monitoredPlay(s,true,restart);
  const contract=monitoredAccept(s,{parties:[HUMAN,NARN],clauses:[
    {id:"shortfall",kind:"support",obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"match"},conflict:{kind:"exact",conflictId:conflict.id},minimum:1,existingContributions:false},
    {id:"remaining-peace",kind:"no-opposition",obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"match"}},
  ]});
  s.seat.influenceRating=4;s.seat.appliedInfluence=0;
  serviceResolve(s,s.engine.state.conflicts.find(item=>item.id===conflict.id)!);
  expect(s.seat.influenceRating).toBe(3);
  const penalty=s.engine.state.operations.find(operation=>operation.monitoredPenalty?.contractId===contract.id)!;
  expect(penalty.amount).toBe(1);
  const gain=put(s,HUMAN,s.make("independent-monitored-gain","event",{},[],"fixture.mobilization.gain-three"),"hand");
  s.engine.state.phase="action";s.engine.state.pending=null;s.engine.state.actionOpportunitySeat=HUMAN;
  action(s,`play:${gain.id}`);settle(s,restart);
  expect(s.seat.influenceRating).toBe(6);
  const inverse=monitoredReverseEvent(s,NARN,contract.source.sourcePlayId,restart);
  expect(s.seat.influenceRating).toBe(7);
  expect(s.engine.state.monitoredDeals!.contracts[0].reversed).toBe(true);
  monitoredReverseEvent(s,HUMAN,inverse.id,restart);
  expect(s.seat.influenceRating).toBe(6);
  expect(s.engine.state.monitoredDeals!.contracts[0].reversed).toBe(false);
  const next=serviceConflict(s,"diplomacy");s.host.rotated=false;
  action(s,`oppose:${s.hostId}:${next.id}`);
  const result=monitoredCommand(s,HUMAN,{op:"confirm-breach",key:s.engine.monitoredDealProjection(HUMAN).warning!.key});
  expect(result.ok,JSON.stringify(result)).toBe(true);
  expect(s.seat.influenceRating).toBe(6);
  expect(s.engine.state.monitoredDeals!.contracts[0].penalties).toHaveLength(1);
  expect(s.engine.state.monitoredDeals!.contracts[0].status).toBe("ended");
  return s;
}

export function monitoredNativeAttack(restart=false,fleet=false,outside=false) {
  const s=monitoredSetup(),conflict=serviceConflict(s,fleet?"military":"intrigue");
  const type=fleet?"fleet":"character",ability=fleet?"military":"intrigue";
  const attacker=put(s,HUMAN,outside?s.catalog.get("owner:1307")!:s.make(`monitored-attacker-${type}`,type,{[ability]:6}),"support");
  const target=put(s,NARN,{...s.make(`monitored-target-${type}`,type,{[ability]:outside?2:4}),...(outside?{printedRace:"Non-Aligned"}:{})},"support");
  if(outside)s.engine.state.relations.push({id:"monitored-existing-war",kind:"war",parties:[HUMAN,NARN]});
  else action(s,`support:${target.id}:${conflict.id}`,NARN);
  monitoredPlay(s,true,restart);
  const contract=monitoredAccept(s,{parties:[HUMAN,NARN],clauses:[{id:"no-attack",kind:fleet?"no-fleet-attack":"no-character-attack",
    obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"match"}}]});
  const actionId=`attack:${attacker.id}:${target.id}:${outside?"outside":conflict.id}`;
  expect(s.engine["actionOptions"](HUMAN,false).some(option=>option.id===actionId)).toBe(true);
  const before={paid:s.seat.appliedInfluence,rating:s.seat.influenceRating,rotated:s.engine.state.instances[attacker.id].rotated,damage:s.engine.state.instances[target.id].normalDamage};
  action(s,actionId);
  expect(s.engine.snapshot().pending?.resume.flow).toBe("monitored-breach");
  expect({paid:s.seat.appliedInfluence,rating:s.seat.influenceRating,rotated:s.engine.state.instances[attacker.id].rotated,damage:s.engine.state.instances[target.id].normalDamage}).toEqual(before);
  if(restart)serviceRestart(s);
  const result=monitoredCommand(s,HUMAN,{op:"confirm-breach",key:s.engine.monitoredDealProjection(HUMAN).warning!.key});expect(result.ok,JSON.stringify(result)).toBe(true);settle(s,restart);
  expect(s.engine.state.instances[attacker.id].rotated).toBe(true);
  expect(s.engine.state.instances[target.id].normalDamage+s.engine.state.instances[target.id].severeDamage,JSON.stringify({target:s.engine.state.instances[target.id],pending:s.engine.state.pending,attack:s.engine.state.attackContext})).toBeGreaterThan(before.damage);
  expect(s.seat.influenceRating).toBe(before.rating-2);
  expect(s.engine.state.monitoredDeals!.contracts.find(item=>item.id===contract.id)!.status).toBe("ended");
  return s;
}
