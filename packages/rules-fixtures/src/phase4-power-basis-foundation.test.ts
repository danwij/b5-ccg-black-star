import { describe, expect, it } from "vitest";
import { composePower } from "../../engine-kernel/src/power-basis";

// Foundation only: the five candidate printings remain blocked until their
// admission, lifecycle, choices and full-text integration are implemented.
describe("power composition — R1 Victory / C47 / R2:p137:e4", () => {
  it("retains all ordinary power components", () => {
    expect(composePower({ influenceRating: 13, bankedPower: 4, agendaPower: 7, powerPenalty: 2 })).toBe(22);
  });
  it("ignores banked, agenda and negative non-influence contributions together", () => {
    expect(composePower({ influenceRating: 13, bankedPower: 4, agendaPower: 7, powerPenalty: 2 }, "influence-only")).toBe(13);
  });
  it("retains effective influence bonuses, rather than the printed/base rating", () => {
    expect(composePower({ influenceRating: 17, bankedPower: 0, agendaPower: 0, powerPenalty: 0 }, "influence-only")).toBe(17);
  });
  it("does not clamp ordinary negative power", () => {
    expect(composePower({ influenceRating: 4, bankedPower: -6, agendaPower: 0, powerPenalty: 3 })).toBe(-5);
  });
  it("suppresses negative banked power as well as positive power", () => {
    expect(composePower({ influenceRating: 4, bankedPower: -6, agendaPower: 0, powerPenalty: 3 }, "influence-only")).toBe(4);
  });
  it("does not mutate persistent power: ending a restriction restores every component", () => {
    const parts = Object.freeze({ influenceRating: 10, bankedPower: 9, agendaPower: 6, powerPenalty: 1 });
    expect(composePower(parts)).toBe(24);
    expect(composePower(parts, "influence-only")).toBe(10);
    expect(composePower(parts)).toBe(24);
  });
});
