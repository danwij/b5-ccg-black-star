import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { auditDeckCardPriorities } from "../../../tools/default-decks/card-priorities";
import { factionStatSetup } from "./faction-stat-fixtures";
import { injectCard } from "./card-matrix/inject";
import { HUMAN, NARN, must, play } from "./helpers";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";

const catalog = catalogMap();
const library = JSON.parse(readFileSync(new URL("../../../tools/default-decks/seed.json", import.meta.url), "utf8")) as {
  decks: Array<{ id: string; cards: Array<{ printingId: number; count: number }> }>;
};
const integration = JSON.parse(readFileSync(new URL("../../../tools/default-decks/priority-integration.json", import.meta.url), "utf8")) as {
  decks: Array<{deckId:string;swaps:Array<{remove:{printingId:number}}>}>
};

it("saved implementation priorities identify real printings, target decks and actionable work without enabling blocked cards", () => {
  const audit = auditDeckCardPriorities();
  expect(new Set(audit.cards.map(card => card.cardId)).size).toBe(audit.cards.length);
  for (const candidate of audit.cards) {
    expect(candidate.decks.length).toBeGreaterThan(0);
    expect(candidate.requirements.length).toBeGreaterThan(0);
    expect(candidate.implementationWork.length).toBeGreaterThan(0);
    if (candidate.currentStatus === "blocked") expect(candidate.includedInDecks, candidate.name).toEqual([]);
    for (const id of candidate.replacementCandidates) {
      expect(candidate.decks.some(deckId => library.decks.find(deck => deck.id === deckId)!.cards.some(card => card.printingId === id)
        || integration.decks.find(deck => deck.deckId === deckId)?.swaps.some(swap => swap.remove.printingId === id)), `${candidate.name}: proposed or integrated slot ${id}`).toBe(true);
    }
  }
});

it.each([false, true])("Refa's Security Fleet requires the two-faction entry permission, Courtly Intrigue=%s", active => {
  const s = factionStatSetup("owner:1303");
  if (active) injectCard(s.engine, HUMAN, catalog.get("owner:291")!, "agenda");
  const result = chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`);
  expect(result.ok).toBe(active);
  if (!active) {
    expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");
    expect(s.engine.state.factions.find(seat => seat.seatId === HUMAN)!.appliedInfluence).toBe(0);
    return;
  }
  if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
  expect(s.subject.zone).toBe("support");
  expect(s.seat.appliedInfluence).toBe(8);
  const agenda = Object.values(s.engine.state.instances).find(card => card.definitionId === "owner:291" && card.zone === "agenda")!;
  s.engine["removeInstance"](agenda, "discard");
  injectCard(s.engine, HUMAN, catalog.get("owner:758")!, "agenda");
  const target = s.engine.state.factions.find(seat => seat.seatId === NARN)!.ambassadorInstanceId!;
  const conflict = conflictFor(s.engine, target, "intrigue");
  must(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${conflict.id}`));
  expect(conflict.commitments.some(entry => entry.instanceId === s.subject.id && entry.sourceAbility === "military")).toBe(true);
});

it("the revised Psi Corps list gives Lindstrom a real Psi-bonus event to retrieve", () => {
  const saved = library.decks.find(deck => deck.id === "psi-corps-control")!;
  expect(saved.cards.find(card => card.printingId === 430)?.count).toBe(2);
  expect(saved.cards.some(card => card.printingId === 587)).toBe(false);
  const s = factionStatSetup("owner:808");
  s.subject.zone = "support"; s.subject.faceDown = false;
  const otherEvent = injectCard(s.engine, HUMAN, catalog.get("owner:1060")!, "deck");
  const ego = injectCard(s.engine, HUMAN, catalog.get("owner:430")!, "deck");
  s.engine.state.deckOrder[HUMAN] = [otherEvent.id, ego.id, ...s.engine.state.deckOrder[HUMAN]];
  must(chooseAction(s.engine, HUMAN, `retrieve-card:${s.subject.id}:${s.subject.entryGeneration}`));
  expect(s.engine.state.instances[s.subject.id].zone).toBe("discard");
  expect(s.engine.state.instances[ego.id].zone).toBe("hand");
  expect(s.engine.state.instances[otherEvent.id].zone).toBe("deck");
});
