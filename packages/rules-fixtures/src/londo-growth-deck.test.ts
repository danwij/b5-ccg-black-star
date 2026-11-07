import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { currentAbility } from "@b5/engine-kernel";
import { powerOf } from "../../engine-kernel/src/stats";
import { characterPolicySetup, equipWeapon } from "./character-policy-fixtures";
import { injectCard } from "./card-matrix/inject";
import { finishDiscardChoices } from "./discard-integration-fixtures";
import { HUMAN, must, play } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";

const ruleset = "published-original-v1";
const library = JSON.parse(readFileSync(new URL("../../../tools/default-decks/seed.json", import.meta.url), "utf8")) as {
  decks: Array<{ id: string; ambassador: number; opening: number[]; cards: Array<{ printingId: number; count: number }> }>;
};
const deck = library.decks.find(entry => entry.id === "centauri-shadows")!;
const catalog = catalogMap();
const count = (id: number) => deck.cards.find(entry => entry.printingId === id)?.count ?? 0;

it("Londo's curated deck has an Intrigue conflict core, affordable defense and supported development", () => {
  expect(deck.cards.reduce((sum, entry) => sum + entry.count, 0)).toBe(60);
  expect(deck.ambassador).toBe(820);
  expect(deck.opening).toEqual([1625, 608, 273]);
  let conflicts = 0, fleets = 0;
  const identities = new Map<string, number>();
  for (const entry of deck.cards) {
    const printing = `owner:${entry.printingId}`;
    const direct = catalog.get(printing)!;
    const card = direct.coverageByRuleset[ruleset] === "enabled" ? direct : [...catalog.values()]
      .find(candidate => candidate.id.startsWith("published.") && candidate.printingIds.includes(printing))!;
    expect(card.coverageByRuleset[ruleset], card.name).toBe("enabled");
    const behavior = getBehavior(card.behaviorRefsByRuleset[ruleset]);
    // This list has no Conspiracy-mark package to meet Corps admission quotas.
    expect(card.boldTraits.some(trait => /psi corps/i.test(trait)), card.name).toBe(false);
    expect(Boolean(behavior?.character?.sponsorMarksRequired?.mark === "conspiracy"
      || behavior?.enhancement?.psiCorpsCard || behavior?.fleet?.psiCorpsCard
      || behavior?.group?.psiCorpsCard || behavior?.agenda?.psiCorpsCard), card.name).toBe(false);
    if (card.identityClass !== "multiple" && ["character", "fleet", "location", "group"].includes(card.primaryType)) {
      const copies = (identities.get(card.identityKey) ?? 0) + entry.count;
      identities.set(card.identityKey, copies);
      expect(copies, card.name).toBe(1);
    }
    if (card.primaryType === "conflict") {
      conflicts += entry.count;
      expect(card.subtypes, card.name).toContain("Intrigue");
      expect(behavior?.conflict?.conflictType, card.name).toBe("intrigue");
      expect(behavior?.conflict?.war, card.name).toBe(false);
    }
    if (card.primaryType === "fleet") {
      fleets += entry.count;
      expect(card.printedRace).toBe("Centauri");
      expect(card.printedCost).not.toBeNull();
      expect(card.printedCost!).toBeLessThanOrEqual(7);
    }
  }
  expect(conflicts).toBeGreaterThanOrEqual(10);
  expect(conflicts).toBeLessThanOrEqual(18);
  expect(fleets).toBe(3);
  for (const id of [219, 258, 478, 608, 825, 940, 1421]) expect(count(id)).toBe(1);
  expect(count(103)).toBe(1); // Vir's replacement has its guaranteed predecessor.
  expect(count(1625)).toBe(1);
});

it("R2:p65:e6 / the deck's weapon gives Londo two Strife and transfers to Lord Mollari for three", () => {
  const s = characterPolicySetup("owner:820");
  const agenda = injectCard(s.engine, HUMAN, catalog.get("owner:608")!, "agenda");
  agenda.marks = {}; // Native printed/bestowed marks are derived, not extra earned tokens.
  // Two earned marks plus the opening agenda's bestowed mark meet replacement.
  s.subject.marks.shadow = 2;
  expect(s.engine["markTotal"](s.subject, "shadow")).toBe(3);
  const weapon = equipWeapon(s);
  expect(count(258)).toBe(1);
  expect(weapon.definitionId).toBe("owner:258");
  expect(s.engine["markTotal"](s.subject, "strife")).toBe(2);
  const lord = injectCard(s.engine, HUMAN, catalog.get("owner:825")!, "hand");
  lord.marks = {};
  must(chooseAction(s.engine, HUMAN, `replace:${s.subject.id}:${lord.id}`));
  finishDiscardChoices(s.engine);
  const liveLord = s.engine.state.instances[lord.id];
  expect(s.engine.state.factions.find(seat => seat.seatId === HUMAN)!.ambassadorInstanceId).toBe(lord.id);
  expect(s.engine.state.instances[weapon.id].attachedTo).toBe(lord.id);
  expect(s.engine["markTotal"](liveLord, "strife")).toBe(3);
  expect(s.engine["markTotal"](liveLord, "shadow")).toBe(3);
  expect(currentAbility(s.engine.state, liveLord, catalog.get("owner:825")!, "leadership", s.engine["deps"].catalog)).toBe(3);
});

it("the opening agenda discounts Morden at three marks and his printed marks feed Intrigue and power", () => {
  const s = characterPolicySetup("owner:820");
  const agenda = injectCard(s.engine, HUMAN, catalog.get("owner:608")!, "agenda");
  agenda.marks = {};
  s.subject.marks.shadow = 2;
  const definition = catalog.get("owner:940")!;
  expect(s.engine["factionMarkTotal"](s.seat, "shadow")).toBe(3);
  expect(s.engine["sponsorCost"](s.seat, definition)).toBe(5);
  const beforePower = powerOf(s.seat, s.engine.state, s.engine["deps"].catalog);
  const morden = injectCard(s.engine, HUMAN, definition, "hand");
  morden.marks = {};
  must(chooseAction(s.engine, HUMAN, `sponsor:${morden.id}`));
  if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
  expect(morden.zone).toBe("support");
  expect(s.seat.appliedInfluence).toBe(5);
  expect(s.engine["markTotal"](morden, "shadow")).toBe(3);
  expect(s.engine["factionMarkTotal"](s.seat, "shadow")).toBe(6);
  expect(powerOf(s.seat, s.engine.state, s.engine["deps"].catalog)).toBe(beforePower + 2);
  expect(currentAbility(s.engine.state, morden, definition, "intrigue", s.engine["deps"].catalog)).toBe(6);
});
