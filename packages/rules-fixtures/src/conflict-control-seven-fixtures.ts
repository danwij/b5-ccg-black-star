import {prepareCurrentConflictPeer} from "./final-conflict-peer-context";
import {expect} from "vitest";
import {currentAbility} from "@b5/engine-kernel";
import type {AbilityName,CardDefinition} from "@b5/rules-api";
import type {ConflictState} from "../../engine-kernel/src/model";
import {type ServiceSetup} from "./finite-services-five-fixtures";
import {serviceSetup,put,pick,settle,action,declare,HUMAN,NARN,serviceRestart,chooseAction,serviceChoice} from "./ongoing-twenty-fixtures";

export const controlConflictIds = ["owner:56","owner:71","owner:784","owner:1159","owner:1414","owner:337","owner:262"];
export const controlConflictBindings: Record<string,string> = {
  "owner:56":"conflict.alien-takeover", "owner:71":"conflict.anarchy", "owner:784":"conflict.learn-their-weakness",
  "owner:1159":"conflict.psychedelic-program", "owner:1414":"conflict.strike-at-the-heart",
  "owner:337":"conflict.defense-treaty", "owner:262":"event.conflicting-loyalties",
};
export function controlSetup(id: string, peer?: CardDefinition) {
  const s = serviceSetup(id, peer);
  for (const [key, behavior] of Object.entries(controlConflictBindings)) {
    s.catalog.set(key, {...s.catalog.get(key)!, behaviorRefsByRuleset:{"published-original-v1":behavior}});
  }
  s.seat.influenceRating = 60;
  s.other.influenceRating = 50;
  put(s, HUMAN, s.make("control-aftermath-window","aftermath",{},[],"fixture.services.pause-aftermath"), "hand");
  return s;
}
function finishControl(s: ServiceSetup, restart = false, ...preferred: string[]) {
  s.engine.state.passMarks = [];
  s.engine.state.cursor = 0;
  s.engine["promptAction"](false);
  const played = new Set<string>();
  const rejected = new Set<string>();
  const capture = () => {for(const play of s.engine.state.aftermathPlays) played.add(play.definitionId);};
  for (let n = 0; n < 150; n++) {
    capture();
    const p = s.engine.snapshot().pending;
    if (!p || !["action","resolution"].includes(s.engine.state.phase)) break;
    if (p.resume.flow === "action") {action(s,"pass",p.chooserSeat);continue;}
    const reject = preferred.find(id => id.startsWith("reject-aftermath:"));
    if(reject && p.kind === "aftermath" && p.chooserSeat === HUMAN && !rejected.has(reject)) {
      const invalid = "aftermath:" + reject.slice("reject-aftermath:".length);
      expect(p.options.some(option => option.id === invalid)).toBe(false);
      const before = s.engine.snapshot();
      expect(serviceChoice(s,invalid,restart).ok).toBe(false);
      expect(s.engine.state.instances).toEqual(before.instances);
      expect(s.engine.state.factions.map(seat => seat.appliedInfluence)).toEqual(before.factions.map(seat => seat.appliedInfluence));
      rejected.add(reject);
    }
    const chosen = preferred.find(id => p.options.some(o => o.id === id || o.id.startsWith(id + "|")));
    const option = chosen ? p.options.find(o => o.id === chosen || o.id.startsWith(chosen + "|"))!.id
      : p.options.find(o => o.id === "decline" || o.id === "pass")?.id ?? p.options[0]?.id;
    if (!option) throw Error("Missing native control resolution option " + p.resume.flow);
    pick(s,option,restart);
    capture();
  }
  expect(s.engine.state.conflicts.some(c => c.status === "initiated" || c.status === "declared")).toBe(false);
  return played;
}
function controlWin(s: ServiceSetup, conflict: ConflictState, ability: AbilityName, restart = false, ...preferred: string[]) {
  const participant = put(s,HUMAN,s.make("control-real-support-" + conflict.id,ability === "military" ? "fleet" : "character",{[ability]:100}));
  action(s,`support:${participant.id}:${conflict.id}`);
  settle(s,restart,ability);
  expect(s.engine.state.conflicts.find(entry => entry.id === conflict.id)!.commitments.some(entry => entry.instanceId === participant.id)).toBe(true);
  finishControl(s,restart,...preferred);
  const result = s.engine.state.conflicts.find(c => c.id === conflict.id)!;
  expect(result.won).toBe(true);
  expect(result.support).toBe(100);
  return result;
}
function actionRound(s: ServiceSetup) {
  s.engine.state.pending = null;
  s.engine.state.phase = "action";
  s.engine.state.substep = "actions";
  s.engine.state.passMarks = [];
  s.engine.state.cursor = 0;
  s.engine["promptAction"](false);
}

export function nativeAlien(s: ServiceSetup, restart = false, peer?: CardDefinition, lowMargin = false, stops = false) {
  const target = put(s,NARN,peer?.primaryType === "character" ? peer : s.make("alien-promotion-target"));
  const stopsCard = stops ? put(s,HUMAN,s.catalog.get("owner:722")!,"hand") : undefined;
  const c = declare(s,s.subjectId,restart,NARN);
  const support = put(s,HUMAN,s.make("alien-leadership","character",{leadership:lowMargin ? 9 : 100}));
  action(s,`support:${support.id}:${c.id}`);
  settle(s,restart,"leadership");
  if(stopsCard) {
    const supporter = put(s,NARN,s.make("alien-stops-supporter","character",{leadership:1}));
    action(s,`support:${supporter.id}:${c.id}`,NARN);
    settle(s,restart,"leadership");
  }
  finishControl(s,restart,...(stopsCard ? [`aftermath:${stopsCard.id}`] : []));
  const source = s.engine.state.instances[s.subjectId];
  if (lowMargin) {
    expect(s.engine.state.conflicts.find(entry => entry.id === c.id)!.won).toBe(true);
    expect(source.convertedCardType).toBeUndefined();
    expect(source.zone).toBe("discard");
    return s;
  }
  expect(source.convertedCardType).toBe("aftermath");
  expect(source.enhancedFactionSeat).toBe(NARN);
  actionRound(s);
  const before = s.engine.snapshot();
  expect(chooseAction(s.engine,NARN,`promote:${target.id}`).ok).toBe(false);
  expect(s.engine.state.instances[target.id].zone).toBe("support");
  expect(s.engine.state.factions.map(seat => seat.appliedInfluence)).toEqual(before.factions.map(seat => seat.appliedInfluence));
  s.engine.state.instances[s.subjectId].suppressed = true;
  expect(s.engine["alienPromotionBlocked"](s.engine.state.instances[target.id])).toBe(false);
  s.engine.state.instances[s.subjectId].suppressed = false;
  expect(s.engine["alienPromotionBlocked"](s.engine.state.instances[target.id])).toBe(true);
  return s;
}

function prepareNonAligned(s: ServiceSetup) {
  const prior = s.other.ambassadorInstanceId!;
  s.other.race = "Non-Aligned";
  const ambassador = put(s,NARN,s.catalog.get("owner:746")!,"innerCircle");
  s.engine["assignAmbassador"](NARN,ambassador);
  s.engine["moveZone"](s.engine.state.instances[prior],"removed");
  return ambassador.id;
}
export function nativeAnarchy(s: ServiceSetup, restart = false, peer?: CardDefinition, replacement = true) {
  prepareNonAligned(s);
  const existing = put(s,NARN,peer?.primaryType === "character" ? peer : s.make("anarchy-demoted-member"),"innerCircle");
  const next = replacement ? put(s,NARN,{...s.make("anarchy-species-ambassador","character",{diplomacy:6},["Species Ambassador"]),
    printedRace:"Non-Aligned",species:["Hyach"]},"innerCircle") : undefined;
  const prior = s.other.ambassadorInstanceId;
  const c = declare(s,s.subjectId,restart,NARN);
  controlWin(s,c,"diplomacy",restart,...(next ? [next.id] : []));
  if (next) {
    expect(s.other.ambassadorInstanceId).toBe(next.id);
    expect(s.engine.state.instances[prior!].zone).toBe("innerCircle");
    expect(s.engine.state.instances[next.id].zone).toBe("innerCircle");
  } else {
    expect(s.other.ambassadorInstanceId).toBe(prior);
    expect(s.engine.state.instances[existing.id].zone).toBe("support");
  }
  return s;
}

export function nativeWeakness(s: ServiceSetup, restart = false, peer?: CardDefinition, neutralize = false) {
  const c = declare(s,s.subjectId,restart);
  expect(c.type).toBe("untyped");
  expect(c.alternateParticipationAbilities).toEqual(["military","psi"]);
  controlWin(s,c,"military",restart);
  expect(s.engine.state.instances[s.subjectId].convertedCardType).toBe("enhancement");
  actionRound(s);
  const fleet = put(s,NARN,peer?.primaryType === "fleet" ? peer : s.make("weakness-aided-fleet","fleet",{military:12}));
  const sampledCharacter = peer?.primaryType === "character" ? put(s,HUMAN,peer) : undefined;
  const printedPsi = sampledCharacter ? (peer!.printedAbilities.psi ?? 0) : 0;
  if (sampledCharacter && printedPsi === 0) {
    const before = s.seat.appliedInfluence;
    expect(chooseAction(s.engine,HUMAN,`weakness-aid:${sampledCharacter.id}:${sampledCharacter.entryGeneration}:${fleet.id}:${fleet.entryGeneration}`).ok).toBe(false);
    expect(s.engine.state.instances[sampledCharacter.id].rotated).toBe(false);
    expect(s.seat.appliedInfluence).toBe(before);
  }
  const character = sampledCharacter && printedPsi > 0 ? s.engine.state.instances[sampledCharacter.id]
    : put(s,HUMAN,s.make("weakness-aiding-psi","character",{psi:7}));
  const expectedResistance = Math.ceil((printedPsi > 0 ? printedPsi : 7) / 2);
  const paid = s.seat.appliedInfluence;
  action(s,`weakness-aid:${character.id}:${character.entryGeneration}:${fleet.id}:${fleet.entryGeneration}`);
  settle(s,restart);
  expect(s.engine.state.instances[character.id].rotated).toBe(true);
  expect(s.seat.appliedInfluence).toBe(paid);
  expect(s.engine.state.conflicts.some(conflict => conflict.commitments.some(entry => entry.instanceId === character.id))).toBe(false);
  const shadow = put(s,HUMAN,{...s.make("weakness-shadow-opponent","fleet",{military:8}),printedRace:"Shadow"});
  const ordinary = put(s,NARN,s.make("weakness-ordinary-opponent","fleet",{military:8}));
  expect(s.engine["weaknessResistance"](s.engine.state.instances[fleet.id],ordinary)).toBe(0);
  const attackConflict = s.engine["addConflict"]({origin:"war",initiatorSeat:HUMAN,type:"military",cardInstanceId:null,
    behaviorId:"fixture.conflict.diplomacy",faceDown:false,status:"initiated",resolveFirst:false,rewardMargin:null,
    multiSide:false,war:false,automaticOpposition:0,alternateParticipationAbilities:[],locationsCapturedIds:[],locationsNeutralizedIds:[],revealedCardId:null});
  attackConflict.targetFactionSeat = NARN;
  actionRound(s);
  action(s,`oppose:${fleet.id}:${attackConflict.id}`,NARN);
  settle(s,restart);
  s.catalog.set(shadow.definitionId,{...s.catalog.get(shadow.definitionId)!,printedAbilities:{military:neutralize ? 40 : 8}});
  action(s,`attack:${shadow.id}:${fleet.id}:${attackConflict.id}`);
  settle(s,restart);
  expect(s.engine.state.attackHistory?.at(-1)?.completed).toBe(true);
  const incoming = Math.max(0,(neutralize ? 40 : 8) - expectedResistance);
  const threshold = s.catalog.get(fleet.definitionId)!.printedAbilities.military!;
  expect(s.engine.state.instances[fleet.id].normalDamage).toBe(incoming >= threshold ? 0 : incoming);
  if(!s.engine.state.instances[character.id].neutralized) expect(s.engine["weaknessResistance"](s.engine.state.instances[fleet.id],s.engine.state.instances[shadow.id])).toBe(expectedResistance);
  if (neutralize || incoming >= threshold) {
    expect(s.engine.state.instances[fleet.id].neutralized).toBe(true);
    expect(s.engine.state.instances[character.id].neutralized).toBe(true);
  } else {
    s.engine.state.instances[s.subjectId].suppressed = true;
    expect(s.engine["weaknessResistance"](s.engine.state.instances[fleet.id],shadow)).toBe(0);
    s.engine.state.instances[s.subjectId].suppressed = false;
    s.engine["moveZone"](s.engine.state.instances[fleet.id],"hand");
    s.engine["enterPlay"](s.engine.state.instances[fleet.id],"support",NARN,"returnToPlay");
    expect(s.engine["weaknessResistance"](s.engine.state.instances[fleet.id],shadow)).toBe(0);
  }
  return s;
}

export function nativePsychedelic(s: ServiceSetup, restart = false, peer?: CardDefinition, decline = false, fate = false, noMarks = false) {
  const ambassador = s.engine.state.instances[s.hostId];
  ambassador.marks.conspiracy = 4;
  const target = put(s,NARN,peer?.id === "owner:153" ? s.catalog.get("owner:620")! : peer?.primaryType === "character" ? peer : s.make("psychedelic-character","character",peer?.primaryType === "conflict" ? {diplomacy:7,intrigue:7,psi:7,leadership:7} : {diplomacy:7,psi:4}));
  const c = declare(s,s.subjectId,restart,target.id);
  controlWin(s,c,"psi",restart);
  expect(s.engine.state.instances[s.subjectId].attachedTo).toBe(target.id);
  expect(s.engine.state.instances[s.subjectId].convertedCardType).toBe("aftermath");
  if (fate) {
    put(s,HUMAN,s.catalog.get("owner:499")!);
    s.engine.state.instances[s.hostId].marks.conspiracy = 1;
    const second = put(s,HUMAN,s.make("psychedelic-second-mark-holder"));
    second.marks.conspiracy = 1;
  }
  if (noMarks) s.engine.state.instances[s.hostId].marks.conspiracy = 0;
  const ability = (["diplomacy","intrigue","psi","leadership","military"] as AbilityName[]).find(key =>
    (s.catalog.get(target.definitionId)!.printedAbilities[key] ?? 0) > 0);
  if (!ability) {
    expect(s.engine.state.instances[target.id].rotated).toBe(false);
    return s;
  }
  let conflict: ConflictState;
  let nativeAbility = ability;
  if(peer?.primaryType === "conflict") {
    let targetId: string | undefined;
    if(peer.id === "owner:1006") {
      const hidden = put(s,NARN,s.catalog.get("owner:1595")!);
      hidden.attachedTo = s.other.ambassadorInstanceId;
      hidden.faceDown = true;
      targetId = NARN;
      nativeAbility = "psi";
    } else if(peer.id === "owner:110") {targetId = target.id;nativeAbility = "intrigue";}
    else if(peer.id === "owner:1250") {
      const enhancement = put(s,NARN,s.catalog.get("owner:339")!);
      enhancement.attachedTo = target.id;
      targetId = enhancement.id;
      nativeAbility = "intrigue";
    } else if(peer.id === "owner:153") {
      const location = put(s,NARN,s.make("psychedelic-jumpgate-location","location",{military:8}));
      targetId = location.id;
      nativeAbility = "psi";
    } else if(peer.id === "owner:290") nativeAbility = "intrigue";
    else if(["owner:1265","owner:1537","owner:317"].includes(peer.id)){
      const context=prepareCurrentConflictPeer(s,peer,HUMAN,NARN);targetId=context.targetId;
      nativeAbility=peer.id==="owner:1265"?"diplomacy":"intrigue";
    }
    else throw Error("Review the native Psychedelic conflict peer recipe: " + peer.id);
    const actual = put(s,HUMAN,peer,"hand");
    conflict = declare(s,actual.id,restart,targetId);
    expect(conflict.behaviorId).toBe(peer.behaviorRefsByRuleset["published-original-v1"]);
    expect(conflict.cardInstanceId).toBe(actual.id);
    expect(conflict.type).toBe(peer.id === "owner:153" ? "military" : peer.id==="owner:1265"?"diplomacy":nativeAbility);
  } else {
    conflict = s.engine["addConflict"]({origin:"war",initiatorSeat:HUMAN,type:ability,cardInstanceId:null,
      behaviorId:"fixture.conflict.diplomacy",faceDown:false,status:"initiated",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,
      automaticOpposition:0,alternateParticipationAbilities:[],locationsCapturedIds:[],locationsNeutralizedIds:[],revealedCardId:null});
    conflict.targetFactionSeat = NARN;
  }
  actionRound(s);
  const marks = s.engine["factionMarkTotal"](s.seat,"conspiracy");
  action(s,`oppose:${target.id}:${conflict.id}`,NARN);
  settle(s,restart,`${nativeAbility}:${nativeAbility}:full`,decline ? "decline" : "support");
  const entry = s.engine.state.conflicts.find(entry => entry.id === conflict.id)!.commitments.find(entry => entry.instanceId === target.id)!;
  const switched = !decline && !noMarks;
  expect(entry.role).toBe(switched ? "support" : "oppose");
  expect(entry.sourceAbility).toBe(nativeAbility);
  const printedStrength = s.catalog.get(target.definitionId)!.printedAbilities[nativeAbility]!;
  const strength = s.engine["conflictStrength"](s.engine.state.conflicts.find(entry => entry.id === conflict.id)!);
  if(switched) expect(strength.support).toBe(printedStrength);
  else expect(strength.opposition).toBe(printedStrength);
  expect(s.engine["factionMarkTotal"](s.seat,"conspiracy")).toBe(marks - (switched ? fate ? 2 : 1 : 0));
  expect(s.engine.state.instances[s.subjectId].convertedCardType).toBe("aftermath");
  expect(s.engine.state.instances[target.id].controllerSeat).toBe(NARN);
  return s;
}

export function nativeHeart(s: ServiceSetup, restart = false, lose = false, assistant = false, foreign = false, peer?: CardDefinition) {
  s.engine.state.shadowWar = true;
  s.engine.state.shadowInfluence = 30;
  const old = peer?.primaryType === "character" ? put(s,HUMAN,peer,"innerCircle") : s.engine.state.instances[s.hostId];
  if(peer?.primaryType === "character") s.engine["assignAmbassador"](HUMAN,old);
  old.marks.destiny = 3;
  let next: ReturnType<typeof put> | undefined;
  if (assistant) next = put(s,foreign ? NARN : HUMAN,s.make("heart-assistant","character",{diplomacy:5,psi:4},["Human Ambassador's Assistant"]));
  const c = declare(s,s.subjectId,restart,"shadow");
  const before = s.engine.state.shadowInfluence;
  if (!lose) {
    controlWin(s,c,"diplomacy",restart);
    expect(s.engine.state.shadowInfluence).toBe(before - 6);
    expect(s.seat.strikeHeartLorien).toBe(true);
    expect(s.engine.state.instances[s.subjectId].zone).toBe("discard");
    expect(s.engine["responseFirstOne"](HUMAN)).toBe(false);
  } else {
    finishControl(s,restart);
    if (assistant && !foreign) {
      expect(s.seat.ambassadorInstanceId).toBe(next!.id);
      expect(s.engine.state.instances[next!.id].printedDelta.psi ?? 0).toBe(0);
      expect(currentAbility(s.engine.state,s.engine.state.instances[next!.id],s.catalog.get(next!.definitionId)!,"psi",s.catalog)).toBe(4);
    } else expect(s.seat.eliminated).toBe(true);
    expect(s.engine.state.instances[old.id]?.zone).toBe("removed");
  }
  return s;
}

export function nativeTreaty(s: ServiceSetup, restart = false, peer?: CardDefinition, priorities = false) {
  s.engine.state.tensions["Human->Narn"] = 1;
  s.engine.state.tensions["Narn->Human"] = 3;
  const c = declare(s,s.subjectId,restart,NARN);
  expect(c.automaticOpposition).toBe(4);
  controlWin(s,c,"diplomacy",restart);
  const source = s.engine.state.instances[s.subjectId];
  expect(source.convertedCardType).toBe("enhancement");
  expect(source.defenseTreaty?.seats).toEqual([HUMAN,NARN]);
  const fleet = put(s,NARN,peer?.primaryType === "fleet" ? peer : {...s.make("treaty-foreign-fleet","fleet",{military:8}),printedRace:"Narn"});
  const native = s.engine["addConflict"]({origin:"war",initiatorSeat:NARN,type:"military",cardInstanceId:null,behaviorId:"fixture.conflict.diplomacy",
    faceDown:false,status:"initiated",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0,
    alternateParticipationAbilities:[],locationsCapturedIds:[],locationsNeutralizedIds:[],revealedCardId:null});
  native.targetFactionSeat = HUMAN;
  actionRound(s);
  if(priorities) {
    const event = put(s,HUMAN,s.catalog.get("owner:989")!,"hand");
    const before = s.engine.snapshot();
    action(s,`play:${event.id}`);
    const pending = s.engine.snapshot().pending!;
    expect(pending.options.some(option => option.id === fleet.id)).toBe(false);
    const paid = s.seat.appliedInfluence;
    expect(serviceChoice(s,fleet.id,restart).ok).toBe(false);
    expect(s.seat.appliedInfluence).toBe(paid);
    expect(s.engine.state.instances[fleet.id].controllerSeat).toBe(NARN);
    expect(s.engine.state.instances[fleet.id].zone).toBe("support");
    s.engine.restore(before);
  }
  const expected = (peer ? peer.printedRace === "Narn" : true) && (s.catalog.get(fleet.definitionId)!.printedAbilities.military ?? 0) > 0;
  if (expected) {
    action(s,`oppose:${fleet.id}:${native.id}`);
    settle(s,restart);
    expect(s.engine.state.conflicts.find(entry => entry.id === native.id)!.commitments.some(entry => entry.instanceId === fleet.id && entry.seatId === HUMAN)).toBe(true);
    expect(s.engine.state.instances[fleet.id].controllerSeat).toBe(NARN);
  } else expect(chooseAction(s.engine,HUMAN,`oppose:${fleet.id}:${native.id}`).ok).toBe(false);
  s.engine["setTension"]("Human->Narn",5,HUMAN);
  expect(s.engine.state.instances[s.subjectId].zone).toBe("discard");
  return s;
}
export function nativeLoyalties(s: ServiceSetup, restart = false, peer?: CardDefinition, tie = false, barred = false) {
  const printed = peer?.primaryType === "character" ? peer : {...s.make("loyalty-limited-character","character",{diplomacy:6,intrigue:4}),
    identityClass:"limited" as const,printedCost:4};
  const eligible = printed.identityClass === "limited" && printed.printedCost !== null && !printed.undefinedInfluenceCost && !printed.startingAmbassador;
  const definition = eligible ? printed : {...s.make("loyalty-normal-limited","character",{diplomacy:6}),identityClass:"limited" as const,printedCost:4};
  if (!eligible && peer) {
    const actual = put(s,NARN,printed,"support");
    const copy = put(s,HUMAN,printed,"hand");
    expect(s.engine["loyaltyCandidates"](HUMAN).some(pair => pair.target.id === actual.id && pair.copy.id === copy.id)).toBe(false);
  }
  if(definition.id === "owner:34") s.engine.state.instances[s.hostId].marks.conspiracy = 4;
  const incoming = put(s,HUMAN,definition,"hand");
  const original = put(s,NARN,definition,"innerCircle");
  if (barred) {
    const changed = {...s.catalog.get(definition.id)!,behaviorRefsByRuleset:{"published-original-v1":"fixture.control.cannot-promote"}};
    s.catalog.set(changed.id,changed);
  }
  actionRound(s);
  const before = s.seat.appliedInfluence;
  action(s,`play:${s.subjectId}`);
  settle(s,restart);
  expect(s.seat.appliedInfluence - before).toBe(10);
  const contest = s.engine.state.loyaltyContests?.at(-1);
  expect(contest, "The paid event must create the native two-copy promotion contest").toBeDefined();
  if (!contest) throw Error("Missing Conflicting Loyalties contest");
  expect(contest.entries.map(entry => entry.id).sort()).toEqual([incoming.id,original.id].sort());
  for (const id of [incoming.id,original.id]) {
    expect(s.engine.state.instances[id].zone).toBe("support");
    expect(s.engine.state.instances[id].rotated).toBe(true);
  }
  expect(s.engine.state.instances[s.subjectId].zone).toBe("discard");
  s.engine.state.pending = null;
  s.engine.state.turn++;
  for (const card of Object.values(s.engine.state.instances)) card.rotated = false;
  for (const seat of s.engine.state.factions) {seat.appliedInfluence = 0;seat.temporaryInfluence = 0;}
  actionRound(s);
  const base = definition.printedCost!;
  const rowCount = (actor: string) => Object.values(s.engine.state.instances).filter(card => card.controllerSeat === actor && card.zone === "innerCircle").length;
  const humanMinimum = base * (definition.printedRace && !["Human","Neutral"].includes(definition.printedRace) ? 2 : 1) + rowCount(HUMAN);
  const narnMinimum = base * (definition.printedRace && !["Narn","Neutral"].includes(definition.printedRace) ? 2 : 1) + rowCount(NARN);
  expect(s.engine["promotionCost"](s.seat,s.engine.state.instances[incoming.id],s.hostId)).toBe(humanMinimum);
  expect(s.engine["promotionCost"](s.other,s.engine.state.instances[original.id],s.other.ambassadorInstanceId!)).toBe(narnMinimum);
  const amount = Math.max(humanMinimum,narnMinimum) + 2;
  action(s,`loyalty-bid:${contest.id}:${incoming.id}:${s.engine.state.instances[incoming.id].entryGeneration}`);
  settle(s,restart,s.hostId + "|" + s.engine.state.instances[s.hostId].entryGeneration,String(amount));
  const paidHuman = s.seat.appliedInfluence;
  action(s,`loyalty-bid:${contest.id}:${original.id}:${s.engine.state.instances[original.id].entryGeneration}`,NARN);
  settle(s,restart,s.other.ambassadorInstanceId + "|" + s.engine.state.instances[s.other.ambassadorInstanceId!].entryGeneration,String(tie ? amount : amount + 1));
  expect(paidHuman).toBe(amount);
  expect(s.other.appliedInfluence).toBe(tie ? amount : amount + 1);
  expect(s.engine.state.instances[incoming.id].zone).toBe(barred ? "support" : "innerCircle");
  expect(s.engine.state.instances[original.id].zone).toBe(barred ? "support" : "innerCircle");
  const sponsored = !barred ? put(s,HUMAN,s.make("loyalty-sponsored-consequence","group",{}),"hand") : undefined;
  if(sponsored) {
    action(s,`sponsor:${sponsored.id}`);
    settle(s,restart,incoming.id);
    expect(s.engine.state.instances[sponsored.id].zone).toBe("support");
    expect(s.engine.state.instances[incoming.id].rotated).toBe(true);
    expect(s.seat.appliedInfluence).toBe(amount + 2);
  }
  s.engine.state.pending = null;
  s.engine.state.turn++;
  if(tie) {
    // Check the retention boundary before the independent Ready-round resource reset.
    s.engine["settleLoyaltyContests"]();
    expect(s.seat.appliedInfluence).toBe(amount + (sponsored ? 2 : 0));
    expect(s.other.appliedInfluence).toBe(amount);
  }
  s.engine["beginReady"]();
  expect(s.engine.state.instances[incoming.id].zone).toBe("discard");
  expect(s.engine.state.instances[original.id].zone).toBe(tie ? "discard" : barred ? "support" : "innerCircle");
  if(sponsored) expect(s.engine.state.instances[sponsored.id].zone).toBe("support");
  return s;
}

export function runControlConflict(s: ServiceSetup, restart = false, peer?: CardDefinition) {
  switch (s.definition.id) {
    case "owner:56": return nativeAlien(s,restart,peer);
    case "owner:71": return nativeAnarchy(s,restart,peer,false);
    case "owner:784": return nativeWeakness(s,restart,peer);
    case "owner:1159": return nativePsychedelic(s,restart,peer);
    case "owner:1414": return nativeHeart(s,restart,false,false,false,peer);
    case "owner:337": return nativeTreaty(s,restart,peer);
    case "owner:262": return nativeLoyalties(s,restart,peer);
    default: throw Error("Unknown control card " + s.definition.id);
  }
}
export function probeControlConflict(definition: CardDefinition, peer?: CardDefinition) {
  return runControlConflict(controlSetup(definition.id,peer),false,peer);
}
export function propertyControlConflict(definition: CardDefinition) {
  const s = controlSetup(definition.id);
  const before = s.engine.snapshot();
  runControlConflict(s);
  const after = {state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)};
  s.engine.restore(before);
  runControlConflict(s);
  expect({state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)}).toEqual(after);
  serviceRestart(s);
  expect(s.engine.project(HUMAN)).toEqual(after.human);
}
export function nativeControlAdmission(id: string, restart = false, markOnly = false) {
  const s = controlSetup(id);
  if (id === "owner:56") s.seat.influenceRating = 9;
  if (id === "owner:71") s.other.race = "Narn";
  if (id === "owner:1159") s.engine.state.instances[s.hostId].marks.conspiracy = 2;
  if (id === "owner:1414") {
    s.engine.state.shadowWar = markOnly;
    s.engine.state.instances[s.hostId].marks.destiny = markOnly ? 2 : 3;
  }
  if (id === "owner:337") s.other.race = "Human";
  s.engine.state.pending = null;
  s.engine.state.phase = "conflict";
  s.engine.state.substep = "declare";
  s.engine.state.cursor = s.engine["turnOrder"]().indexOf(HUMAN);
  s.engine.state.factions.forEach(seat => seat.conflictDeclared = false);
  s.engine["promptConflict"]();
  const before = s.engine.snapshot();
  expect(before.pending?.options.some(option => option.id === `declare:${s.subjectId}`)).toBe(false);
  expect(serviceChoice(s,`declare:${s.subjectId}`,restart).ok).toBe(false);
  expect(s.engine.state.instances).toEqual(before.instances);
  expect(s.engine.state.factions.map(seat => seat.appliedInfluence)).toEqual(before.factions.map(seat => seat.appliedInfluence));
  return s;
}

export function nativeLoyaltyAmbassador(restart = false) {
  const s = controlSetup("owner:262");
  const definition = {...s.make("loyalty-eligible-limited-ambassador","character",{diplomacy:6}),identityClass:"limited" as const,printedCost:4};
  const target = put(s,NARN,definition,"innerCircle");
  s.engine["assignAmbassador"](NARN,target);
  const copy = put(s,HUMAN,definition,"hand");
  actionRound(s);
  const before = s.engine.snapshot();
  expect(s.engine["actionOptions"](HUMAN,false).some(option => option.id === `play:${s.subjectId}`)).toBe(false);
  expect(chooseAction(s.engine,HUMAN,`play:${s.subjectId}`).ok).toBe(false);
  expect(s.engine.state.instances[copy.id].zone).toBe("hand");
  expect(s.engine.state.instances[target.id].zone).toBe("innerCircle");
  expect(s.other.ambassadorInstanceId).toBe(target.id);
  expect(s.seat.appliedInfluence).toBe(before.factions.find(seat => seat.seatId === HUMAN)!.appliedInfluence);
  if(restart) serviceRestart(s);
  return s;
}
function declareControlAs(s: ServiceSetup, actor: string, option: string, restart = false) {
  s.engine.state.pending = null;
  s.engine.state.phase = "conflict";
  s.engine.state.substep = "declare";
  s.engine.state.cursor = s.engine["turnOrder"]().indexOf(actor);
  s.engine.state.factions.forEach(seat => seat.conflictDeclared = false);
  s.engine["promptConflict"]();
  pick(s,option,restart);
  for(let n=0;n<50 && s.engine.state.phase === "conflict";n++) {
    const pending = s.engine.snapshot().pending;
    if(!pending) break;
    const id = pending.options.find(option => option.id === HUMAN)?.id ?? pending.options.find(option => option.id === "decline")?.id ?? pending.options[0].id;
    pick(s,id,restart);
  }
  expect(s.engine.state.phase).toBe("action");
  return s.engine.state.conflicts.at(-1)!;
}

export function nativeAlienCirculation(restart = false, stops = false) {
  const s = nativeAlien(controlSetup("owner:56"),restart,undefined,false,stops);
  const source = s.engine.state.instances[s.subjectId];
  if(stops) expect(source.continuityStops).toBeDefined();
  s.engine.state.turn++;
  const generated = declareControlAs(s,NARN,`alien-declare:${source.id}:${source.entryGeneration}`,restart);
  expect(generated.cardInstanceId).toBeNull();
  expect(generated.type).toBe("leadership");
  expect(generated.targetFactionSeat).toBe(HUMAN);
  expect(generated.alternateParticipationAbilities).toEqual(["intrigue"]);
  const body = put(s,NARN,s.make("alien-one-point-transfer","character",{leadership:1}));
  action(s,`support:${body.id}:${generated.id}`,NARN);
  settle(s,restart,"leadership");
  finishControl(s,restart);
  expect(s.engine.state.conflicts.find(c => c.id === generated.id)!.won).toBe(true);
  expect(s.engine.state.instances[source.id].enhancedFactionSeat).toBe(HUMAN);
  expect(s.engine.state.instances[source.id].ownerSeat).toBe(HUMAN);
  expect(s.engine.state.instances[source.id].controllerSeat).toBe(HUMAN);
  if(stops) {
    s.engine.state.turn++;
    s.engine.state.instances[source.id].rotated = false;
    s.engine.state.pending = null;
    s.engine.state.phase = "conflict";
    s.engine.state.cursor = s.engine["turnOrder"]().indexOf(HUMAN);
    s.engine.state.factions.forEach(seat => seat.conflictDeclared = false);
    s.engine["promptConflict"]();
    expect(s.engine.snapshot().pending?.options.some(option => option.id === `alien-declare:${source.id}:${s.engine.state.instances[source.id].entryGeneration}`)).toBe(false);
  }
  return s;
}

export function nativeWeaknessCancellation(restart = false) {
  const s = controlSetup("owner:784");
  const c = declare(s,s.subjectId,restart);
  controlWin(s,c,"military",restart);
  actionRound(s);
  const fleet = put(s,HUMAN,s.make("weakness-cancel-fleet","fleet",{military:12}));
  const character = put(s,HUMAN,s.make("weakness-cancel-psi","character",{psi:7}));
  const shadow = put(s,NARN,{...s.make("weakness-cancel-shadow","fleet",{military:8}),printedRace:"Shadow"});
  const aid = `weakness-aid:${character.id}:${character.entryGeneration}:${fleet.id}:${fleet.entryGeneration}`;
  action(s,aid);
  settle(s,restart);
  expect(s.engine["weaknessResistance"](s.engine.state.instances[fleet.id],s.engine.state.instances[shadow.id])).toBe(4);
  const interference = put(s,NARN,s.catalog.get("owner:701")!,"hand");
  const before = s.other.appliedInfluence;
  action(s,`play:${interference.id}`,NARN);
  settle(s,restart,character.id);
  expect(s.other.appliedInfluence - before).toBe(7);
  expect(s.engine.state.instances[character.id].rotated).toBe(false);
  expect(s.engine["weaknessResistance"](s.engine.state.instances[fleet.id],s.engine.state.instances[shadow.id])).toBe(0);
  const cancelled = s.engine.snapshot();
  expect(chooseAction(s.engine,HUMAN,aid).ok).toBe(false);
  expect(s.engine.state.instances[character.id].rotated).toBe(false);
  expect(s.seat.appliedInfluence).toBe(cancelled.factions.find(seat => seat.seatId === HUMAN)!.appliedInfluence);
  const reverseDefinition = Array.from(s.catalog.values()).find(card => card.behaviorRefsByRuleset["published-original-v1"] === "event.not-meant-to-be")!;
  expect(reverseDefinition).toBeDefined();
  const reverse = put(s,HUMAN,reverseDefinition,"hand");
  const paid = s.seat.appliedInfluence;
  action(s,`play:${reverse.id}`);
  settle(s,restart);
  expect(s.seat.appliedInfluence - paid).toBe(7);
  expect(s.engine.state.instances[character.id].rotated).toBe(true);
  expect(s.engine["weaknessResistance"](s.engine.state.instances[fleet.id],s.engine.state.instances[shadow.id])).toBe(4);
  expect(s.other.appliedInfluence - before).toBe(0); // R2:p82:e8: printed-text influence application is refunded.
  return s;
}
export function nativeControlTheft(id: "owner:784" | "owner:1159" | "owner:337", restart = false) {
  const s = controlSetup(id);
  const ability: AbilityName = id === "owner:784" ? "military" : id === "owner:1159" ? "psi" : "diplomacy";
  s.engine.state.instances[s.hostId].marks.conspiracy = 3;
  s.engine.state.instances[s.other.ambassadorInstanceId!].marks.shadow = 3;
  const victim = id === "owner:1159" ? put(s,NARN,s.make("psychedelic-theft-victim","character",{diplomacy:6})) : undefined;
  const theft = put(s,NARN,s.catalog.get("owner:1544")!,"hand");
  const c = declare(s,s.subjectId,restart,victim?.id ?? (id === "owner:337" ? NARN : undefined));
  const own = put(s,HUMAN,s.make("control-theft-own",ability === "military" ? "fleet" : "character",{[ability]:100}));
  const other = put(s,NARN,s.make("control-theft-other",ability === "military" ? "fleet" : "character",{[ability]:200}));
  action(s,`support:${own.id}:${c.id}`);
  settle(s,restart,ability);
  action(s,`support:${other.id}:${c.id}`,NARN);
  settle(s,restart,ability);
  finishControl(s,restart,`aftermath:${theft.id}`);
  const source = s.engine.state.instances[s.subjectId];
  expect(source.controllerSeat).toBe(NARN);
  expect(source.ownerSeat).toBe(HUMAN);
  expect(s.engine.state.specialCardPlayHistory?.some(play => play.instanceId === theft.id && play.definitionId === theft.definitionId && play.playerSeat === NARN)).toBe(true);
  const receipt = s.engine.state.operations.find(operation => operation.kind === "controlConversion" && operation.controlConversionBefore && operation.targetInstanceId === source.id)!;
  expect(receipt).toBeDefined();
  actionRound(s);
  if (id === "owner:784") {
    const fleet = put(s,HUMAN,s.make("stolen-weakness-fleet","fleet",{military:12}));
    const human = put(s,HUMAN,s.make("stolen-weakness-human","character",{psi:7}));
    const narn = put(s,NARN,s.make("stolen-weakness-narn","character",{psi:7}));
    expect(s.engine["weaknessActions"](HUMAN).some(option => option.id.includes(human.id))).toBe(false);
    action(s,`weakness-aid:${narn.id}:${narn.entryGeneration}:${fleet.id}:${fleet.entryGeneration}`,NARN);
    settle(s,restart);
    expect(s.engine.state.instances[narn.id].rotated).toBe(true);
  } else if(id === "owner:1159") {
    s.engine.state.instances[s.other.ambassadorInstanceId!].marks.conspiracy = 1;
    const follow = s.engine["addConflict"]({origin:"war",initiatorSeat:HUMAN,type:"diplomacy",cardInstanceId:null,
      behaviorId:"fixture.conflict.diplomacy",faceDown:false,status:"initiated",resolveFirst:false,rewardMargin:null,
      multiSide:false,war:false,automaticOpposition:0,alternateParticipationAbilities:[],locationsCapturedIds:[],locationsNeutralizedIds:[],revealedCardId:null});
    actionRound(s);
    action(s,`oppose:${victim!.id}:${follow.id}`,NARN);
    settle(s,restart,"support");
    expect(s.engine["factionMarkTotal"](s.other,"conspiracy")).toBe(0);
    expect(s.engine["factionMarkTotal"](s.seat,"conspiracy")).toBe(3);
    expect(s.engine.state.conflicts.find(conflict => conflict.id === follow.id)!.commitments.find(entry => entry.instanceId === victim!.id)?.role).toBe("support");
  } else {
    expect(source.defenseTreaty?.seats).toEqual([HUMAN,NARN]);
    expect(source.defenseTreaty?.beneficiaries).toEqual([NARN,NARN]);
    const follow = s.engine["addConflict"]({origin:"war",initiatorSeat:HUMAN,type:"military",cardInstanceId:null,
      behaviorId:"fixture.conflict.diplomacy",faceDown:false,status:"initiated",resolveFirst:false,rewardMargin:null,
      multiSide:false,war:false,automaticOpposition:0,alternateParticipationAbilities:[],locationsCapturedIds:[],locationsNeutralizedIds:[],revealedCardId:null});
    follow.targetFactionSeat = NARN;
    const fleet = put(s,HUMAN,s.make("stolen-treaty-human-fleet","fleet",{military:8}));
    actionRound(s);
    action(s,`oppose:${fleet.id}:${follow.id}`,NARN);
    settle(s,restart);
    expect(s.engine.state.instances[fleet.id].controllerSeat).toBe(HUMAN);
    expect(s.engine.state.conflicts.find(conflict => conflict.id === follow.id)!.commitments.some(entry => entry.instanceId === fleet.id && entry.seatId === NARN)).toBe(true);
  }
  // Supplemental receipt reversal proves a later undo restores the original grant without a snapshot rewind.
  s.engine["reverseBenefit"](s.engine.state.operations.find(operation => operation.id === receipt.id)!);
  expect(s.engine.state.instances[source.id].controllerSeat).toBe(HUMAN);
  if(id === "owner:337") {
    expect(s.engine.state.instances[source.id].defenseTreaty?.beneficiaries).toBeUndefined();
    expect(s.engine.state.instances[source.id].defenseTreaty?.seats).toEqual([HUMAN,NARN]);
  }
  return s;
}
export function nativeControlBetterPlace(id: "owner:56" | "owner:71" | "owner:784" | "owner:1159" | "owner:337", restart = false) {
  const s = controlSetup(id);
  const ability: AbilityName = id === "owner:56" ? "leadership" : id === "owner:784" ? "military" : id === "owner:1159" ? "psi" : "diplomacy";
  s.engine.state.instances[s.hostId].marks.conspiracy = 3;
  if(id === "owner:71") prepareNonAligned(s);
  const original = s.other.ambassadorInstanceId!;
  let next: ReturnType<typeof put> | undefined;
  if(id === "owner:71") {
    s.other.race = "Non-Aligned";
    next = put(s,NARN,{...s.make("anarchy-reversible-species","character",{diplomacy:5},["Species Ambassador"]),printedRace:"Non-Aligned",species:["Hyach"]},"innerCircle");
  }
  const victim = id === "owner:1159" ? put(s,NARN,s.make("psychedelic-reversed-victim")) : undefined;
  const better = put(s,HUMAN,s.catalog.get("owner:2")!,"hand");
  const conflict = declare(s,s.subjectId,restart,victim?.id ?? (["owner:56","owner:71","owner:337"].includes(id) ? NARN : undefined));
  const printed = {...s.make("control-reversal-limited-teep","character",{psi:12,[ability]:100}),identityClass:"limited" as const};
  const teep = put(s,HUMAN,printed,"innerCircle");
  action(s,`support:${teep.id}:${conflict.id}`);
  settle(s,restart,`${ability}:${ability}:full`);
  const played = finishControl(s,restart,id === "owner:1159" ? `aftermath:${better.id}` : `reject-aftermath:${better.id}`,teep.id,...(next ? [next.id] : []));
  const result = s.engine.state.conflicts.find(entry => entry.id === conflict.id)!;
  expect(result.won).toBe(true);
  if(id === "owner:1159") {
    expect(s.engine.state.instances[teep.id].zone).toBe("removed");
    expect(played.has(better.definitionId)).toBe(true);
  } else {
    // The real printing requires a Psi conflict. Keep composite and ordinary types intact.
    expect(played.has(better.definitionId)).toBe(false);
    expect(s.engine.state.instances[teep.id].zone).toBe("innerCircle");
    expect(s.engine.state.instances[better.id].zone).toBe("hand");
    // Supplementary receipt unit proof; this is not a claim that Psi-only A Better Place was legal.
    for(const receipt of [...s.engine["directConflictReceipts"](result)].reverse()) s.engine["reverseBenefit"](receipt);
  }
  if(id === "owner:71") expect(s.other.ambassadorInstanceId).toBe(original);
  else expect(s.engine.state.instances[s.subjectId].zone).toBe("discard");
  expect(s.engine.state.operations.some(operation => operation.conflictId === conflict.id &&
    ["controlConversion","controlAmbassador"].includes(operation.kind) && operation.reversed)).toBe(true);
  return s;
}
export function nativeAnarchyAttachments(restart = false) {
  const s = controlSetup("owner:71");
  const old = prepareNonAligned(s);
  s.engine.state.instances[old].marks.destiny = 2;
  const next = put(s,NARN,{...s.make("anarchy-locked-species","character",{diplomacy:6,psi:4},["Species Ambassador"]),printedRace:"Non-Aligned",species:["Hyach"]},"innerCircle");
  const provider = put(s,NARN,s.catalog.get("owner:1024")!,"hand");
  action(s,`sponsor:${provider.id}`,NARN);
  settle(s,restart,NARN,old);
  expect(s.engine["markTotal"](s.engine.state.instances[old],"destiny")).toBe(3);
  s.engine.state.isa.exists = true;
  s.engine.state.isa.members = [NARN];
  const president = put(s,NARN,s.catalog.get("owner:671")!);
  president.attachedTo = old;
  const ordinary = put(s,NARN,s.catalog.get("owner:339")!);
  ordinary.attachedTo = old;
  const hidden = put(s,NARN,s.catalog.get("owner:833")!);
  hidden.attachedTo = old;
  hidden.faceDown = true;
  const psi = put(s,HUMAN,s.catalog.get("owner:1149")!,"hand");
  const prior = declare(s,psi.id,restart,next.id);
  controlWin(s,prior,"psi",restart);
  expect(s.engine["hostReadyingBlocked"](s.engine.state.instances[next.id])).toBe(true);
  const conflict = declare(s,s.subjectId,restart,NARN);
  controlWin(s,conflict,"diplomacy",restart,next.id);
  expect(s.other.ambassadorInstanceId).toBe(next.id);
  expect(s.engine.state.instances[president.id].attachedTo).toBe(next.id);
  expect(s.engine.state.instances[hidden.id].attachedTo).toBe(next.id);
  expect(s.engine.state.instances[hidden.id].faceDown).toBe(true);
  expect(s.engine.state.instances[ordinary.id].attachedTo).toBe(old);
  expect(s.engine["markTotal"](s.engine.state.instances[old],"destiny")).toBe(2);
  expect(s.engine["markTotal"](s.engine.state.instances[next.id],"destiny")).toBe(1);
  expect(s.engine["hostReadyingBlocked"](s.engine.state.instances[next.id])).toBe(true);
  return s;
}

export function nativeHeartLorien(restart = false) {
  const s = nativeHeart(controlSetup("owner:1414"),restart);
  actionRound(s);
  const lorien = put(s,HUMAN,s.catalog.get("owner:829")!,"hand");
  const paid = s.seat.appliedInfluence;
  action(s,`sponsor:${lorien.id}`);
  settle(s,restart,s.hostId);
  expect(s.engine.state.instances[lorien.id].zone).toBe("support");
  expect(s.seat.appliedInfluence - paid).toBe(12);
  expect(s.engine["responseFirstOne"](HUMAN)).toBe(false);
  expect(s.engine["actionOptions"](HUMAN,false).some(option => option.id === `promote-lorien:${lorien.id}`)).toBe(false);
  return s;
}

function arrangeLoyalties(restart: boolean) {
  const s = controlSetup("owner:262");
  const definition = {...s.make("loyalty-lifetime-character","character",{diplomacy:6}),identityClass:"limited" as const,printedCost:4};
  const copy = put(s,HUMAN,definition,"hand"), target = put(s,NARN,definition,"innerCircle");
  target.marks.destiny = 2;
  actionRound(s);
  action(s,`play:${s.subjectId}`);
  settle(s,restart);
  expect(s.seat.appliedInfluence).toBe(10);
  expect(s.engine.state.instances[target.id].zone).toBe("support");
  expect(s.engine.state.instances[copy.id].zone).toBe("support");
  return {s,definition,copyId:copy.id,targetId:target.id};
}
export function nativeLoyaltiesReversal(restart = false) {
  const {s,copyId,targetId} = arrangeLoyalties(restart);
  const definition = Array.from(s.catalog.values()).find(card => card.behaviorRefsByRuleset["published-original-v1"] === "event.not-meant-to-be")!;
  const reverse = put(s,NARN,definition,"hand");
  const paid = s.other.appliedInfluence;
  action(s,`play:${reverse.id}`,NARN);
  settle(s,restart);
  expect(s.other.appliedInfluence - paid).toBe(10);
  expect(s.seat.appliedInfluence).toBe(10);
  expect(s.engine.state.instances[copyId].zone).toBe("hand");
  expect(s.engine.state.instances[targetId].zone).toBe("innerCircle");
  expect(s.engine.state.instances[targetId].rotated).toBe(false);
  expect(s.engine["markTotal"](s.engine.state.instances[targetId],"destiny")).toBe(2);
  expect(s.engine.state.loyaltyContests).toEqual([]);
  return s;
}
export function nativeLoyaltiesLaterEntry(restart = false) {
  const {s,definition,copyId,targetId} = arrangeLoyalties(restart);
  const third = put(s,HUMAN,definition,"hand");
  const heart = put(s,HUMAN,s.catalog.get("owner:224")!,"hand");
  action(s,`play:${heart.id}`);
  settle(s,restart,targetId,third.id,s.hostId);
  expect(s.engine.state.instances[copyId].zone).toBe("hand");
  expect(s.engine.state.instances[targetId].zone).toBe("hand");
  expect(s.engine.state.instances[third.id].zone).toBe("support");
  const generation = s.engine.state.instances[third.id].entryGeneration;
  s.engine.state.pending = null;
  s.engine.state.turn += 2;
  s.engine["beginReady"]();
  expect(s.engine.state.instances[third.id].zone).toBe("support");
  expect(s.engine.state.instances[third.id].entryGeneration).toBe(generation);
  expect(s.engine.state.instances[copyId].zone).toBe("hand");
  expect(s.engine.state.instances[targetId].zone).toBe("hand");
  expect(s.engine.state.loyaltyContests?.[0].settled).toBe(true);
  return s;
}
