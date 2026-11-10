import { expect } from "vitest";
import { getBehavior } from "@b5/card-behaviors";
import type { AbilityName, CardDefinition, CardType } from "@b5/rules-api";
import { currentAbility, type CardInstance, type Engine } from "@b5/engine-kernel";
import type { ConflictState } from "../../engine-kernel/src/model";
import { injectCard } from "./card-matrix/inject";
import { cosmicConflict } from "./cosmic-power-agendas-fixtures";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";

const RULESET = "published-original-v1";

export const oppositionRefs: Record<string, string> = {
  "owner:1375": "event.solo-flight",
  "owner:80": "event.anti-psi-training",
  "owner:166": "character.brakiri-priest",
};

export function enableOpposition(engine: Engine): void {
  const catalog = engine["deps"].catalog;
  for (const [id, behaviorId] of Object.entries(oppositionRefs)) {
    const printed = catalog.get(id);
    if (!printed) throw new Error(`Missing opposition card ${id}.`);
    catalog.set(id, {
      ...printed,
      coverageByRuleset: { ...printed.coverageByRuleset, [RULESET]: "enabled" },
      behaviorRefsByRuleset: { ...printed.behaviorRefsByRuleset, [RULESET]: behaviorId },
    });
  }
}

export function oppositionTable(): Engine {
  const engine = startAction();
  enableOpposition(engine);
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

export function openedConflict(engine: Engine, patch: Partial<ConflictState> & Pick<ConflictState, "id">): ConflictState {
  return cosmicConflict(engine, { initiatorSeat: HUMAN, type: "diplomacy", behaviorId: "conflict.diplomacy", ...patch });
}

export function person(engine: Engine, seat: string, race: string, abilities: Partial<Record<AbilityName, number>>, zone: "support" | "innerCircle" | "hand", personality?: string): CardInstance {
  const base = engine["deps"].catalog.get("fixture.human.diplomat");
  if (!base) throw new Error("Missing diplomat fixture.");
  const id = `opposition-${engine.state.nextSerial++}`;
  const definition: CardDefinition = {
    ...base,
    id,
    printingIds: [id],
    name: `${race} ${Object.values(abilities).join("/")}`,
    primaryType: "character",
    printedRace: race,
    printedAbilities: abilities,
    printedMarks: {},
    identityKey: id,
    identityClass: "multiple",
    personalityKey: personality ?? null,
    boldTraits: [],
    behaviorRefsByRuleset: {},
    coverageByRuleset: { [RULESET]: "enabled" },
  };
  engine["deps"].catalog.set(id, definition);
  const card = injectCard(engine, seat, definition, zone);
  card.faceDown = zone === "hand";
  card.marks = {};
  return card;
}

export function isolate(engine: Engine, keeper?: CardInstance): void {
  for (const card of Object.values(engine.state.instances)) {
    if (keeper && card.id === keeper.id) continue;
    if ((card.zone === "support" || card.zone === "innerCircle") && engine["def"](card).primaryType === "character") card.rotated = true;
  }
}

function totals(engine: Engine, conflictId: string) {
  const conflict = engine.state.conflicts.find(entry => entry.id === conflictId);
  if (!conflict) throw new Error(`Missing conflict ${conflictId}.`);
  return { conflict, ...engine["conflictStrength"](conflict) };
}

function answer(engine: Engine, seat: string, pick: (flow: string, options: Array<{ id: string }>) => string): void {
  for (let step = 0; step < 6 && engine.state.pending; step++) {
    if (engine.state.pending.chooserSeat !== seat || engine.state.pending.resume.flow === "action") return;
    const flow = String(engine.state.pending.resume.flow);
    must(play(engine, seat, pick(flow, engine.state.pending.options)));
  }
}

export function playSolo(engine: Engine, rotator: CardInstance, conflict: ConflictState, ability: string, recycle: string = "decline"): CardInstance {
  isolate(engine, rotator);
  const event = injectCard(engine, HUMAN, engine["deps"].catalog.get("owner:1375")!, "hand");
  must(chooseAction(engine, HUMAN, `play:${event.id}`));
  answer(engine, HUMAN, (flow, options) => {
    if (flow === "event-rotation-cost") return rotator.id;
    if (flow === "solo-flight-ability") return ability;
    if (flow === "solo-flight-recycle") return recycle === "decline" || options.some(option => option.id === recycle) ? recycle : "decline";
    if (flow === "target") return conflict.id;
    return options[0]?.id ?? ability;
  });
  return live(engine, event.id);
}

export function playAntiPsi(engine: Engine, conflict: ConflictState): CardInstance {
  const event = injectCard(engine, HUMAN, engine["deps"].catalog.get("owner:80")!, "hand");
  const before = factionOf(engine, HUMAN).appliedInfluence;
  must(chooseAction(engine, HUMAN, `play:${event.id}`));
  if (engine.state.pending?.resume.flow === "target") must(play(engine, HUMAN, conflict.id));
  expect(live(engine, event.id).zone).toBe("discard");
  expect(factionOf(engine, HUMAN).appliedInfluence).toBe(before + engine.state.factions.filter(seat => !seat.eliminated).length);
  return live(engine, event.id);
}

export function useAntiPsi(engine: Engine, character: CardInstance, conflict: ConflictState): void {
  isolate(engine, character);
  must(chooseAction(engine, HUMAN, "anti-psi"));
  if (engine.state.pending?.resume.flow === "anti-psi") {
    const option = engine.state.pending.options.find(entry => entry.id.includes(character.id) && entry.id.includes(conflict.id));
    expect(option, "the Psi 0 rotation must be offered").toBeTruthy();
    must(play(engine, HUMAN, option!.id));
  }
}

export function useBrakiri(engine: Engine, priest: CardInstance, discarded: CardInstance, conflict: ConflictState, role: "support" | "oppose", ability?: AbilityName): void {
  must(chooseAction(engine, HUMAN, `activate:${priest.id}`));
  answer(engine, HUMAN, (flow, options) => {
    if (flow === "brakiri-card") return discarded.id;
    if (flow === "brakiri-conflict") return conflict.id;
    if (flow === "brakiri-ability") return ability ?? options[0].id;
    if (flow === "brakiri-role") {
      const selected = options.find(option => option.id === role || option.id.startsWith(`${role}:`));
      expect(selected, "the requested side must be legal").toBeTruthy();
      return selected!.id;
    }
    return options[0].id;
  });
}

export function probeOppositionCore(card: CardDefinition, engine = oppositionTable()): void {
  if (card.id === "owner:1375") {
    const rotator = person(engine, HUMAN, "Human", { diplomacy: 4 }, "support");
    const conflict = openedConflict(engine, { id: `solo-core-${rotator.id}` });
    playSolo(engine, rotator, conflict, "diplomacy");
    const scored = totals(engine, conflict.id);
    expect(live(engine, rotator.id).rotated).toBe(true);
    expect(scored.opposition).toBe(4);
    expect(scored.opposingParticipants).toBe(0);
    expect(scored.conflict.commitments).toEqual([]);
  } else if (card.id === "owner:80") {
    const character = person(engine, HUMAN, "Human", { diplomacy: 1 }, "support");
    const conflict = openedConflict(engine, { id: `anti-core-${character.id}`, type: "psi", behaviorId: "conflict.psi" });
    playAntiPsi(engine, conflict);
    useAntiPsi(engine, character, conflict);
    const scored = totals(engine, conflict.id);
    expect(live(engine, character.id).rotated).toBe(true);
    expect(scored.opposition).toBe(2);
    expect(scored.opposingParticipants).toBe(0);
    expect(scored.conflict.commitments).toEqual([]);
  } else {
    const priest = injectCard(engine, HUMAN, card, "support");
    priest.faceDown = false;
    const discarded = person(engine, HUMAN, "Non-Aligned", { diplomacy: 4 }, "hand", "opposition-core-personality");
    const conflict = openedConflict(engine, { id: `brakiri-core-${priest.id}` });
    useBrakiri(engine, priest, discarded, conflict, "oppose");
    const scored = totals(engine, conflict.id);
    expect(live(engine, priest.id).rotated).toBe(true);
    expect(live(engine, discarded.id).zone).toBe("discard");
    expect(scored.opposition).toBe(4);
    expect(scored.opposingParticipants).toBe(0);
    expect(scored.conflict.commitments).toEqual([]);
  }
}

export function probeOppositionMechanism(card: CardDefinition): void {
  const engine = oppositionTable();
  if (card.id === "owner:1375") {
    isolate(engine);
    const event = injectCard(engine, HUMAN, card, "hand");
    expect(chooseAction(engine, HUMAN, `play:${event.id}`).ok).toBe(false);
    expect(live(engine, event.id).zone).toBe("hand");
  } else if (card.id === "owner:80") {
    openedConflict(engine, { id: "anti-mechanism", type: "diplomacy" });
    const event = injectCard(engine, HUMAN, card, "hand");
    expect(chooseAction(engine, HUMAN, `play:${event.id}`).ok).toBe(false);
    expect(factionOf(engine, HUMAN).appliedInfluence).toBe(0);
  } else {
    const priest = injectCard(engine, HUMAN, card, "support");
    priest.faceDown = false;
    person(engine, HUMAN, "Human", { diplomacy: 4 }, "hand");
    openedConflict(engine, { id: "brakiri-mechanism" });
    expect(chooseAction(engine, HUMAN, `activate:${priest.id}`).ok).toBe(false);
    expect(live(engine, priest.id).rotated).toBe(false);
  }
}

export function probeOppositionProperty(card: CardDefinition): void {
  const engine = oppositionTable();
  const saved = engine.snapshot();
  probeOppositionCore(card, engine);
  for (const seat of engine.state.factions) {
    expect(seat.appliedInfluence).toBeGreaterThanOrEqual(0);
    expect(seat.appliedInfluence).toBeLessThanOrEqual(seat.influenceRating);
    if (seat.ambassadorInstanceId) expect(live(engine, seat.ambassadorInstanceId).zone).toBe("innerCircle");
  }
  for (const instance of Object.values(engine.state.instances)) {
    expect(engine.state.factions.some(seat => seat.seatId === instance.ownerSeat)).toBe(true);
    expect(instance.entryGeneration).toBeGreaterThanOrEqual(1);
    if (instance.zone === "discard") expect(instance.controllerSeat).toBe(instance.ownerSeat);
  }
  const views = [engine.project(HUMAN), engine.project(NARN)];
  const settled = engine.snapshot();
  engine.restore(settled);
  expect([engine.project(HUMAN), engine.project(NARN)]).toEqual(views);
  engine.restore(saved);
  probeOppositionCore(card, engine);
  expect([engine.project(HUMAN), engine.project(NARN)]).toEqual(views);
}

export function probeOppositionTypeInteraction(card: CardDefinition, peer: CardDefinition, interactType: CardType): void {
  expect(peer.primaryType).toBe(interactType);
  const engine = oppositionTable();
  if (interactType === "character") {
    const character = injectCard(engine, HUMAN, peer, card.id === "owner:166" ? "hand" : "support");
    character.faceDown = card.id === "owner:166";
    const abilities = ["diplomacy", "intrigue", "psi", "leadership"] as const;
    const ability = abilities.reduce((best, next) => (peer.printedAbilities[next] ?? 0) > (peer.printedAbilities[best] ?? 0) ? next : best);
    const type = card.id === "owner:80" ? "psi" : card.id === "owner:166" ? ability : "diplomacy";
    const conflict = openedConflict(engine, { id: `opposition-peer-${character.id}`, type, behaviorId: `conflict.${type}` });
    const before = totals(engine, conflict.id).opposition;
    if (card.id === "owner:166") {
      const priest = injectCard(engine, HUMAN, card, "support");
      priest.faceDown = false;
      // Oracle: the supplied printing, not the subject's legality helper.
      const versionInPlay = Boolean(peer.personalityKey && Object.values(engine.state.instances).some(entry =>
        ["support", "innerCircle", "agenda"].includes(entry.zone) && engine["deps"].catalog.get(entry.definitionId)?.personalityKey === peer.personalityKey));
      const legal = peer.printedRace === "Non-Aligned" && (peer.printedAbilities[ability] ?? 0) > 0 && !versionInPlay;
      if (!legal) {
        const paid = factionOf(engine, HUMAN).appliedInfluence;
        expect(chooseAction(engine, HUMAN, `activate:${priest.id}`).ok).toBe(false);
        expect(live(engine, character.id).zone).toBe("hand");
        expect(live(engine, priest.id).rotated).toBe(false);
        expect(factionOf(engine, HUMAN).appliedInfluence).toBe(paid);
        return;
      }
      useBrakiri(engine, priest, character, conflict, "oppose", ability);
      expect(live(engine, character.id).zone).toBe("discard");
      expect(live(engine, priest.id).rotated).toBe(true);
      expect(totals(engine, conflict.id).opposition - before).toBe(peer.printedAbilities[ability]);
      expect(totals(engine, conflict.id).conflict.commitments).toEqual([]);
      return;
    }
    const expected = card.id === "owner:80" ? 2 : currentAbility(engine.state, character, peer, "diplomacy", engine["deps"].catalog);
    isolate(engine, character);
    if (card.id === "owner:80") playAntiPsi(engine, conflict);
    must(card.id === "owner:80" ? chooseAction(engine, HUMAN, "anti-psi") : chooseAction(engine, HUMAN, `play:${injectCard(engine, HUMAN, card, "hand").id}`));
    answer(engine, HUMAN, (flow, options) => options.find(option => option.id.includes(character.id))?.id ?? (flow === "solo-flight-ability" ? "diplomacy" : flow === "solo-flight-recycle" ? "decline" : options[0].id));
    expect(live(engine, character.id).rotated).toBe(true);
    expect(totals(engine, conflict.id).opposition - before).toBe(expected);
    expect(totals(engine, conflict.id).opposingParticipants).toBe(0);
    expect(totals(engine, conflict.id).conflict.commitments).toEqual([]);
    return;
  }
  const physical = injectCard(engine, HUMAN, peer, "support");
  physical.faceDown = false;
  const behavior = getBehavior(peer.behaviorRefsByRuleset[RULESET])?.conflict;
  expect(behavior).toBeTruthy();
  const conflict = openedConflict(engine, {
    id: `opposition-conflict-${physical.id}`,
    cardInstanceId: physical.id,
    behaviorId: peer.behaviorRefsByRuleset[RULESET],
    type: behavior!.conflictType,
    multiSide: behavior!.multiSide,
    war: behavior!.war,
    alternateParticipationAbilities: behavior!.allowAlternateParticipation ?? [],
    alternateOppositionAbilities: behavior!.allowAlternateOpposition ?? [],
  });
  const before = totals(engine, conflict.id);
  if (card.id === "owner:80") {
    const legal = conflict.type === "psi" && !conflict.multiSide;
    if (!legal) {
      const event = injectCard(engine, HUMAN, card, "hand");
      expect(chooseAction(engine, HUMAN, `play:${event.id}`).ok).toBe(false);
      expect(live(engine, event.id).zone).toBe("hand");
      expect(factionOf(engine, HUMAN).appliedInfluence).toBe(0);
      return;
    }
    const rotator = person(engine, HUMAN, "Human", { diplomacy: 1 }, "support");
    playAntiPsi(engine, conflict);
    useAntiPsi(engine, rotator, conflict);
    expect(live(engine, rotator.id).rotated).toBe(true);
    expect(totals(engine, conflict.id).opposition - before.opposition).toBe(2);
    expect(totals(engine, conflict.id).conflict.commitments).toEqual([]);
    return;
  }
  if (card.id === "owner:1375") {
    const rotator = person(engine, HUMAN, "Human", { diplomacy: 3 }, "support");
    if (conflict.multiSide) {
      isolate(engine, rotator);
      const event = injectCard(engine, HUMAN, card, "hand");
      expect(chooseAction(engine, HUMAN, `play:${event.id}`).ok).toBe(false);
      return;
    }
    playSolo(engine, rotator, conflict, "diplomacy");
    expect(live(engine, rotator.id).rotated).toBe(true);
    expect(totals(engine, conflict.id).opposition - before.opposition).toBe(3);
    expect(totals(engine, conflict.id).opposingParticipants).toBe(0);
    return;
  }
  const priest = injectCard(engine, HUMAN, card, "support");
  priest.faceDown = false;
  const discarded = person(engine, HUMAN, "Non-Aligned", { diplomacy: 2, intrigue: 2, psi: 2, leadership: 2 }, "hand", `peer-${physical.id}`);
  const allowed = [conflict.type, ...(behavior!.allowAlternateParticipation ?? []), ...(behavior!.allowAlternateOpposition ?? [])];
  const ability = (["diplomacy", "intrigue", "psi", "leadership"] as const).find(name => allowed.includes(name));
  if (!ability) {
    expect(chooseAction(engine, HUMAN, `activate:${priest.id}`).ok).toBe(false);
    expect(live(engine, discarded.id).zone).toBe("hand");
    expect(live(engine, priest.id).rotated).toBe(false);
    return;
  }
  useBrakiri(engine, priest, discarded, conflict, "support", ability);
  expect(live(engine, priest.id).rotated).toBe(true);
  expect(live(engine, discarded.id).zone).toBe("discard");
  expect(totals(engine, conflict.id).support - before.support).toBe(2);
  expect(totals(engine, conflict.id).conflict.commitments).toEqual([]);
}
