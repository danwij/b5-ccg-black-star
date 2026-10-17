import type { CardDefinition } from "@b5/rules-api";
import generated from "./generated/owner-pool.json";

/** Checked-in owner-pool definitions produced by `tsx tools/import/src/triage.ts`. */
export const OWNER_POOL: readonly CardDefinition[] = generated as CardDefinition[];

export function ownerPoolEnabled(): readonly CardDefinition[] {
  return OWNER_POOL.filter((card) => card.coverageByRuleset["published-original-v1"] === "enabled");
}

export function ownerPoolBlocked(): readonly CardDefinition[] {
  return OWNER_POOL.filter((card) => card.coverageByRuleset["published-original-v1"] === "blocked");
}
