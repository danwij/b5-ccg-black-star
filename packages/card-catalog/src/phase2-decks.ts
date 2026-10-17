import type { DeckList } from "@b5/rules-api";
import { CATALOG, isEnabled } from "./cards";

/**
 * Phase-2 duel decks: only fixture cards with reviewed behaviors.
 * Avoids unresolved paths (mercenary ties D06, Crusade D04, last-player D05).
 * Victory path: gain influence / surge power → standard victory check (END01/END06).
 */
const PHASE2_FILLERS: Record<string, readonly string[]> = {
  Human: [
    "fixture.human.diplomat",
    "fixture.human.cruiser",
    "fixture.human.officer",
    "fixture.human.veteran",
    "fixture.human.aide",
    "fixture.human.zero-cost",
    "fixture.human.ability-four",
    "fixture.human.outpost",
    "fixture.human.ministry",
    "fixture.human.training",
    "fixture.event.gain-one",
    "fixture.event.power",
    "fixture.event.boost",
    "fixture.conflict.diplomacy",
    "fixture.conflict.military",
    "fixture.aftermath.won",
  ],
  Narn: [
    "fixture.narn.diplomat",
    "fixture.narn.cruiser",
    "fixture.event.gain-one",
    "fixture.event.power",
    "fixture.event.boost",
    "fixture.event.spend-three",
    "fixture.conflict.diplomacy",
    "fixture.conflict.military",
    "fixture.conflict.first",
    "fixture.aftermath.won",
    "fixture.aftermath.immediate",
    "fixture.event.strife",
    "fixture.event.cancel",
    "fixture.event.search",
    "fixture.event.babylon",
  ],
};

const AMBASSADOR: Record<string, string> = {
  Human: "fixture.human.ambassador",
  Narn: "fixture.narn.ambassador",
};

/** Every definition id that may appear in a Phase-2 supplied duel deck. */
export function phase2DeckDefinitionIds(race: "Human" | "Narn" = "Human"): string[] {
  const ambassador = AMBASSADOR[race];
  const fillers = PHASE2_FILLERS[race] ?? [];
  return [ambassador, ...fillers];
}

export function phase2DuelDeck(race: string, minimum = 45): DeckList {
  const ambassador = AMBASSADOR[race];
  if (!ambassador) throw new Error(`No Phase-2 ambassador for ${race}. Use Human or Narn.`);
  const fillers = PHASE2_FILLERS[race];
  if (!fillers) throw new Error(`No Phase-2 fillers for ${race}.`);
  const counts = new Map<string, number>();
  counts.set(ambassador, 1);
  let total = 1;
  let index = 0;
  while (total < minimum) {
    const id = fillers[index % fillers.length];
    const card = CATALOG.find((entry) => entry.id === id);
    if (!card || !isEnabled(card)) throw new Error(`Phase-2 filler ${id} is not enabled.`);
    const next = (counts.get(id) ?? 0) + 1;
    if (next <= 3) {
      counts.set(id, next);
      total += 1;
    }
    index += 1;
    if (index > 500) throw new Error("Could not fill a Phase-2 deck.");
  }
  return {
    factionRace: race,
    cards: [...counts.entries()].map(([definitionId, count]) => ({ definitionId, count })),
  };
}

export const PHASE2_HUMAN = phase2DuelDeck("Human");
export const PHASE2_NARN = phase2DuelDeck("Narn");
