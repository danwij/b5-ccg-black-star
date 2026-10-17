import type { CoverageState } from "@b5/rules-api";
import { CATALOG, coverageOf } from "./cards";

export interface CoverageReport {
  rulesetId: string;
  counts: Record<CoverageState, number>;
  enabled: string[];
  blocked: Array<{ id: string; name: string; note: string }>;
  fullPublishedPool: false;
  statement: string;
}

const STATES: CoverageState[] = [
  "imported",
  "normalized",
  "behavior-implemented",
  "rules-reviewed",
  "tested",
  "enabled",
  "blocked",
];

export function coverageReport(rulesetId = "published-original-v1"): CoverageReport {
  const counts = Object.fromEntries(STATES.map((state) => [state, 0])) as Record<CoverageState, number>;
  const enabled: string[] = [];
  const blocked: Array<{ id: string; name: string; note: string }> = [];
  for (const card of CATALOG) {
    const state = coverageOf(card, rulesetId);
    counts[state] += 1;
    if (state === "enabled") enabled.push(card.id);
    if (state === "blocked" || state === "imported") blocked.push({ id: card.id, name: card.name, note: card.coverageNote });
  }
  return {
    rulesetId,
    counts,
    enabled,
    blocked,
    fullPublishedPool: false,
    statement:
      "Enabled cards are synthetic fixtures with reviewed behaviors. Imported published names are not playable. This is not full published-pool support.",
  };
}
