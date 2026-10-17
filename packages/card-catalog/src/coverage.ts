import type { CoverageState } from "@b5/rules-api";
import { CATALOG, coverageOf } from "./cards";
import { ERRATA_OVERLAYS } from "./errata-overlays";
import { OWNER_POOL, ownerPoolBlocked, ownerPoolEnabled } from "./owner-pool-catalog";
import { PUBLISHED_BLOCKED, PUBLISHED_ENABLED } from "./published-seed";

export interface CoverageReport {
  rulesetId: string;
  counts: Record<CoverageState, number>;
  enabled: string[];
  blocked: Array<{ id: string; name: string; note: string }>;
  publishedEnabled: string[];
  publishedBlocked: Array<{ id: string; reason: string }>;
  ownerPoolEnabled: number;
  ownerPoolBlocked: number;
  ownerPoolOverlayLinked: number;
  errataOverlays: number;
  fullPublishedPool: boolean;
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
  const ownerEnabled = ownerPoolEnabled().length;
  const ownerBlocked = ownerPoolBlocked().length;
  const ownerLinked = OWNER_POOL.filter((card) => coverageOf(card, rulesetId) === "normalized").length;
  const fullyMapped =
    OWNER_POOL.length > 0 &&
    OWNER_POOL.every((card) => {
      const state = coverageOf(card, rulesetId);
      return state === "enabled" || state === "blocked" || state === "normalized";
    });
  return {
    rulesetId,
    counts,
    enabled,
    blocked,
    publishedEnabled: PUBLISHED_ENABLED.map((card) => card.id),
    publishedBlocked: PUBLISHED_BLOCKED.map((card) => ({
      id: card.id,
      reason: card.coverageNote,
    })),
    ownerPoolEnabled: ownerEnabled,
    ownerPoolBlocked: ownerBlocked,
    ownerPoolOverlayLinked: ownerLinked,
    errataOverlays: ERRATA_OVERLAYS.length,
    fullPublishedPool: fullyMapped,
    statement: fullyMapped
      ? `Phase 4 owner pool mapped (${OWNER_POOL.length} printings): ${ownerEnabled} enabled, ${ownerBlocked} blocked, ${ownerLinked} overlay-linked to published seed. Enforced decks reject blocked/imported-only entries. fullPublishedPool is true because every printing is enabled, blocked, or seed-linked.`
      : "Phase 4 owner pool is incomplete; fullPublishedPool stays false until every owner printing is enabled, blocked, or overlay-linked.",
  };
}
