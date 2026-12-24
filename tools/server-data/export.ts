// Card data the Rust server serves, written once at build time by the TypeScript catalog code.
// usage: tsx tools/server-data/export.ts <out-dir>   (run from the repository root, like the server)
// Each file holds the exact response body the Node server sends, so Rust serves the same bytes.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadOwnerCatalog } from "@b5/card-catalog/owner";
import { catalogMap, phase2DuelDeck, starterDeck } from "@b5/card-catalog";
import { summarizeMechanic, resolveLabCard, placeableReason } from "@b5/card-catalog/mechanic";
import { ORDINARY_RACES } from "@b5/card-catalog";
import { DEFAULT_SELECTION, PHASE3_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";
import { ALTERNATE_FACTION_POWER, CRUSADE_EXPANSION, ENGINE_EDITION, TOURNAMENT_FORMAT } from "@b5/rules-variants";
import { BUILTIN_COMPUTER_PLAYERS, DEFAULT_PLAYER_ID, RETIRED_PLAYER_IDS } from "./computer-players";
import { bundledDecks, deckCardOptions, practicePrinting, summarizeDeck } from "./decks";
import { TUTORIAL_TEXT } from "./tutorial-text";

// The deck a seat gets when it submits none.
const defaultDeck = (race: string) => race === "Human" || race === "Narn" ? phase2DuelDeck(race) : starterDeck(race);

const out = process.argv[2];
if (!out) throw new Error("usage: export.ts <out-dir>");
mkdirSync(out, { recursive: true });
const root = process.cwd();
// As the server first built them (the former Node server, apps/server/src/index.ts).
const ownerCatalog = loadOwnerCatalog(join(root, "data.sqlite"), join(root, "card_images"));
const artworkAliases = new Map<string, string[]>();
for (const definition of catalogMap().values()) for (const printing of definition.printingIds)
  artworkAliases.set(printing, [...(artworkAliases.get(printing) ?? []), definition.id]);
const ownerCards = ownerCatalog.cards.map(card => ({ ...card, definitionIds: artworkAliases.get(card.id) }));
const adminOwnerCards = ownerCards.map(card => ({ ...card, rulesImplemented: placeableReason(resolveLabCard(card.id).playable).placeable }));
writeFileSync(join(out, "catalog.json"), JSON.stringify(ownerCards));
writeFileSync(join(out, "catalog-admin.json"), JSON.stringify(adminOwnerCards));
writeFileSync(join(out, "catalog-ranges.json"), JSON.stringify(ownerCatalog.abilityRanges));
// `/lab/mechanic?id=`: every id that finds a card; any other id answers the empty summary.
const ids = new Set([...catalogMap().keys(), ...ownerCards.map(card => card.id)]);
const mechanics: Record<string, unknown> = {};
for (const id of ids) { const summary = summarizeMechanic(id); if (summary.found) mechanics[id] = summary; }
// `/lab/placement` maps each card through `resolveLabCard`; only ids that resolve elsewhere are listed.
const labCards: Record<string, string> = {};
for (const id of ids) { const { playable, requested } = resolveLabCard(id); const to = (playable ?? requested)?.id; if (to && to !== id) labCards[id] = to; }
writeFileSync(join(out, "mechanics.json"), JSON.stringify(mechanics));
// Tables (docs/rust-server-gateway.md): what the gateway reads from TypeScript packages.
const catalog = catalogMap();
writeFileSync(join(out, "engine-catalog.json"), JSON.stringify(Object.fromEntries(catalog)));
const printings: Record<string, string | { error: string }> = {};
for (const id of new Set([...catalog.keys(), ...ownerCards.map(card => card.id)])) {
  const match = /^owner:(\d+)$/.exec(id);
  if (!match) continue;
  try { printings[match[1]!] = practicePrinting(Number(match[1])); } catch (error) { printings[match[1]!] = { error: (error as Error).message }; }
}
const cards = Object.fromEntries([...catalog.values()].map(card => [card.id, { name: card.name,
  identity: card.personalityKey ?? card.identityKey ?? card.id, identityKey: card.identityKey, startingAmbassador: Boolean(card.startingAmbassador),
  printedRace: card.printedRace ?? null, primaryType: card.primaryType, species: card.species[0] ?? null }]));
const manifest = resolvePackages([...PHASE3_SELECTION], PRODUCT_REGISTRY, { cardSemanticsHash: "sample-enabled" });
// Race against race; the server puts in the power target and the Major Victory lead the host chose.
const raceManifest = resolvePackages([...PHASE3_SELECTION, "race-teams"], PRODUCT_REGISTRY, { cardSemanticsHash: "sample-enabled" });
// Every bundled deck's required packages are already in the Phase 3 selection, so one manifest serves all tables.
for (const deck of bundledDecks.list()) for (const id of deck.requiredPackages)
  if (!(PHASE3_SELECTION as readonly string[]).includes(id)) throw new Error(`${deck.id} needs ${id}, outside the Phase 3 selection.`);
const deckPrintings = new Set(ownerCards.map(card => card.printingId));
const modules = PHASE3_SELECTION.filter(id => !(DEFAULT_SELECTION as readonly string[]).includes(id));
const orders = (left: string[]): string[][] => [[], ...left.flatMap(id => orders(left.filter(other => other !== id)).map(rest => [id, ...rest]))];
const validationManifests = Object.fromEntries(orders(modules).map(order => {
  try { return [order.join(","), resolvePackages([...DEFAULT_SELECTION, ...order], PRODUCT_REGISTRY, { cardSemanticsHash: "curated-practice-v1" })]; }
  catch (error) { return [order.join(","), { error: (error as Error).message }]; }
}));
writeFileSync(join(out, "tables.json"), JSON.stringify({
  manifest, raceManifest, bundledDecks: bundledDecks.list(), printings, cards,
  defaultDecks: Object.fromEntries(ORDINARY_RACES.map(race => [race, defaultDeck(race)])),
  defaultPlayerId: DEFAULT_PLAYER_ID, retiredPlayerIds: RETIRED_PLAYER_IDS, builtinPlayers: BUILTIN_COMPUTER_PLAYERS,
  deckSummaries: bundledDecks.list().map(summarizeDeck),
  // The deck library (`decks.ts`): the printings a recipe may name, the editor's card options,
  // and `validateDeckRecipe`'s manifest for each ordered list of extra Phase 3 modules (order changes it).
  knownPrintings: [...deckPrintings], deckOptions: deckCardOptions(deckPrintings),
  defaultSelection: DEFAULT_SELECTION, phase3Selection: PHASE3_SELECTION, validationManifests,
  tutorial: TUTORIAL_TEXT,
  labCards, visualManifest: resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY, { cardSemanticsHash: "visual-placement" }),
  unavailablePresets: [ENGINE_EDITION, CRUSADE_EXPANSION, TOURNAMENT_FORMAT, ALTERNATE_FACTION_POWER]
    .filter(preset => preset.releaseStatus !== "reviewed")
    .map(preset => ({ id: preset.id, title: preset.title, reason: preset.blockedReason ?? preset.releaseStatus })),
}));
console.log(`server data: ${ownerCards.length} owner cards, ${Object.keys(mechanics).length} mechanic summaries -> ${out}`);
