import { writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildOwnerPool, buildTriageReport, ERRATA_OVERLAYS } from "@b5/card-catalog";
import { loadOwnerCards } from "@b5/card-catalog/owner";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const faces = loadOwnerCards(join(root, "data.sqlite"), join(root, "card_images"));
const pool = buildOwnerPool(faces);
const report = buildTriageReport(faces, new Set(ERRATA_OVERLAYS.map((o) => o.printingId)));
const byId = new Map(pool.definitions.map((d) => [d.id, d]));
const outDir = join(root, "tools/import/out");
mkdirSync(outDir, { recursive: true });

const samples: string[] = [];
const rotateSamples: string[] = [];
const conflictSamples: string[] = [];
for (const e of report.entries) {
  const def = byId.get(e.id);
  if (!def || def.coverageByRuleset["published-original-v1"] !== "blocked") continue;
  const face = faces.find((f) => f.printingId === e.printingId)!;
  const t = face.rulesText.replace(/\s+/g, " ").trim();
  if (t.length > 180) continue;
  if (e.primaryType === "Event" && samples.length < 80) samples.push(`${e.printingId}\t${t}`);
  if (/\brotate\b/i.test(t) && rotateSamples.length < 40) rotateSamples.push(`${e.primaryType}\t${t}`);
  if (e.primaryType === "Conflict" && conflictSamples.length < 30) conflictSamples.push(`${e.subtype}\t${t}`);
}

writeFileSync(join(outDir, "blocked-event-samples.txt"), samples.join("\n"));
writeFileSync(join(outDir, "blocked-rotate-samples.txt"), rotateSamples.join("\n"));
writeFileSync(join(outDir, "blocked-conflict-samples.txt"), conflictSamples.join("\n"));
writeFileSync(
  join(outDir, "pool-counts.json"),
  JSON.stringify(
    {
      enabled: pool.enabledCount,
      blocked: pool.blockedCount,
      linked: pool.overlayLinkedCount,
      waveCounts: report.waveCounts,
      primitiveCounts: report.primitiveCounts,
    },
    null,
    2,
  ),
);
console.log("ok", pool.enabledCount, pool.blockedCount);
