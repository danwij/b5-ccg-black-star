import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ERRATA_OVERLAYS, buildTriageReport, buildOwnerPool } from "@b5/card-catalog";
import { loadOwnerCards } from "@b5/card-catalog/owner";
import { writeBlockedInventory } from "./blocked-inventory.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const owner = loadOwnerCards(join(root, "data.sqlite"), join(root, "card_images"));
const overlayIds = new Set(ERRATA_OVERLAYS.map((overlay) => overlay.printingId));
const report = buildTriageReport(owner, overlayIds);
const pool = buildOwnerPool(owner);

const outDir = join(root, "tools/import/out");
mkdirSync(outDir, { recursive: true });
mkdirSync(join(root, "packages/card-catalog/src/generated"), { recursive: true });

const summary = {
  generatedAt: report.generatedAt,
  ownerCards: report.ownerCards,
  bucketCounts: report.bucketCounts,
  waveCounts: report.waveCounts,
  primitiveCounts: report.primitiveCounts,
  decisionGateCounts: report.decisionGateCounts,
  missingPrimitiveBuckets: report.missingPrimitiveBuckets,
  pool: {
    enabledCount: pool.enabledCount,
    blockedCount: pool.blockedCount,
    overlayLinkedCount: pool.overlayLinkedCount,
    fullyMapped: pool.fullyMapped,
  },
};

writeFileSync(join(outDir, "mechanism-triage.summary.json"), JSON.stringify(summary, null, 2));
writeFileSync(
  join(outDir, "mechanism-triage.json"),
  JSON.stringify({ ...summary, entries: report.entries }, null, 2),
);
writeFileSync(
  join(root, "packages/card-catalog/src/generated/owner-pool.json"),
  JSON.stringify(pool.definitions, null, 2),
);

writeBlockedInventory(pool, report);

console.log(JSON.stringify(summary, null, 2));
