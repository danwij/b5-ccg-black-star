import type { CardDefinition, CardType } from "@b5/rules-api";

const RULESET = "published-original-v1";

/** Default PR/local sample size per interacting type (deterministic stratified pick). */
export const DEFAULT_TYPE_SAMPLE_SIZE = 5;

/**
 * When `B5_MATRIX_FULL_TYPE_SWEEP=1`, the matrix runs against every enabled
 * printing of each interacting type (legacy exhaustive mode / nightly).
 */
export function fullTypeSweepEnabled(): boolean {
  return process.env.B5_MATRIX_FULL_TYPE_SWEEP === "1" || process.env.B5_MATRIX_FULL_TYPE_SWEEP === "true";
}

export function typeSampleSize(): number {
  const raw = process.env.B5_MATRIX_TYPE_SAMPLE;
  if (raw === undefined || raw === "") return DEFAULT_TYPE_SAMPLE_SIZE;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_TYPE_SAMPLE_SIZE;
  return Math.floor(n);
}

function hasBehavior(card: CardDefinition): boolean {
  return Boolean(card.behaviorRefsByRuleset[RULESET]);
}

function hasPrintedMarks(card: CardDefinition): boolean {
  return Object.values(card.printedMarks ?? {}).some((n) => (n ?? 0) > 0);
}

function hasCombatAbility(card: CardDefinition): boolean {
  const a = card.printedAbilities ?? {};
  return (a.military ?? 0) > 0 || (a.leadership ?? 0) > 0 || (a.diplomacy ?? 0) > 0;
}

/**
 * Stratified, deterministic sample of enabled counterparts for type-interaction.
 * Prefer diversity (vanilla vs behavior, marks, combat stats) then fill by
 * evenly spaced ids so growth stays O(sample) not O(enabled of type).
 */
export function sampleCounterparts(
  pool: readonly CardDefinition[],
  type: CardType,
  sampleSize = typeSampleSize(),
): CardDefinition[] {
  const ofType = pool
    .filter((card) => card.primaryType === type)
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id));
  if (ofType.length === 0) return [];
  if (fullTypeSweepEnabled() || ofType.length <= sampleSize) return ofType;

  const picked = new Map<string, CardDefinition>();
  const take = (card: CardDefinition | undefined) => {
    if (!card || picked.has(card.id)) return;
    if (picked.size >= sampleSize) return;
    picked.set(card.id, card);
  };

  take(ofType[0]);
  take(ofType.find((card) => !hasBehavior(card)));
  take(ofType.find((card) => hasBehavior(card)));
  take(ofType.find((card) => hasPrintedMarks(card)));
  take(ofType.find((card) => hasCombatAbility(card)));

  if (picked.size < sampleSize) {
    const step = Math.max(1, Math.floor(ofType.length / sampleSize));
    for (let i = 0; i < ofType.length && picked.size < sampleSize; i += step) {
      take(ofType[i]);
    }
  }
  for (const card of ofType) {
    if (picked.size >= sampleSize) break;
    take(card);
  }

  return [...picked.values()].sort((a, b) => a.id.localeCompare(b.id));
}
