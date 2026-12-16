import { randomUUID } from "node:crypto";
import { catalogMap } from "@b5/card-catalog";
import { Engine } from "@b5/engine-kernel";
import { resolveContextualDeck } from "@b5/protocol";
import type { DeckList, MatchCommand } from "@b5/rules-api";
import { DEFAULT_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";
import { bundledDecks, practicePrinting } from "./decks";

const catalog = catalogMap();

function loadDeck(id: string, opponentRaces: string[], source = bundledDecks, pinned = false) {
  const original = source.get(id, pinned);
  const saved = original ? resolveContextualDeck(original, opponentRaces) : undefined;
  if (!saved) throw new Error("This deck is no longer available. Refresh the deck choices and choose again.");
  const quantities = new Map<string, number>();
  for (const card of saved.cards) {
    const definitionId = practicePrinting(card.printingId);
    quantities.set(definitionId, (quantities.get(definitionId) ?? 0) + card.count);
  }
  const deck: DeckList = { factionRace: saved.race, cards: [...quantities].map(([definitionId, count]) => ({ definitionId, count })) };
  return { saved, deck, ambassador: practicePrinting(saved.ambassador), opening: saved.opening.map(practicePrinting),
    secondary: saved.secondaryAmbassador ? practicePrinting(saved.secondaryAmbassador) : undefined };
}

/** A practice table on the frozen TypeScript engine, for tests. The server sets up its own (`practice_engine` in gateway.rs). */
export function createPracticeEngine(playerDeckId: string, computerDeckId: string, playerName = "Player", seed = 11,
  onCreate?: (engine: Engine, decks: ReturnType<typeof loadDeck>[]) => void, source = bundledDecks) {
  const race = (id: string) => source.get(id)?.race ?? "";
  const decks = [loadDeck(playerDeckId, [race(computerDeckId)], source), loadDeck(computerDeckId, [race(playerDeckId)], source)];
  if (decks[0]!.saved.race === decks[1]!.saved.race)
    throw new Error("Players must use different factions. Choose a deck from another faction.");
  const manifest = resolvePackages([...new Set([...DEFAULT_SELECTION, ...decks.flatMap(deck => deck.saved.requiredPackages)])], PRODUCT_REGISTRY,
    { cardSemanticsHash: "curated-practice-v1" });
  const setups = decks.map((deck, index) => ({ seatId: `seat-${index + 1}`, factionId: `practice-${index + 1}`, race: deck.saved.race,
    designations: deck.saved.designations, displayName: index === 0 ? playerName : `Computer · ${deck.saved.title}` }));
  const engine = new Engine(randomUUID(), manifest, setups, seed, { catalog });
  onCreate?.(engine, decks);
  let serial = 0;
  const apply = (seat: string, kind: string, args: MatchCommand["args"] = {}) => {
    const result = engine.apply(seat, { matchId: engine.state.matchId, commandId: `practice-setup-${++serial}`, expectedVersion: engine.project(seat).version, kind, args });
    if (!result.ok) throw new Error(result.error?.message ?? "Could not set up this deck pairing.");
  };
  for (const [index, deck] of decks.entries()) {
    const error = engine.validateDeck(setups[index]!.seatId, deck.deck);
    if (error) throw new Error(`${deck.saved.title}: ${error}`);
  }
  for (const [index, deck] of decks.entries()) {
    const seat = setups[index]!.seatId;
    apply(seat, "acknowledge"); apply(seat, "submitDeck", { deck: deck.deck });
  }
  for (const [index, deck] of decks.entries()) {
    const seat = setups[index]!.seatId;
    const hand = engine.project(seat).hand;
    const used = new Set<string>();
    const select = (id: string) => {
      const card = hand.find(card => card.definitionId === id && !used.has(card.viewRef));
      if (!card) throw new Error(`The saved opening is unavailable for ${deck.saved.title}.`);
      used.add(card.viewRef); return card.viewRef;
    };
    apply(seat, "selectOpening", { ambassadorId: select(deck.ambassador), otherIds: deck.opening.map(select),
      ...(deck.secondary ? { secondaryAmbassadorId: select(deck.secondary) } : {}) });
  }
  return { engine, decks, setups };
}
