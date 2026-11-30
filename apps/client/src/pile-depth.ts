/** Fraction of the available stack height above the bottom card. */
export function pileDepth(count: number): number {
  const extra = Math.max(0, count - 1);
  return extra / (extra + 50);
}
