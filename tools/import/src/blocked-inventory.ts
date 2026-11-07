import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildOwnerPool,
  buildTriageReport,
  ERRATA_OVERLAYS,
  type OwnerPoolBuild,
} from "@b5/card-catalog";
import { loadOwnerCards } from "@b5/card-catalog/owner";
import type { TriageReport } from "@b5/card-catalog";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");

function reasonKey(note: string): string {
  if (/needs engine primitive/i.test(note)) return "needs-engine-primitive";
  if (/needs-decision|pending D0/i.test(note)) return "needs-decision";
  if (/Needs manual behavior/i.test(note)) return "needs-manual-worksheet";
  if (/Heuristic match/i.test(note)) return "heuristic-covered-not-enabled";
  if (/Blocked:/i.test(note)) return "blocked-other";
  return "unclassified";
}

export function writeBlockedInventory(pool: OwnerPoolBuild, report: TriageReport): void {
  const triageById = new Map(report.entries.map((e) => [e.id, e]));
  const blocked = pool.definitions.filter((d) => d.coverageByRuleset["published-original-v1"] === "blocked");
  const byType: Record<string, number> = {};
  const byBucket: Record<string, number> = {};
  const byReason: Record<string, number> = {};

  for (const card of blocked) {
    byType[card.primaryType] = (byType[card.primaryType] ?? 0) + 1;
    const entry = triageById.get(card.id);
    for (const bucket of entry?.buckets ?? ["unknown"]) {
      byBucket[bucket] = (byBucket[bucket] ?? 0) + 1;
    }
    const reason = reasonKey(card.coverageNote ?? "");
    byReason[reason] = (byReason[reason] ?? 0) + 1;
  }

  const lines: string[] = [
    "# Generated blocked-card inventory",
    "",
    `Generated: ${new Date().toISOString()}`,
    "",
    "## Totals",
    "",
    `| State | Count |`,
    `| --- | ---: |`,
    `| Enabled | ${pool.enabledCount} |`,
    `| Blocked | ${pool.blockedCount} |`,
    `| Overlay-linked (normalized) | ${pool.overlayLinkedCount} |`,
    `| Owner printings | ${pool.definitions.length} |`,
    "",
    "## Blocked by primary type",
    "",
    ...Object.entries(byType)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `- **${k}**: ${v}`),
    "",
    "## Blocked by triage bucket (multi-label)",
    "",
    ...Object.entries(byBucket)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `- **${k}**: ${v}`),
    "",
    "## Blocked by reason class",
    "",
    ...Object.entries(byReason)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `- **${k}**: ${v}`),
    "",
    "## Sample blocked rows (first 80 by type then name)",
    "",
    "| Type | Name | Proposed behavior | Note |",
    "| --- | --- | --- | --- |",
  ];

  const samples = [...blocked]
    .sort((a, b) => {
      const t = a.primaryType.localeCompare(b.primaryType);
      return t !== 0 ? t : a.name.localeCompare(b.name);
    })
    .slice(0, 80);

  for (const card of samples) {
    const entry = triageById.get(card.id);
    const proposed = entry?.proposedBehaviorId ?? "—";
    const note = (card.coverageNote ?? "").replace(/\|/g, "/").slice(0, 120);
    lines.push(`| ${card.primaryType} | ${card.name} | ${proposed} | ${note} |`);
  }

  lines.push("", `_Full blocked set: ${blocked.length} definitions in owner-pool.json with coverage blocked._`, "");

  const outDocs = join(root, "docs/generated");
  mkdirSync(outDocs, { recursive: true });
  writeFileSync(join(outDocs, "blocked-cards.md"), lines.join("\n"));

  const outJson = join(root, "tools/import/out");
  mkdirSync(outJson, { recursive: true });
  writeFileSync(
    join(outJson, "blocked-inventory.json"),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        enabledCount: pool.enabledCount,
        blockedCount: pool.blockedCount,
        overlayLinkedCount: pool.overlayLinkedCount,
        byType,
        byBucket,
        byReason,
        blockedIds: blocked.map((c) => c.id),
      },
      null,
      2,
    ),
  );
}

const isMain = process.argv[1]?.replace(/\\/g, "/").endsWith("tools/import/src/blocked-inventory.ts");
if (isMain) {
  const faces = loadOwnerCards(join(root, "data.sqlite"), join(root, "card_images"));
  const pool = buildOwnerPool(faces);
  const report = buildTriageReport(faces, new Set(ERRATA_OVERLAYS.map((o) => o.printingId)));
  writeBlockedInventory(pool, report);
  console.log(
    JSON.stringify(
      { enabled: pool.enabledCount, blocked: pool.blockedCount, linked: pool.overlayLinkedCount },
      null,
      2,
    ),
  );
}
