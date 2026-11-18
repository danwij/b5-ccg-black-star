import {configureCurrentConflictPeer} from "./final-conflict-peer-context";
import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {getBehavior} from "@b5/card-behaviors";
import {currentAbility} from "../../engine-kernel/src/stats";
import {effectiveCardDefinition} from "../../engine-kernel/src/copied-definition";
import {copyEntrySetup,copyEntryAct,copyEntrySettle,copyEntrySponsor,runShadowEntry,runDroneEntry,runDroneRecovery,runChangeling,runMutualDefense,type CopyEntrySetup} from "./copy-entry-fixtures";
import {runCopyConflict,propertyCopyConflict} from "./copy-conflict-fixtures";
import {put,owned,HUMAN,NARN,chooseAction,serviceChoice,serviceRestart} from "./ongoing-twenty-fixtures";
import {serviceConflict} from "./finite-services-five-fixtures";
import {LEAGUE} from "./helpers";

export const copyEntryIds: readonly string[]=["owner:226","owner:414","owner:1250","owner:1340","owner:1675","owner:953"];

function copiedFanaticAttack(s:CopyEntrySetup,restart=false) {
  const host=owned(s,s.subject.changelingNet!.hostId);
  const c=serviceConflict(s,"intrigue");c.type="intrigue";
  const target=put(s,NARN,{...s.make("copy-peer-NA-victim","character",{intrigue:3}),printedRace:"Non-Aligned"});
  copyEntryAct(s,`support:${target.id}:${c.id}`,NARN);copyEntrySettle(s,restart);
  copyEntryAct(s,`attack:${host.id}:${target.id}:${c.id}`);copyEntrySettle(s,restart);
  expect(owned(s,target.id).neutralized).toBe(true);
  expect(owned(s,target.id).severeDamage).toBe(7); // host8 plus printed +2, against threshold3
  expect(s.engine.state.attackHistory?.at(-1)?.damage).toBe(10);
}
function pairedCopyWitness(s:CopyEntrySetup) {
  s.engine.state.phase="ready";s.engine.state.turn++;s.engine.state.readyRounds++;
  s.engine.state.pending=null;s.engine["continueReadySustain"]();
  for(let n=0;n<30;n++){
    if(s.engine.snapshot().pending?.kind!=="sustain")break;
    expect(serviceChoice(s,"sustain:none").ok).toBe(true);
  }
  copyEntrySettle(s,false,"done","sustain:none");
  s.engine.state.phase="action";s.engine.state.pending=null;
  const donor=put(s,NARN,s.catalog.get("owner:1012")!);
  s.engine.state.randomState=1;
  copyEntryAct(s,`copy-net:${s.subjectId}`);copyEntrySettle(s,false,"copy",donor.id);
  copiedFanaticAttack(s);
}
function changelingPeer(peer:CardDefinition) {
  const s=copyEntrySetup("owner:226",peer);runChangeling(s,false,"copy",peer);
  const host=owned(s,s.subject.changelingNet!.hostId),copy=effectiveCardDefinition(s.engine.state,host,s.catalog)!;
  expect(host.copiedCard?.source?.id).toBeDefined();
  expect(copy.boldTraits).toEqual(["Corporate"]);expect(copy.identityClass).toBe("limited");
  if(peer.id==="owner:1012")copiedFanaticAttack(s);
  else if(peer.id==="owner:34"){
    const c=serviceConflict(s,"diplomacy");c.type="diplomacy";c.initiatorSeat=NARN;c.targetFactionSeat=HUMAN;
    copyEntryAct(s,`oppose:${host.id}:${c.id}`);copyEntrySettle(s);
    expect(currentAbility(s.engine.state,owned(s,host.id),s.catalog.get(host.definitionId)!,"diplomacy",s.catalog)).toBe(12);
  } else if(peer.id==="owner:1582"){
    const cop=put(s,HUMAN,s.make("copy-peer-psi-cop","character",{intrigue:3},["Psi Cop"]),"hand"),paid=s.seat.appliedInfluence;
    expect(chooseAction(s.engine,HUMAN,`sponsor:${cop.id}`).ok).toBe(false);
    expect(owned(s,cop.id).zone).toBe("hand");expect(s.seat.appliedInfluence).toBe(paid);
    pairedCopyWitness(s);
  } else if(peer.id==="owner:1028"){
    const paid=s.seat.appliedInfluence;
    expect(chooseAction(s.engine,HUMAN,`activate:${host.id}`).ok).toBe(false);expect(s.seat.appliedInfluence).toBe(paid);
    pairedCopyWitness(s);
  } else {
    expect(peer.id,"Review the actual copied ordinary-text oracle").toBe("owner:1197");
    expect(copy.printedText).toBe("");expect(copy.boldTraits).not.toContain("Ranger");
    pairedCopyWitness(s);
  }
  return s;
}

function shadowPeer(peer:CardDefinition) {
  const s=runShadowEntry(copyEntrySetup("owner:1340",peer));
  const card=put(s,HUMAN,peer,"hand"),paid=s.seat.appliedInfluence,chaos=s.subject.chaos;
  // These exact sampled printings lack a requirement for the Shadow War to be in effect.
  expect(peer.printedText).not.toMatch(/(?:only|may|requires)[^.]{0,100}(?:Shadow War is in effect|Shadow War is in progress)/i);
  expect(chooseAction(s.engine,HUMAN,`shadow-entry:${s.subjectId}:${card.id}`).ok).toBe(false);
  expect(owned(s,card.id).definitionId).toBe(peer.id);expect(owned(s,card.id).zone).toBe("hand");
  expect(s.subject.chaos).toBe(chaos);expect(s.seat.appliedInfluence).toBe(paid);
  return s;
}

function mutualPeer(peer:CardDefinition) {
  const s=copyEntrySetup("owner:953",peer,true);
  s.engine.state.isa.exists=true;s.engine.state.isa.members=[HUMAN,NARN];s.engine.state.isa.founderSeat=HUMAN;
  copyEntrySponsor(s);
  const fleet=put(s,NARN,s.make("mutual-peer-source","fleet",{military:100}));
  if(peer.primaryType==="fleet"){
    const target=put(s,LEAGUE,peer);s.engine["addRelation"]("war",[HUMAN,LEAGUE]);
    copyEntryAct(s,`attack:${fleet.id}:${target.id}:outside`);copyEntrySettle(s);
    expect(owned(s,target.id).neutralized).toBe(true);
    expect(owned(s,target.id).severeDamage).toBe(100-peer.printedAbilities.military!);
    expect(s.engine.state.attackHistory?.at(-1)?.damage).toBe(100);
    expect(s.engine.state.attackHistory?.at(-1)?.attackerSeat).toBe(NARN);
  } else if(peer.primaryType==="character"){
    const target=put(s,HUMAN,peer),c=serviceConflict(s,"military");c.type="military";
    c.targetFactionSeat=null;c.targetCardId=target.id;c.targetCardGeneration=target.entryGeneration;
    copyEntryAct(s,`oppose:${fleet.id}:${c.id}`);copyEntrySettle(s);
    expect(c.commitments.some(entry=>entry.instanceId===fleet.id&&entry.seatId===HUMAN&&entry.role==="oppose")).toBe(true);
  } else {
    expect(peer.primaryType).toBe("conflict");
    const physical=put(s,NARN,peer),spec=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])!.conflict!;
    const c=s.engine["addConflict"]({origin:"card",cardInstanceId:physical.id,behaviorId:peer.behaviorRefsByRuleset["published-original-v1"],type:spec.conflictType,initiatorSeat:NARN,war:spec.war,multiSide:spec.multiSide,automaticOpposition:spec.automaticOpposition,resolveFirst:spec.resolveFirst,rewardMargin:spec.rewardMargin,faceDown:false});
    c.status="initiated";
    if(peer.id==="owner:1006"){
      c.targetFactionSeat=HUMAN;const cont=put(s,HUMAN,s.catalog.get("owner:399")!);cont.attachedTo=s.hostId;cont.faceDown=true;cont.contingencyHostGeneration=s.host.entryGeneration;
    } else if(peer.id==="owner:110"){
      const target=put(s,HUMAN,s.make("mutual-pawns-target"));c.targetCardId=target.id;c.targetCardGeneration=target.entryGeneration;
      const ambassador=owned(s,s.other.ambassadorInstanceId!);ambassador.marks.doom=(ambassador.marks.doom??0)+1;
    } else if(peer.id==="owner:153"){
      const target=put(s,HUMAN,s.make("mutual-location-target","location",{military:5}));c.targetLocationId=target.id;c.targetLocationGeneration=target.entryGeneration;
    } else if(peer.id==="owner:1250"){
      const target=put(s,HUMAN,s.catalog.get("owner:1024")!);target.enhancedFactionSeat=HUMAN;c.targetCardId=target.id;c.targetCardGeneration=target.entryGeneration;
      c.copyConflictPlan={kind:"reverse",definition:structuredClone(s.catalog.get(target.definitionId)!),sourceGeneration:physical.entryGeneration,destination:"global"};
    } else if(["owner:1265","owner:1537","owner:317"].includes(peer.id))configureCurrentConflictPeer(s,c,peer,HUMAN);
    else expect(peer.id).toBe("owner:290");
    if(peer.id==="owner:153"||peer.id==="owner:1265"){
      copyEntryAct(s,`oppose:${fleet.id}:${c.id}`);copyEntrySettle(s);
      expect(c.commitments.some(entry=>entry.instanceId===fleet.id&&entry.seatId===HUMAN)).toBe(true);
    } else {
      const paid=s.seat.appliedInfluence;
      expect(chooseAction(s.engine,HUMAN,`oppose:${fleet.id}:${c.id}`).ok).toBe(false);expect(owned(s,fleet.id).rotated).toBe(false);expect(s.seat.appliedInfluence).toBe(paid);
      const witness=serviceConflict(s,"military");witness.type="military";witness.initiatorSeat=NARN;witness.targetFactionSeat=HUMAN;
      copyEntryAct(s,`oppose:${fleet.id}:${witness.id}`);copyEntrySettle(s);
      expect(s.engine.state.conflicts.find(entry=>entry.id===witness.id)!.commitments.some(entry=>entry.instanceId===fleet.id&&entry.seatId===HUMAN)).toBe(true);
    }
  }
  expect(owned(s,fleet.id).controllerSeat).toBe(NARN);expect(s.subject.definitionId).toBe("owner:953");
  return s;
}

export function runCopyEntry(s:CopyEntrySetup, restart=false) {
  if(s.definition.id==="owner:226")return runChangeling(s,restart);
  if(s.definition.id==="owner:414")return runDroneEntry(s,restart);
  if(s.definition.id==="owner:1340")return runShadowEntry(s,restart);
  return runMutualDefense(s,restart);
}
export function probeCopyEntry(definition:CardDefinition,peer?:CardDefinition) {
  if(["owner:1250","owner:1675"].includes(definition.id))return runCopyConflict(definition.id,false,peer);
  if(!peer)return runCopyEntry(copyEntrySetup(definition.id,undefined,definition.id==="owner:953"));
  if(definition.id==="owner:226")return changelingPeer(peer);
  if(definition.id==="owner:414"){
    const s=copyEntrySetup(definition.id,peer);s.seat.race=peer.printedRace!;s.seat.originalRace=peer.printedRace!;
    runDroneEntry(s,false,peer);
    if(peer.id==="owner:1021")runDroneRecovery(s);
    return s;
  }
  if(definition.id==="owner:1340")return shadowPeer(peer);
  return mutualPeer(peer);
}
export function propertyCopyEntry(definition:CardDefinition) {
  if(["owner:1250","owner:1675"].includes(definition.id))return propertyCopyConflict(definition.id);
  const s=copyEntrySetup(definition.id,undefined,definition.id==="owner:953"),before=s.engine.snapshot();
  runCopyEntry(s);const after={state:s.engine.snapshot(),human:s.engine.project(HUMAN),other:s.engine.project(NARN)};
  s.engine.restore(before);runCopyEntry(s,true);
  expect({state:s.engine.snapshot(),human:s.engine.project(HUMAN),other:s.engine.project(NARN)}).toEqual(after);
  serviceRestart(s);expect(s.engine.project(HUMAN)).toEqual(after.human);
  return s;
}
