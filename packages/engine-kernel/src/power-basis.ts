/** R1 Influence/Victory; R2:p137:e4 (1999-01-05).
 * Effective influence rating is already resolved by the caller. Applied and
 * temporary influence are intentionally absent: neither changes this basis.
 * Board policy admission/lifetime belongs to the authoritative engine caller.
 */
export interface PowerComponents {
  influenceRating: number;
  bankedPower: number;
  agendaPower: number;
  powerPenalty: number;
}

/** Numeric composition only; this does not authorize a card or a victory. */
export function composePower(parts: Readonly<PowerComponents>, basis: "normal" | "influence-only" = "normal"): number {
  if (basis === "influence-only") return parts.influenceRating;
  // C47: power can be negative. Do not clamp or spend the influence rating.
  return parts.influenceRating + parts.bankedPower + parts.agendaPower - parts.powerPenalty;
}
