import { loadOwnerCards } from "@b5/card-catalog/owner";
import { triageCard, ERRATA_OVERLAYS, buildOwnerPool } from "@b5/card-catalog";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFileSync } from "node:fs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const faces = loadOwnerCards(join(root, "data.sqlite"), join(root, "card_images"));
const overlay = new Set(ERRATA_OVERLAYS.map((o) => o.printingId));
const pool = buildOwnerPool(faces);
const enabled = new Set(
  pool.definitions.filter((d) => d.coverageByRuleset["published-original-v1"] === "enabled").map((d) => d.id),
);
const lines: string[] = [];
for (const f of faces.filter((x) => x.primaryType === "Event")) {
  const t = f.rulesText.replace(/\s+/g, " ").trim();
  if (t.length > 160 || enabled.has(f.id)) continue;
  const entry = triageCard(f, overlay);
  lines.push(`${entry.proposedBehaviorId ?? "-"}\t${t.length}\t${t}`);
}
writeFileSync(join(root, "tools/import/out/short-blocked-events.txt"), lines.join("\n"));
console.log("blocked short events", lines.length, "with proposal", lines.filter((l) => !l.startsWith("-")).length);
