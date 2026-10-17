import { ABILITY_VALUE } from "@b5/card-catalog/face";

/** Font size so 1- and 2-digit values both sit naturally and stay readable in the colored bar. */
export function abilityValueFontSize(value: number, badgeWidth: number, badgeHeight: number): number {
  const digits = String(Math.abs(Math.trunc(value))).length;
  const barWidth = badgeWidth * ABILITY_VALUE.barWidthRatio;
  if (digits <= 1) {
    return Math.min(barWidth * 0.82, badgeHeight * 0.58);
  }
  // Two digits: slightly smaller so "10"–"99" fill the bar without spilling into the letter disc/cap.
  return Math.min(barWidth * 0.64, badgeHeight * 0.48);
}

export function abilityValuePosition(
  badgeX: number,
  badgeY: number,
  badgeWidth: number,
  badgeHeight: number,
): { x: number; y: number } {
  return {
    x: badgeX + badgeWidth * ABILITY_VALUE.xRatio,
    y: badgeY + badgeHeight * ABILITY_VALUE.yRatio,
  };
}
