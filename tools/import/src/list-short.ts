import { writeFileSync, mkdirSync } from "node:fs";
import { loadOwnerCards } from "@b5/card-catalog/owner";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildOwnerPool } from "@b5/card-catalog";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const faces = loadOwnerCards(join(root, "data.sqlite"), join(root, "card_images"));
const pool = buildOwnerPool(faces);
const enabled = new Set(
  pool.definitions.filter((d) => d.coverageByRuleset["published-original-v1"] === "enabled").map((d) => d.id),
);
const outDir = join(root, "tools/import/out");
mkdirSync(outDir, { recursive: true });

const lines: string[] = [];
for (const f of faces) {
  const t = f.rulesText.replace(/\s+/g, " ").trim();
  if (t.length === 0 || t.length > 140) continue;
  if (enabled.has(f.id)) continue;
  lines.push(`${f.primaryType}\t${t.length}\t${f.name}\t${t}`);
}
lines.sort();
writeFileSync(join(outDir, "short-blocked.txt"), lines.join("\n"));
console.log("short blocked", lines.length);
