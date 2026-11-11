import { describe, expect, it } from "vitest";
import { finishWarning, probeVorlonLegacyCore, probeVorlonLegacyMechanism, probeVorlonLegacyProperty, vorlonLegacyTable } from "./vorlon-legacy-fixtures";
import { OWNER_POOL } from "@b5/card-catalog";

const card = OWNER_POOL.find(entry => entry.id === "owner:1673")!;

describe("We Have Always Been Here", () => {
  it("uses faction Vorlon marks for Early Warning and then applies the printed gain to the global pool", () => probeVorlonLegacyCore(card));
  it("uses the unchanged global pool when that option is chosen", () => {
    const s = vorlonLegacyTable();
    finishWarning(s, "global");
    expect(s.conflict.strengthAdjustments?.[0].amount).toBe(2);
    expect(s.engine.state.vorlonInfluence).toBe(3);
    expect(s.engine.state.shadowInfluence).toBe(2);
  });
  it("can use a lower faction total than the global pool", () => {
    const s = vorlonLegacyTable();
    s.caster.marks = { vorlon: 2 };
    s.engine.state.vorlonInfluence = 5;
    finishWarning(s, "marks");
    expect(s.conflict.strengthAdjustments?.[0].amount).toBe(2);
    expect(s.engine.state.vorlonInfluence).toBe(6);
    expect(s.caster.marks.vorlon).toBe(2);
  });
  it("does not offer the substitution for another event, a blanked copy, or an agenda", () => probeVorlonLegacyMechanism(card));
  it("restores the pending Vorlon choice and keeps the global pool unchanged", () => probeVorlonLegacyProperty(card));
});
