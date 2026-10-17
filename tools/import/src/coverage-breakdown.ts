import { buildOwnerPool, buildTriageReport, ERRATA_OVERLAYS } from "@b5/card-catalog";
import { loadOwnerCards } from "@b5/card-catalog/owner";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const faces = loadOwnerCards(join(root, "data.sqlite"), join(root, "card_images"));
const pool = buildOwnerPool(faces);
const report = buildTriageReport(faces, new Set(ERRATA_OVERLAYS.map((o) => o.printingId)));
const byId = new Map(report.entries.map((e) => [e.id, e]));

const enabled = pool.definitions.filter((d) => d.coverageByRuleset["published-original-v1"] === "enabled");
const byType: Record<string, number> = {};
const byBehavior: Record<string, number> = {};
for (const d of enabled) {
  byType[d.primaryType] = (byType[d.primaryType] ?? 0) + 1;
  const bid = d.behaviorRefsByRuleset["published-original-v1"] ?? "(none)";
  byBehavior[bid] = (byBehavior[bid] ?? 0) + 1;
}

const coveredBlocked = pool.definitions.filter((d) => {
  if (d.coverageByRuleset["published-original-v1"] !== "blocked") return false;
  const e = byId.get(d.id);
  return e?.primitiveCoverage === "covered";
});

const coveredBlockedByType: Record<string, number> = {};
const coveredBlockedReasons: Record<string, number> = {};
for (const d of coveredBlocked) {
  coveredBlockedByType[d.primaryType] = (coveredBlockedByType[d.primaryType] ?? 0) + 1;
  const e = byId.get(d.id)!;
  const key = `${e.suggestedWave}|${e.proposedBehaviorId ?? "null"}|${e.buckets.slice(0, 2).join("+")}`;
  coveredBlockedReasons[key] = (coveredBlockedReasons[key] ?? 0) + 1;
}

console.log(
  JSON.stringify(
    {
      enabled: enabled.length,
      enabledByType: byType,
      topBehaviors: Object.entries(byBehavior)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 25),
      coveredButBlocked: coveredBlocked.length,
      coveredBlockedByType,
      coveredBlockedReasons: Object.entries(coveredBlockedReasons)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 20),
    },
    null,
    2,
  ),
);
