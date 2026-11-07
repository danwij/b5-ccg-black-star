import { expect } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import type { CardDefinition } from "@b5/rules-api";
import type { Engine } from "@b5/engine-kernel";
import { HUMAN, NARN, cards, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { characterCountSetup } from "./character-count-fixtures";

export const filteredSearchIds = ["owner:209", "owner:1381", "owner:1444", "owner:1710", "owner:490"];
export const searchCard = (id: string) => OWNER_POOL.find(c => c.id === id)!;
export function searchSetup(id: string) {
  const definition = searchCard(id);
  if (id !== "owner:490") return { ...characterCountSetup(definition), mage: undefined };
  const engine = startAction(); factionOf(engine, HUMAN).influenceRating = 50; factionOf(engine, HUMAN).appliedInfluence = 0;
  const subject = injectCard(engine, HUMAN, definition, "hand");
  const sponsor = cards(engine.state, HUMAN, "fixture.human.ambassador")[0]; sponsor.rotated = false;
  const mage = injectCard(engine, HUMAN, searchCard("owner:585"), "support");
  return { engine, subject, sponsor, definition, mage };
}
export function setSearchDeck(engine: Engine, definitions: CardDefinition[]) {
  for (const card of Object.values(engine.state.instances)) if (card.ownerSeat === HUMAN && card.zone === "deck") card.zone = "outside";
  const deck = definitions.map(def => injectCard(engine, HUMAN, def, "deck"));
  engine.state.deckOrder[HUMAN] = deck.map(c => c.id); return deck;
}
export function matchingSearchCard(id: string): CardDefinition {
  return searchCard(id === "owner:209" ? "owner:163" : id === "owner:1444" ? "owner:309" : id === "owner:1381" ? "owner:1156" : id === "owner:1710" ? "owner:765" : "owner:661");
}
export function beginSearch(s: ReturnType<typeof searchSetup>, mode = "ambassador") {
  must(chooseAction(s.engine, HUMAN, `${s.definition.id === "owner:490" ? "play" : "activate"}:${s.subject.id}`));
  if (s.engine.state.pending?.resume.flow === "activate-choice") must(play(s.engine, HUMAN, mode));
  if (s.engine.state.pending?.resume.flow === "event-rotation-cost") must(play(s.engine, HUMAN, s.mage!.id));
}
export function probeFilteredSearch(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = searchSetup(definition.id); const match = matchingSearchCard(definition.id);
  const miss = catalogMap().get("fixture.event.gain-one")!;
  const definitions = [miss, ...(counterpart ? [counterpart] : []), match, match, match, match];
  const entries = setSearchDeck(s.engine, definitions);
  const qualifies = (card: CardDefinition) => definition.id === "owner:209" ? card.primaryType === "location" :
    definition.id === "owner:1444" ? card.primaryType === "contingency" : definition.id === "owner:490" ? card.primaryType === "character" :
    definition.id === "owner:1710" ? card.primaryType === "character" && /\bBrakiri Ambassador\b/i.test(card.boldTraits.join(" ")) :
    /(?:^|[.!?]\s*)requires?\s+\d+\s+conspiracy\s+marks?\b/i.test(card.effectiveTextByRuleset["published-original-v1"] ?? "");
  const eligible = entries.filter((_, index) => qualifies(definitions[index]));
  beginSearch(s);
  const choosing = definition.id === "owner:1381" || definition.id === "owner:1710";
  if (choosing) {
    expect(s.engine.state.pending?.options.map(option => option.id)).toEqual(eligible.map(card => card.id));
    must(play(s.engine, HUMAN, eligible.at(-1)!.id));
  }
  const selected = choosing ? [eligible.at(-1)!] : eligible.slice(0, definition.id === "owner:490" ? 3 : 1);
  for (const card of entries) expect(s.engine.state.instances[card.id].zone).toBe(selected.includes(card) ? "hand" : "deck");
  for (const card of selected) expect(s.engine.state.deckOrder[HUMAN]).not.toContain(card.id);
  expect(s.engine.state.instances[s.subject.id].rotated).toBe(definition.id !== "owner:490");
  if (definition.id === "owner:490") {
    expect(s.engine.state.instances[s.subject.id].zone).toBe("discard"); expect(s.sponsor.rotated).toBe(true); expect(s.mage!.rotated).toBe(true);
    expect(s.engine.state.eventPlays.at(-1)?.irreversibleReason).toContain("Search and shuffle");
  }
  return s;
}
