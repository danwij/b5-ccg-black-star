import { expect } from "vitest";
import { getBehavior } from "@b5/card-behaviors";
import type { CardDefinition, CardType } from "@b5/rules-api";
import type { CardInstance, Engine } from "@b5/engine-kernel";
import { tensionKey } from "../../engine-kernel/src/model";
import { injectCard } from "./card-matrix/inject";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";

const RULESET = "published-original-v1";

export const tensionRefs: Record<string, string> = {
  "owner:107": "conflict.attack-outpost",
  "owner:260": "conflict.condemn-deportations",
  "owner:1170": "conflict.punitive-sanctions",
};

export function enableTension(engine: Engine): void {
  const catalog = engine["deps"].catalog;
  for (const [id, behaviorId] of Object.entries(tensionRefs)) {
    const printed = catalog.get(id);
    if (!printed) throw new Error(`Missing tension conflict ${id}.`);
    catalog.set(id, {
      ...printed,
      coverageByRuleset: { ...printed.coverageByRuleset, [RULESET]: "enabled" },
      behaviorRefsByRuleset: { ...printed.behaviorRefsByRuleset, [RULESET]: behaviorId },
    });
  }
}

export function tensionTable(): Engine {
  const engine = startAction();
  enableTension(engine);
  for (const seat of [HUMAN, NARN]) {
    factionOf(engine, seat).influenceRating = 12;
    factionOf(engine, seat).appliedInfluence = 0;
    factionOf(engine, seat).unrest = 1;
  }
  return engine;
}

export function directed(engine: Engine, from: string, to: string): string {
  const left = factionOf(engine, from);
  const right = factionOf(engine, to);
  const same = left.race === right.race;
  return tensionKey(same ? left.factionId : left.race, same ? right.factionId : right.race);
}

export function setDirected(engine: Engine, from: string, to: string, value: number): void {
  engine.state.tensions[directed(engine, from, to)] = value;
}

function clearLocations(engine: Engine): void {
  for (const card of Object.values(engine.state.instances)) {
    if (engine["def"](card).primaryType === "location" && (card.zone === "support" || card.zone === "innerCircle")) {
      card.zone = "discard";
      card.faceDown = false;
    }
  }
}

export function placeLocation(engine: Engine, seat: string, name: string): CardInstance {
  const base = engine["deps"].catalog.get("fixture.human.outpost");
  if (!base) throw new Error("Missing outpost fixture.");
  const id = `tension-location-${engine.state.nextSerial++}`;
  const definition: CardDefinition = {
    ...base,
    id,
    printingIds: [id],
    name,
    identityKey: id,
    boldTraits: /homeworld/i.test(name) ? ["Homeworld."] : [],
    behaviorRefsByRuleset: {},
    coverageByRuleset: { [RULESET]: "enabled" },
  };
  engine["deps"].catalog.set(id, definition);
  const card = injectCard(engine, seat, definition, "support");
  card.faceDown = false;
  card.neutralized = false;
  card.normalDamage = 0;
  card.printedDelta = { ...card.printedDelta, military: 12 };
  return card;
}

export function placeFleet(engine: Engine, seat: string): CardInstance {
  const base = engine["deps"].catalog.get("fixture.narn.cruiser") ?? engine["deps"].catalog.get("fixture.human.cruiser");
  if (!base) throw new Error("Missing cruiser fixture.");
  const card = injectCard(engine, seat, base, "support");
  card.faceDown = false;
  card.neutralized = false;
  card.normalDamage = 0;
  return card;
}

export function declareTension(engine: Engine, ownerId: string): CardInstance {
  const printed = engine["deps"].catalog.get(ownerId);
  if (!printed) throw new Error(`Missing ${ownerId}.`);
  const card = injectCard(engine, HUMAN, printed, "hand");
  factionOf(engine, HUMAN).conflictDeclared = false;
  engine["resolveDeclare"](HUMAN, `declare:${card.id}`);
  return card;
}

export function choose(engine: Engine, option: string): void {
  must(play(engine, HUMAN, option));
}

export function revealForDiscard(engine: Engine, card: CardInstance): void {
  const conflict = findConflict(engine, card);
  conflict.status = "initiated";
  conflict.faceDown = false;
  card.faceDown = false;
  engine.state.pending = null;
  engine.state.phase = "action";
}

export function findConflict(engine: Engine, card: CardInstance) {
  const conflict = engine.state.conflicts.find(entry => entry.cardInstanceId === card.id);
  if (!conflict) throw new Error(`Missing conflict for ${card.id}.`);
  return conflict;
}

export function score(engine: Engine, card: CardInstance, support: number, opposition = 0) {
  const conflict = findConflict(engine, card);
  engine.state.pending = null;
  conflict.status = "initiated";
  conflict.faceDown = false;
  const source = engine.state.instances[card.id];
  if (source) source.faceDown = false;
  conflict.initiationAutomaticSupport = support;
  conflict.automaticOpposition = opposition;
  engine.state.phase = "resolution";
  const previous = engine["bypassDamageProtection"];
  engine["bypassDamageProtection"] = true;
  try {
    engine["scoreConflict"](conflict);
  } finally {
    engine["bypassDamageProtection"] = previous;
  }
  return findConflict(engine, card);
}

function atWar(engine: Engine): boolean {
  return engine.state.relations.some(relation => relation.kind === "war" && relation.parties.includes(HUMAN) && relation.parties.includes(NARN));
}

export function probeTensionCore(card: CardDefinition, engine = tensionTable()): void {
  setDirected(engine, HUMAN, NARN, 3);
  setDirected(engine, NARN, HUMAN, 3);
  if (card.id === "owner:107") {
    clearLocations(engine);
    const location = placeLocation(engine, NARN, "Narn Outpost");
    const declared = declareTension(engine, card.id);
    choose(engine, `loc-target:${location.id}`);
    expect(engine.state.tensions[directed(engine, HUMAN, NARN)]).toBe(4);
    expect(engine.state.tensions[directed(engine, NARN, HUMAN)]).toBe(4);
    expect(atWar(engine)).toBe(false);
    score(engine, declared, 6);
    expect(engine.state.instances[location.id]?.zone).toBe("discard");
    return;
  }
  if (card.id === "owner:260") {
    setDirected(engine, HUMAN, NARN, 4);
    const declared = declareTension(engine, card.id);
    choose(engine, `faction-target:${NARN}`);
    expect(factionOf(engine, NARN).influenceRating).toBe(12);
    score(engine, declared, 6);
    expect(engine.state.tensions[directed(engine, HUMAN, NARN)]).toBe(5);
    expect(factionOf(engine, NARN).influenceRating).toBe(12);
    return;
  }
  const fleet = placeFleet(engine, NARN);
  const location = placeLocation(engine, NARN, "Sanction Outpost");
  const declared = declareTension(engine, card.id);
  choose(engine, `faction-target:${NARN}`);
  score(engine, declared, 4);
  expect(engine.state.instances[fleet.id]?.normalDamage).toBe(1);
  expect(engine.state.instances[location.id]?.normalDamage).toBe(1);
  expect(factionOf(engine, NARN).influenceRating).toBe(12);
}

export function probeTensionMechanism(card: CardDefinition): void {
  const engine = tensionTable();
  setDirected(engine, HUMAN, NARN, 2);
  setDirected(engine, NARN, HUMAN, 2);
  if (card.id === "owner:260") {
    setDirected(engine, HUMAN, NARN, 3);
    const declared = declareTension(engine, card.id);
    choose(engine, `faction-target:${NARN}`);
    const before = engine.state.tensions[directed(engine, HUMAN, NARN)];
    score(engine, declared, 0, 5);
    expect(engine.state.tensions[directed(engine, HUMAN, NARN)]).toBe(before);
    expect(factionOf(engine, NARN).influenceRating).toBe(12);
    return;
  }
  if (card.id === "owner:107") clearLocations(engine);
  placeLocation(engine, NARN, "Narn Outpost");
  expect(() => declareTension(engine, card.id)).toThrow(/no legal/i);
}

export function probeTensionProperty(card: CardDefinition): void {
  const engine = tensionTable();
  const saved = engine.snapshot();
  probeTensionCore(card, engine);
  const views = [engine.project(HUMAN), engine.project(NARN)];
  const settled = engine.snapshot();
  engine.restore(settled);
  expect([engine.project(HUMAN), engine.project(NARN)]).toEqual(views);
  engine.restore(saved);
  probeTensionCore(card, engine);
  expect([engine.project(HUMAN), engine.project(NARN)]).toEqual(views);
  expect(engine.state.factions.every(seat => seat.influenceRating >= 3)).toBe(true);
  expect(Object.values(engine.state.tensions).every(value => value >= 1 && value <= 5)).toBe(true);
}

export function probeTensionTypeInteraction(card: CardDefinition, peer: CardDefinition, interactType: CardType): void {
  expect(peer.primaryType).toBe(interactType);
  const engine = tensionTable();
  setDirected(engine, HUMAN, NARN, 3);
  setDirected(engine, NARN, HUMAN, 3);
  if (card.id === "owner:107") {
    clearLocations(engine);
    const location = injectCard(engine, NARN, peer, "support");
    location.faceDown = false;
    location.neutralized = false;
    const homeworld=peer.boldTraits.some(trait=>/homeworld/i.test(trait)) || /homeworld/i.test(peer.name);
    const locationBehavior=getBehavior(peer.behaviorRefsByRuleset[RULESET])?.location;
    if (homeworld || locationBehavior?.effectUntargetable) {
      expect(() => declareTension(engine, card.id)).toThrow(/no legal location/i);
      expect(location.zone).toBe("support");
      return;
    }
    const declared = declareTension(engine, card.id);
    choose(engine, `loc-target:${location.id}`);
    expect(findConflict(engine, declared).targetLocationId).toBe(location.id);
    expect(engine.state.tensions[directed(engine, HUMAN, NARN)]).toBe(4);
    expect(engine.state.tensions[directed(engine, NARN, HUMAN)]).toBe(4);
    score(engine,declared,6);
    const outfights = Boolean(locationBehavior?.autoOpposeWhenTargeted) && (peer.printedAbilities.military ?? 0) >= 6;
    expect(engine.state.instances[location.id].zone).toBe(outfights ? "support" : "discard");
    if (outfights) expect(findConflict(engine, declared).won).toBe(false);
    return;
  }
  const subject = injectCard(engine, NARN, peer, "support");
  subject.faceDown = false;
  subject.neutralized = false;
  subject.normalDamage = 0;
  subject.printedDelta = { ...subject.printedDelta, military: 12 };
  const declared = declareTension(engine, card.id);
  choose(engine, `faction-target:${NARN}`);
  score(engine, declared, 4);
  expect(engine.state.instances[subject.id]?.normalDamage).toBe(1);
}
