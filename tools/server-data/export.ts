// Card data the Rust server serves, written once at build time by the TypeScript catalog code.
// usage: tsx tools/server-data/export.ts <out-dir>   (run from the repository root, like the server)
// Each file holds the exact response body the Node server sends, so Rust serves the same bytes.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadOwnerCatalog } from "@b5/card-catalog/owner";
import { catalogMap } from "@b5/card-catalog";
import { summarizeMechanic, resolveLabCard, placeableReason } from "@b5/card-catalog/mechanic";

const out = process.argv[2];
if (!out) throw new Error("usage: export.ts <out-dir>");
mkdirSync(out, { recursive: true });
const root = process.cwd();
// As apps/server/src/index.ts builds them.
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
writeFileSync(join(out, "mechanics.json"), JSON.stringify(mechanics));
console.log(`server data: ${ownerCards.length} owner cards, ${Object.keys(mechanics).length} mechanic summaries -> ${out}`);
