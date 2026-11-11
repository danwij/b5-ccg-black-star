import { describe, expect, it } from "vitest";
import { OWNER_POOL } from "@b5/card-catalog";
import { probeAttackRevealCore, probeAttackRevealMechanism, probeAttackRevealProperty, probeAttackRevealType, probeHowDareEdges } from "./attack-reveal-fixtures";

const cards = ["owner:657", "owner:739", "owner:399"].map(id => OWNER_POOL.find(card => card.id === id)!);

describe("attack reveal contingencies", () => {
  it.each(cards)("$id completes its printed attack follow-up", card => probeAttackRevealCore(card));
  it.each(cards)("$id rejects the nearest illegal reveal", card => probeAttackRevealMechanism(card));
  it.each(cards)("$id restores the pending attack choice", card => probeAttackRevealProperty(card));
  it("discards nothing for zero Destiny and the whole hand when marks exceed it", () => probeHowDareEdges(cards[0]));
  it("uses a sampled character's race for Judgement's host", () => {
    const neutral = OWNER_POOL.find(card => card.primaryType === "character" && card.printedRace === "Neutral")!;
    const human = OWNER_POOL.find(card => card.primaryType === "character" && card.printedRace === "Human" && card.coverageByRuleset["published-original-v1"] === "enabled")!;
    probeAttackRevealType(cards[1], neutral, "character");
    probeAttackRevealType(cards[1], human, "character");
    expect(neutral.printedRace).toBe("Neutral");
  });
});
