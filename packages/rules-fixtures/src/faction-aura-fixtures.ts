import { expect } from "vitest";
import type { CardDefinition, CardType } from "@b5/rules-api";
import type { CardInstance, Engine } from "@b5/engine-kernel";
import { currentAbility, effectiveRace } from "../../engine-kernel/src/stats";
import { injectCard } from "./card-matrix/inject";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";

const RULESET = "published-original-v1";

export const factionAuraRefs: Record<string, string> = {
  "owner:460": "conflict.establish-base",
  "owner:1455": "conflict.technological-espionage",
  "owner:1637": "conflict.vorlon-protection",
};

export function enableFactionAuras(engine: Engine): void {
  const catalog = engine["deps"].catalog;
  for (const [id, behaviorId] of Object.entries(factionAuraRefs)) {
    const printed = catalog.get(id);
    if (!printed) throw new Error(`Missing faction aura conflict ${id}.`);
    catalog.set(id, {
      ...printed,
      coverageByRuleset: { ...printed.coverageByRuleset, [RULESET]: "enabled" },
      behaviorRefsByRuleset: { ...printed.behaviorRefsByRuleset, [RULESET]: behaviorId },
    });
  }
}

export function auraTable(): Engine {
  const engine = startAction();
  enableFactionAuras(engine);
  for (const seat of [HUMAN, NARN]) {
    factionOf(engine, seat).influenceRating = 20;
    factionOf(engine, seat).appliedInfluence = 0;
  }
  return engine;
}

export function declareAura(engine: Engine, ownerId: string): CardInstance {
  const printed = engine["deps"].catalog.get(ownerId);
  if (!printed) throw new Error(`Missing ${ownerId}.`);
  const card = injectCard(engine, HUMAN, printed, "hand");
  engine.state.phase = "conflict";
  engine.state.cursor = engine["turnOrder"]().indexOf(HUMAN);
  factionOf(engine, HUMAN).conflictDeclared = false;
  engine["promptConflict"]();
  if (!engine.state.pending?.options.some(option => option.id === `declare:${card.id}`)) throw new Error("Conflict not offered: check initiation requirements, including Vorlon Marks.");
  must(play(engine, HUMAN, `declare:${card.id}`));
  for (let guard = 0; guard < 4 && engine.state.pending?.resume.flow === "declare"; guard++) {
    must(play(engine, engine.state.pending.chooserSeat, "decline"));
  }
  return card;
}

export function findAuraConflict(engine: Engine, card: CardInstance) {
  const conflict = engine.state.conflicts.find(entry => entry.cardInstanceId === card.id);
  if (!conflict) throw new Error(`Missing conflict for ${card.id}.`);
  return conflict;
}

export function scoreAura(engine: Engine, card: CardInstance, support: number, opposition = 0) {
  const conflict = findAuraConflict(engine, card);
  engine.state.pending = null;
  conflict.status = "initiated";
  conflict.faceDown = false;
  const source = engine.state.instances[card.id];
  if (source) source.faceDown = false;
  conflict.initiationAutomaticSupport = support;
  conflict.automaticOpposition = opposition;
  engine.state.phase = "resolution";
  engine["scoreConflict"](conflict);
  return findAuraConflict(engine, card);
}

function ambassador(engine: Engine): CardInstance {
  const card = engine.state.instances[factionOf(engine, HUMAN).ambassadorInstanceId ?? ""];
  if (!card) throw new Error("Missing ambassador.");
  return card;
}

export function grantVorlonMarks(engine: Engine, amount: number): void {
  const card = ambassador(engine);
  card.marks = { ...card.marks, vorlon: amount };
}

export function military(engine: Engine, card: CardInstance): number {
  return currentAbility(engine.state, card, engine["def"](card), "military", engine["deps"].catalog);
}

export function placeFleet(engine: Engine, seat: string, definitionId?: string): CardInstance {
  const base = engine["deps"].catalog.get(definitionId ?? (seat === HUMAN ? "fixture.human.cruiser" : "fixture.narn.cruiser"));
  if (!base) throw new Error("Missing cruiser fixture.");
  const card = injectCard(engine, seat, base, "support");
  card.faceDown = false;
  card.rotated = false;
  card.neutralized = false;
  card.normalDamage = 0;
  card.severeDamage = 0;
  card.printedDelta = { ...card.printedDelta, leadership: 30 };
  return card;
}

export function placeLocation(engine: Engine, seat: string): CardInstance {
  const base = engine["deps"].catalog.get("fixture.human.outpost");
  if (!base) throw new Error("Missing outpost fixture.");
  const card = injectCard(engine, seat, base, "support");
  card.faceDown = false;
  card.neutralized = false;
  card.normalDamage = 0;
  return card;
}

function settleAttack(engine: Engine): void {
  for (let guard = 0; guard < 12 && engine.state.pending; guard++) {
    const pending = engine.state.pending;
    if (pending.resume.flow === "attack-ability" || pending.resume.flow === "fleet-withdrawal") {
      must(play(engine, pending.chooserSeat, pending.options[0].id));
      continue;
    }
    if (pending.kind === "response") {
      must(play(engine, pending.chooserSeat, "decline"));
      continue;
    }
    break;
  }
}

export function fleetStrike(engine: Engine, attacker: CardInstance, target: CardInstance, existingId?: string): number {
  engine.state.phase = "action";
  engine.state.pending = null;
  const id = existingId ?? `faction-aura-${engine.state.nextSerial++}`;
  const commitment = { instanceId: target.id, seatId: target.controllerSeat, sideSeat: target.controllerSeat, entryGeneration: target.entryGeneration, role: "oppose" as const, sourceAbility: "military" as const, asAbility: "military" as const };
  if (!existingId) {
    engine.state.conflicts.push({
      id, origin: "card", initiatorSeat: attacker.controllerSeat, type: "military", cardInstanceId: null, revealedCardId: null,
      behaviorId: "conflict.military", faceDown: false, status: "initiated", resolveFirst: false, rewardMargin: null,
      multiSide: false, war: false, automaticOpposition: 0, targetLocationId: null, targetFactionSeat: target.controllerSeat, targetCardId: null,
      alternateParticipationAbilities: [], participantHalfDamageSeats: [],
      commitments: [commitment],
      won: null, rewardThresholdMet: null, contested: null, support: 0, opposition: 0, sides: {}, declarationOrder: engine.state.conflicts.length,
      immediateAftermaths: [], selectedFilter: null, locationsCapturedIds: [], locationsNeutralizedIds: [],
    });
  } else {
    const conflict = engine.state.conflicts.find(entry => entry.id === existingId);
    if (!conflict) throw new Error("Missing attack conflict.");
    conflict.status = "initiated";
    conflict.faceDown = false;
    conflict.commitments.push(commitment);
  }
  const before = target.normalDamage + target.severeDamage;
  must(chooseAction(engine, attacker.controllerSeat, `attack:${attacker.id}:${target.id}:${id}`));
  settleAttack(engine);
  return engine.state.instances[target.id].normalDamage + engine.state.instances[target.id].severeDamage - before;
}

export function espionagePending(): { engine: Engine; card: CardInstance } {
  const engine = auraTable();
  const card = declareAura(engine, "owner:1455");
  expect(engine.state.pending?.resume.flow).toBe("race-conflict-target");
  expect(engine.state.pending?.visibility).toBe("public");
  return { engine, card };
}

export function probeFactionAuraCore(card: CardDefinition, engine = auraTable()): void {
  if (card.id === "owner:460") {
    const fleet = placeFleet(engine, HUMAN);
    const other = placeFleet(engine, NARN);
    const fleetMilitary = military(engine, fleet);
    const otherMilitary = military(engine, other);
    const before = engine.state.babylon5Influence;
    const declared = declareAura(engine, card.id);
    const opened = findAuraConflict(engine, declared);
    expect(engine.state.pending?.resume.flow).toBe("action");
    expect(opened.targetFactionSeat ?? null).toBeNull();
    expect(opened.targetLocationId ?? null).toBeNull();
    expect(opened.targetCardId ?? null).toBeNull();
    expect(opened.targetRace ?? null).toBeNull();
    const scored = scoreAura(engine, declared, 6);
    expect(scored.won).toBe(true);
    expect(engine.state.babylon5Influence).toBe(before);
    const source = engine.state.instances[declared.id];
    expect(source.convertedCardType).toBe("enhancement");
    expect(source.enhancedFactionSeat).toBe(HUMAN);
    expect(military(engine, fleet)).toBe(fleetMilitary + 1);
    expect(military(engine, other)).toBe(otherMilitary);
    return;
  }
  if (card.id === "owner:1637") {
    grantVorlonMarks(engine, 5);
    engine.state.vorlonInfluence = 5;
    const location = placeLocation(engine, HUMAN);
    const foreign = placeLocation(engine, NARN);
    const bare = military(engine, location);
    const declared = declareAura(engine, card.id);
    scoreAura(engine, declared, 4);
    expect(engine.state.instances[declared.id].convertedCardType).toBe("enhancement");
    expect(military(engine, location)).toBe(bare + Math.ceil(5 / 2));
    expect(military(engine, foreign)).toBe(military(engine, placeLocation(engine, NARN)));
    return;
  }
  const declared = declareAura(engine, card.id);
  expect(engine.state.pending?.options.map(option => option.id).sort()).toEqual(["Human", "Narn"]);
  must(play(engine, HUMAN, "Narn"));
  expect(engine.state.instances[declared.id].designatedRace).toBe("Narn");
  const rating = factionOf(engine, HUMAN).influenceRating;
  scoreAura(engine, declared, 10);
  expect(engine.state.instances[declared.id].convertedCardType).toBe("enhancement");
  expect(factionOf(engine, HUMAN).influenceRating).toBe(rating + 1);
}

export function probeFactionAuraMechanism(card: CardDefinition): void {
  const engine = auraTable();
  if (card.id === "owner:1637") {
    grantVorlonMarks(engine, 4);
    expect(() => declareAura(engine, card.id)).toThrow(/Vorlon Marks/);
    return;
  }
  if (card.id === "owner:1455") {
    const declared = declareAura(engine, card.id);
    must(play(engine, HUMAN, "Narn"));
    const rating = factionOf(engine, HUMAN).influenceRating;
    scoreAura(engine, declared, 9);
    expect(engine.state.instances[declared.id].convertedCardType).toBe("enhancement");
    expect(factionOf(engine, HUMAN).influenceRating).toBe(rating);
    const again = declareAura(engine, card.id);
    must(play(engine, HUMAN, "Narn"));
    scoreAura(engine, again, 6);
    expect(engine.state.instances[again.id].convertedCardType).toBeUndefined();
    return;
  }
  const fleet = placeFleet(engine, HUMAN);
  const declared = declareAura(engine, card.id);
  scoreAura(engine, declared, 0, 5);
  expect(findAuraConflict(engine, declared).won).toBe(false);
  expect(engine.state.instances[declared.id].convertedCardType).toBeUndefined();
  expect(military(engine, fleet)).toBe(military(engine, placeFleet(engine, HUMAN)));
}

export function probeFactionAuraProperty(card: CardDefinition): void {
  const engine = auraTable();
  const saved = engine.snapshot();
  probeFactionAuraCore(card, engine);
  const views = [engine.project(HUMAN), engine.project(NARN)];
  engine.restore(engine.snapshot());
  expect([engine.project(HUMAN), engine.project(NARN)]).toEqual(views);
  engine.restore(saved);
  probeFactionAuraCore(card, engine);
  expect([engine.project(HUMAN), engine.project(NARN)]).toEqual(views);
  expect(engine.state.babylon5Influence).toBeGreaterThanOrEqual(0);
}

export function probeFactionAuraType(card: CardDefinition, peer: CardDefinition, interactType: CardType): void {
  expect(peer.primaryType).toBe(interactType);
  const engine = auraTable();
  if (card.id === "owner:1637") grantVorlonMarks(engine, 5);
  const subject = injectCard(engine, HUMAN, peer, "support");
  subject.faceDown = false;
  subject.neutralized = false;
  subject.rotated = false;
  subject.normalDamage = 0;
  subject.severeDamage = 0;
  const declared = declareAura(engine, card.id);
  if (engine.state.pending?.resume.flow === "race-conflict-target") must(play(engine, HUMAN, "Narn"));
  scoreAura(engine, declared, 6);
  const source = engine.state.instances[declared.id];
  const ability = interactType === "location" || interactType === "fleet" ? military(engine, subject) : currentAbility(engine.state, subject, peer, "diplomacy", engine["deps"].catalog);
  source.suppressed = true;
  const bare = interactType === "location" || interactType === "fleet" ? military(engine, subject) : currentAbility(engine.state, subject, peer, "diplomacy", engine["deps"].catalog);
  source.suppressed = false;
  if (card.id === "owner:460" && interactType === "fleet") expect(ability).toBe(bare + 1);
  else if (card.id === "owner:1637" && interactType === "location") expect(ability).toBe(bare + Math.ceil(engine.state.vorlonInfluence / 2));
  else expect(ability).toBe(bare);
  if (card.id === "owner:1455" && interactType === "fleet") {
    const race = peer.printedRace ?? "Narn"; // Victory has a Babylon 5 subtype but no racial loyalty; R2:p129:e11 is scoped to United Fleet replacement.
    source.designatedRace = race;
    subject.controllerSeat = NARN;
    subject.printedDelta = { ...subject.printedDelta, leadership: 30 };
    const attacker = placeFleet(engine, HUMAN);
    attacker.printedDelta = { ...attacker.printedDelta, military: 3, leadership: 30 };
    const saved = engine.snapshot();
    source.suppressed = true;
    const without = fleetStrike(engine, attacker, subject);
    engine.restore(saved);
    const live = engine.state.instances[source.id];
    live.suppressed = false;
    expect(fleetStrike(engine, engine.state.instances[attacker.id], engine.state.instances[subject.id])).toBe(without + (peer.printedRace===null?0:1));
  }
}
