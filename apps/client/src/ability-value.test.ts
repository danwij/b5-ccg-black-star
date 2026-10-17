import { describe, expect, it } from "vitest";
import { abilitySlotIndex, abilitySlotY, ABILITY_STACK } from "@b5/card-catalog/face";
import { abilityValueFontSize, abilityValuePosition } from "./ability-value";

describe("ability value layout", () => {
  const badgeW = ABILITY_STACK.width;
  const badgeH = ABILITY_STACK.height;

  it("places the value in the measured colored bar center", () => {
    const pos = abilityValuePosition(ABILITY_STACK.x, ABILITY_STACK.y, badgeW, badgeH);
    expect(pos.x).toBeCloseTo(ABILITY_STACK.x + badgeW * 0.483, 5);
    expect(pos.y).toBeCloseTo(ABILITY_STACK.y + badgeH * 0.49, 5);
  });

  it("uses a larger font for one digit than for two", () => {
    const one = abilityValueFontSize(5, badgeW, badgeH);
    const two = abilityValueFontSize(12, badgeW, badgeH);
    expect(one).toBeGreaterThan(two);
    expect(one).toBeGreaterThanOrEqual(12);
    expect(two * 1.15).toBeLessThanOrEqual(badgeW * (30 / 90));
  });
});

describe("fixed ability slots", () => {
  it("keeps Diplomacy / Intrigue / Psi|Military / Leadership in printed order", () => {
    expect(abilitySlotIndex("diplomacy", "Character")).toBe(0);
    expect(abilitySlotIndex("intrigue", "Character")).toBe(1);
    expect(abilitySlotIndex("psi", "Character")).toBe(2);
    expect(abilitySlotIndex("military", "Character")).toBe(2);
    expect(abilitySlotIndex("leadership", "Character")).toBe(3);
  });

  it("puts fleet/location Military in the bottom slot", () => {
    expect(abilitySlotIndex("military", "Fleet")).toBe(3);
    expect(abilitySlotIndex("military", "Location")).toBe(3);
  });

  it("leaves empty slots when a character lacks middle abilities", () => {
    const delennY = abilitySlotY("diplomacy", "Character");
    const leadershipY = abilitySlotY("leadership", "Character");
    const step = ABILITY_STACK.height + ABILITY_STACK.gap;
    expect(leadershipY - delennY).toBe(3 * step);
  });
});
