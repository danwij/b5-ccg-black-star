import { expect } from "vitest";
import { getBehavior } from "@b5/card-behaviors";
import type { CardDefinition, CardType } from "@b5/rules-api";
import type { CardInstance, Engine } from "@b5/engine-kernel";
import type { ConflictState } from "../../engine-kernel/src/model";
import { injectCard } from "./card-matrix/inject";
import { cosmicConflict } from "./cosmic-power-agendas-fixtures";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";

const RULESET = "published-original-v1";

export const directedRefs: Record<string, string> = {
  "owner:4": "event.a-call-for-help",
  "owner:637": "event.hidden-pressures",
  "owner:1185": "event.racial-command",
  "owner:1514": "conflict.the-upper-hand",
};

export function enableDirected(engine: Engine): void {
  const catalog = engine["deps"].catalog;
  for (const [id, behaviorId] of Object.entries(directedRefs)) {
    const printed = catalog.get(id);
    if (!printed) throw new Error(`Missing directed card ${id}.`);
    catalog.set(id, {
      ...printed,
      coverageByRuleset: { ...printed.coverageByRuleset, [RULESET]: "enabled" },
      behaviorRefsByRuleset: { ...printed.behaviorRefsByRuleset, [RULESET]: behaviorId },
    });
  }
}

export function directedTable(): Engine {
  const engine = startAction();
  enableDirected(engine);
  for (const seat of [HUMAN, NARN]) {
    factionOf(engine, seat).influenceRating = 30;
    factionOf(engine, seat).appliedInfluence = 0;
  }
  return engine;
}

export function live(engine: Engine, id: string): CardInstance {
  const card = engine.state.instances[id];
  if (!card) throw new Error(`Missing ${id}.`);
  return card;
}

export function person(engine: Engine, seat: string, race: string, diplomacy: number, zone: "support" | "innerCircle" | "hand"): CardInstance {
  const base = engine["deps"].catalog.get("fixture.human.diplomat");
  if (!base) throw new Error("Missing diplomat fixture.");
  const id = `directed-${engine.state.nextSerial++}`;
  const definition: CardDefinition = {
    ...base,
    id,
    printingIds: [id],
    name: `${race} ${diplomacy}`,
    primaryType: "character",
    printedRace: race,
    printedAbilities: { diplomacy },
    printedMarks: {},
    identityKey: id,
    identityClass: "multiple",
    boldTraits: [],
    behaviorRefsByRuleset: {},
    coverageByRuleset: { [RULESET]: "enabled" },
  };
  engine["deps"].catalog.set(id, definition);
  const card = injectCard(engine, seat, definition, zone);
  card.faceDown = false;
  card.marks = {};
  return card;
}

export function openedConflict(engine: Engine, patch: Partial<ConflictState> & Pick<ConflictState, "id">): ConflictState {
  return cosmicConflict(engine, { initiatorSeat: HUMAN, type: "diplomacy", behaviorId: "conflict.diplomacy", ...patch });
}

export function innerCircleCount(engine: Engine, seat: string): number {
  return Object.values(engine.state.instances).filter(card => card.zone === "innerCircle" && card.controllerSeat === seat && engine["def"](card).primaryType === "character").length;
}

export function commitmentFor(conflict: ConflictState, cardId: string) {
  return conflict.commitments.find(entry => entry.instanceId === cardId && (entry.role === "support" || entry.role === "oppose"));
}

function handCard(engine: Engine, seat: string, definitionId: string): CardInstance {
  const card = injectCard(engine, seat, engine["deps"].catalog.get(definitionId)!, "hand");
  card.faceDown = true;
  return card;
}

export function fewestNarn(engine: Engine): CardInstance {
  person(engine, HUMAN, "Human", 1, "innerCircle");
  const ambassador = engine.state.instances[factionOf(engine, NARN).ambassadorInstanceId ?? ""];
  if (!ambassador) throw new Error("Missing Narn ambassador.");
  const narn = ambassador;
  if (innerCircleCount(engine, NARN) !== 1 || innerCircleCount(engine, HUMAN) < 2) throw new Error("Inner Circle counts did not make Narn uniquely fewest.");
  return narn;
}

export function playCallForHelp(engine: Engine, conflict: ConflictState, role: "support" | "oppose" | "decline" = "support", characterId?: string): CardInstance {
  const event = handCard(engine, HUMAN, "owner:4");
  const before = factionOf(engine, HUMAN).appliedInfluence;
  must(chooseAction(engine, HUMAN, `play:${event.id}`));
  if (role === "decline" && engine.state.pending?.resume.flow !== "directed-participation") {
    expect(live(engine, event.id).zone).toBe("discard");
    expect(factionOf(engine, HUMAN).appliedInfluence).toBe(before + 1);
    return live(engine, event.id);
  }
  expect(engine.state.pending?.resume.flow).toBe("directed-participation");
  const option = role === "decline"
    ? "decline"
    : engine.state.pending!.options.find(entry => characterId ? entry.id === `join:${characterId}:${conflict.id}:${role}` : entry.id.endsWith(`:${conflict.id}:${role}`))?.id;
  expect(option, "the directed participation must be offered").toBeTruthy();
  const saved = engine.snapshot();
  engine.restore(saved);
  must(play(engine, HUMAN, option!));
  expect(live(engine, event.id).zone).toBe("discard");
  expect(factionOf(engine, HUMAN).appliedInfluence).toBe(before + 1);
  return live(engine, event.id);
}

export function supportConflict(engine: Engine, seat: string, card: CardInstance, conflict: ConflictState): void {
  must(chooseAction(engine, seat, `support:${card.id}:${conflict.id}`));
  finishParticipationChoices(engine, seat);
  const liveConflict = engine.state.conflicts.find(entry => entry.id === conflict.id) ?? conflict;
  expect(live(engine, card.id).rotated).toBe(true);
  expect(commitmentFor(liveConflict, card.id)?.role).toBe("support");
}

export function playHiddenPressures(engine: Engine, target: CardInstance, role: "support" | "oppose", rotator: CardInstance): void {
  const event = handCard(engine, NARN, "owner:637");
  const before = factionOf(engine, NARN).appliedInfluence;
  must(chooseAction(engine, NARN, `play:${event.id}`));
  if(engine.state.pending?.resume.flow==="directed-participation"){
    expect(engine.state.pending.resume.targetId).toBe(target.id);
    const option=engine.state.pending.options.find(entry=>entry.id.startsWith(`flip:${rotator.id}:`)&&entry.id.endsWith(`:${role}`));
    expect(option,"the higher character must be offered").toBeTruthy();must(play(engine,NARN,option!.id));
  }
  finishParticipationChoices(engine,NARN);
  expect(live(engine,rotator.id).rotated).toBe(true);
  expect(commitmentFor(engine.state.conflicts.find(c=>c.commitments.some(e=>e.instanceId===target.id))!,target.id)?.role).toBe(role);
  expect(live(engine, event.id).zone).toBe("discard");
  expect(factionOf(engine, NARN).appliedInfluence).toBe(before + 5);
}

export function playRacialCommand(engine: Engine): CardInstance {
  const event = handCard(engine, HUMAN, "owner:1185");
  must(chooseAction(engine, HUMAN, `play:${event.id}`));
  expect(live(engine, event.id).zone).toBe("discard");
  expect(engine.state.eventPlays.some(play => play.sourceInstanceId === event.id && !play.reversed)).toBe(true);
  return live(engine, event.id);
}

export function useRacialCommand(engine: Engine, card: CardInstance, conflict: ConflictState): void {
  const before = factionOf(engine, HUMAN).appliedInfluence;
  expect(engine["actionOptionsUncached"](HUMAN).some((option: { id: string }) => option.id === "racial-command")).toBe(true);
  must(chooseAction(engine, HUMAN, "racial-command"));
  if(engine.state.pending?.resume.flow==="racial-command"){const option=engine.state.pending.options.find(entry=>entry.id===`command:${card.id}:${conflict.id}:support`);expect(option).toBeTruthy();must(play(engine,HUMAN,option!.id));}
  finishParticipationChoices(engine,HUMAN);
  expect(commitmentFor(engine.state.conflicts.find(c=>c.id===conflict.id)!,card.id)?.role).toBe("support");
  expect(live(engine,card.id).rotated).toBe(true);
  expect(factionOf(engine, HUMAN).appliedInfluence).toBe(before + 5);
}

export function resolveUpperHand(engine: Engine, card: CardInstance, host: CardInstance, won: boolean): ConflictState {
  const conflict = openedConflict(engine, {
    id: `upper-${card.id}`,
    initiatorSeat: HUMAN,
    type: "intrigue",
    behaviorId: "conflict.the-upper-hand",
    cardInstanceId: card.id,
    targetCardId: host.id,
    targetCardGeneration: host.entryGeneration,
    initiationAutomaticSupport: won ? 50 : 0,
    automaticOpposition: won ? 0 : 5,
  });
  engine.state.phase = "resolution";
  engine["scoreConflict"](conflict);
  engine["cleanupConflict"](conflict);
  conflict.status = "resolved";
  engine.state.phase = "action";
  return conflict;
}

export function probeDirectedCore(card: CardDefinition, engine = directedTable()): void {
  if (card.id === "owner:4") {
    const narn = fewestNarn(engine);
    const conflict = openedConflict(engine, { id: "directed-core-rally", behaviorId: "conflict.rally-the-people" });
    playCallForHelp(engine, conflict);
    const rally = engine.state.conflicts.find(entry => entry.id === conflict.id);
    expect(live(engine, narn.id).rotated).toBe(true);
    expect(commitmentFor(rally!, narn.id)?.seatId).toBe(NARN);
    expect(live(engine, narn.id).controllerSeat).toBe(NARN);
  } else if (card.id === "owner:637") {
    const target = person(engine, HUMAN, "Human", 20, "support");
    const rotator = person(engine, NARN, "Narn", 30, "support");
    const conflict = openedConflict(engine, { id: "directed-core-pressure" });
    supportConflict(engine, HUMAN, target, conflict);
    playHiddenPressures(engine, target, "oppose", rotator);
    expect(commitmentFor(conflict, target.id)?.role).toBe("oppose");
    expect(commitmentFor(conflict, target.id)?.seatId).toBe(HUMAN);
    expect(live(engine, rotator.id).rotated).toBe(true);
  } else if (card.id === "owner:1185") {
    const character = person(engine, NARN, "Human", 3, "support");
    const conflict = openedConflict(engine, { id: "directed-core-command" });
    playRacialCommand(engine);
    useRacialCommand(engine, character, conflict);
    expect(commitmentFor(conflict, character.id)?.seatId).toBe(HUMAN);
    expect(live(engine, character.id).controllerSeat).toBe(NARN);
  } else {
    const host = person(engine, NARN, "Narn", 3, "support");
    const cardInPlay = injectCard(engine, HUMAN, card, "support");
    cardInPlay.faceDown = false;
    resolveUpperHand(engine, cardInPlay, host, true);
    expect(live(engine, cardInPlay.id).convertedCardType).toBe("enhancement");
    expect(live(engine, cardInPlay.id).attachedTo).toBe(host.id);
    expect(live(engine, cardInPlay.id).controllerSeat).toBe(HUMAN);
    const conflict = openedConflict(engine, { id: "directed-core-host" });
    directUpperHand(engine, cardInPlay, host, conflict);
  }
}

export function probeDirectedMechanism(card: CardDefinition): void {
  const engine = directedTable();
  if (card.id === "owner:4") {
    const event = handCard(engine, HUMAN, card.id);
    expect(chooseAction(engine, HUMAN, `play:${event.id}`).ok).toBe(false);
    expect(live(engine, event.id).zone).toBe("hand");
  } else if (card.id === "owner:637") {
    const target = person(engine, HUMAN, "Human", 4, "support");
    person(engine, NARN, "Narn", 4, "support");
    const conflict = openedConflict(engine, { id: "directed-mechanism-pressure" });
    supportConflict(engine, HUMAN, target, conflict);
    const event = handCard(engine, NARN, card.id);
    expect(chooseAction(engine, NARN, `play:${event.id}`).ok).toBe(false);
  } else if (card.id === "owner:1185") {
    const foreign = person(engine, NARN, "Narn", 3, "support");
    const conflict = openedConflict(engine, { id: "directed-mechanism-command" });
    playRacialCommand(engine);
    const options = engine["racialCommandOptions"](HUMAN) as Array<{ id: string }>;
    expect(options.some(option => option.id.includes(foreign.id))).toBe(false);
    expect(options.some(option => option.id.includes(conflict.id))).toBe(false);
  } else {
    const host = person(engine, NARN, "Narn", 3, "support");
    const cardInPlay = injectCard(engine, HUMAN, card, "support");
    cardInPlay.faceDown = false;
    resolveUpperHand(engine, cardInPlay, host, false);
    expect(live(engine, cardInPlay.id).zone).toBe("discard");
    expect(live(engine, cardInPlay.id).convertedCardType).toBeUndefined();
  }
}

export function probeDirectedProperty(card: CardDefinition): void {
  const engine = directedTable();
  const saved = engine.snapshot();
  const owners = new Map(Object.values(engine.state.instances).map(entry => [entry.id, entry.ownerSeat]));
  probeDirectedCore(card, engine);
  const views = [engine.project(HUMAN), engine.project(NARN)];
  expect(engine.state.factions.every(seat => seat.influenceRating >= 3 && seat.appliedInfluence >= 0 && seat.appliedInfluence <= seat.influenceRating)).toBe(true);
  for (const seat of engine.state.factions) if (seat.ambassadorInstanceId) expect(live(engine, seat.ambassadorInstanceId).zone).toBe("innerCircle");
  for (const [id, owner] of owners) expect(live(engine, id).ownerSeat).toBe(owner);
  for (const conflict of engine.state.conflicts) for (const entry of conflict.commitments) {
    const member = live(engine, entry.instanceId);
    expect(["innerCircle", "support"]).toContain(member.zone);
    expect(entry.entryGeneration).toBe(member.entryGeneration);
  }
  const settled = engine.snapshot();
  engine.restore(settled);
  expect([engine.project(HUMAN), engine.project(NARN)]).toEqual(views);
  engine.restore(saved);
  probeDirectedCore(card, engine);
  expect([engine.project(HUMAN), engine.project(NARN)]).toEqual(views);
}

function finishParticipationChoices(engine: Engine, actor: string): void {
  for (let step = 0; step < 4 && ["participation-ability", "participation-side", "character-ability-use"].includes(String(engine.state.pending?.resume.flow)); step++) {
    const saved = engine.snapshot();
    engine.restore(saved);
    must(play(engine, actor, engine.state.pending!.options[0].id));
  }
  expect(["participation-ability", "participation-side", "character-ability-use"]).not.toContain(engine.state.pending?.resume.flow);
}

function directUpperHand(engine: Engine, enhancement: CardInstance, host: CardInstance, conflict: ConflictState): void {
  must(chooseAction(engine, HUMAN, `activate:${enhancement.id}`));
  if (engine.state.pending?.resume.flow === "activate-target") must(play(engine, HUMAN, conflict.id));
  if(engine.state.pending?.resume.flow==="directed-host-role")must(play(engine,HUMAN,"support"));
  finishParticipationChoices(engine, HUMAN);
  expect(live(engine, enhancement.id).zone).toBe("discard");
  expect(live(engine, host.id).rotated).toBe(true);
  expect(commitmentFor(engine.state.conflicts.find(entry => entry.id === conflict.id)!, host.id)?.seatId).toBe(HUMAN);
  expect(live(engine, host.id).controllerSeat).toBe(NARN);
}

export function probeDirectedTypeInteraction(card: CardDefinition, peer: CardDefinition, interactType: CardType): void {
  expect(peer.primaryType).toBe(interactType);
  const engine = directedTable();
  let character: CardInstance;
  if (card.id === "owner:4") character = fewestNarn(engine);
  else character = person(engine, card.id === "owner:637" ? HUMAN : NARN, card.id === "owner:1185" ? "Human" : "Narn", 20, "support");
  let conflict: ConflictState;
  if (interactType === "character") {
    const owner = character.controllerSeat, zone = character.zone;
    if (card.id === "owner:4") person(engine, HUMAN, "Human", 1, "innerCircle");
    else engine["moveZone"](character, "discard");
    character = injectCard(engine, owner, peer, zone);
    character.marks = {};
    const abilities = ["diplomacy", "intrigue", "psi", "leadership"] as const;
    const ability = abilities.reduce((best, next) => (peer.printedAbilities[next] ?? 0) > (peer.printedAbilities[best] ?? 0) ? next : best);
    conflict = openedConflict(engine, { id: `directed-peer-${character.id}`, type: ability, targetFactionSeat: NARN });
  } else {
    expect(interactType).toBe("conflict");
    const sourceSeat=["owner:637","owner:1514"].includes(card.id) && getBehavior(peer.behaviorRefsByRuleset[RULESET])?.conflict?.participationRequireInitiatorRace?NARN:HUMAN;
    const physical = injectCard(engine, sourceSeat, peer, "support");
    physical.faceDown = false;
    const behavior = getBehavior(peer.behaviorRefsByRuleset[RULESET])?.conflict;
    expect(behavior).toBeTruthy();
    conflict = openedConflict(engine, { id: `directed-peer-${physical.id}`, initiatorSeat:sourceSeat, cardInstanceId: physical.id, behaviorId: peer.behaviorRefsByRuleset[RULESET],
      type: behavior!.conflictType, multiSide: behavior!.multiSide, war: behavior!.war, targetFactionSeat: NARN, targetRace: "Narn",
      alternateParticipationAbilities: behavior!.allowAlternateParticipation ?? [], alternateOppositionAbilities: behavior!.allowAlternateOpposition ?? [] });
    const definition = engine["deps"].catalog.get(character.definitionId)!;
    engine["deps"].catalog.set(definition.id, { ...definition, printedAbilities: { diplomacy: 20, intrigue: 18, psi: 16, leadership: 14 },
      boldTraits: [...definition.boldTraits, ...(behavior!.participantAnyTraits?.slice(0, 1) ?? []), ...(behavior!.participationRequireBoldTrait ? [behavior!.participationRequireBoldTrait] : [])] });
    character.abilityConversions = [{ source: "diplomacy", as: "military", untilTurn: engine.state.turn }];
  }
  const characterId = character.id, controller = character.controllerSeat;
  if (card.id === "owner:4") {
    playCallForHelp(engine, conflict, "support", characterId);
    finishParticipationChoices(engine, HUMAN);
    expect(commitmentFor(engine.state.conflicts.find(entry => entry.id === conflict.id)!, characterId)?.seatId).toBe(NARN);
  } else if (card.id === "owner:637") {
    supportConflict(engine, HUMAN, character, conflict);
    const peak = Math.max(...Object.values(engine["def"](character).printedAbilities).map(value => value ?? 0));
    const rotator = person(engine, NARN, "Narn", peak + 30, "support");
    playHiddenPressures(engine, character, conflict.multiSide ? "support" : "oppose", rotator);
    expect(live(engine, rotator.id).rotated).toBe(true);
    expect(engine["hiddenPressureOptions"](NARN, live(engine, characterId)).some(option => option.id.startsWith(`flip:${rotator.id}:`))).toBe(false);
  } else if (card.id === "owner:1185") {
    const race = engine["race"](character);
    playRacialCommand(engine);
    if (!race || race === "Neutral") {
      expect(engine["racialCommandOptions"](HUMAN).some(option => option.id.startsWith(`command:${characterId}:`))).toBe(false);
      expect(live(engine, characterId).rotated).toBe(false);
      return;
    }
    factionOf(engine, HUMAN).race = race;
    useRacialCommand(engine, character, conflict);
    finishParticipationChoices(engine, HUMAN);
    expect(commitmentFor(engine.state.conflicts.find(entry => entry.id === conflict.id)!, characterId)?.seatId).toBe(HUMAN);
  } else {
    const enhancement = injectCard(engine, HUMAN, card, "support");
    enhancement.faceDown = false;
    resolveUpperHand(engine, enhancement, character, true);
    directUpperHand(engine, enhancement, character, conflict);
    expect(chooseAction(engine, HUMAN, `activate:${enhancement.id}`).ok).toBe(false);
  }
  expect(live(engine, characterId).rotated).toBe(true);
  expect(live(engine, characterId).controllerSeat).toBe(controller);
  for (const seat of engine.state.factions) if (seat.ambassadorInstanceId) expect(live(engine, seat.ambassadorInstanceId).zone).toBe("innerCircle");
  const actual = engine.state.conflicts.find(entry => entry.id === conflict.id)!;
  expect(commitmentFor(actual, characterId)).toBeTruthy();
  actual.status = "resolved";
  live(engine, characterId).rotated = false;
  expect(engine["directedJoinLegal"](HUMAN, live(engine, characterId), actual, "support", card.id === "owner:4" ? "owner" : "director", card.id === "owner:4")).toBe(false);
}
