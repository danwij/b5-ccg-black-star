import type { DeckList } from "@b5/rules-api";
import { CATALOG, isEnabled } from "./cards";
import { assertPlayableRace } from "./races";

const SHARED_EVENTS = [
  "fixture.event.gain-one",
  "fixture.event.spend-three",
  "fixture.event.boost",
  "fixture.event.power",
  "fixture.event.vote",
  "fixture.event.war",
  "fixture.event.trade",
  "fixture.event.strife",
  "fixture.event.babylon",
  "fixture.conflict.diplomacy",
  "fixture.conflict.military",
  "fixture.conflict.first",
  "fixture.aftermath.won",
] as const;

const FILLERS: Record<string, readonly string[]> = {
  Human: [
    "fixture.human.diplomat",
    "fixture.human.cruiser",
    "fixture.human.officer",
    "fixture.human.veteran",
    "fixture.human.zero-cost",
    "fixture.human.ability-four",
    "fixture.human.outpost",
    "fixture.human.ministry",
    "fixture.human.aide",
    "fixture.human.training",
    "fixture.event.gain-one",
    "fixture.event.spend-three",
    "fixture.event.lose-two",
    "fixture.event.transfer-one",
    "fixture.event.direct-damage",
    "fixture.event.direct-damage-five",
    "fixture.event.boost",
    "fixture.event.double",
    "fixture.event.strife",
    "fixture.event.reverse-gain",
    "fixture.event.reverse-build",
    "fixture.event.power",
    "fixture.event.babylon",
    "fixture.event.shadow-war",
    "fixture.event.war",
    "fixture.event.trade",
    "fixture.event.vote",
    "fixture.event.isa",
    "fixture.event.civil-war",
    "fixture.event.end-civil-war",
    "fixture.event.force-war",
    "fixture.event.replace",
    "fixture.event.cancel",
    "fixture.conflict.diplomacy",
    "fixture.conflict.military",
    "fixture.conflict.first",
    "fixture.aftermath.won",
  ],
  Narn: [
    "fixture.narn.diplomat",
    "fixture.narn.cruiser",
    "fixture.event.gain-one",
    "fixture.event.spend-three",
    "fixture.event.boost",
    "fixture.event.power",
    "fixture.event.search",
    "fixture.event.vote",
    "fixture.event.join-isa",
    "fixture.conflict.diplomacy",
    "fixture.conflict.military",
    "fixture.conflict.first",
    "fixture.aftermath.won",
    "fixture.aftermath.immediate",
    "fixture.event.strife",
    "fixture.event.babylon",
    "fixture.event.cancel",
  ],
  Minbari: ["fixture.minbari.diplomat", "fixture.minbari.cruiser", ...SHARED_EVENTS],
  Centauri: ["fixture.centauri.diplomat", "fixture.centauri.cruiser", ...SHARED_EVENTS],
  Vorlon: ["fixture.vorlon.diplomat", "fixture.vorlon.cruiser", ...SHARED_EVENTS],
  "Non-Aligned": [
    "fixture.na.drazi",
    "fixture.na.vree",
    "fixture.na.cruiser",
    "fixture.event.gain-one",
    "fixture.event.spend-three",
    "fixture.event.boost",
    "fixture.event.power",
    "fixture.event.vote",
    "fixture.event.war",
    "fixture.conflict.diplomacy",
    "fixture.conflict.military",
    "fixture.conflict.first",
    "fixture.aftermath.won",
    "fixture.event.strife",
    "fixture.event.babylon",
  ],
};

const AMBASSADOR: Record<string, string> = {
  Human: "fixture.human.ambassador",
  Narn: "fixture.narn.ambassador",
  Minbari: "fixture.minbari.ambassador",
  Centauri: "fixture.centauri.ambassador",
  Vorlon: "fixture.vorlon.ambassador",
  "Non-Aligned": "fixture.na.drazi",
};

export function starterDeck(race: string, minimum = 45): DeckList {
  const gated = assertPlayableRace(race);
  const ambassador = AMBASSADOR[gated];
  if (!ambassador) throw new Error(`No starter ambassador for ${gated}.`);
  const counts = new Map<string, number>();
  counts.set(ambassador, 1);
  if (gated === "Non-Aligned") counts.set("fixture.na.vree", 1);
  const fillers = FILLERS[gated] ?? FILLERS.Human;
  let total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  let index = 0;
  while (total < minimum) {
    const id = fillers[index % fillers.length];
    const card = CATALOG.find((entry) => entry.id === id);
    if (!card || !isEnabled(card)) throw new Error(`Filler ${id} is not enabled.`);
    const next = (counts.get(id) ?? 0) + 1;
    if (next <= 3) {
      counts.set(id, next);
      total += 1;
    }
    index += 1;
    if (index > 500) throw new Error("Could not fill a legal deck.");
  }
  return {
    factionRace: gated,
    cards: [...counts.entries()].map(([definitionId, count]) => ({ definitionId, count })),
  };
}

export const HUMAN_STARTER = starterDeck("Human");
export const NARN_STARTER = starterDeck("Narn");
