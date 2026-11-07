import { expect } from "vitest";
import { catalogMap, starterDeck } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { Engine } from "@b5/engine-kernel";
import type { CardDefinition, CardType, DeckList, FactionSetup } from "@b5/rules-api";
import { PHASE4_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";
import { HUMAN, NARN, command, must, play } from "./helpers";

const RULESET = "published-original-v1";

export const crusadeRefs: Record<string, string> = {
  "owner:6": "enhancement.a-crusade-legacy",
  "owner:7": "enhancement.a-crusade-explorer",
  "owner:8": "enhancement.a-crusade-corporate",
};

const traits: Record<string, string> = {
  "owner:6": "Legacy",
  "owner:7": "Explorer",
  "owner:8": "Corporate",
};

export interface CrusadeTable {
  engine: Engine;
  trait: string;
  assetId: string;
  opening: { ambassadorId: string; crusadeId: string; otherIds: string[] };
  eligibleIds: string[];
  mageId: string;
}

export function crusadeTable(cardId: string, extraAssets = 24, deckSize = 100): CrusadeTable {
  const catalog = new Map(catalogMap());
  for (const [id, behaviorId] of Object.entries(crusadeRefs)) {
    const printed = catalog.get(id);
    if (!printed) throw new Error(`Missing Crusade printing ${id}.`);
    catalog.set(id, {
      ...printed,
      coverageByRuleset: { ...printed.coverageByRuleset, [RULESET]: "enabled" },
      behaviorRefsByRuleset: { ...printed.behaviorRefsByRuleset, [RULESET]: behaviorId },
    });
  }
  if (!crusadeRefs[cardId]) throw new Error(`Missing Crusade printing ${cardId}.`);
  const trait = traits[cardId];
  const assetId = `fixture.crusade-theme.${trait.toLowerCase()}`;
  const base = catalog.get("fixture.crusade.asset")!;
  catalog.set(assetId, { ...base, id: assetId, identityKey: assetId, name: `${trait} Supply`, boldTraits: [trait], behaviorRefsByRuleset: {} });
  const setups: FactionSetup[] = [
    { seatId: HUMAN, race: "Human", factionId: "human-faction", designations: [], displayName: "Human" },
    { seatId: NARN, race: "Narn", factionId: "narn-faction", designations: [], displayName: "Narn" },
  ];
  const manifest = resolvePackages(PHASE4_SELECTION, PRODUCT_REGISTRY, { cardSemanticsHash: "crusade-variants" });
  const engine = new Engine(`crusade-${cardId}`, manifest, setups, 19, { catalog });
  const deck = themedDeck(cardId, assetId, deckSize);
  must(command(engine, HUMAN, "acknowledge"));
  must(command(engine, NARN, "acknowledge"));
  must(command(engine, HUMAN, "submitDeck", { deck }));
  must(command(engine, NARN, "submitDeck", { deck: starterDeck("Narn") }));
  engine["makeInstance"](HUMAN, "fixture.techno.mage", "submitted");
  for (let i = 0; i < extraAssets; i += 1) engine["makeInstance"](HUMAN, assetId, "submitted");
  const opening = pickOpening(engine, cardId);
  return { engine, trait, assetId, opening, eligibleIds: eligibleIds(engine, opening, trait), mageId: submittedId(engine, "fixture.techno.mage") };
}

export function eligibleIds(engine: Engine, opening: CrusadeTable["opening"], trait: string): string[] {
  const reserved = new Set([opening.ambassadorId, opening.crusadeId, ...opening.otherIds]);
  return Object.values(engine.state.instances)
    .filter((card) => card.ownerSeat === HUMAN && card.zone === "submitted" && !reserved.has(card.id) && engine["effectiveBoldTraits"](card).some((entry: string) => entry.toLowerCase() === trait.toLowerCase()))
    .map((card) => card.id);
}

export function openCrusade(table: CrusadeTable, pileIds?: string[]) {
  return command(table.engine, HUMAN, "selectOpening", {
    ambassadorId: table.opening.ambassadorId,
    otherIds: table.opening.otherIds,
    crusadeId: table.opening.crusadeId,
    ...(pileIds ? { pileIds } : {}),
  });
}

export function startCrusade(cardId: string, pileIds?: string[]): CrusadeTable {
  const table = crusadeTable(cardId);
  must(openCrusade(table, pileIds ?? table.eligibleIds.slice(0, 20)));
  finishOpponent(table.engine);
  return table;
}

export function finishOpponent(engine: Engine): void {
  const owned = Object.values(engine.state.instances).filter((card) => card.ownerSeat === NARN && card.zone === "submitted");
  must(command(engine, NARN, "selectOpening", {
    ambassadorId: owned.find((card) => card.definitionId === "fixture.narn.ambassador")!.id,
    otherIds: ["fixture.narn.diplomat", "fixture.narn.cruiser", "fixture.event.gain-one"].map((id) => owned.find((card) => card.definitionId === id)!.id),
  }));
  must(command(engine, HUMAN, "setPreference", { autoDeclineOptional: true }));
  must(command(engine, NARN, "setPreference", { autoDeclineOptional: true }));
  for (let i = 0; i < 8 && engine.state.pending && !engine.state.pending.options.some((option) => option.id.startsWith("crusade-draw:")); i += 1) {
    const pending = engine.state.pending;
    const answer = pending.options.find((option) => option.id === "decline" || option.id === "pass");
    if (!answer || pending.chooserSeat === HUMAN && pending.options.some((option) => option.id.startsWith("crusade-draw:"))) break;
    must(play(engine, pending.chooserSeat, answer.id));
  }
}

export function probeCrusade(card: CardDefinition, peer?: CardDefinition, interactType?: CardType): void {
  const table = peer ? openedCrusade(card.id) : startCrusade(card.id);
  const host = table.engine.state.instances[table.engine.state.crusadeHostId[HUMAN]!]!;
  expect(table.engine.state.crusadeOrder[HUMAN]?.length).toBeGreaterThanOrEqual(20);
  expect(table.engine.state.deckOrder[HUMAN]?.length).toBeGreaterThanOrEqual(70);
  expect(table.engine["crusadeProtected"](host)).toBe(true);
  expect(table.engine["targetsFor"](HUMAN, "any-in-play").some((entry: { id: string }) => entry.id === host.id)).toBe(false);
  expect(table.engine["targetsFor"](HUMAN, "character").some((entry: { id: string }) => entry.id === table.engine.state.factions.find((seat) => seat.seatId === HUMAN)!.ambassadorInstanceId)).toBe(true);
  expect(table.engine.project(NARN).factions.find((seat) => seat.seatId === HUMAN)?.crusadePile).toBe(table.engine.state.crusadeOrder[HUMAN]!.length);
  expect(table.engine.project(NARN).cards.some((entry) => entry.definitionId === table.assetId)).toBe(false);
  if (!peer) {
    const option = table.engine.state.pending?.options.find((entry) => entry.id.startsWith("crusade-draw:"));
    expect(option?.id).toBe(`crusade-draw:${host.id}:${host.entryGeneration}`);
    const before = table.engine.snapshot();
    must(play(table.engine, HUMAN, option!.id));
    expect(table.engine.state.instances[host.id].rotated).toBe(true);
    expect(table.engine.state.crusadeOrder[HUMAN]).toHaveLength(before.crusadeOrder[HUMAN]!.length - 1);
    table.engine.restore(before);
    expect(table.engine.state.instances[host.id].rotated).toBe(false);
    expect(table.engine.state.crusadeOrder[HUMAN]).toEqual(before.crusadeOrder[HUMAN]);
    return;
  }
  expect(host.zone).toBe("support");
  expect(table.engine["eventHostProtected"](NARN, host.id, interactType ?? peer.primaryType)).toBe(true);
  if (peer.primaryType === "enhancement") {
    const source = table.engine["makeInstance"](HUMAN, peer.id, "hand");
    expect(table.engine["enhancementAttachmentLegal"](source, host)).toBe(false);
  }
  if (peer.primaryType === "contingency") {
    const source = table.engine["makeInstance"](HUMAN, peer.id, "hand");
    const contingency = getBehavior(peer.behaviorRefsByRuleset[RULESET])?.contingency;
    if (contingency) expect(table.engine["contingencyHosts"](HUMAN, source, contingency).some((entry: { id: string }) => entry.id === host.id)).toBe(false);
  }
  if (peer.primaryType === "conflict") {
    const options = table.engine["anyInPlayConflictTargets"](HUMAN, { behaviorId: peer.behaviorRefsByRuleset[RULESET] } as never);
    expect(options.some((option: { id: string }) => option.id.endsWith(host.id))).toBe(false);
  }
  if (peer.primaryType === "aftermath") {
    const ids = table.engine["aftermathTargets"](HUMAN, {
      id: "crusade-aftermath", initiatorSeat: HUMAN, commitments: [{ instanceId: host.id, seatId: HUMAN, sideSeat: HUMAN, role: "support", sourceAbility: "diplomacy", asAbility: "diplomacy", entryGeneration: host.entryGeneration }],
    } as never, "any-participant", undefined, { participantTypes: ["enhancement"], ops: [] } as never);
    expect(ids).not.toContain(host.id);
  }
}

function openedCrusade(cardId: string): CrusadeTable {
  const table = crusadeTable(cardId);
  must(openCrusade(table, table.eligibleIds.slice(0, 20)));
  return table;
}

function themedDeck(cardId: string, assetId: string, size: number): DeckList {
  const base = starterDeck("Human", Math.max(45, size));
  const counts = new Map(base.cards.map((entry) => [entry.definitionId, entry.count]));
  if (!counts.has(cardId)) counts.set(cardId, 1);
  if (!counts.has(assetId)) counts.set(assetId, 1);
  let total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  const fillers = base.cards.map((entry) => entry.definitionId);
  const keep = new Set([cardId, assetId, "fixture.human.ambassador", "fixture.human.diplomat", "fixture.human.cruiser", "fixture.event.gain-one"]);
  let index = 0;
  while (total < size) {
    const id = fillers[index % fillers.length];
    if ((counts.get(id) ?? 0) < 3) { counts.set(id, (counts.get(id) ?? 0) + 1); total += 1; }
    index += 1;
    if (index > 5000) throw new Error("could not fill a Crusade deck");
  }
  while (total > size) {
    const id = [...counts.keys()].find((entry) => !keep.has(entry) && (counts.get(entry) ?? 0) > 0);
    if (!id) break;
    const next = counts.get(id)! - 1;
    if (next === 0) counts.delete(id);
    else counts.set(id, next);
    total -= 1;
  }
  return { factionRace: "Human", cards: [...counts.entries()].map(([definitionId, count]) => ({ definitionId, count })) };
}

function pickOpening(engine: Engine, cardId: string) {
  const owned = Object.values(engine.state.instances).filter((card) => card.ownerSeat === HUMAN && card.zone === "submitted");
  return {
    ambassadorId: owned.find((card) => card.definitionId === "fixture.human.ambassador")!.id,
    crusadeId: owned.find((card) => card.definitionId === cardId)!.id,
    otherIds: ["fixture.human.diplomat", "fixture.human.cruiser", "fixture.event.gain-one"].map((id) => owned.find((card) => card.definitionId === id)!.id),
  };
}

function submittedId(engine: Engine, definitionId: string): string {
  return Object.values(engine.state.instances).find((card) => card.ownerSeat === HUMAN && card.definitionId === definitionId && card.zone === "submitted")!.id;
}
