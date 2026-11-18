import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {currentAbility,factionMarkCount,hasCharacterTrait} from "../../engine-kernel/src/stats";
import {serviceSetup,put,action,pick,settle,declare,HUMAN,NARN,serviceRestart,chooseAction} from "./ongoing-twenty-fixtures";
import {leadersWorldsBindings} from "../../card-catalog/src/leaders-worlds-bindings";
import {serviceConflict,serviceResolve} from "./finite-services-five-fixtures";
export const leadersWorldsIds=leadersWorldsBindings.map(row=>row.id);
export function leadersWorldsSetup(id:string,peer?:CardDefinition) {
  const s=serviceSetup(id,peer);
  for(const row of leadersWorldsBindings)s.catalog.set(row.id,{...s.catalog.get(row.id)!,behaviorRefsByRuleset:{"published-original-v1":row.behavior}});
  s.seat.influenceRating=90;s.other.influenceRating=40;
  return s;
}
type Setup=ReturnType<typeof leadersWorldsSetup>;
export function leadersWorldKosh(s:Setup,restart=false) {
  s.engine.state.vorlonInfluence=10;s.host.marks.vorlon=3;
  const prior=Object.values(s.engine.state.instances).find(card=>s.engine["inPlay"](card)&&s.catalog.get(card.definitionId)?.name==="Kosh Naranek")??put(s,HUMAN,s.catalog.get("owner:763")!);
  const paid=s.seat.appliedInfluence;
  action(s,`sponsor:${s.subjectId}`);settle(s,restart,s.hostId);
  expect(s.subject.zone).toBe("support");expect(s.seat.appliedInfluence-paid).toBe(4);
  expect(s.engine.state.instances[prior.id].zone).toBe("discard");
  expect(s.engine.state.bannedIdentityKeys).toContain(s.catalog.get("owner:763")!.identityKey);
  expect(s.engine["purgeableMarkTotal"](s.subject,"vorlon")).toBe(0);
  expect(s.engine["effectUntargetable"](s.subject)).toBe(true);
  expect(s.engine["requiredPlayMarks"]({mark:"vorlon",amount:4})).toBe(2);
  expect(s.engine["requiredPlayMarks"]({mark:"vorlon",amount:1})).toBe(1);
  expect(s.engine["requiredPlayMarks"]({mark:"shadow",amount:4})).toBe(4);
  const c=serviceConflict(s,"diplomacy"),before=s.engine["conflictStrength"](c).support;
  const option=`leaders-kosh:${s.subjectId}:${s.subject.entryGeneration}:${c.id}:support`;
  action(s,option);settle(s,restart);
  const actual=s.engine.state.conflicts.find(conflict=>conflict.id===c.id)!;
  expect(s.engine["conflictStrength"](actual).support-before).toBe(4);
  expect(actual.commitments.some(entry=>entry.instanceId===s.subjectId)).toBe(false);
  expect(s.subject.rotated).toBe(true);
  return s;
}
export function leadersWorldCitizen(s:Setup,restart=false) {
  const old=Object.values(s.engine.state.instances).find(card=>s.engine["inPlay"](card)&&card.controllerSeat===HUMAN&&s.catalog.get(card.definitionId)?.name==="G'Kar")??put(s,HUMAN,s.catalog.get("owner:566")!,"innerCircle");
  const attachment=put(s,HUMAN,s.make("citizen-attached","enhancement"));attachment.attachedTo=old.id;
  action(s,`replace:${old.id}:${s.subjectId}`);settle(s,restart,"confirm","none");
  expect(s.engine.state.instances[old.id].zone).toBe("removed");
  expect(s.engine.state.instances[attachment.id].attachedTo).toBe(s.subjectId);
  expect(s.subject.zone).toBe("innerCircle");
  expect(s.engine["councilVoter"](s.seat)).toBe(false);
  const card=put(s,NARN,s.make("citizen-racial-conflict","conflict",{},[],"conflict.border-raid"),"support");
  const c=s.engine["addConflict"]({origin:"card",cardInstanceId:card.id,behaviorId:"conflict.border-raid",initiatorSeat:NARN,type:"military",status:"initiated",faceDown:false,resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0});
  c.targetFactionSeat=NARN;
  const fleet=put(s,HUMAN,s.make("citizen-led-fleet","fleet",{military:8}));
  action(s,`lead:${s.subjectId}:${fleet.id}`);settle(s,restart);
  expect(s.engine["leadersWorldCitizenPermission"](s.subject)).toBe(true);
  expect(s.engine["leadersWorldCitizenPermission"](fleet)).toBe(true);
  return s;
}
export function leadersWorldHive(s:Setup,restart=false,peer?:CardDefinition) {
  action(s,`sponsor:${s.subjectId}`);settle(s,restart,s.hostId);
  const donorDefinition=peer??s.catalog.get("owner:1619")!;
  const donor=put(s,NARN,donorDefinition),host=put(s,NARN,{...s.make("hive-host","character",{diplomacy:4,intrigue:4,leadership:4,psi:1},["Gaim"]),printedRace:"Non-Aligned"});
  const isGaim=donorDefinition.primaryType==="character"&&hasCharacterTrait(donor,donorDefinition,"Gaim",s.engine.state,s.catalog);
  if(!isGaim) {
    expect(s.engine["leadersWorldHivePairs"]().some(pair=>pair.source.id===donor.id)).toBe(false);
    expect(chooseAction(s.engine,HUMAN,`leaders-hive:${s.subjectId}:${s.subject.entryGeneration}:${donor.id}:${donor.entryGeneration}:${host.id}:${host.entryGeneration}`).ok).toBe(false);
    expect(s.subject.rotated).toBe(false);
    return leadersWorldHiveWitness(s,host.id,put(s,NARN,s.catalog.get("owner:1619")!).id,restart);
  }
  return leadersWorldHiveWitness(s,host.id,donor.id,restart);
}
function leadersWorldHiveWitness(s:Setup,hostId:string,donorId:string,restart=false) {
  const host=s.engine.state.instances[hostId],donor=s.engine.state.instances[donorId],d=s.catalog.get(donor.definitionId)!;
  const before=currentAbility(s.engine.state,host,s.catalog.get(host.definitionId)!,"diplomacy",s.catalog);
  const gain=d.printedAbilities.diplomacy??0;
  const option=`leaders-hive:${s.subjectId}:${s.subject.entryGeneration}:${donor.id}:${donor.entryGeneration}:${host.id}:${host.entryGeneration}`;
  action(s,option);settle(s,restart);
  const actual=s.engine.state.instances[donor.id];
  expect(actual.convertedCardType).toBe("enhancement");expect(actual.attachedTo).toBe(host.id);
  expect(currentAbility(s.engine.state,host,s.catalog.get(host.definitionId)!,"diplomacy",s.catalog)).toBe(before+gain);
  expect(currentAbility(s.engine.state,actual,d,"diplomacy",s.catalog)).toBe(0);
  expect(hasCharacterTrait(actual,d,"Gaim",s.engine.state,s.catalog)).toBe(false);
  const c=serviceConflict(s,"diplomacy");
  expect(chooseAction(s.engine,NARN,`support:${actual.id}:${c.id}`).ok).toBe(false);
  return s;
}
export function leadersWorldKoshIllegal(restart=false) {
  const s=leadersWorldsSetup("owner:69");s.engine.state.vorlonInfluence=9;s.host.marks.vorlon=3;
  expect(chooseAction(s.engine,HUMAN,`sponsor:${s.subjectId}`).ok).toBe(false);
  expect(s.subject.zone).toBe("hand");expect(s.host.rotated).toBe(false);
  s.engine.state.vorlonInfluence=10;s.host.marks.vorlon=2;
  expect(chooseAction(s.engine,HUMAN,`sponsor:${s.subjectId}`).ok).toBe(false);
  expect(s.subject.zone).toBe("hand");if(restart)serviceRestart(s);
}
export function leadersWorldKoshVote(restart=false) {
  const s=leadersWorldsSetup("owner:69");s.engine.state.vorlonInfluence=10;s.host.marks.vorlon=3;
  action(s,`sponsor:${s.subjectId}`);settle(s,restart,s.hostId);
  const event=put(s,HUMAN,s.make("kosh-council-call","event",{},[],"event.call-vote"),"hand");
  action(s,`play:${event.id}`);
  for(let count=0;count<15&&s.engine.state.pending?.resume.flow!=="leaders-kosh-vote";count++) {
    const p=s.engine.state.pending!;pick(s,p.options.find(option=>option.id==="decline")?.id??p.options[0].id,restart);
  }
  expect(s.engine.state.pending?.resume.flow).toBe("leaders-kosh-vote");
  pick(s,`${s.subjectId}|yes`,restart);
  expect(s.subject.rotated).toBe(true);expect(s.engine.state.voteRound?.proxyVote).toEqual({actor:HUMAN,vote:"yes"});
  return s;
}

export function leadersWorldTheo(s: Setup, restart = false) {
  action(s, `sponsor:${s.subjectId}`);
  settle(s, restart, s.hostId);
  const calenn = [...s.catalog.values()].find(card => card.name === "Calenn")!;
  const target = put(s, NARN, calenn);
  s.engine.state.turn = Math.max(2, s.engine.state.turn);
  target.neutralized = true;
  target.neutralizedAtTurn = s.engine.state.turn - 1;
  expect(chooseAction(s.engine, NARN, `activate:${target.id}`).ok).toBe(false);
  action(s, `leaders-theo:${s.subjectId}:${s.subject.entryGeneration}:${target.id}:${target.entryGeneration}`);
  settle(s, restart);
  expect(target.neutralized).toBe(true);
  expect(currentAbility(s.engine.state, target, calenn, "diplomacy", s.catalog)).toBe(0);
  action(s, `activate:${target.id}`, NARN);
  settle(s, restart);
  const actual = s.engine.state.instances[target.id];
  expect(actual.neutralized).toBe(true);
  expect(actual.leadersWorldTheo?.used).toBe(true);
  expect(actual.rotated).toBe(true);
  actual.rotated = false;
  expect(chooseAction(s.engine, NARN, `activate:${target.id}`).ok).toBe(false);
  expect(s.subject.rotated).toBe(true);
  return s;
}
export function leadersWorldRoam(s: Setup, restart = false, discardedId?: string) {
  if (s.subject.zone === "hand") {
    action(s, `sponsor:${s.subjectId}`);
    settle(s, restart, s.hostId);
  }
  expect(s.engine["racialHomeworldRace"](s.subject)).toBe("Human");
  s.host.rotated = false;
  const discarded = discardedId ? s.engine.state.instances[discardedId] : put(s, HUMAN, s.make("roam-retrievable", "group"), "discard");
  const trade = [...s.catalog.values()].find(card => card.name === "Trade Pact")!;
  const c = serviceConflict(s, "diplomacy", trade);
  c.initiatorSeat = HUMAN;
  c.targetFactionSeat = NARN;
  action(s, `support:${s.hostId}:${c.id}`);
  settle(s, restart);
  serviceResolve(s, s.engine.state.conflicts.find(conflict => conflict.id === c.id)!);
  settle(s, restart, discarded.id);
  expect(s.engine.state.conflicts.find(conflict => conflict.id === c.id)!.won).toBe(true);
  expect(s.engine.state.instances[discarded.id].zone).toBe("hand");
  expect(s.subject.rotated).toBe(true);
  expect(s.engine.state.relations.some(relation => relation.kind === "free-trade")).toBe(true);
  return s;
}
export function leadersWorldBurn(s: Setup, restart = false) {
  s.seat.drakh = true;
  action(s, `sponsor:${s.subjectId}`);
  settle(s, restart, s.hostId);
  expect(s.subject.zone).toBe("agenda");
  s.host.rotated = false;
  const definition = {...s.make("burn-racial-location", "location", {military: 5}),
    printedRace: "Narn", raceRestricted: true, printedCost: 4};
  const target = put(s, HUMAN, definition, "hand");
  const before = s.seat.appliedInfluence;
  expect(chooseAction(s.engine, HUMAN, `sponsor:${target.id}`).ok).toBe(false);
  action(s, `leaders-burn-sponsor:${target.id}:${target.entryGeneration}`);
  settle(s, restart, NARN, s.hostId);
  expect(s.engine.state.instances[target.id].controllerSeat).toBe(NARN);
  expect(s.seat.appliedInfluence - before).toBe(4);
  s.engine.state.tensions["Human->Narn"] = 5;
  action(s, `leaders-burn-war:${s.subjectId}:${s.subject.entryGeneration}:${NARN}`);
  settle(s, restart);
  expect(s.engine["warEnemySeats"](HUMAN)).toContain(NARN);
  expect(s.subject.rotated).toBe(true);
  return s;
}

export function leadersWorldBackroom(s: Setup, restart = false, counter = false) {
  expect(s.definition.id).toBe("owner:118");
  action(s, `sponsor:${s.subjectId}`);
  settle(s, restart, s.hostId);
  expect(s.subject.attachedTo).toBe(s.hostId);
  const before = s.seat.appliedInfluence;
  const event = put(s, HUMAN, s.make("backroom-call", "event", {}, [], "event.call-vote"), "hand");
  action(s, `play:${event.id}`);
  for (let count = 0; count < 30 && s.engine.state.pending?.resume.flow !== "leaders-backroom"; count++) {
    const p = s.engine.state.pending;
    if (!p) break;
    pick(s, p.options.find(option => option.id === "abstain")?.id ??
      p.options.find(option => option.id === "decline")?.id ?? p.options[0].id, restart);
  }
  expect(s.engine.state.pending?.resume.stage).toBe("target");
  expect(s.engine.state.pending?.options.some(option => option.id === "absent-Minbari")).toBe(true);
  pick(s, "absent-Minbari", restart);
  pick(s, "yes", restart);
  pick(s, "amount:2", restart);
  expect(s.seat.appliedInfluence - before).toBe(2);
  expect(s.engine.state.voteRound?.backroomVirtualVotes?.["absent-Minbari"]).toBe("yes");
  const otherBefore = s.other.appliedInfluence;
  for (let count = 0; count < 10 && s.engine.state.pending?.resume.stage === "counter"; count++) {
    const p = s.engine.state.pending;
    pick(s, counter && p.chooserSeat === NARN ? "counter" : "pass", restart);
  }
  expect(s.other.appliedInfluence - otherBefore).toBe(counter ? 3 : 0);
  settle(s, restart);
  expect(s.subject.rotated).toBe(false);
  return s;
}

export function leadersWorldTheoBuild(s: Setup, restart = false, peer?: CardDefinition) {
  action(s, `sponsor:${s.subjectId}`);
  settle(s, restart, s.hostId);
  const target = put(s, NARN, peer ?? s.make("theo-builder"), "innerCircle");
  s.engine.state.turn = Math.max(2, s.engine.state.turn);
  target.neutralized = true;
  target.neutralizedAtTurn = s.engine.state.turn - 1;
  s.other.influenceRating = 9;
  s.other.appliedInfluence = 0;
  expect(chooseAction(s.engine, NARN, `build:${target.id}`).ok).toBe(false);
  action(s, `leaders-theo:${s.subjectId}:${s.subject.entryGeneration}:${target.id}:${target.entryGeneration}`);
  settle(s, restart);
  action(s, `build:${target.id}`, NARN);
  settle(s, restart);
  expect(s.other.influenceRating).toBe(10);
  expect(s.other.appliedInfluence).toBe(3);
  expect(s.engine.state.instances[target.id].neutralized).toBe(true);
  expect(s.engine.state.instances[target.id].leadersWorldTheo?.used).toBe(true);
  return s;
}
export function leadersWorldBurnConquest(s: Setup, restart = false, age = false) {
  s.seat.drakh = true;
  action(s, `sponsor:${s.subjectId}`);
  settle(s, restart, s.hostId);
  const ageCard=age?put(s,HUMAN,[...s.catalog.values()].find(card=>card.name==="Age of Conquest")!):undefined;
  if(ageCard) {ageCard.attachedTo=s.subjectId;ageCard.faceDown=true;}
  for(let index=0;index<3;index++)put(s,HUMAN,s.make(`burn-age-draw-${index}`),"deck");
  const beforeInfluence=s.seat.influenceRating,beforeHand=s.engine["hand"](HUMAN).length,beforeDrawIndex=s.engine.state.drawHistory?.length??0;
  const location = put(s, NARN, s.make("burn-conquest-location", "location", {military: 5}));
  const fleet = put(s, HUMAN, s.make("burn-conquest-fleet", "fleet", {military: 10}));
  const supporter = put(s, HUMAN, s.make("burn-shadow-supporter", "fleet", {military: 20}));
  const assault = [...s.catalog.values()].find(card => card.name === "Shadow Assault")!;
  const c = serviceConflict(s, "intrigue", assault);
  c.initiatorSeat = HUMAN;
  c.targetFactionSeat = null;
  c.targetLocationId = location.id;
  c.targetLocationGeneration = location.entryGeneration;
  action(s, `support:${supporter.id}:${c.id}`);
  settle(s, restart);
  serviceResolve(s, s.engine.state.conflicts.find(conflict => conflict.id === c.id)!);
  expect(s.engine.state.pending?.resume.flow).toBe("shadow-assault-win");
  pick(s, `war-capture:${fleet.id}`, restart);
  expect(s.engine.state.continuityRuleChoice?.kind).toBe("leaders-burn-conquer");
  pick(s, "remove", restart);
  settle(s, restart, age?"reveal":"decline");
  if(ageCard) {
    expect(s.seat.influenceRating-beforeInfluence).toBe(2);
    const draws=s.engine.state.drawHistory?.filter(draw=>draw.sourceId===ageCard.id)??[];
    expect(draws).toHaveLength(3);
    expect(draws.every(draw=>s.engine.state.instances[draw.instanceId].zone==="hand")).toBe(true);
    const ordinary=s.engine.state.drawHistory?.slice(beforeDrawIndex).filter(draw=>draw.kind==="free"&&draw.seatId===HUMAN)??[];
    expect(s.engine["hand"](HUMAN).length-beforeHand).toBe(3+ordinary.length);
    expect(s.engine.state.instances[ageCard.id].faceDown).toBe(false);
  }
  expect(s.engine.state.instances[location.id].zone).toBe("removed");
  expect(s.subject.effectCounters?.burn).toBe(1);
  const actual = s.engine.state.conflicts.find(conflict => conflict.id === c.id)!;
  expect(actual.locationsCapturedIds).not.toContain(location.id);
  expect(s.engine["warEnemySeats"](HUMAN)).toContain(NARN);
  expect(s.engine.state.instances[fleet.id].rotated).toBe(true);
  return s;
}

export function leadersWorldHiveBlankers(s: Setup, restart = false) {
  action(s, `sponsor:${s.subjectId}`);settle(s,restart,s.hostId);
  const donor=put(s,NARN,s.catalog.get("owner:1619")!);
  const host=put(s,NARN,{...s.make("hive-blanker-host","character",{diplomacy:4},["Gaim"]),printedRace:"Non-Aligned"});
  const impairment=[...s.catalog.values()].find(card=>card.name==="Forced Impairment")!;
  const applyBlanker=()=>{
    s.engine.state.pending=null;s.engine.state.phase="action";
    const supporter=put(s,HUMAN,s.make(`hive-blanker-supporter-${s.engine.state.nextSerial}`,"character",{intrigue:20}));
    const c=serviceConflict(s,"intrigue",impairment);
    c.initiatorSeat=HUMAN;c.targetFactionSeat=null;c.targetCardId=donor.id;c.targetCardGeneration=donor.entryGeneration;
    action(s,`support:${supporter.id}:${c.id}`);settle(s,restart);
    serviceResolve(s,s.engine.state.conflicts.find(conflict=>conflict.id===c.id)!);settle(s,restart);
    const attached=s.engine.state.instances[c.cardInstanceId!];
    expect(attached.attachedTo).toBe(donor.id);
    expect(attached.convertedCardType).toBe("enhancement");
    return attached.id;
  };
  const old=applyBlanker();
  expect(s.engine["hostTextBlanked"](s.engine.state.instances[donor.id])).toBe(true);
  s.engine.state.pending=null;s.engine.state.phase="action";
  action(s,`leaders-hive:${s.subjectId}:${s.subject.entryGeneration}:${donor.id}:${donor.entryGeneration}:${host.id}:${host.entryGeneration}`);settle(s,restart);
  expect(s.engine.state.instances[old].attachedTo).toBe(donor.id);
  expect(s.engine["hostTextBlanked"](s.engine.state.instances[donor.id])).toBe(false);
  expect(currentAbility(s.engine.state,s.engine.state.instances[host.id],s.catalog.get(host.definitionId)!,"diplomacy",s.catalog)).toBe(5);
  const newer=applyBlanker();
  expect(newer).not.toBe(old);
  expect(s.engine["hostTextBlanked"](s.engine.state.instances[donor.id])).toBe(true);
  expect(currentAbility(s.engine.state,s.engine.state.instances[host.id],s.catalog.get(host.definitionId)!,"diplomacy",s.catalog)).toBe(4);
  expect(JSON.stringify(s.engine.project(HUMAN))).not.toContain("leadersWorldHiveAttachments");
  expect(JSON.stringify(s.engine.project(NARN))).not.toContain("leadersWorldHiveAttachments");
  return s;
}

export function leadersWorldCitizenForeign(s: Setup, restart = false, delayed = false, war = false) {
  const old=put(s,NARN,s.catalog.get("owner:565")!,"innerCircle");
  const attached=put(s,NARN,s.make("citizen-foreign-attached","enhancement"));attached.attachedTo=old.id;
  expect(chooseAction(s.engine,HUMAN,`replace:${old.id}:${s.subjectId}`).ok).toBe(false);
  const loss=put(s,HUMAN,s.make("citizen-last-turn-loss","conflict",{},[],"fixture.responses.loss"),"hand");
  if(war)s.engine["declareWar"](HUMAN,NARN,"forced");
  const c=declare(s,war?"declare-war":loss.id,restart,NARN);
  const support=put(s,HUMAN,s.make("citizen-last-turn-support",war?"fleet":"character",war?{military:12}:{intrigue:12}));
  action(s,`support:${support.id}:${c.id}`);settle(s,restart);
  const before=s.other.influenceRating;
  if(delayed)s.engine.state.turn++;
  serviceResolve(s,s.engine.state.conflicts.find(conflict=>conflict.id===c.id)!);settle(s,restart);
  expect(s.other.influenceRating-before).toBe(-1);
  expect(s.engine.state.leadersWorldConflictLosses).toContainEqual(expect.objectContaining({
    turn:s.engine.state.turn,seatId:NARN,conflictId:c.id,initiatorSeat:HUMAN,
  }));
  s.engine.state.pending=null;s.engine.state.phase="action";
  expect(chooseAction(s.engine,HUMAN,`replace:${old.id}:${s.subjectId}`).ok).toBe(false);
  s.engine.state.turn++;
  const handBefore=s.engine["hand"](HUMAN).length;
  action(s,`replace:${old.id}:${s.subjectId}`);settle(s,restart,"confirm","none");
  expect(s.engine.state.instances[old.id].zone).toBe("removed");
  expect(s.subject.controllerSeat).toBe(NARN);
  expect(s.engine.state.instances[attached.id].attachedTo).toBe(s.subjectId);
  expect(s.engine["hand"](HUMAN).length).toBe(handBefore-1);
  expect(s.engine["councilVoter"](s.other)).toBe(false);
  return s;
}

export function leadersWorldTheoMatheson(s: Setup, restart = false) {
  action(s,`sponsor:${s.subjectId}`);settle(s,restart,s.hostId);
  const matheson=[...s.catalog.values()].find(card=>card.name==="John Matheson")!;
  const source=put(s,NARN,matheson,"innerCircle");
  const target=put(s,HUMAN,s.make("theo-crusade-target","character",{diplomacy:4},["Crusade"]));
  s.engine.state.turn=Math.max(2,s.engine.state.turn);
  source.neutralized=true;source.neutralizedAtTurn=s.engine.state.turn-1;
  action(s,`leaders-theo:${s.subjectId}:${s.subject.entryGeneration}:${source.id}:${source.entryGeneration}`);settle(s,restart);
  action(s,`activate:${source.id}`,NARN);settle(s,restart,"diplomacy",target.id);
  expect(currentAbility(s.engine.state,s.engine.state.instances[target.id],s.catalog.get(target.definitionId)!,"diplomacy",s.catalog)).toBe(6);
  expect(currentAbility(s.engine.state,s.engine.state.instances[source.id],matheson,"diplomacy",s.catalog)).toBe(0);
  expect(s.engine.state.instances[source.id].leadersWorldTheo?.used).toBe(true);
  s.engine.state.turn++;
  expect(s.engine["canSustainAbility"](s.engine.state.instances[source.id])).toBe(false);
  expect(currentAbility(s.engine.state,s.engine.state.instances[target.id],s.catalog.get(target.definitionId)!,"diplomacy",s.catalog)).toBe(4);
  return s;
}

export function leadersWorldHiveAmbassador(s: Setup, restart = false) {
  action(s,`sponsor:${s.subjectId}`);settle(s,restart,s.hostId);
  const shelah=put(s,NARN,s.catalog.get("owner:1350")!);
  const donor=put(s,NARN,s.catalog.get("owner:1619")!);
  expect(shelah.id).not.toBe(s.other.ambassadorInstanceId);
  expect(chooseAction(s.engine,HUMAN,`leaders-hive:${s.subjectId}:${s.subject.entryGeneration}:${shelah.id}:${shelah.entryGeneration}:${donor.id}:${donor.entryGeneration}`).ok).toBe(false);
  expect(s.subject.rotated).toBe(false);
  expect(s.engine.state.instances[shelah.id].convertedCardType).toBeUndefined();
  const before=currentAbility(s.engine.state,shelah,s.catalog.get(shelah.definitionId)!,"diplomacy",s.catalog);
  action(s,`leaders-hive:${s.subjectId}:${s.subject.entryGeneration}:${donor.id}:${donor.entryGeneration}:${shelah.id}:${shelah.entryGeneration}`);settle(s,restart);
  expect(s.engine.state.instances[donor.id].attachedTo).toBe(shelah.id);
  expect(currentAbility(s.engine.state,s.engine.state.instances[shelah.id],s.catalog.get(shelah.definitionId)!,"diplomacy",s.catalog)).toBe(before+1);
  return s;
}
