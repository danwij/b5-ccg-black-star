import type { CardDefinition } from "@b5/rules-api";

export const MATRIX_SHARD_COUNT = 8;

/** Stable ID hash; counterparts always come from the complete enabled pool. */
export function matrixShardFor(id: string): number {
  let hash = 0;
  for (const char of id) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return hash % MATRIX_SHARD_COUNT;
}

export function matrixSubjects(enabled: readonly CardDefinition[], shard: number): CardDefinition[] {
  if (!Number.isInteger(shard) || shard < 0 || shard >= MATRIX_SHARD_COUNT) throw new Error("Invalid matrix shard");
  const raw = process.env.B5_MATRIX_CARD_IDS;
  const ids = raw === undefined ? undefined : new Set(raw.split(",").map((id) => id.trim()).filter(Boolean));
  if (ids) {
    if (!ids.size) throw new Error("B5_MATRIX_CARD_IDS must select enabled owner IDs");
    for (const id of ids) {
      if (!enabled.some((card) => card.id === id)) throw new Error(`Unknown or disabled matrix subject: ${id}`);
    }
  }
  return enabled.filter((card) => (!ids || ids.has(card.id)) && matrixShardFor(card.id) === shard);
}
