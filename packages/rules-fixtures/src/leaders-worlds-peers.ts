import {configureCurrentConflictPeer} from "./final-conflict-peer-context";
import {expect} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition} from "@b5/rules-api";
import {currentAbility,hasCharacterTrait} from "../../engine-kernel/src/stats";
import {leadersWorldsSetup,leadersWorldsIds,leadersWorldKosh,leadersWorldCitizen,leadersWorldHive,
  leadersWorldTheo,leadersWorldTheoBuild,leadersWorldRoam,leadersWorldBurn,leadersWorldBackroom} from "./leaders-worlds-fixtures";
import {put,action,settle,pick,HUMAN,NARN,chooseAction,serviceRestart} from "./ongoing-twenty-fixtures";
import {serviceConflict,serviceResolve} from "./finite-services-five-fixtures";

type Setup = ReturnType<typeof leadersWorldsSetup>;
export const leadersWorldsCardIds: readonly string[] = leadersWorldsIds;
export function runLeadersWorlds(s: Setup, restart = false): Setup {
  if (s.definition.id === "owner:69") return leadersWorldKosh(s, restart);
  if (s.definition.id === "owner:173") return leadersWorldTheo(s, restart);
  if (s.definition.id === "owner:235") return leadersWorldCitizen(s, restart);
  if (s.definition.id === "owner:795") return leadersWorldBurn(s, restart);
  if (s.definition.id === "owner:1257") return leadersWorldRoam(s, restart);
  if (s.definition.id === "owner:1491") return leadersWorldHive(s, restart);
  return leadersWorldBackroom(s, restart);
}
export function propertyLeadersWorlds(definition: CardDefinition): void {
  const s = leadersWorldsSetup(definition.id), before = s.engine.snapshot();
  type Command = {actor: Parameters<Setup["engine"]["apply"]>[0]; command: Parameters<Setup["engine"]["apply"]>[1]};
  let retry: Command | undefined;
  const apply = s.engine.apply.bind(s.engine);
  s.engine.apply = (actor, command) => {
    const result = apply(actor, command);
    if (result.ok) retry = {actor, command: structuredClone(command)};
    return result;
  };
  runLeadersWorlds(s);
  const result = {state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)};
  s.engine.restore(before);
  runLeadersWorlds(s);
  expect({state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)}).toEqual(result);
  const receipt = retry as Command | undefined;
  expect(receipt).toBeDefined();
  const beforeRetry = s.engine.snapshot();
  expect(s.engine.apply(receipt!.actor, receipt!.command).ok).toBe(true);
  expect(s.engine.snapshot()).toEqual(beforeRetry);
  serviceRestart(s);
  expect(s.engine.project(HUMAN)).toEqual(result.human);
  expect(s.engine.project(NARN)).toEqual(result.narn);
}
function koshPeer(s: Setup, peer: CardDefinition): Setup {
  const prior = peer.primaryType === "character" ? put(s, NARN, peer) : undefined;
  leadersWorldKosh(s);
  if (prior) {
    expect(s.engine.state.instances[prior.id].zone).toBe(peer.name === "Kosh Naranek" ? "discard" : "support");
    return s;
  }
  if (peer.primaryType === "conflict") {
    s.subject.rotated = false;
    const c = serviceConflict(s, "diplomacy", peer);
    const option = `leaders-kosh:${s.subjectId}:${s.subject.entryGeneration}:${c.id}:support`;
    if (c.type === "diplomacy" && !c.multiSide) {
      const before = s.engine["conflictStrength"](c).support;
      action(s, option);settle(s);
      expect(s.engine["conflictStrength"](c).support-before).toBe(4);
      expect(c.commitments.some(entry=>entry.instanceId===s.subjectId)).toBe(false);
    } else {
      const before = s.seat.appliedInfluence;
      expect(chooseAction(s.engine,HUMAN,option).ok).toBe(false);
      expect(s.seat.appliedInfluence).toBe(before);
    }
  }
  return s;
}
function theoPeer(s: Setup, peer: CardDefinition): Setup {
  const rule = getBehavior(peer.behaviorRefsByRuleset["published-original-v1"]);
  if (peer.primaryType === "character" && !rule?.character?.cannotInnerCircle)
    return leadersWorldTheoBuild(s, false, peer);
  const target = put(s,NARN,peer);
  target.neutralized = true;
  target.neutralizedAtTurn = Math.max(0,s.engine.state.turn-1);
  const before = s.seat.appliedInfluence;
  expect(chooseAction(s.engine,HUMAN,`leaders-theo:${s.subjectId}:${s.subject.entryGeneration}:${target.id}:${target.entryGeneration}`).ok).toBe(false);
  expect(s.seat.appliedInfluence).toBe(before);
  return leadersWorldTheo(s);
}
function citizenPeer(s: Setup, peer: CardDefinition): Setup {
  if (["enhancement","aftermath","contingency"].includes(peer.primaryType)) {
    const candidate = put(s,NARN,peer,"discard");
    expect(chooseAction(s.engine,HUMAN,`replace:${candidate.id}:${s.subjectId}`).ok).toBe(false);
    expect(s.engine.state.instances[candidate.id].zone).toBe("discard");
    return leadersWorldCitizen(s);
  }
  const card = peer.primaryType === "conflict" ? undefined : put(s,NARN,peer);
  if (card && peer.primaryType === "character") {
    const before=s.seat.appliedInfluence;
    expect(chooseAction(s.engine,HUMAN,`replace:${card.id}:${s.subjectId}`).ok).toBe(false);
    expect(s.seat.appliedInfluence).toBe(before);
  }
  leadersWorldCitizen(s);
  if (peer.primaryType === "fleet" && card) {
    card.controllerSeat=HUMAN;s.subject.rotated=false;
    const option=`lead:${s.subjectId}:${card.id}`;
    if (s.engine["actionOptions"](HUMAN,false).some(choice=>choice.id===option)) {
      action(s,option);settle(s);
      expect(s.engine["leadersWorldCitizenPermission"](s.engine.state.instances[card.id])).toBe(true);
    } else expect(chooseAction(s.engine,HUMAN,option).ok).toBe(false);
  }
  if (peer.primaryType === "conflict") {
    const c=serviceConflict(s,"diplomacy",peer);
    s.subject.rotated=false;
    const option=`support:${s.subjectId}:${c.id}`;
    if (s.engine["actionOptions"](HUMAN,false).some(choice=>choice.id===option)) {
      action(s,option);settle(s);
      expect(c.commitments.some(entry=>entry.instanceId===s.subjectId)).toBe(true);
    } else expect(chooseAction(s.engine,HUMAN,option).ok).toBe(false);
    expect(s.engine["leadersWorldCitizenPermission"](s.subject)).toBe(true);
  }
  return s;
}
function hivePeer(s: Setup, peer: CardDefinition): Setup {
  if(peer.primaryType==="character")return leadersWorldHive(s,false,peer);
  action(s,`sponsor:${s.subjectId}`);settle(s,false,s.hostId);
  const donor=put(s,NARN,s.catalog.get("owner:1619")!);
  const host=put(s,NARN,{...s.make("hive-peer-host","character",{diplomacy:4,intrigue:4,leadership:4,psi:1},["Gaim"]),printedRace:"Non-Aligned"});
  let counterpart:string;
  if(peer.primaryType==="conflict") {
    const c=serviceConflict(s,"diplomacy",peer);counterpart=c.id;
    const option=`support:${donor.id}:${c.id}`;
    if(s.engine["actionOptions"](NARN,false).some(choice=>choice.id===option)){action(s,option,NARN);settle(s);}
  } else {
    const attachment=put(s,NARN,peer,"hand");counterpart=attachment.id;
    const legal = peer.primaryType === "enhancement" && s.engine["enhancementAttachmentLegal"](attachment,donor);
    if (legal) {s.engine["moveZone"](attachment,"support");attachment.attachedTo=donor.id;}
    else {
      expect(chooseAction(s.engine,HUMAN,`leaders-hive:${s.subjectId}:${s.subject.entryGeneration}:${attachment.id}:${attachment.entryGeneration}:${host.id}:${host.entryGeneration}`).ok).toBe(false);
      expect(s.engine.state.instances[attachment.id].zone).toBe("hand");
    }
  }
  const before=currentAbility(s.engine.state,host,s.catalog.get(host.definitionId)!,"diplomacy",s.catalog);
  action(s,`leaders-hive:${s.subjectId}:${s.subject.entryGeneration}:${donor.id}:${donor.entryGeneration}:${host.id}:${host.entryGeneration}`);settle(s);
  expect(s.engine.state.instances[donor.id].convertedCardType).toBe("enhancement");
  expect(currentAbility(s.engine.state,host,s.catalog.get(host.definitionId)!,"diplomacy",s.catalog)).toBe(before+1);
  if(peer.primaryType==="conflict")expect(s.engine.state.conflicts.find(c=>c.id===counterpart)!.commitments.some(entry=>entry.instanceId===donor.id)).toBe(false);
  else expect(s.engine.state.instances[counterpart].attachedTo).toBe(s.engine.state.instances[counterpart].zone === "hand" ? null : donor.id);
  return s;
}
function roamPeer(s: Setup, peer: CardDefinition): Setup {
  if(["agenda","character","fleet","group"].includes(peer.primaryType)) {
    const discarded=put(s,HUMAN,peer,"discard");
    return leadersWorldRoam(s,false,discarded.id);
  }
  if(peer.primaryType==="conflict") {
    action(s,`sponsor:${s.subjectId}`);settle(s,false,s.hostId);
    const discarded=put(s,HUMAN,s.make("roam-peer-discard","group"),"discard");
    const supporter=put(s,HUMAN,s.make("roam-peer-supporter",getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.conflict?.conflictType==="military"?"fleet":"character",{diplomacy:8,intrigue:8,leadership:8,military:8,psi:8},["Ranger"]));
    const target=put(s,NARN,s.make("roam-peer-target"));
    const contingency=put(s,NARN,s.catalog.get("owner:1005")!);contingency.attachedTo=put(s,NARN,s.make("peer-contingency-fleet","fleet",{military:5})).id;contingency.faceDown=true;
    const c=serviceConflict(s,"intrigue",peer);c.initiatorSeat=HUMAN;c.targetFactionSeat=NARN;
    c.targetCardId=target.id;c.targetCardGeneration=target.entryGeneration;
    if(["owner:1537","owner:317"].includes(peer.id))configureCurrentConflictPeer(s,c,peer,NARN);
    const option=`support:${supporter.id}:${c.id}`;
    if(s.engine["actionOptions"](HUMAN,false).some(choice=>choice.id===option)) {action(s,option);settle(s);}
    serviceResolve(s,s.engine.state.conflicts.find(conflict=>conflict.id===c.id)!);
    for(let count=0;count<60&&s.engine.state.pending?.resume.flow!=="leaders-roam";count++) {
      const p=s.engine.state.pending;
      if(!p||p.kind==="aftermath")break;
      pick(s,p.options.find(choice=>["decline","done","pass"].includes(choice.id))?.id??p.options[0].id);
    }
    const expected=peer.id!=="owner:1265";
    if(["owner:1006","owner:110","owner:1265","owner:1530","owner:297"].includes(peer.id))
      expect(s.engine.state.pending?.resume.flow==="leaders-roam").toBe(expected);
    if(s.engine.state.pending?.resume.flow==="leaders-roam") {
      pick(s,discarded.id);settle(s);
      expect(s.engine.state.instances[discarded.id].zone).toBe("hand");
      expect(s.subject.rotated).toBe(true);
    } else {
      expect(s.engine.state.instances[discarded.id].zone).toBe("discard");
      // A same-engine positive Trade Pact witness exercises the retrieval branch.
      s.engine.state.pending=null;s.engine.state.phase="action";s.subject.rotated=false;s.host.rotated=false;
      return leadersWorldRoam(s,false,discarded.id);
    }
    return s;
  }
  const target=put(s,NARN,peer,"hand");
  expect(chooseAction(s.engine,HUMAN,`replace-homeworld:${target.id}:${s.subjectId}`).ok).toBe(false);
  expect(s.engine.state.instances[target.id].zone).toBe("hand");
  return leadersWorldRoam(s);
}
function burnPeer(s: Setup, peer: CardDefinition): Setup {
  leadersWorldBurn(s);
  if(peer.primaryType==="location") {
    const card=put(s,HUMAN,peer,"hand");s.host.rotated=false;
    const option=`leaders-burn-sponsor:${card.id}:${card.entryGeneration}`;
    const eligible=s.engine["leadersWorldBurnSponsorLegal"](HUMAN,card),before=s.seat.appliedInfluence;
    if(eligible) {
      action(s,option);settle(s,false,NARN,HUMAN,s.hostId);
      expect(s.engine.state.instances[card.id].zone).toBe("support");
      expect(s.seat.appliedInfluence-before).toBe(peer.printedCost);
    } else {
      expect(chooseAction(s.engine,HUMAN,option).ok).toBe(false);
      expect(s.engine.state.instances[card.id].zone).toBe("hand");expect(s.seat.appliedInfluence).toBe(before);
    }
  } else if(peer.primaryType==="character") {
    const sponsor=put(s,HUMAN,peer,"innerCircle");
    const card=put(s,HUMAN,{...s.make("burn-peer-foreign-world","location",{military:4}),printedRace:"Narn",raceRestricted:true,printedCost:4},"hand");
    const option=`leaders-burn-sponsor:${card.id}:${card.entryGeneration}`;
    action(s,option);
    const drakh=s.engine["loyalTo"](sponsor,"Drakh");
    if(drakh)expect(s.engine.state.pending?.options.some(choice=>choice.id===sponsor.id)).toBe(false);
    settle(s,false,drakh?s.hostId:sponsor.id,NARN);
    expect(s.engine.state.instances[card.id].controllerSeat).toBe(NARN);
  } else if(peer.primaryType==="agenda") {
    const card=put(s,HUMAN,peer,"hand");s.host.rotated=false;
    const option=`sponsor:${card.id}`;
    if(s.engine["actionOptions"](HUMAN,false).some(choice=>choice.id===option)) {
      action(s,option);settle(s,false,s.hostId,"confirm");
      expect(s.subject.zone).toBe("removed");
    } else expect(chooseAction(s.engine,HUMAN,option).ok).toBe(false);
  }
  return s;
}
function backroomPeer(s: Setup, peer: CardDefinition): Setup {
  if(peer.primaryType==="character") {
    const other=put(s,HUMAN,peer);
    expect(s.engine["enhancementAttachmentLegal"](s.subject,other)).toBe(false);
  }
  if(peer.primaryType==="enhancement") {
    const candidate=put(s,HUMAN,peer,"hand");
    const legal=s.engine["enhancementAttachmentLegal"](candidate,s.host);
    if(legal) {s.engine["moveZone"](candidate,"support");candidate.attachedTo=s.hostId;}
    leadersWorldBackroom(s);
    expect(s.engine.state.instances[candidate.id].attachedTo).toBe(legal?s.hostId:null);
    return s;
  }
  leadersWorldBackroom(s);
  if(peer.primaryType==="event") {
    const card=put(s,HUMAN,peer,"hand");
    s.engine.state.pending=null;s.engine.state.phase="action";
    const result=chooseAction(s.engine,HUMAN,`play:${card.id}`);
    if(result.ok)settle(s);
    else expect(s.engine.state.instances[card.id].zone).toBe("hand");
  } else if(peer.primaryType==="conflict") {
    s.engine.state.pending=null;s.engine.state.phase="action";
    const c=serviceConflict(s,"intrigue",peer);c.initiatorSeat=HUMAN;c.targetFactionSeat=NARN;
    const target=put(s,NARN,s.make("backroom-peer-target"));
    c.targetCardId=target.id;c.targetCardGeneration=target.entryGeneration;
    if(["owner:1537","owner:317"].includes(peer.id))configureCurrentConflictPeer(s,c,peer,NARN);
    const contingency=put(s,NARN,s.catalog.get("owner:1005")!);contingency.attachedTo=put(s,NARN,s.make("peer-contingency-fleet","fleet",{military:5})).id;contingency.faceDown=true;
    const participant=put(s,HUMAN,s.make("backroom-peer-participant",c.type==="military"?"fleet":"character",{diplomacy:8,intrigue:8,psi:8,leadership:8,military:8}));
    const support=`support:${participant.id}:${c.id}`;
    if(s.engine["actionOptions"](HUMAN,false).some(choice=>choice.id===support)){action(s,support);settle(s);}
    serviceResolve(s,s.engine.state.conflicts.find(conflict=>conflict.id===c.id)!);
    settle(s);
    if(["owner:1006","owner:110","owner:1265","owner:1530","owner:297"].includes(peer.id))
      expect(s.engine.snapshot().pending?.resume.flow).not.toBe("leaders-backroom");
  }
  return s;
}
export function probeLeadersWorlds(definition: CardDefinition, peer?: CardDefinition): Setup {
  const s=leadersWorldsSetup(definition.id,peer);
  if(!peer)return runLeadersWorlds(s);
  if(definition.id==="owner:69")return koshPeer(s,peer);
  if(definition.id==="owner:173")return theoPeer(s,peer);
  if(definition.id==="owner:235")return citizenPeer(s,peer);
  if(definition.id==="owner:795")return burnPeer(s,peer);
  if(definition.id==="owner:1257")return roamPeer(s,peer);
  if(definition.id==="owner:1491")return hivePeer(s,peer);
  return backroomPeer(s,peer);
}
