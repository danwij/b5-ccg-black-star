import { expect } from "vitest";
import type { CardDefinition, CardType, MarkName } from "@b5/rules-api";
import { getBehavior } from "@b5/card-behaviors";
import type { CardInstance, Engine, MatchState } from "@b5/engine-kernel";
import { controlled, shadowWarThreshold } from "../../engine-kernel/src/stats";
import { invariantProblems } from "../../engine-kernel/src/invariants";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { HUMAN, NARN, cards, factionOf, must, play, startAction } from "./helpers";

const RULESET = "published-original-v1";

export const cosmicLocationRefs: Record<string, string> = {
  "owner:1030": "location.observation-post",
  "owner:1360": "location.sigma-957",
  "owner:1641": "location.vorlon-space",
  "owner:1732": "location.zhadum-awakened",
  "owner:1367": "location.sleeping-zhadum",
};

export function enableCosmicLocations(engine: Engine): void {
  const catalog = engine["deps"].catalog;
  for (const [id, behaviorId] of Object.entries(cosmicLocationRefs)) {
    const printed = catalog.get(id);
    if (!printed) throw new Error(`Missing cosmic location ${id}.`);
    catalog.set(id, {
      ...printed,
      coverageByRuleset: { ...printed.coverageByRuleset, [RULESET]: "enabled" },
      behaviorRefsByRuleset: { ...printed.behaviorRefsByRuleset, [RULESET]: behaviorId },
    });
  }
}

export function cosmicTable(): Engine {
  const engine = startAction();
  enableCosmicLocations(engine);
  for (const seat of [HUMAN, NARN]) {
    factionOf(engine, seat).influenceRating = 40;
    factionOf(engine, seat).appliedInfluence = 0;
    factionOf(engine, seat).unrest = 1;
  }
  return engine;
}

/** Resolve genuine contingency windows through commands; never erase a pending choice. */
export function declineCosmicResponses(engine: Engine): void {
  for(let guard=0; engine.state.pending?.resume.flow==="response" && guard<20; guard++) {
    must(play(engine, engine.state.pending.chooserSeat, "decline"));
  }
}

function definition(engine: Engine, id: string): CardDefinition {
  const printed = engine["deps"].catalog.get(id);
  if (!printed) throw new Error(`Missing ${id}.`);
  return printed;
}

function setMarks(engine: Engine, seat: string, mark: MarkName, amount: number): CardInstance {
  const ambassador = cards(engine.state, seat, seat === HUMAN ? "fixture.human.ambassador" : "fixture.narn.ambassador")[0];
  ambassador.marks = { ...ambassador.marks, [mark]: amount };
  return ambassador;
}

export function sponsorLocation(engine: Engine, seat: string, id: string, settleDiscard=true): CardInstance {
  const card = injectCard(engine, seat, definition(engine, id), "hand");
  const result = chooseAction(engine, seat, `sponsor:${card.id}`);
  if (!result.ok) throw new Error(`Could not sponsor ${id}.`);
  if(engine.state.pending?.resume.flow==="sponsor-pick")must(play(engine,seat,engine.state.pending.options[0].id));
  if(settleDiscard)for(let guard=0; guard<20 && ["discard-command-order","discard-order"].includes(String(engine.state.pending?.resume.flow)); guard++)must(play(engine,engine.state.pending!.chooserSeat,engine.state.pending!.options[0].id));
  expect(engine.state.instances[card.id].zone).toBe("support");
  return engine.state.instances[card.id];
}

function militaryConflict(engine: Engine, location: CardInstance, initiator = NARN): MatchState["conflicts"][number] {
  const conflict: MatchState["conflicts"][number] = {
    id: `cosmic-conflict-${engine.state.nextSerial++}`, origin: "card", initiatorSeat: initiator, type: "military",
    cardInstanceId: null, revealedCardId: null, behaviorId: "conflict.military", faceDown: false, status: "initiated",
    resolveFirst: false, rewardMargin: null, multiSide: false, war: false, automaticOpposition: 0,
    targetLocationId: location.id, targetFactionSeat: location.controllerSeat, targetCardId: null,
    alternateParticipationAbilities: [], participantHalfDamageSeats: [], commitments: [],
    won: null, rewardThresholdMet: null, contested: null, support: 0, opposition: 0, sides: {}, declarationOrder: 0,
    immediateAftermaths: [], selectedFilter: null, locationsCapturedIds: [], locationsNeutralizedIds: [],
  };
  engine["commitTargetedLocationOpposition"](conflict);
  engine.state.conflicts = [conflict];
  return conflict;
}

function qualifies(engine: Engine, card: CardDefinition, mark: MarkName): boolean {
  const behavior = getBehavior(card.behaviorRefsByRuleset[RULESET]);
  if ((card.marksGranted[mark] ?? 0) > 0 || (card.printedMarks[mark] ?? 0) > 0) return true;
  if (behavior?.event?.purgeMarkCost === mark || behavior?.playedMarkRequirements?.includes(mark) || behavior?.agenda?.requireMark === mark) return true;
  return [
    behavior?.event?.requireFactionMarks, behavior?.conflict?.requireFactionMarks, behavior?.character?.sponsorMarksRequired,
    behavior?.fleet?.sponsorMarksRequired, behavior?.group?.sponsorMarksRequired, behavior?.enhancement?.sponsorMarksRequired,
    behavior?.aftermath?.requireFactionMarks, behavior?.location?.sponsorMarksRequired, behavior?.location?.sponsorMinMarksInPlay,
  ].some(gate => gate?.mark === mark && gate.amount > 0);
}

function pushPlay(engine: Engine, card: CardDefinition, seat = HUMAN): void {
  engine["deps"].catalog.set(card.id, card);
  engine.state.eventPlays.push({
    id: `elder-play-${engine.state.nextSerial++}`, definitionId: card.id, playerSeat: seat, sequence: engine.state.nextSerial++,
    turn: engine.state.turn, influencePaid: 0, marksRequired: 0, operationIds: [], reversed: false,
  });
  engine["observeMarkedCardPlays"]();
}

function provider(engine: Engine, mark: MarkName): CardDefinition {
  const base = definition(engine, "owner:1641");
  return {
    ...base, id: `fixture-${mark}-provider`, name: `${mark} provider`, primaryType: "event", printedCost: 0,
    printedMarks: { ...base.printedMarks, [mark]: 1 }, marksGranted: { ...base.marksGranted, shadow: 0, vorlon: 0 },
    behaviorRefsByRuleset: { ...base.behaviorRefsByRuleset, [RULESET]: "event.no-such-behavior" },
  };
}

export function probeCosmicLocationCore(card: CardDefinition): void {
  const engine = cosmicTable();
  let sponsored: CardInstance;
  if (card.id === "owner:1030" || card.id === "owner:1641") {
    setMarks(engine, HUMAN, "vorlon", card.id === "owner:1030" ? 1 : 2);
    sponsored = injectCard(engine, HUMAN, definition(engine, card.id), "hand");
    expect(chooseAction(engine, HUMAN, `sponsor:${sponsored.id}`).ok).toBe(false);
    setMarks(engine, HUMAN, "vorlon", card.id === "owner:1030" ? 2 : 3);
    const result = chooseAction(engine, HUMAN, `sponsor:${sponsored.id}`);
    if (!result.ok) throw new Error(`Could not sponsor ${card.id}.`);
  } else if (card.id === "owner:1732") {
    sponsored = injectCard(engine, HUMAN, definition(engine, card.id), "hand");
    expect(chooseAction(engine, HUMAN, `sponsor:${sponsored.id}`).ok).toBe(false);
    setMarks(engine, NARN, "shadow", 2);
    const result = chooseAction(engine, HUMAN, `sponsor:${sponsored.id}`);
    if (!result.ok) throw new Error(`Could not sponsor ${card.id}.`);
  } else sponsored = sponsorLocation(engine, HUMAN, card.id);
  sponsored = engine.state.instances[sponsored.id];
  expect(sponsored.zone).toBe("support");
  expect(sponsored.uncontrolledGlobal).toBe(card.id !== "owner:1367");
  expect(controlled(engine.state, HUMAN).some(entry => entry.id === sponsored.id)).toBe(card.id === "owner:1367");
  if (card.id === "owner:1367") expect(engine["markTotal"](cards(engine.state, HUMAN, "fixture.human.ambassador")[0], "doom")).toBeGreaterThan(0);
}

export function probeCosmicLocationMechanism(card: CardDefinition): void {
  const engine = cosmicTable();
  if (card.id === "owner:1030") {
    setMarks(engine, HUMAN, "vorlon", 2);
    const fleetDef = [...engine["deps"].catalog.values()].find(entry => entry.primaryType === "fleet" && entry.printedRace === "Vorlon");
    if (!fleetDef) throw new Error("Missing a Vorlon fleet.");
    const fleet = injectCard(engine, NARN, fleetDef, "support");
    const before = engine["markTotal"](fleet, "strife");
    const location = sponsorLocation(engine, HUMAN, card.id);
    expect(engine["markTotal"](fleet, "strife")).toBe(before + 1);
    const conflict = militaryConflict(engine, location);
    expect(conflict.commitments.some(entry => entry.instanceId === location.id && entry.role === "oppose")).toBe(true);
    expect(engine["conflictStrength"](conflict).opposition).toBe(20);
    const attacker = cards(engine.state, NARN, "fixture.narn.cruiser")[0];
    attacker.zone = "support"; attacker.faceDown = false; attacker.rotated = false;
    expect(engine["attackTargets"](attacker, conflict).some((target: CardInstance) => target.id === location.id)).toBe(true);
    engine["transferControl"](location, NARN, { asLocationCapture: true, captureMethod: "war" });
    expect(location.zone).toBe("discard");
    expect(engine["markTotal"](fleet, "strife")).toBe(before);
    return;
  }
  if (card.id === "owner:1360") {
    const before = shadowWarThreshold(engine.state, engine["deps"].catalog);
    const location = sponsorLocation(engine, HUMAN, card.id);
    expect(shadowWarThreshold(engine.state, engine["deps"].catalog)).toBe(before + 5);
    const conflict = militaryConflict(engine, location);
    expect(engine["conflictStrength"](conflict).opposition).toBe(50);
    location.neutralized = true;
    expect(shadowWarThreshold(engine.state, engine["deps"].catalog)).toBe(before);
    return;
  }
  if (card.id === "owner:1641") {
    setMarks(engine, HUMAN, "vorlon", 3);
    const location = sponsorLocation(engine, HUMAN, card.id);
    expect(engine["targetsFor"](HUMAN, "location").some((entry: CardInstance) => entry.id === location.id)).toBe(false);
    expect(engine["eventHostProtected"](NARN, location.id, "location")).toBe(true);
    const before = engine.state.vorlonInfluence;
    location.rotated = true;
    pushPlay(engine, provider(engine, "vorlon"));
    expect(engine.state.vorlonInfluence).toBe(before + 1);
    pushPlay(engine, provider(engine, "shadow"));
    expect(engine.state.vorlonInfluence).toBe(before + 1);
    return;
  }
  if (card.id === "owner:1732") {
    setMarks(engine, NARN, "shadow", 2);
    const sleeping = sponsorLocation(engine, NARN, "owner:1367");
    const held = injectCard(engine, NARN, definition(engine, "owner:1030"), "hand");
    const awakened = sponsorLocation(engine, HUMAN, card.id);
    expect(engine.state.instances[sleeping.id].zone).toBe("discard");
    expect(engine.state.instances[held.id].zone).toBe("discard");
    expect(engine.state.bannedIdentityKeys).toContain(definition(engine, "owner:1367").identityKey);
    const again = injectCard(engine, NARN, definition(engine, "owner:1367"), "hand");
    expect(chooseAction(engine, NARN, `sponsor:${again.id}`).ok).toBe(false);
    const before = engine.state.shadowInfluence;
    engine["applyReadyEffects"]();
    expect(engine.state.shadowInfluence).toBe(before + 1);
    engine.state.shadowVorlonInfluenceLocked = true;
    engine["applyReadyEffects"]();
    expect(engine.state.shadowInfluence).toBe(before + 1);
    const ship = injectCard(engine, HUMAN, definition(engine, "owner:1334"), "discard");
    const ambassador = setMarks(engine, HUMAN, "shadow", 1);
    const marks = engine["markTotal"](ambassador, "shadow");
    must(chooseAction(engine, HUMAN, `activate:${awakened.id}`));
    expect(ship.zone).toBe("hand");
    expect(engine["markTotal"](ambassador, "shadow")).toBe(marks - 1);
    expect(awakened.uncontrolledGlobal).toBe(true);
    return;
  }
  const sleeping = sponsorLocation(engine, HUMAN, card.id);
  const doom = engine["markTotal"](cards(engine.state, HUMAN, "fixture.human.ambassador")[0], "doom");
  expect(doom).toBeGreaterThan(0);
  must(chooseAction(engine, NARN, `activate:${sleeping.id}`));
  expect(sleeping.rotated).toBe(true);
  const before = engine.state.shadowInfluence;
  pushPlay(engine, provider(engine, "shadow"));
  expect(engine.state.shadowInfluence).toBe(before + 1);
  const conflict = militaryConflict(engine, sleeping, HUMAN);
  expect(conflict.commitments.some(entry => entry.instanceId === sleeping.id)).toBe(false);
}

export function probeCosmicLocationProperty(card: CardDefinition): void {
  const engine = cosmicTable();
  if (card.id === "owner:1030" || card.id === "owner:1641") setMarks(engine, HUMAN, "vorlon", card.id === "owner:1030" ? 2 : 3);
  if (card.id === "owner:1732") setMarks(engine, HUMAN, "shadow", 2);
  const initial=engine.snapshot();
  const location = sponsorLocation(engine, HUMAN, card.id);
  const views=[engine.project(HUMAN),engine.project(NARN)];
  const saved = engine.snapshot();
  engine["removeInstance"](location, "discard");
  expect(location.zone).toBe("discard");
  engine.restore(saved);
  const restored = engine.state.instances[location.id];
  expect(restored.zone).toBe("support");
  expect(restored.uncontrolledGlobal).toBe(card.id !== "owner:1367");
  expect([engine.project(HUMAN),engine.project(NARN)]).toEqual(views);
  engine.restore(initial);
  sponsorLocation(engine,HUMAN,card.id);
  expect([engine.project(HUMAN),engine.project(NARN)]).toEqual(views);
  expect(invariantProblems(engine.state)).toEqual([]);
}

export function probeCosmicLocationType(card: CardDefinition, counterpart: CardDefinition, interactType: CardType): void {
  expect(counterpart.primaryType).toBe(interactType);
  const engine = cosmicTable();
  if (card.id === "owner:1030" && interactType === "fleet") {
    setMarks(engine, HUMAN, "vorlon", 2);
    const fleet = injectCard(engine, NARN, counterpart, "support");
    const before = engine["markTotal"](fleet, "strife");
    sponsorLocation(engine, HUMAN, card.id);
    expect(engine["markTotal"](fleet, "strife") - before).toBe(counterpart.printedRace === "Vorlon" ? 1 : 0);
    return;
  }
  if (card.id === "owner:1030" || card.id === "owner:1360") {
    if (card.id === "owner:1030") setMarks(engine, HUMAN, "vorlon", 2);
    const location = sponsorLocation(engine, HUMAN, card.id);
    const peer = injectCard(engine, NARN, counterpart, "support");
    const behavior=getBehavior(counterpart.behaviorRefsByRuleset[RULESET]);
    const effect=behavior?.conflict;
    if(!effect)throw new Error(`Missing conflict behavior for ${counterpart.id}`);
    const conflict = militaryConflict(engine, location);
    conflict.cardInstanceId = peer.id;
    conflict.behaviorId=behavior!.id;
    conflict.type=effect.conflictType;
    conflict.commitments=[];
    const targetsLocation=Boolean(effect.targetLocation || effect.war || effect.targetAnyInPlay && (!effect.targetAssetTypes || effect.targetAssetTypes.includes("location")));
    if(targetsLocation)engine["commitTargetedLocationOpposition"](conflict);
    else conflict.targetLocationId=null;
    expect(conflict.commitments.some(entry=>entry.instanceId===location.id)).toBe(targetsLocation);
    expect(engine["conflictStrength"](conflict).opposition).toBe(targetsLocation ? (card.id === "owner:1030" ? 20 : 50)*(counterpart.id==="owner:318"?2:1) : counterpart.id==="owner:317"?engine.state.vorlonInfluence:0);
    return;
  }
  if (card.id === "owner:1641" && interactType === "event") {
    setMarks(engine, HUMAN, "vorlon", 3);
    const location = sponsorLocation(engine, HUMAN, card.id);
    location.rotated = true;
    const before = engine.state.vorlonInfluence;
    pushPlay(engine, counterpart);
    expect(engine.state.vorlonInfluence - before).toBe(qualifies(engine, counterpart, "vorlon") ? 1 : 0);
    return;
  }
  if (card.id === "owner:1641") {
    setMarks(engine, HUMAN, "vorlon", 3);
    const location = sponsorLocation(engine, HUMAN, card.id);
    const peer=injectCard(engine, NARN, counterpart, "support");
    const behavior=getBehavior(counterpart.behaviorRefsByRuleset[RULESET]);
    const effect=behavior?.conflict;
    if(!effect)throw new Error(`Missing conflict behavior for ${peer.definitionId}`);
    if(effect.targetLocation)expect(engine["locationConflictTargets"](NARN,{type:effect.conflictType},effect.targetLocation).some(entry=>entry.id===`loc-target:${location.id}`)).toBe(false);
    else if(effect.targetAnyInPlay)expect(engine["anyInPlayConflictTargets"](NARN,{type:effect.conflictType,behaviorId:behavior!.id} as Parameters<Engine["anyInPlayConflictTargets"]>[1]).some(entry=>entry.id===`any-play-target:${location.id}`)).toBe(false);
    else expect(engine["targetsFor"](NARN,"any-in-play").some(entry=>entry.id===location.id)).toBe(false);
    return;
  }
  if (card.id === "owner:1732" && interactType === "location") {
    setMarks(engine, NARN, "shadow", 2);
    const peer = injectCard(engine, NARN, counterpart, "support");
    const held = injectCard(engine, NARN, definition(engine, "owner:1030"), "hand");
    sponsorLocation(engine, HUMAN, card.id);
    const sleeping = counterpart.name === "Sleeping Z'ha'dum";
    expect(engine.state.instances[peer.id].zone).toBe(sleeping ? "discard" : "support");
    expect(engine.state.instances[held.id].zone).toBe(sleeping ? "discard" : "hand");
    return;
  }
  if (card.id === "owner:1732") {
    setMarks(engine, HUMAN, "shadow", 2);
    const awakened = sponsorLocation(engine, HUMAN, card.id);
    const ship = injectCard(engine, HUMAN, counterpart, "discard");
    setMarks(engine, HUMAN, "shadow", 1);
    const legal = counterpart.name === "Shadow Ship" && counterpart.primaryType === "fleet";
    const result = chooseAction(engine, HUMAN, `activate:${awakened.id}`);
    expect(result.ok).toBe(legal);
    expect(ship.zone).toBe(legal ? "hand" : "discard");
    return;
  }
  if (interactType === "character") {
    const peer = injectCard(engine, HUMAN, counterpart, "innerCircle");
    factionOf(engine,HUMAN).ambassadorInstanceId=peer.id;
    const before = engine["markTotal"](peer, "doom");
    sponsorLocation(engine, HUMAN, card.id);
    expect(engine["markTotal"](peer, "doom")).toBe(before+1);
    expect(engine["markTotal"](cards(engine.state,NARN,"fixture.narn.ambassador")[0],"doom")).toBe(0);
    return;
  }
  const sleeping = sponsorLocation(engine, HUMAN, card.id);
  sleeping.rotated = true;
  const before = engine.state.shadowInfluence;
  pushPlay(engine, counterpart);
  expect(engine.state.shadowInfluence - before).toBe(qualifies(engine, counterpart, "shadow") ? 1 : 0);
}
