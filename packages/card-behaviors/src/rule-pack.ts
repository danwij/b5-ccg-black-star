import json from "./card-rules.v1.json";
import type { Behavior } from "./index";

export interface CardRulePack {
  schemaVersion: 1;
  aliases: Record<string, string>;
  originalHostDamagePrintings: readonly string[];
  search: {
    directMilitaryLeadership: readonly string[];
    characterAbilityIncrease: readonly string[];
  };
  behaviors: readonly Behavior[];
}

// The compatibility test type-checks the JSON as Behavior literals, including nested
// operation discriminants. Startup checks the envelope and registry references.
const pack = json as unknown as CardRulePack;
if (pack.schemaVersion !== 1 || !Array.isArray(pack.behaviors) ||
    !pack.aliases || !Array.isArray(pack.originalHostDamagePrintings) ||
    !Array.isArray(pack.search?.directMilitaryLeadership) ||
    !Array.isArray(pack.search?.characterAbilityIncrease)) {
  throw new Error("Unsupported card rules pack.");
}

export const cardRulePack = pack;
export const behaviorRegistry = new Map<string, Behavior>();
for (const entry of pack.behaviors) {
  if (typeof entry?.id !== "string" || !entry.id || behaviorRegistry.has(entry.id)) {
    throw new Error("Invalid or duplicate card behavior ID.");
  }
  behaviorRegistry.set(entry.id, entry);
}
const canonical = new Map(behaviorRegistry);
for (const [alias, target] of Object.entries(pack.aliases)) {
  const entry = canonical.get(target);
  if (!alias || !entry || behaviorRegistry.has(alias)) {
    throw new Error(`Invalid card behavior alias: ${alias}`);
  }
  behaviorRegistry.set(alias, entry);
}
